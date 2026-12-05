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
    "de": "Grippeimpfung, Gürtelrose, Zeckenimpfung, Impfausweis, Immunschwäche, Methotrexat, Jahre alt.",
    "fr": "Vaccin contre la grippe, le zona, carnet de vaccination, immunodéficience, méthotrexate, ans.",
    "en": "Flu shot, shingles, vaccination record, immunodeficiency, methotrexate, years old.",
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


def record_turn(device, wait=20.0, silence=0.8, longest=25.0, log=print):
    """One caller turn: wait for speech, stop after `silence` s of quiet. Returns float32 audio or None (nothing)."""
    with device.recorder(samplerate=RATE, channels=1, blocksize=BLOCK) as rec:
        noise = float(np.sqrt(np.mean(rec.record(numframes=RATE // 4) ** 2)))
        thr = max(0.006, 3 * noise)
        pre, out, quiet, t0 = [], [], 0.0, time.monotonic()
        while True:
            block = rec.record(numframes=BLOCK)[:, 0]
            loud = float(np.sqrt(np.mean(block ** 2))) > thr
            if not out:
                pre = (pre + [block])[-3:]  # keep 0.3 s before the first loud block
                if loud:
                    out, quiet = pre[:], 0.0
                elif time.monotonic() - t0 > wait:
                    return None
                continue
            out.append(block)
            quiet = 0.0 if loud else quiet + 0.1
            if quiet >= silence or len(out) * 0.1 >= longest:
                return np.concatenate(out).astype(np.float32)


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
    time.sleep(0.3)  # let the device drain before we listen again (STT stays muted while we speak)
