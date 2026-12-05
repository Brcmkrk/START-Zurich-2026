#!/usr/bin/env python3
"""Synthetic DE/FR clips for the voice eval (issues #14, #43) with Piper voices, for laptops without a German or French
Windows System.Speech voice (make_synthetic_clips.ps1 then skips both languages).

    python eval/voice/make_piper_clips.py --out C:/voice-clips/piper16 \
        --voice de=C:/voice-models/piper/de_DE-thorsten-medium.onnx \
        --voice fr=C:/voice-models/piper/fr_FR-siwis-medium.onnx

Writes <clip>_<group>_piper.wav (16 kHz, 16-bit, mono, like make_synthetic_clips.ps1) for every de and fr line of
eval/voice/utterances.json into --out, which must be outside the repository. Piper's 22.05 kHz output is resampled
with the windowed-sinc filter of telephone_clips.py (flat to 7600 Hz). Swiss German has no synthetic voice: a speaker
records it. Offline once the voices are downloaded (python -m piper_tts.download_voices --download-dir DIR NAME).

Needs piper-tts (pip install piper-tts, GPL-3.0) in a virtual environment outside the repository; the voice files stay
outside it too. Voices recommended in docs/VOICE_LOCAL.md: de_DE-thorsten-medium (CC0), fr_FR-siwis-medium
(CC BY 4.0: credit SIWIS and Hi-Fi TTS). A synthetic voice is cleaner than a caller: say so next to every number.
"""
from __future__ import annotations

import argparse
import json
import sys
import warnings
from pathlib import Path

import telephone_clips as tc

UTTERANCES = Path(__file__).resolve().parent / "utterances.json"
RATE = 16000
SPEAKER = "piper"


def load_voice(path: Path):
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", DeprecationWarning)
            try:
                from piper_tts import PiperVoice
            except ImportError:
                from piper import PiperVoice
    except ImportError:
        raise tc.ClipError("piper-tts is not installed: pip install piper-tts in a virtual environment outside the "
                           "repository, and run this script with that environment's Python") from None
    if not Path(path).is_file():
        raise tc.ClipError(f"voice file not found: {path}")
    return PiperVoice.load(str(path))


def synthesize(voice, text: str) -> tuple:
    """(16-bit mono samples, rate) for one line; Piper's sentence chunks back to back, as its own WAV writer does."""
    samples, rate = [], None
    for chunk in voice.synthesize(text):
        if chunk.sample_width != 2 or chunk.sample_channels != 1:
            raise tc.ClipError("Piper returned audio that is not 16-bit mono")
        rate = chunk.sample_rate
        samples.extend(int(v) for v in chunk.audio_int16_array)
    if rate is None:
        raise tc.ClipError(f"Piper returned no audio for {text[:40]!r}")
    return samples, rate


def make_clips(voices: dict, out_dir: Path, utterances: Path = UTTERANCES, log=print) -> list:
    if tc._inside(out_dir, tc.REPO_DIR):
        raise tc.ClipError(f"output folder {Path(out_dir).resolve()} is inside the repository; clips stay outside it "
                           "(this repository becomes public)")
    data = json.loads(Path(utterances).read_text(encoding="utf-8"))
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    loaded = {g: load_voice(p) for g, p in voices.items()}
    written = []
    for p in data["personas"]:
        for group, voice in loaded.items():
            text = p["utterances"][group].get("text")
            if not text:
                continue
            samples, rate = synthesize(voice, text)
            if rate != RATE:
                samples = tc.to_int16(tc.bandlimit_resample(samples, rate, RATE, None, 7600.0))
            target = out_dir / f"{p['clip']}_{group}_{SPEAKER}.wav"
            tc.write_wav(target, samples, RATE)
            written.append(target)
            log(f"wrote {target.name} ({len(samples) / RATE:.2f} s)")
    return written


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Synthetic DE/FR voice-eval clips with Piper voices (16 kHz mono).")
    ap.add_argument("--out", type=Path, required=True, help="folder for the clips, outside the repository")
    ap.add_argument("--voice", action="append", required=True, metavar="GROUP=MODEL.onnx",
                    help="a Piper voice per group, de=... and/or fr=... (repeat)")
    ap.add_argument("--utterances", type=Path, default=UTTERANCES, help="utterances file (default eval/voice/...)")
    args = ap.parse_args(argv)
    voices = {}
    for spec in args.voice:
        group, _, path = spec.partition("=")
        if group not in ("de", "fr") or not path:
            print(f"error: --voice {spec!r}: use de=PATH or fr=PATH (Swiss German has no synthetic voice)",
                  file=sys.stderr)
            return 2
        voices[group] = Path(path)
    try:
        written = make_clips(voices, args.out, args.utterances)
    except tc.ClipError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    print(f"{len(written)} clips written to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
