"""Audio for the phone loop: capture (WASAPI loopback or mic) with an energy VAD, faster-whisper STT, Piper TTS.

Nothing here opens a network connection: Whisper loads from a local folder with HF_HUB_OFFLINE=1, Piper runs as a
separate local process (it is GPL-3.0: never imported) and writes raw PCM to our stdin pipe. Caller audio stays in
memory; nothing is written to disk.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"

import numpy as np  # noqa: E402
import soundcard as sc  # noqa: E402

RATE = 16000
BLOCK = RATE // 10  # 0.1 s
MODELS = Path(os.environ.get("VOICE_MODELS_DIR", Path.home() / "voice-models"))
VOICES = {"de": "de_DE-thorsten-medium", "fr": "fr_FR-siwis-medium"}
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
    """Piper TTS as a child process: text on stdin, 16-bit mono PCM on stdout."""

    def __init__(self, lang: str, voice_dir: Path = MODELS / "voices"):
        name = VOICES.get(lang)
        if name is None:
            raise SystemExit(f"no Piper voice chosen for '{lang}' (licence-checked voices: de, fr)")
        self.model = Path(voice_dir) / f"{name}.onnx"
        if not self.model.exists():
            raise SystemExit(f"Piper voice missing: {self.model} (see voice/README.md)")
        cfg = json.loads(Path(f"{self.model}.json").read_text(encoding="utf-8"))
        self.rate = int(cfg["audio"]["sample_rate"])
        self.cmd = [sys.executable, "-m", "piper", "-m", str(self.model), "--output-raw"]

    def __call__(self, text: str):
        env = {**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"}
        p = subprocess.run(self.cmd, input=text.encode("utf-8"), capture_output=True, env=env, timeout=60)
        if p.returncode != 0 or not p.stdout:
            raise RuntimeError(f"piper failed: {p.stderr.decode('utf-8', 'replace')[-300:]}")
        return np.frombuffer(p.stdout, dtype="<i2").astype(np.float32) / 32768.0


def play(speaker, audio, rate: int):
    speaker.play(audio, samplerate=rate, channels=1)
    time.sleep(0.3)  # let the device drain before we listen again (STT stays muted while we speak)
