"""Phone voice loop for the Phone Link test (docs/PHONE.md 4 (iii-b), docs/PHONE_TEST_SCRIPT.md).

    python -m voice.phone_loop --lang de --canton ZH --text                 # typed caller, LLM brain (Ollama)
    python -m voice.phone_loop --lang de --canton ZH --text --brain rules   # typed caller, fixed questions only
    python -m voice.phone_loop --lang de --canton ZH                        # loopback in, default speaker out
    python -m voice.phone_loop --lang fr --canton VD --input mic --output "CABLE Input"

Every turn: listen -> transcribe -> fields (engine reader, plus the local LLM with --brain llm) -> confirmed
(automatically when reader and LLM agree, else by the Operator on this console) -> POST /api/decide -> the engine's
question, or a short read-back of its verdicts. Only 127.0.0.1 is ever contacted.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse

from eval.voice_score import VoiceAdapter  # the engine's field reader (POST /api/ask), shared with the voice eval
from voice.dialogue import PATIENT_KEYS, Call, EngineError
from voice.llm import DEFAULT_MODEL, DEFAULT_TIMEOUT, DEFAULT_URL, LLMError, Ollama

LOCAL_HOSTS = ("127.0.0.1", "localhost", "::1")
# The engine is local: never reach it through HTTP_PROXY or the Windows system proxy (the caller's words would go
# to the proxy). OPENER for our own requests; NO_PROXY for the reader's (eval/voice_score.py uses urlopen).
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def no_proxy_for_local():
    for k in ("NO_PROXY", "no_proxy"):
        os.environ[k] = ",".join(dict.fromkeys([*LOCAL_HOSTS, *filter(None, os.environ.get(k, "").split(","))]))
HELP_CONFIRM = ("Enter = confirm | field=value ... to correct (e.g. immunodeficiency=moderate age_years=55 "
                "vaccines=herpes_zoster; null = unknown) | q = hang up")


def engine_client(base: str):
    def decide(req: dict) -> dict:
        body = json.dumps(req).encode("utf-8")
        r = urllib.request.Request(base + "/api/decide", data=body, method="POST",
                                   headers={"Content-Type": "application/json"})
        try:
            with OPENER.open(r, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            raise EngineError(f"HTTP {e.code}: {e.read().decode('utf-8', 'replace')[:300]}") from None
        except (urllib.error.URLError, OSError) as e:
            raise EngineError(f"cannot reach {base} ({e})") from None
    return decide


def meta_conditions(base: str) -> tuple:
    """Condition codes from GET /api/meta (the contract's list); empty if the engine does not answer."""
    try:
        with OPENER.open(base + "/api/meta", timeout=10) as r:
            meta = json.loads(r.read().decode("utf-8"))
        return tuple(c.get("code") or c.get("id") for c in meta.get("conditions") or [] if c.get("code") or c.get("id"))
    except (urllib.error.URLError, OSError, ValueError):
        return ()


def parse_value(key: str, raw: str):
    raw = raw.strip()
    if raw.lower() in ("null", ""):
        return [] if key == "vaccines" else None
    if key in ("vaccines", "conditions"):
        return [x.strip() for x in raw.split(",") if x.strip()]
    if raw.lower() in ("true", "ja", "oui", "yes"):
        return True
    if raw.lower() in ("false", "nein", "non", "no"):
        return False
    return int(raw) if raw.isdigit() else raw


def console_confirm(state: dict, notes) -> dict | None:
    """The pharmacist-confirms step, on the Operator's console."""
    for n in notes:
        print(f"  ! {n}")
    done = {}
    while True:
        print("  fields: " + "  ".join(f"{k}={json.dumps(v, ensure_ascii=False)}" for k, v in state.items()))
        try:
            line = input("  operator [Enter/fix/q]> ").strip()
        except EOFError:
            return None
        if line.lower() == "q":
            return None
        if not line:
            return done
        fixes, bad = {}, []
        for part in line.split():
            k, sep, v = part.partition("=")
            if not sep or (k not in PATIENT_KEYS and k != "vaccines"):
                bad.append(part)
                continue
            fixes[k] = parse_value(k, v)
        if bad:
            print(f"  ? not understood: {' '.join(bad)}. {HELP_CONFIRM}")
            continue
        state.update(fixes)
        done.update(fixes)


class TextIO:
    def say(self, text: str):
        print(f"assistant> {text}")

    def listen(self):
        try:
            return input("caller> ")
        except EOFError:
            return None

    confirm = staticmethod(console_confirm)


class AudioIO:
    def __init__(self, args):
        from voice import audio
        self.audio = audio
        self.mic = audio.find_input(args.input)
        self.speaker = audio.find_output(args.output)
        print(f"input: {self.mic.name}\noutput: {self.speaker.name}\nloading Whisper small (int8, CPU) ...")
        self.stt = audio.Whisper(args.lang)
        self.tts = audio.Piper(args.lang)
        self.heard_at = None

    def say(self, text: str):
        print(f"assistant> {text}")
        t0 = time.perf_counter()
        pcm = self.tts(text)
        if self.heard_at is not None:
            print(f"  [latency] end of speech -> first sound {time.perf_counter() - self.heard_at:.1f} s "
                  f"(tts {time.perf_counter() - t0:.1f} s)")
            self.heard_at = None
        self.audio.play(self.speaker, pcm, self.tts.rate)  # blocking: nothing is recorded while we speak

    def listen(self):
        print("  listening ...")
        clip = self.audio.record_turn(self.mic)
        if clip is None:
            return ""
        self.heard_at = time.perf_counter()
        text = self.stt(clip)
        print(f"caller (whisper, {time.perf_counter() - self.heard_at:.1f} s)> {text}")
        return text

    confirm = staticmethod(console_confirm)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--lang", choices=("de", "fr", "en"), default="de", help="call language (Whisper and engine)")
    ap.add_argument("--canton", default="ZH", help="the pharmacy's canton (never asked on the phone)")
    ap.add_argument("--input", default="loopback", help="loopback | mic | <device name part>")
    ap.add_argument("--output", default=None, help="<speaker name part>; default speaker if omitted")
    ap.add_argument("--engine", default="http://127.0.0.1:8000", help="engine base URL (local only)")
    ap.add_argument("--text", action="store_true", help="typed caller and printed replies, no audio")
    ap.add_argument("--brain", choices=("llm", "rules"), default="llm",
                    help="llm: a local model holds the conversation (Ollama); rules: fixed questions only")
    ap.add_argument("--llm-model", default=DEFAULT_MODEL, help="Ollama model (env VOICE_LLM_MODEL)")
    ap.add_argument("--llm-url", default=DEFAULT_URL, help="Ollama base URL (local only)")
    ap.add_argument("--llm-timeout", type=float, default=DEFAULT_TIMEOUT,
                    help="seconds per caller turn for the LLM; after that the turn goes on without it")
    ap.add_argument("--auto-confirm", action=argparse.BooleanOptionalAction, default=True,
                    help="llm brain: skip the console on a turn where reader and LLM agree on every new fact and "
                         "nothing that changes the answer moved (the first decision is always confirmed)")
    args = ap.parse_args(argv)
    no_proxy_for_local()

    base = args.engine.rstrip("/")
    if urlparse(base).hostname not in LOCAL_HOSTS:
        ap.error("--engine must be a local address (127.0.0.1): nothing from the call leaves this laptop")
    llm = None
    if args.brain == "llm":
        try:
            llm = Ollama(args.llm_model, args.llm_url, timeout=args.llm_timeout)
            print(f"LLM: {args.llm_model} at {args.llm_url}: loading ...")
            print(f"LLM ready ({llm.check():.0f} ms)")
        except LLMError as e:
            ap.error(str(e))
    io = TextIO() if args.text else AudioIO(args)
    log = lambda s: print(f"  [{s}]")  # noqa: E731
    print(f"call: lang={args.lang} canton={args.canton.upper()} engine={base} brain={args.brain}\n  {HELP_CONFIRM}")
    if llm is None:
        call = Call(args.lang, args.canton.upper(), VoiceAdapter(base, timeout=30), engine_client(base), io, log=log)
    else:
        from voice.brain import LLMCall
        call = LLMCall(args.lang, args.canton.upper(), VoiceAdapter(base, timeout=30), engine_client(base), io, llm,
                       log=log, auto_confirm=args.auto_confirm, conditions=meta_conditions(base))
    call.run()


if __name__ == "__main__":
    sys.exit(main())
