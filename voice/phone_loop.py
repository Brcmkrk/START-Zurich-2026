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
import copy
import json
import os
import re
import socket
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse

from eval.voice_score import VoiceAdapter  # the engine's field reader (POST /api/ask), shared with the voice eval
from voice.dialogue import PATIENT_KEYS, Call, EngineError, redact
from voice.events import Tap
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


# Our Piper servers do not use Piper's usual 5055: a voice server left there by another run would answer our text
# in its own language (seen on 5 Dec 2026: English text read by a German voice).
PIPER_PORT = 5061
ASK_LANGUAGE = "Hello. Which language would you like: English, German or French?"
LANGUAGE_WORDS = (("de", r"german|deutsch|allemand"), ("fr", r"french|fran[cç]ais|franz[oö]s"),
                  ("en", r"english|englisch|anglais"))


def choose_language(text: str, offered) -> str | None:
    """The call language, only from a language name the caller said. None = not clear, ask again.
    The language Whisper thinks it heard is not used: on a noisy or silent clip it writes a sentence nobody said
    (seen on 5 Dec 2026: "Untertitel im Auftrag des ZDF ..." after the caller said "English, please")."""
    low = (text or "").lower()
    for lang, rx in LANGUAGE_WORDS:
        if lang in offered and re.search(rx, low):
            return lang
    return None


def gpu_whisper(audio, lang: str):
    """Whisper small on the NVIDIA GPU, or None (no GPU, or the CUDA libraries are not installed: see
    voice/README.md). Same model files as on the CPU; measured here about 0.3-0.9 s a turn instead of 4.3 s."""
    try:
        import glob
        import os
        import site
        dirs = [d for sp in site.getsitepackages() for d in glob.glob(os.path.join(sp, "nvidia", "*", "bin"))]
        if not dirs:
            return None
        for d in dirs:  # the pip packages nvidia-cublas-cu12 / nvidia-cudnn-cu12 put their DLLs here
            os.add_dll_directory(d)
        os.environ["PATH"] = os.pathsep.join(dirs) + os.pathsep + os.environ.get("PATH", "")
        from faster_whisper import WhisperModel
        model = WhisperModel(str(audio.MODELS / "faster-whisper-small"), device="cuda", compute_type="float16")
        segments, _ = model.transcribe(audio.np.zeros(audio.RATE, dtype="float32"), language=lang, beam_size=1)
        list(segments)  # the first run is slow: pay it before the call
    except Exception as e:
        print(f"Whisper on the GPU is not available ({str(e)[:120]}): using the CPU")
        return None
    stt = object.__new__(audio.Whisper)  # audio.Whisper as it is, with the GPU model instead of the CPU one
    stt.lang, stt.model = lang, model
    return stt


def port_free(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) != 0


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

    def use(self, lang: str):
        pass

    def ask_language(self, say, default: str) -> tuple:
        say(ASK_LANGUAGE)
        try:
            text = input("caller> ")
        except EOFError:
            text = ""
        return choose_language(text, ("de", "fr", "en")) or default, text


class AudioIO:
    def __init__(self, args, langs=None):
        from voice import audio
        self.audio = audio
        self.mic = audio.find_input(args.input)
        self.speaker = audio.find_output(args.output)
        print(f"input: {self.mic.name}\noutput: {self.speaker.name}")
        whisper = gpu_whisper(audio, args.lang) if args.stt_device != "cpu" else None
        if whisper is None:
            if args.stt_device == "cuda":
                raise SystemExit("--stt-device cuda: Whisper could not start on the GPU")
            print("loading Whisper small (int8, CPU) ...")
            whisper = audio.Whisper(args.lang)
        else:
            print("Whisper small on the GPU (float16)")
        self.voices = {}  # lang -> (Whisper told that language, Piper voice); one Whisper model for all
        self.ready = {}   # (lang, sentence) -> (audio, rate) of fixed sentences, synthesized before the call
        for i, lang in enumerate(dict.fromkeys([args.lang, *(langs or [])])):
            if not port_free(PIPER_PORT + i):
                raise SystemExit(f"port {PIPER_PORT + i} on 127.0.0.1 is in use: another voice loop is running, "
                                 "stop it first")
            stt = copy.copy(whisper)
            stt.lang = lang
            print(f"loading the {lang} voice ...")
            self.voices[lang] = (stt, audio.Piper(lang, port=PIPER_PORT + i))
        self.use(args.lang)
        self.heard_at = None
        self.timing = {}            # last stt_ms / tts_ms / first_sound_ms, for the live monitor
        self.on_first_sound = None  # called when a reply starts to play

    def use(self, lang: str):
        self.lang = lang
        self.stt, self.tts = self.voices[lang]

    def prepare(self, texts):
        """Synthesize fixed sentences now, so the caller does not wait for them: {language: [sentences]}."""
        for lang, lines in texts.items():
            if lang in self.voices:
                tts = self.voices[lang][1]
                for line in lines:
                    self.ready[(lang, line)] = (tts(line), tts.rate)

    def ask_language(self, say, default: str) -> tuple:
        """Ask in English which language the caller wants; (language, what was heard). Asked up to three times;
        without a clear answer the call goes on in the default language. Whisper drops the parts of the clip without
        speech first (its built-in voice detection), so noise on the line is not turned into words."""
        self.use("en" if "en" in self.voices else default)
        text = ""
        for _ in range(3):
            say(ASK_LANGUAGE)
            print("  listening ...")
            clip = self.audio.record_turn(self.mic)
            if clip is None:
                continue
            segments, info = self.stt.model.transcribe(clip, beam_size=1, condition_on_previous_text=False,
                                                       vad_filter=True, initial_prompt="English, Deutsch, français.")
            text = " ".join(s.text.strip() for s in segments).strip()
            lang = choose_language(text, self.voices)
            print(f"caller (whisper, heard as {info.language})> {text}")
            if lang:
                self.use(lang)
                return lang, text
        self.use(default)
        return default, text

    def say(self, text: str):
        print(f"assistant> {text}")
        t0 = time.perf_counter()
        pcm, rate = self.ready.get((self.lang, text)) or (self.tts(text), self.tts.rate)
        if self.heard_at is not None:
            print(f"  [latency] end of speech -> first sound {time.perf_counter() - self.heard_at:.1f} s "
                  f"(tts {time.perf_counter() - t0:.1f} s)")
            self.timing.update(first_sound_ms=round((time.perf_counter() - self.heard_at) * 1000),
                               tts_ms=round((time.perf_counter() - t0) * 1000))
            self.heard_at = None
        if self.on_first_sound:
            self.on_first_sound()
        self.audio.play(self.speaker, pcm, rate)  # blocking: nothing is recorded while we speak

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
    ap.add_argument("--llm-timeout", type=float, default=DEFAULT_TIMEOUT,
                    help="seconds per caller turn for the LLM; after that the turn goes on without it")
    ap.add_argument("--auto-confirm", action=argparse.BooleanOptionalAction, default=True,
                    help="llm brain: skip the console on a turn where reader and LLM agree on every new fact and "
                         "nothing that changes the answer moved (the first decision is always confirmed)")
    ap.add_argument("--monitor", action="store_true",
                    help="live call monitor: a page on 127.0.0.1 with the transcript, facts and verdicts (memory only)")
    ap.add_argument("--monitor-port", type=int, default=8765, help="port of the live monitor on 127.0.0.1")
    ap.add_argument("--app-port", type=int, action="append", default=None,
                    help="port of the app (frontend/) on localhost that may press the call buttons; repeatable "
                         "(default: 5173 and 4173, the Vite dev server and preview)")
    ap.add_argument("--standby", action="store_true",
                    help="with the monitor: wait; the page shows an incoming call and a person starts the agent, "
                         "confirms fields and hangs up there. Call after call until Ctrl+C")
    ap.add_argument("--ask-language", action="store_true",
                    help="the agent first asks in English: English, German or French? Loads all three voices")
    ap.add_argument("--stt-device", choices=("auto", "cpu", "cuda"), default="auto",
                    help="where Whisper runs: auto = the NVIDIA GPU if its libraries are installed, else the CPU")
    ap.add_argument("--callback", action=argparse.BooleanOptionalAction, default=None,
                    help="collect only (default with the llm brain): ask the engine's questions, read no verdict, "
                         "tell the caller the pharmacist calls back, and put the answers into the monitor's call "
                         "inbox. --no-callback reads the engine's verdict to the caller: for tests only, not on a "
                         "phone line (decision on issue #43)")
    ap.add_argument("--auto-answer", action=argparse.BooleanOptionalAction, default=True,
                    help="standby with audio: start the agent when a call app (WhatsApp, Phone Link) starts to use "
                         "the microphone of this laptop, and hang up when it stops (default on)")
    args = ap.parse_args(argv)
    no_proxy_for_local()

    if args.callback is None:
        args.callback = args.brain == "llm"
    if args.callback and args.brain != "llm":
        ap.error("--callback needs --brain llm")
    if not args.callback:
        print("NOTE: --no-callback / --brain rules read the engine's verdict to the caller. Tests only: on a phone "
              "line the agent collects and the pharmacist calls back (issue #43).")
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
    monitor = None
    if args.monitor or args.standby or args.callback:
        from voice.monitor import Monitor
        try:
            ports = {"app_ports": args.app_port} if args.app_port else {}
            monitor = Monitor(port=args.monitor_port, **ports).start()
        except OSError as e:
            ap.error(f"--monitor: cannot listen on 127.0.0.1:{args.monitor_port} ({e})")
        print(f"live monitor: {monitor.url} (this laptop only, nothing is stored)")
    tap = Tap(monitor.publish if monitor else None, args.lang)  # no monitor: every tap.x(y) returns y unchanged
    log = tap.log(lambda s: print(f"  [{s}]"))
    desk = None
    langs = ("en", "de", "fr") if args.ask_language else ()
    raw_io = TextIO() if args.text else AudioIO(args, langs)  # Whisper and Piper load once, before the first call
    if not args.text:
        from voice.collect import CLOSING
        from voice.dialogue import TEXT
        print("preparing the fixed sentences ...")
        raw_io.prepare({"en": [ASK_LANGUAGE]} if args.ask_language else {})
        raw_io.prepare({lang: [TEXT[lang]["hello"], TEXT[lang]["repeat"], TEXT[lang]["bye"], CLOSING[lang]]
                        for lang in (langs or (args.lang,))})
    if args.standby:
        from voice.standby import Desk, mic_users
        desk = Desk(monitor, parse_fixes, log=log,
                    mic_users=mic_users if args.auto_answer and not args.text else None)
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
            lang = tap.lang = args.lang
            raw_io.use(lang)
            tap.started(args.canton.upper(), args.brain, "text" if args.text else "audio")
            try:
                if args.ask_language:
                    lang, heard = raw_io.ask_language(io.say, args.lang)
                    tap.lang = lang
                    clean, removed = redact(heard)
                    tap.emit("caller_heard", text=clean, removed=removed, stt_ms=None)
                    tap.emit("language", lang=lang)
                print(f"call: lang={lang} canton={args.canton.upper()} engine={base} brain={args.brain}\n"
                      f"  {HELP_CONFIRM}")
                if llm is None:
                    call = Call(lang, args.canton.upper(), reader, engine, io, log=log)
                else:
                    from voice.brain import LLMCall
                    from voice.collect import CollectCall, summary
                    call = (CollectCall if args.callback else LLMCall)(
                        lang, args.canton.upper(), reader, engine, io, llm,
                        log=log, auto_confirm=args.auto_confirm, conditions=conditions)
                try:
                    call.run()
                finally:
                    if args.callback:  # also a call that broke off: the pharmacist asks the rest on the callback
                        entry = monitor.add_call(summary(call, lang))
                        if entry:
                            print(f"  [call inbox: entry {entry['id']}, "
                                  f"{'complete' if entry['complete'] else 'something still open'}]")
            finally:
                tap.ended()
            if not desk:
                break
        if args.callback and monitor.pending():
            # a one-call run: keep the inbox up until the pharmacist has called back, or the entry would vanish
            # before the pharmacist's screen reads it (memory only; Ctrl+C forgets it)
            print(f"call inbox: {monitor.pending()} call(s) wait for a callback at {monitor.url}/calls. "
                  "Waiting until the pharmacist marks them called back (Ctrl+C quits and forgets them)")
            monitor.wait_until_empty()
            print("call inbox empty: every caller was called back")
    except KeyboardInterrupt:
        print("\nstopped")
    finally:
        if monitor:
            monitor.close()


if __name__ == "__main__":
    sys.exit(main())
