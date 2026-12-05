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
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse

from eval.voice_score import VoiceAdapter  # the engine's field reader (POST /api/ask), shared with the voice eval
from voice.dialogue import PATIENT_KEYS, Call, EngineError
from voice.events import Tap
from voice.llm import DEFAULT_MODEL, DEFAULT_URL, LLMError, Ollama

LOCAL_HOSTS = ("127.0.0.1", "localhost", "::1")
HELP_CONFIRM = ("Enter = confirm | field=value ... to correct (e.g. immunodeficiency=moderate age_years=55 "
                "vaccines=herpes_zoster; null = unknown) | q = hang up")


def engine_client(base: str):
    def decide(req: dict) -> dict:
        body = json.dumps(req).encode("utf-8")
        r = urllib.request.Request(base + "/api/decide", data=body, method="POST",
                                   headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(r, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            raise EngineError(f"HTTP {e.code}: {e.read().decode('utf-8', 'replace')[:300]}") from None
        except (urllib.error.URLError, OSError) as e:
            raise EngineError(f"cannot reach {base} ({e})") from None
    return decide


def meta_conditions(base: str) -> tuple:
    """Condition codes from GET /api/meta (the contract's list); empty if the engine does not answer."""
    try:
        with urllib.request.urlopen(base + "/api/meta", timeout=10) as r:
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


def parse_fixes(line: str) -> tuple:
    """'immunodeficiency=moderate age_years=55' -> ({field: value}, [words not understood])."""
    fixes, bad = {}, []
    for part in line.split():
        k, sep, v = part.partition("=")
        if not sep or (k not in PATIENT_KEYS and k != "vaccines"):
            bad.append(part)
            continue
        fixes[k] = parse_value(k, v)
    return fixes, bad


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
        fixes, bad = parse_fixes(line)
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
        self.timing = {}            # last stt_ms / tts_ms / first_sound_ms, for the live monitor
        self.on_first_sound = None  # called when a reply starts to play

    def say(self, text: str):
        print(f"assistant> {text}")
        t0 = time.perf_counter()
        pcm = self.tts(text)
        if self.heard_at is not None:
            print(f"  [latency] end of speech -> first sound {time.perf_counter() - self.heard_at:.1f} s "
                  f"(tts {time.perf_counter() - t0:.1f} s)")
            self.timing.update(first_sound_ms=round((time.perf_counter() - self.heard_at) * 1000),
                               tts_ms=round((time.perf_counter() - t0) * 1000))
            self.heard_at = None
        if self.on_first_sound:
            self.on_first_sound()
        self.audio.play(self.speaker, pcm, self.tts.rate)  # blocking: nothing is recorded while we speak

    def listen(self):
        print("  listening ...")
        clip = self.audio.record_turn(self.mic)
        if clip is None:
            return ""
        self.heard_at = time.perf_counter()
        text = self.stt(clip)
        self.timing = {"stt_ms": round((time.perf_counter() - self.heard_at) * 1000)}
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
    ap.add_argument("--auto-confirm", action=argparse.BooleanOptionalAction, default=True,
                    help="llm brain: confirm without the console when reader and LLM agree (default on)")
    ap.add_argument("--monitor", action="store_true",
                    help="live call monitor: a page on 127.0.0.1 with the transcript, facts and verdicts (memory only)")
    ap.add_argument("--monitor-port", type=int, default=8765, help="port of the live monitor on 127.0.0.1")
    ap.add_argument("--standby", action="store_true",
                    help="with the monitor: wait; the page shows an incoming call and a person starts the agent, "
                         "confirms fields and hangs up there. Call after call until Ctrl+C")
    args = ap.parse_args(argv)

    base = args.engine.rstrip("/")
    if urlparse(base).hostname not in LOCAL_HOSTS:
        ap.error("--engine must be a local address (127.0.0.1): nothing from the call leaves this laptop")
    llm = None
    if args.brain == "llm":
        try:
            llm = Ollama(args.llm_model, args.llm_url)
            print(f"LLM: {args.llm_model} at {args.llm_url}: loading ...")
            print(f"LLM ready ({llm.check():.0f} ms)")
        except LLMError as e:
            ap.error(str(e))
    monitor = None
    if args.monitor or args.standby:
        from voice.monitor import Monitor
        try:
            monitor = Monitor(port=args.monitor_port).start()
        except OSError as e:
            ap.error(f"--monitor: cannot listen on 127.0.0.1:{args.monitor_port} ({e})")
        print(f"live monitor: {monitor.url} (this laptop only, nothing is stored)")
    tap = Tap(monitor.publish if monitor else None, args.lang)  # no monitor: every tap.x(y) returns y unchanged
    log = tap.log(lambda s: print(f"  [{s}]"))
    desk = None
    raw_io = TextIO() if args.text else AudioIO(args)  # Whisper and Piper load once, before the first call
    if args.standby:
        from voice.standby import Desk
        desk = Desk(monitor, parse_fixes, log=log)
        desk.attach(raw_io)
    io = tap.io(raw_io)
    reader, engine, llm = tap.reader(VoiceAdapter(base, timeout=30)), tap.engine(engine_client(base)), tap.llm(llm)
    conditions = meta_conditions(base) if llm is not None else ()
    try:
        while True:
            if desk:
                print(f"standby: open {monitor.url} and press the button when the call is on this laptop "
                      "(Ctrl+C quits)")
                desk.wait(raw_io)
            print(f"call: lang={args.lang} canton={args.canton.upper()} engine={base} brain={args.brain}\n"
                  f"  {HELP_CONFIRM}")
            if llm is None:
                call = Call(args.lang, args.canton.upper(), reader, engine, io, log=log)
            else:
                from voice.brain import LLMCall
                call = LLMCall(args.lang, args.canton.upper(), reader, engine, io, llm,
                               log=log, auto_confirm=args.auto_confirm, conditions=conditions)
            tap.started(args.canton.upper(), args.brain, "text" if args.text else "audio")
            try:
                call.run()
            finally:
                tap.ended()
            if not desk:
                break
    except KeyboardInterrupt:
        print("\nstopped")
    finally:
        if monitor:
            monitor.close()


if __name__ == "__main__":
    sys.exit(main())
