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
import queue
import re
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse

from eval.voice_score import VoiceAdapter  # the engine's field reader (POST /api/ask), shared with the voice eval
from voice.collect import NO_ANSWER
from voice.dialogue import PATIENT_KEYS, TEXT, Call, EngineError, redact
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
# The language question: one sentence in three parts, each in its own voice and played straight after the other
# (Efe, 5 Dec evening): English first, then "for German say German" in German, the same in French. Nothing is
# recorded while it plays; the caller answers after the French part.
ASK_LANGUAGE = {
    "en": "Hello. For English, say English.",
    "de": "Für Deutsch, sagen Sie Deutsch.",
    "fr": "Pour le français, dites français.",
}
LANGUAGE_ORDER = ("en", "de", "fr")
# Names of the languages, with the spellings Whisper writes for an accented or telephone "français" / "Deutsch"
LANGUAGE_WORDS = (("de", r"german|deuts?c?h|doi?tsch|doytsch|allemand|almanca"),
                  ("fr", r"french|franch|franz|fran[cçs]+(?:ai|e|é|è|ay)|frans[ıi]z"),
                  ("en", r"english|englisch|inglish|anglais|ingilizce"))
# Whisper's hint for the language answer. Measured 5 Dec 2026 with turbo on Piper voices cut to telephone band
# (8 kHz) with line noise: 19 of 19 answers chosen right (accented "Français." and "Deutsch." included), where the
# hint "English, Deutsch, français." got 16 of 19 ("Franchise.", "Franzals", "And I'll see you next time.").
# Voice detection stays on: without it, line noise alone was written as "English." or "Deutsch." (this hint's words).
LANGUAGE_PROMPT = "Which language? English. Deutsch. Français."
# Words that show which language the caller speaks when no language was named ("Bonsoir." instead of "français").
# No thanks words: Whisper writes "Thank you." / "Merci." / "Vielen Dank." on a clip without speech.
SPOKEN_WORDS = {"fr": r"\b(?:bonjour|bonsoir|salut|oui|je|parle|s'il vous pla[iî]t|en fran)",
                "de": r"\b(?:hallo|guten|gr[üu]e?zi|ja|bitte|ich|spreche|auf deutsch)\b",
                "en": r"\b(?:hello|hi|yes|please|i speak|in english)\b"}


def choose_language(text: str, offered) -> str | None:
    """The call language, only from a language name the caller said. None = not clear, ask again.
    The language Whisper thinks it heard is not used: on a noisy or silent clip it writes a sentence nobody said
    (seen on 5 Dec 2026: "Untertitel im Auftrag des ZDF ..." after the caller said "English, please")."""
    low = (text or "").lower()
    for lang, rx in LANGUAGE_WORDS:
        if lang in offered and re.search(rx, low):
            return lang
    return None


def spoken_language(heard, offered) -> str | None:
    """The language the caller speaks, from the texts Whisper wrote in each language ([(told, text, mean
    log-probability)]): the one whose own words (SPOKEN_WORDS) appear; several: the one in the most confident text.
    None when no such word was heard."""
    best = None
    for lang in offered:
        scores = [score for _, text, score in heard if re.search(SPOKEN_WORDS[lang], text.lower())]
        if scores and (best is None or max(scores) > best[1]):
            best = (lang, max(scores))
    return best[0] if best else None


def wall() -> str:
    """Wall-clock time with milliseconds, to line the console up with a screen recording of the phone."""
    t = time.time()
    return time.strftime("%H:%M:%S", time.localtime(t)) + f".{int(t * 1000) % 1000:03d}"


# Whisper models for the GPU, best first (Efe, 5 Dec: large-v3-turbo; small mis-heard one-word answers such as
# "français", once as Japanese). int8_float16 keeps turbo near 1 GB, so it fits a 4 GB GPU next to the Ollama model.
GPU_WHISPER = {"turbo": ("faster-whisper-large-v3-turbo", "int8_float16"), "small": ("faster-whisper-small", "float16")}


def gpu_whisper(audio, lang: str, name: str = "turbo"):
    """Whisper on the NVIDIA GPU: `name` (GPU_WHISPER), else small; None when the GPU cannot run it (no GPU, the CUDA
    libraries are not installed: see voice/README.md). Small measured here about 0.3-0.9 s a turn instead of 4.3 s
    on the CPU."""
    for pick in dict.fromkeys([name, "small"]):
        folder, compute = GPU_WHISPER[pick]
        if not (audio.MODELS / folder / "model.bin").exists():
            print(f"Whisper {pick}: {audio.MODELS / folder} is missing")
            continue
        stt = gpu_whisper_model(audio, lang, folder, compute)
        if stt is not None:
            print(f"Whisper {pick} on the GPU ({compute})")
            return stt
    return None


def mps_whisper(audio, lang: str, name: str = "turbo"):
    """Whisper on the Apple GPU (CTranslate2's MPS backend, float16): `name` (GPU_WHISPER), else small; None when it
    does not load. jr's Mac, 5 Dec, a 9.6 s answer: turbo 2.3 s on the Apple GPU, 5.3 s on the CPU."""
    from faster_whisper import WhisperModel
    for pick in dict.fromkeys([name, "small"]):
        folder = GPU_WHISPER[pick][0]
        if not (audio.MODELS / folder / "model.bin").exists():
            print(f"Whisper {pick}: {audio.MODELS / folder} is missing")
            continue
        try:
            model = WhisperModel(str(audio.MODELS / folder), device="mps", compute_type="float16")
            segments, _ = model.transcribe(audio.np.zeros(audio.RATE, dtype="float32"), language=lang, beam_size=1)
            list(segments)  # the first run is slow: pay it before the call
        except Exception as e:
            print(f"Whisper {pick} on the Apple GPU is not available ({str(e)[:120]})")
            continue
        print(f"Whisper {pick} on the Apple GPU (float16)")
        stt = object.__new__(audio.Whisper)
        stt.lang, stt.model = lang, model
        return stt
    return None


def gpu_whisper_model(audio, lang: str, folder: str, compute: str):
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
        model = WhisperModel(str(audio.MODELS / folder), device="cuda", compute_type=compute)
        segments, _ = model.transcribe(audio.np.zeros(audio.RATE, dtype="float32"), language=lang, beam_size=1)
        list(segments)  # the first run is slow: pay it before the call
    except Exception as e:
        print(f"Whisper {folder} on the GPU is not available ({str(e)[:120]})")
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


def console_confirm(state: dict, notes, read=input) -> dict | None:
    """The pharmacist-confirms step, on the Operator's console. read(prompt) -> line, EOFError at the end."""
    for n in notes:
        print(f"  ! {n}")
    done = {}
    while True:
        print("  fields: " + "  ".join(f"{k}={json.dumps(v, ensure_ascii=False)}" for k, v in state.items()))
        try:
            line = read("  operator [Enter/fix/q]> ").strip()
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


STDIN_THREAD = "stdin-reader"


def stdin_reader_alive() -> bool:
    """True while TextIO's stdin reader thread is blocked in a read. Python then cannot shut down cleanly (the thread
    holds stdin's lock: 'Fatal Python error: _enter_buffered_busy'), so the script exits with os._exit."""
    return any(t.name == STDIN_THREAD and t.is_alive() for t in threading.enumerate())


class TextIO:
    """Typed caller. no_answer: seconds without a typed line before the turn counts as no answer (NO_ANSWER); None =
    wait for ever (the default in text mode, so scripts piping lines in are not cut off)."""

    def __init__(self, no_answer: float | None = None):
        self.no_answer = no_answer
        self.lines = None  # with no_answer: one reader thread feeds stdin lines here (None = end of input)

    def read(self):
        if not self.no_answer:
            try:
                return input("caller> ")
            except EOFError:
                return None
        if self.lines is None:
            self.lines = queue.Queue()

            def feed():  # readline, not input(): input() is not meant for a second thread
                while True:
                    line = sys.stdin.readline()
                    if not line:
                        self.lines.put(None)
                        return
                    self.lines.put(line.rstrip("\r\n"))
            threading.Thread(target=feed, name=STDIN_THREAD, daemon=True).start()
        print("caller> ", end="", flush=True)
        try:
            return self.lines.get(timeout=self.no_answer)
        except queue.Empty:
            print(f"(no answer for {self.no_answer:g} s)")
            return NO_ANSWER

    def say(self, text: str):
        print(f"assistant> {text}")

    def listen(self):
        return self.read()

    def confirm(self, state, notes):
        if self.lines is None:
            return console_confirm(state, notes)

        def read(prompt):  # stdin belongs to the reader thread now; the Operator has no time limit
            print(prompt, end="", flush=True)
            line = self.lines.get()
            if line is None:
                raise EOFError
            return line
        return console_confirm(state, notes, read)

    def use(self, lang: str):
        pass

    def start_call(self, answered_at=None):
        pass

    def ask_language(self, say, default: str, closing: str = "no_answer") -> tuple:
        """(language, what was typed); language None = no answer in time: the closing was said, end the call."""
        for lang in LANGUAGE_ORDER:
            say(ASK_LANGUAGE[lang])
        text = self.read()
        if text is NO_ANSWER:
            for lang in LANGUAGE_ORDER:
                say(TEXT[lang][closing])
            return None, ""
        text = text or ""
        return choose_language(text, LANGUAGE_ORDER) or default, text


class AudioIO:
    clock = staticmethod(time.monotonic)
    sleep = staticmethod(time.sleep)

    def __init__(self, args, langs=None):
        from voice import audio
        self.audio = audio
        self.mic = audio.find_input(args.input)
        self.speaker = audio.find_output(args.output)
        print(f"input: {self.mic.name}\noutput: {self.speaker.name}")
        if args.stt_device == "mps":
            whisper = mps_whisper(audio, args.lang, args.stt_model)
            if whisper is None:
                raise SystemExit("--stt-device mps: Whisper could not start on the Apple GPU")
        else:
            whisper = gpu_whisper(audio, args.lang, args.stt_model) if args.stt_device != "cpu" else None
        if whisper is None:
            if args.stt_device == "cuda":
                raise SystemExit("--stt-device cuda: Whisper could not start on the GPU")
            print("loading Whisper small (int8, CPU) ...")
            print("WARNING: Whisper runs on the CPU. Every reply waits for it, so the caller hears a long pause "
                  "after each answer. Use a laptop with an NVIDIA GPU and the CUDA libraries (voice/README.md); "
                  "the 'caller (whisper, N s)' lines show the time per turn.")
            whisper = audio.Whisper(args.lang)
        self.timings(args)
        self.voices = {}  # lang -> (Whisper told that language, Piper voice); one Whisper model for all
        for i, lang in enumerate(dict.fromkeys([args.lang, *(langs or [])])):
            if not port_free(PIPER_PORT + i):
                raise SystemExit(f"port {PIPER_PORT + i} on 127.0.0.1 is in use: another voice loop is running, "
                                 "stop it first")
            stt = copy.copy(whisper)
            stt.lang = lang
            print(f"loading the {lang} voice ...")
            self.voices[lang] = (stt, audio.Piper(lang, port=PIPER_PORT + i))
        self.use(args.lang)

    def timings(self, args):
        """The turn-taking settings from the command line, and the per-call state. Tests call it on fakes."""
        self.greet_delay = args.greet_delay        # s from the answer to the first sound
        self.language_gap = args.language_gap      # s between the language question's three parts
        self.silence_end = args.silence_end        # s of quiet that end the caller's turn
        self.max_turn = args.max_turn              # s, longest caller turn
        self.no_answer = args.no_answer or None    # s without speech: the call closes (None: 'repeat' after 20 s)
        self.floor = self.audio.NoiseFloor()       # the line's noise level, kept from turn to turn
        self.ready = {}    # (lang, sentence) -> (audio, rate) of fixed sentences, synthesized before the call
        self.cache = {}    # (lang, sentence) -> (audio, rate) synthesized during this call (engine questions)
        self.heard_at = None
        self.answered_at = self.greet_at = None    # clock() of the answer, and when the first sentence may play
        self.timing = {}            # last stt_ms / tts_ms / first_sound_ms, for the live monitor
        self.on_first_sound = None  # called when a reply starts to play

    def start_call(self, answered_at=None):
        """The call was answered at `answered_at` (clock(); now if None): the first sentence plays greet_delay s
        after that, not at once (the caller is still bringing the phone to the ear) and not later."""
        self.answered_at = self.clock() if answered_at is None else answered_at
        self.greet_at = self.answered_at + self.greet_delay
        self.cache = {}  # nothing synthesized for one call is kept for the next
        self.floor = self.audio.NoiseFloor()  # a new line: the last call's noise level says nothing about it
        print(f"  [t={self.clock():.2f} {wall()}] call answered at t={self.answered_at:.2f}; "
              f"first sentence at t={self.greet_at:.2f}")

    def record(self, wait=None):
        """One caller turn (record_turn), or None when nobody spoke within `wait` s (default: the no-answer time)."""
        return self.audio.record_turn(self.mic, wait=(self.no_answer or 20.0) if wait is None else wait,
                                      silence=self.silence_end, longest=self.max_turn, floor=self.floor,
                                      log=lambda s: print(f"  {s}"), clock=self.clock,
                                      stop=getattr(self, "hung_up", None))  # a hang-up ends the listening at once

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

    def say_each(self, say, texts: dict, order, listen=False):
        """One sentence per language, each in its own voice, language_gap s apart. listen=True: the gaps are spent
        recording, and a caller who starts to speak in a gap stops the round; returns that clip (else None). Nothing
        is recorded while a sentence plays (the loopback input would hear our own voice)."""
        for i, lang in enumerate(order):
            if i:
                gap = max(0.0, self.language_gap - self.audio.DRAIN)  # play() already waited DRAIN s
                if listen:
                    # record_turn returns None after the first 0.1 s block past `wait`: stop one block early
                    clip = self.record(wait=max(0.0, gap - self.audio.BLOCK / self.audio.RATE))
                    if clip is not None:
                        print(f"  the caller spoke after the {order[i - 1]} sentence")
                        return clip
                else:
                    self.sleep(gap)
            if getattr(self, "hung_up", lambda: False)():  # hung up: the other languages' parts are not said
                return None
            self.use(lang)
            say(texts[lang])
        return None

    def ask_language(self, say, default: str, rounds: int = 2, closing: str = "no_answer") -> tuple:
        """Ask which language the caller wants: one sentence, its English, German and French part one after the other
        (language_gap s apart), then listen; (language, what was heard). Nothing is recorded while it plays, so the
        caller is heard only after the French part. Asked up to `rounds` times; without a
        clear answer the call goes on in the default language. No speech for no_answer s after the last sentence: the
        closing (TEXT[lang][closing]) in the three languages, and (None, "") = end the call. Whisper drops the parts
        of the clip without speech first (its built-in voice detection), so noise on the line is not turned into
        words."""
        order = [lang for lang in LANGUAGE_ORDER if lang in self.voices] or [self.lang]
        text = ""
        hung_up = getattr(self, "hung_up", lambda: False)  # the page's hang-up button (Desk.attach)
        for attempt in range(rounds):
            if hung_up():
                return None, ""
            self.say_each(say, ASK_LANGUAGE, order)
            print("  listening ...")
            clip = self.record()
            if hung_up():
                return None, ""
            if clip is None:
                if attempt < rounds - 1:  # silence once: the question is asked again before the call closes
                    print("  no answer to the language question: asking again")
                    continue
                if self.no_answer:
                    print(f"  no answer for {self.no_answer:g} s: closing the call")
                    self.say_each(say, {lang: TEXT[lang][closing] for lang in order}, order)
                    return None, ""
                continue
            lang, text = self.hear_language(clip, order)
            if lang:
                self.use(lang)
                return lang, text
        self.use(default)
        return default, text

    def hear_language(self, clip, order) -> tuple:
        """(language of the caller or None, the text). Whisper's language guess is limited to the offered languages
        (5 Dec: a one-word "Deutsch" was guessed as Polish, another answer as Japanese and written in Japanese): the
        clip is written down in the likeliest of them first, then in the others, until one names a language. When
        none does, the language the caller speaks decides (spoken_language: 5 Dec, "français" on a phone line came out
        as "Bonsoir."). Measured with turbo on the GPU: 1.0-1.5 s for a one-word answer named at the first pass."""
        t0 = time.perf_counter()
        model = self.stt.model
        try:
            _, _, probs = model.detect_language(clip)  # the clip is one caller turn already: no voice detection
            p = dict(probs)
            ranked = sorted(order, key=lambda lg: -p.get(lg, 0.0))
        except Exception:  # an older faster-whisper
            ranked = list(order)
        heard = []  # (language told, text, mean log-probability)
        for lang in ranked:
            segments, _ = model.transcribe(clip, language=lang, beam_size=1, condition_on_previous_text=False,
                                           vad_filter=True, initial_prompt=LANGUAGE_PROMPT)
            segments = list(segments)
            text = " ".join(s.text.strip() for s in segments).strip()
            score = sum(getattr(s, "avg_logprob", 0.0) for s in segments) / max(1, len(segments))
            print(f"caller (whisper as {lang}, {time.perf_counter() - t0:.1f} s)> {text}")
            heard.append((lang, text, score))
            chosen = choose_language(text, self.voices)
            if chosen:
                return chosen, text
            if not text:  # no speech: the other languages will not find any either
                break
        spoken = spoken_language(heard, [lg for lg in order if lg in self.voices])
        if spoken:
            print(f"  no language named; the caller speaks {spoken}")
            return spoken, next(t for _, t, _ in heard if t)
        return None, next((t for _, t, _ in heard if t), "")

    def synth(self, text: str):
        key = (self.lang, text)
        if key in self.ready:
            return self.ready[key]
        joined = self.from_ready(text)
        if joined is not None:
            return joined
        if key not in self.cache:  # an engine question asked again: synthesize it once per call
            if len(self.cache) >= 32:
                self.cache.pop(next(iter(self.cache)))
            self.cache[key] = (self.tts(text), self.tts.rate)
        return self.cache[key]

    def from_ready(self, text: str):
        """Fixed sentences said together (hello + the one question, 'sorry' + the question) from their prepared audio,
        0.25 s apart, or None if a part was not prepared. 5 Dec: the joined text was synthesized during the call, and
        the caller waited seconds after the language answer."""
        import numpy as np
        mine = sorted((t for lg, t in self.ready if lg == self.lang), key=len, reverse=True)
        parts, rest = [], text.strip()
        while rest:
            part = next((t for t in mine if rest.startswith(t)), None)
            if part is None:
                return None
            parts.append(self.ready[(self.lang, part)])
            rest = rest[len(part):].strip()
        if len(parts) < 2 or len({rate for _, rate in parts}) != 1:
            return None
        rate = parts[0][1]
        gap = np.zeros(int(0.25 * rate), dtype=parts[0][0].dtype)
        pieces = []
        for pcm, _ in parts:
            pieces += [pcm, gap]
        return np.concatenate(pieces[:-1]), rate

    def say(self, text: str):
        print(f"assistant> {text}")
        t0 = time.perf_counter()
        pcm, rate = self.synth(text)
        if self.greet_at is not None:  # the first sentence of the call: greet_delay s after the answer
            self.sleep(max(0.0, self.greet_at - self.clock()))
            self.greet_at = None
            now = self.clock()
            print(f"  [t={now:.2f} {wall()}] first sound, {now - self.answered_at:.2f} s after the answer")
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
        clip = self.record()
        if clip is None:
            return NO_ANSWER if self.no_answer else ""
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
    ap.add_argument("--end-call", default=None,
                    help="a command that ends the call in the call app (Mac: python wa_chrome.py hangup); run when "
                         "the agent's call ends and at once when the page's hang-up button is pressed")
    ap.add_argument("--answer-call", default=None,
                    help="a command that picks up the ringing call in the call app and exits 0 once the call is on "
                         "(Mac: python wa_chrome.py answer); run when the page's answer button is pressed")
    ap.add_argument("--call-state", default=None,
                    help="a command that prints ringing, call or idle for the call app (Mac: python wa_chrome.py "
                         "state): a ringing call is picked up after --answer-after s, and a call the caller ended "
                         "ends the agent's call")
    ap.add_argument("--answer-after", type=float, default=1.5,
                    help="with --call-state: seconds a call rings before the agent picks it up (0 = only the button)")
    ap.add_argument("--app-port", type=int, action="append", default=None,
                    help="port of the app (frontend/) on localhost that may press the call buttons; repeatable "
                         "(default: 5173 and 4173, the Vite dev server and preview)")
    ap.add_argument("--standby", action="store_true",
                    help="with the monitor: wait; the page shows an incoming call and a person starts the agent, "
                         "confirms fields and hangs up there. Call after call until Ctrl+C")
    ap.add_argument("--ask-language", action="store_true",
                    help="the agent first asks which language, in English, German and French one after the other. "
                         "Loads all three voices")
    ap.add_argument("--greet-delay", type=float, default=1.0,
                    help="audio: seconds from the answer to the first sentence (default 1.0)")
    ap.add_argument("--language-gap", type=float, default=0.4,
                    help="audio, --ask-language: seconds between the English, German and French part of the language "
                         "question; nothing is recorded then (0.4)")
    ap.add_argument("--silence-end", type=float, default=0.8,
                    help="audio: seconds of quiet after which the caller's turn is over (default 0.8)")
    ap.add_argument("--max-turn", type=float, default=12.0,
                    help="audio: longest caller turn in seconds (default 12)")
    ap.add_argument("--no-answer", type=float, default=None,
                    help="seconds without an answer after which the agent says one closing sentence and ends the "
                         "call (callback mode; the inbox entry is still written). Default 10 with audio, off with "
                         "--text; 0 = off (say 'repeat' instead)")
    ap.add_argument("--stt-model", choices=tuple(GPU_WHISPER), default="turbo",
                    help="audio: the Whisper model on the GPU (turbo = large-v3-turbo, falls back to small when it is "
                         "missing or does not load; on the CPU always small)")
    ap.add_argument("--stt-device", choices=("auto", "cpu", "cuda", "mps"), default="auto",
                    help="where Whisper runs: auto = the NVIDIA GPU if its libraries are installed, else the CPU; "
                         "mps = the Apple GPU of a Mac")
    ap.add_argument("--one-question", action=argparse.BooleanOptionalAction, default=True,
                    help="callback mode: after the language question ONE question asks for everything; 'repeat' "
                         "asks it again (default; Efe, 5 Dec). --no-one-question asks the engine's question per field")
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
    if args.no_answer is None:
        args.no_answer = 0.0 if args.text else 10.0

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
    # Whisper and Piper load once, before the first call
    raw_io = TextIO(no_answer=args.no_answer or None) if args.text else AudioIO(args, langs)
    if not args.text:
        from voice.collect import CALLBACK_BYE, CLOSING, NOT_GOT, ONE_HELLO, ONE_QUESTION, TO_PERSON
        print("preparing the fixed sentences ...")
        raw_io.prepare({lang: [ASK_LANGUAGE[lang]] for lang in langs})
        raw_io.prepare({lang: [TEXT[lang]["hello"], TEXT[lang]["repeat"], TEXT[lang]["bye"], TEXT[lang]["no_answer"],
                               TEXT[lang]["still_there"], CLOSING[lang], TO_PERSON[lang], ONE_HELLO[lang],
                               ONE_QUESTION[lang], NOT_GOT[lang], CALLBACK_BYE[lang]]
                        for lang in (langs or (args.lang,))})
    if args.standby:
        from voice.standby import Desk, mic_users
        desk = Desk(monitor, parse_fixes, log=log,
                    mic_users=mic_users if args.auto_answer and not args.text else None)
        desk.attach(raw_io)
    ending = threading.Lock()

    def end_call():
        """Ends the call in the call app too (--end-call); quiet when there is no call to end. One at a time: a
        hang-up pressed while the end of a call already runs the command does not run it again."""
        if not args.end_call or not ending.acquire(blocking=False):
            return
        import shlex
        import subprocess
        try:
            subprocess.run(shlex.split(args.end_call), timeout=10)
        except Exception as e:
            print(f"  [end-call command failed: {e}]")
        finally:
            ending.release()
    if desk:
        desk.on_hangup = lambda: threading.Thread(target=end_call, name="end-call", daemon=True).start()
        import shlex
        import subprocess
        if args.answer_call:
            def pick_up():
                try:
                    return subprocess.run(shlex.split(args.answer_call), timeout=15).returncode == 0
                except Exception as e:
                    print(f"  [answer-call command failed: {e}]")
                    return False
            desk.pick_up = pick_up
        if args.call_state:
            def call_state():
                out = subprocess.run(shlex.split(args.call_state), capture_output=True, text=True, timeout=5)
                return out.stdout.strip()
            threading.Thread(target=desk.watch_app, args=(call_state, args.answer_after), name="call-state",
                             daemon=True).start()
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
            raw_io.start_call(desk.answered_at if desk else None)
            tap.started(args.canton.upper(), args.brain, "text" if args.text else "audio")
            try:
                if args.ask_language:
                    lang, heard = raw_io.ask_language(io.say, args.lang,
                                                      closing="no_answer" if args.callback else "bye")
                    if lang is None and desk and desk.hang.is_set():  # hung up on the page: no callback entry
                        continue
                    if lang is None:  # nobody answered the language question: closed, nothing was collected
                        if args.callback:  # the closing promised a callback: the pharmacist sees the call
                            from voice.collect import no_answer_entry
                            entry = monitor.add_call(no_answer_entry(args.lang))
                            print(f"  [call inbox: entry {entry['id']}, no answer to the language question]")
                        if not desk:
                            break
                        continue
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
                    from voice.collect import CollectCall, OneQuestionCall, summary
                    kind = (OneQuestionCall if args.one_question else CollectCall) if args.callback else LLMCall
                    call = kind(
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
                if not (desk and desk.hang.is_set()):  # a hang-up already ended the call in the call app
                    end_call()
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
    code = main()
    if stdin_reader_alive():  # --text with --no-answer: the stdin reader thread would crash the interpreter's exit
        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(code or 0)
    sys.exit(code)
