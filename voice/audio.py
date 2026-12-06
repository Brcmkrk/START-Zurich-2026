"""Audio for the phone loop: capture (WASAPI loopback or mic) with an energy VAD, faster-whisper STT, Piper TTS.

Nothing here talks to another host: Whisper loads from a local folder with HF_HUB_OFFLINE=1, Piper runs as a
separate local process (it is GPL-3.0: never imported) bound to 127.0.0.1. Caller audio stays in
memory; nothing is written to disk.
"""
from __future__ import annotations

import atexit
import io
import json
import os
import subprocess
import sys
import time
import urllib.request
import wave
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["NO_PROXY"] = "127.0.0.1,localhost"  # local calls never go through a proxy

import numpy as np  # noqa: E402
import soundcard as sc  # noqa: E402

RATE = 16000
BLOCK = RATE // 10  # 0.1 s
MODELS = Path(os.environ.get("VOICE_MODELS_DIR", Path.home() / "voice-models"))
VOICES = {"de": "de_DE-thorsten-medium", "fr": "fr_FR-siwis-medium", "en": "en_US-ljspeech-medium"}
PROMPT = {  # spelling hints for Whisper, not facts
    "de": "Grippeimpfung, Gürtelrose, Zeckenimpfung, RSV-Impfung, Impfausweis, Immunschwäche, Methotrexat, Jahre alt.",
    "fr": "Vaccin contre la grippe, le zona, vaccin contre le VRS, RSV, carnet de vaccination, immunodéficience, méthotrexate, ans.",
    "en": "Flu shot, shingles, RSV vaccine, vaccination record, immunodeficiency, methotrexate, years old.",
}


def find_input(spec: str):
    """'loopback' = what the default speaker plays (the caller on a Phone Link call), 'mic' = default microphone,
    anything else = a device whose name contains it (loopback devices included)."""
    if spec == "loopback":
        return sc.get_microphone(sc.default_speaker().name, include_loopback=True)
    if spec == "mic":
        return sc.default_microphone()
    return sc.get_microphone(spec, include_loopback=True)


def find_output(spec: str | None):
    return sc.default_speaker() if not spec else sc.get_speaker(spec)


# The recorder's buffer size: on macOS CoreAudio limits it to the device's range (15-512 frames on BlackHole 2ch),
# so there the default is kept; record(numframes=...) still returns whole blocks either way.
def buffer_frames(n: int):
    return None if sys.platform == "darwin" else n


MIN_LEVEL = 0.006   # RMS below this is never speech (the ring watch in standby.py uses the same level)
DRAIN = 0.3         # s after play() returns before we listen again


class NoiseFloor:
    """The line's noise level between turns: the 20th percentile of the RMS of the last `keep` 0.1 s blocks heard
    while nobody spoke. Kept from turn to turn (one per call input), so a turn needs no quiet calibration at its start
    and a caller who talks at once is heard."""

    def __init__(self, keep: int = 30, pct: float = 20.0):
        self.levels, self.keep, self.pct = [], keep, pct

    def add(self, level: float):
        self.levels = (self.levels + [level])[-self.keep:]

    def reset(self, levels):
        self.levels = list(levels)[-self.keep:]

    def level(self) -> float:
        return float(np.percentile(self.levels, self.pct)) if self.levels else 0.0


def rms(block) -> float:
    return float(np.sqrt(np.mean(np.square(block, dtype=np.float64))))


def steady(levels, ratio=2.0) -> bool:
    """Blocks of the same loudness: line or comfort noise. Speech goes up and down by far more than 2x in 0.7 s."""
    return min(levels) > 0 and max(levels) < ratio * min(levels)


FREQS = np.fft.rfftfreq(BLOCK, 1 / RATE)


def centroid(block) -> float:
    """Spectral centroid of one block in Hz: where its sound energy sits. Moves with every vowel and consonant of a
    voice, stays put for line noise and hum."""
    spec = np.abs(np.fft.rfft(np.asarray(block, dtype=np.float64), n=BLOCK))
    total = spec.sum()
    return float((spec * FREQS).sum() / total) if total > 0 else 0.0


def noise_like(levels, cents) -> bool:
    """Steady loudness and a steady spectrum: line noise, comfort noise or hum, not a voice. The spectrum check keeps a
    voice that an AGC or noise suppressor holds at one level (steady in loudness alone) from counting as noise."""
    return steady(levels) and float(np.std(cents)) < 0.1 * float(np.mean(cents))


def record_turn(device, wait=20.0, silence=0.8, longest=12.0, floor=None, log=print, clock=time.monotonic,
                hold=1.5, stop=None):
    """One caller turn: wait up to `wait` s for speech, stop after `silence` s of quiet. Returns float32 audio, or None
    when nobody spoke within `wait` s, or as soon as stop() is true (the call was hung up).

    Speech starts on a block louder than max(MIN_LEVEL, 3 x the noise floor). The turn ends when
    - the last `silence` s are quiet: each block below max(that start level, 0.15 x the speech level of this turn
      (75th percentile)). The fading end of a word (about 0.2-0.3 x) is not quiet yet, so a breath pause of 0.5-0.6 s
      inside a sentence does not end the turn; or
    - the last `hold` s are steady (line noise) and below 0.6 x the speech level, so line noise that got louder after
      the turn started does not hold the turn open until `longest`. `hold` is longer than a held 'aehm', which is
      steady too.
    Sound that stays steady in level and spectrum for 1.5 s from its start is line noise, not a caller: the floor
    moves up to it (logged) and we keep waiting."""
    floor = NoiseFloor() if floor is None else floor
    n_quiet = max(1, round(silence / 0.1))
    n_hold = max(n_quiet, round(hold / 0.1))
    with device.recorder(samplerate=RATE, channels=1, blocksize=buffer_frames(BLOCK)) as rec:
        pre, out, t0 = [], [], clock()
        while True:
            block = rec.record(numframes=BLOCK)[:, 0]
            if stop is not None and stop():
                return None
            level = rms(block)
            start = max(MIN_LEVEL, 3 * floor.level())
            if not out:
                pre = (pre + [(block, level)])[-3:]  # keep 0.3 s before the first loud block
                if level > start:
                    out, loud, cents = pre[:], [], []
                elif clock() - t0 > wait:
                    return None
                else:
                    floor.add(level)
                    continue
            else:
                out.append((block, level))
            if level > start:
                loud.append(level)
                cents.append(centroid(block))
            if len(loud) >= 15 and len(loud) == len(out) - (len(pre) - 1) and noise_like(loud, cents):
                log(f"[line noise: 1.5 s of steady sound at RMS {np.median(loud):.4f}; the noise floor moves up]")
                floor.reset(loud)
                out, pre = [], []
                if clock() - t0 > wait:
                    return None
                continue
            speech = float(np.percentile(loud, 75))  # the level of this caller's voice on this line
            tail = [lv for _, lv in out[-n_quiet:]]
            held = [lv for _, lv in out[-n_hold:]]
            quiet = ((len(tail) >= n_quiet and all(lv <= max(start, 0.15 * speech) for lv in tail))
                     or (len(held) >= n_hold and steady(held) and max(held) < 0.6 * speech))
            if quiet or len(out) * 0.1 >= longest - 1e-9:
                return np.concatenate([b for b, _ in out]).astype(np.float32)


class Whisper:
    def __init__(self, lang: str, model_dir: Path = MODELS / "faster-whisper-small"):
        from faster_whisper import WhisperModel
        if not (Path(model_dir) / "model.bin").exists():
            raise SystemExit(f"Whisper model missing: {model_dir} (see voice/README.md)")
        self.lang = lang
        self.model = WhisperModel(str(model_dir), device="cpu", compute_type="int8")

    def __call__(self, audio) -> str:
        segments, _ = self.model.transcribe(audio, language=self.lang, beam_size=1, initial_prompt=PROMPT[self.lang],
                                            condition_on_previous_text=False)
        return " ".join(s.text.strip() for s in segments).strip()


class Piper:
    """Piper TTS as its own local process (GPL-3.0, never imported): `python -m piper.http_server` on 127.0.0.1,
    started once so the voice loads once; each reply is one POST /synthesize answered with a WAV."""

    def __init__(self, lang: str, voice_dir: Path = MODELS / "voices", port: int = 5055):
        name = VOICES.get(lang)
        if name is None:
            raise SystemExit(f"no Piper voice chosen for '{lang}' (licence-checked voices: de, fr)")
        model = Path(voice_dir) / f"{name}.onnx"
        if not model.exists():
            raise SystemExit(f"Piper voice missing: {model} (see voice/README.md)")
        self.url = f"http://127.0.0.1:{port}"
        env = {**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"}
        self.proc = subprocess.Popen([sys.executable, "-m", "piper.http_server", "-m", str(model), "--host",
                                      "127.0.0.1", "--port", str(port), "--data-dir", str(voice_dir)],
                                     env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        atexit.register(self.proc.terminate)
        for _ in range(120):  # wait up to 30 s for the voice to load
            if self.proc.poll() is not None:
                raise SystemExit("piper did not start: " + self.proc.stderr.read().decode("utf-8", "replace")[-400:])
            try:
                urllib.request.urlopen(self.url + "/health", timeout=1).read()
                break
            except OSError:
                time.sleep(0.25)
        else:
            raise SystemExit(f"piper did not answer on {self.url}")
        self("ok")  # the first synthesis is slow (about 10 s here): pay it before the call, not on the first reply

    def __call__(self, text: str):
        req = urllib.request.Request(self.url + "/synthesize", data=json.dumps({"text": text}).encode("utf-8"),
                                     headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=60) as r, wave.open(io.BytesIO(r.read())) as w:
            self.rate = w.getframerate()
            return np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768.0


def play(speaker, audio, rate: int):
    speaker.play(audio, samplerate=rate, channels=1)
    time.sleep(DRAIN)  # let the device drain before we listen again (STT stays muted while we speak)
