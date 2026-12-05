#!/usr/bin/env python3
"""Telephone-quality copies of the voice-eval clips (issues #14, #43).

The phone demo routes a real call (Phone Link over Bluetooth hands-free, or a G.711 line) into the local voice loop.
That audio is narrowband: 8 kHz sampling, speech band about 300-3400 Hz, and on G.711 lines mu-law coded. This script
makes such a copy of every clip, so voice_score.py can run the same personas at 16 kHz and at telephone quality.

    python eval/voice/telephone_clips.py IN_DIR OUT_DIR             # every *.wav in IN_DIR -> OUT_DIR
    python eval/voice/telephone_clips.py IN_DIR OUT_DIR --no-mulaw  # band limit + 8 kHz only, no G.711 codec

Each output is 8000 Hz, mono, 16-bit PCM WAV:
1. band-pass 300-3400 Hz: a windowed-sinc FIR (Blackman window) designed at the input rate and evaluated only at
   the 8 kHz output instants, so filtering and resampling are one step and nothing above 4 kHz folds back.
   Measured on 16 kHz sine tones (eval/tests/test_telephone_clips.py): within 0.1 dB from 300 to 3400 Hz, -6 dB at
   200 and 3500 Hz, -39 dB at 100 and 3600 Hz, -65 dB at 50 Hz, -75 dB or less from 3700 Hz up;
2. G.711 mu-law encode and decode (8 bits per sample), unless --no-mulaw.

Names: <clip>_<group>_<speaker>.wav becomes <clip>_<group>_<speaker>-tel.wav, and <clip>_<group>.wav becomes
<clip>_<group>_tel.wav, so the telephone clips carry their own speaker label in voice_score.py's results.
OUT_DIR must be outside the repository: audio never goes into git.

Not modelled: packet loss, echo, automatic gain control, background noise, Bluetooth codec artefacts. A real call is
harder than this copy. Standard library only (no audioop, which Python 3.13 removed).
"""
from __future__ import annotations

import argparse
import math
import operator
import re
import sys
import wave
from array import array
from pathlib import Path

REPO_DIR = Path(__file__).resolve().parents[2]
TELEPHONE_RATE = 8000
BAND_HZ = (300.0, 3400.0)  # pass band of a narrowband telephone channel (ITU-T G.712)
TRANSITION_HZ = 200.0  # stop band begins this far outside the pass band
CLIP_RE = re.compile(r"^(p\d{2}_(?:de|fr|gsw))(?:_([a-z0-9-]{1,32}))?\.wav$", re.IGNORECASE)


class ClipError(Exception):
    """A clip or folder that cannot be converted; the message says why."""


# ---------- band-limited resampling (windowed sinc) ----------

def _sinc(x: float) -> float:
    return 1.0 if x == 0 else math.sin(math.pi * x) / (math.pi * x)


def _blackman(tau: float, half: int) -> float:
    if abs(tau) >= half:
        return 0.0
    a = math.pi * tau / half
    return 0.42 + 0.5 * math.cos(a) + 0.08 * math.cos(2 * a)


def _lowpass_taps(cutoff: float, offsets: list, half: int) -> list:
    """Low-pass kernel at the given offsets (in input samples), normalised to unity gain at 0 Hz."""
    taps = [2 * cutoff * _sinc(2 * cutoff * t) * _blackman(t, half) for t in offsets]
    total = sum(taps)
    return [v / total for v in taps]


def _kernel(phase: float, half: int, low: float | None, high: float) -> list:
    """Taps for an output instant that falls `phase` (0 <= phase < 1) input samples after an input sample."""
    offsets = [j - phase for j in range(-half + 1, half + 1)]
    taps = _lowpass_taps(high, offsets, half)
    if low is not None:  # band-pass = low-pass(high edge) - low-pass(low edge)
        taps = [a - b for a, b in zip(taps, _lowpass_taps(low, offsets, half))]
    return taps


def bandlimit_resample(samples, rate_in: int, rate_out: int, low_hz: float | None, high_hz: float,
                       transition_hz: float = TRANSITION_HZ) -> list:
    """Band-limit to [low_hz, high_hz] and resample from rate_in to rate_out in one windowed-sinc FIR pass.

    The -6 dB points sit transition_hz/2 outside the band, so the band itself is flat and the stop band starts
    transition_hz outside it. high_hz + transition_hz/2 must stay below rate_out/2 (no aliasing). Returns floats.
    """
    if rate_in <= 0 or rate_out <= 0:
        raise ClipError("sample rates must be positive")
    hi_edge = high_hz + transition_hz / 2
    if hi_edge + transition_hz / 2 > min(rate_in, rate_out) / 2:
        raise ClipError(f"band edge {high_hz:g} Hz is too close to the Nyquist frequency of "
                        f"{min(rate_in, rate_out)} Hz")
    lo_edge = None if low_hz is None else max(low_hz - transition_hz / 2, 1.0)
    # Blackman window: transition width ~ 4 / length (as a fraction of the sample rate)
    half = max(8, math.ceil(2 * rate_in / transition_hz))
    hi_n, lo_n = hi_edge / rate_in, None if lo_edge is None else lo_edge / rate_in
    g = math.gcd(rate_in, rate_out)
    p, q = rate_in // g, rate_out // g  # output sample n sits at input position n * p / q
    n_out = len(samples) * rate_out // rate_in
    padded = [0.0] * half + [float(s) for s in samples] + [0.0] * (half + 1)
    kernels: dict = {}
    out = []
    mul = operator.mul
    for n in range(n_out):
        i, r = divmod(n * p, q)
        taps = kernels.get(r)
        if taps is None:
            taps = kernels[r] = _kernel(r / q, half, lo_n, hi_n)
        start = i + 1  # padded index of input sample i - half + 1
        out.append(sum(map(mul, padded[start:start + 2 * half], taps)))
    return out


# ---------- G.711 mu-law ----------

_BIAS, _CLIP = 0x84, 32635


def mulaw_encode(sample: int) -> int:
    """16-bit linear sample -> 8-bit G.711 mu-law code."""
    sign = 0x80 if sample < 0 else 0
    mag = min(-sample if sample < 0 else sample, _CLIP) + _BIAS
    exponent = min(7, max(0, mag.bit_length() - 8))
    mantissa = (mag >> (exponent + 3)) & 0x0F
    return ~(sign | (exponent << 4) | mantissa) & 0xFF


def mulaw_decode(code: int) -> int:
    """8-bit G.711 mu-law code -> 16-bit linear sample."""
    code = ~code & 0xFF
    exponent, mantissa = (code >> 4) & 0x07, code & 0x0F
    mag = (((mantissa << 3) + _BIAS) << exponent) - _BIAS
    return -mag if code & 0x80 else mag


_MULAW_ROUNDTRIP = [mulaw_decode(mulaw_encode(s)) for s in range(-32768, 32768)]


def mulaw_roundtrip(samples) -> list:
    """What a G.711 mu-law link delivers: encode to 8 bits, decode back to 16-bit linear."""
    table = _MULAW_ROUNDTRIP
    return [table[s + 32768] for s in samples]


# ---------- WAV files ----------

def to_int16(values) -> list:
    return [max(-32768, min(32767, int(round(v)))) for v in values]


def read_wav(path: Path) -> tuple:
    """(mono int samples, rate) from a 16-bit PCM WAV; channels are averaged."""
    try:
        with wave.open(str(path), "rb") as w:
            channels, width, rate, frames = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
            raw = w.readframes(frames)
    except (wave.Error, EOFError, OSError) as e:
        raise ClipError(f"{path.name}: cannot read as PCM WAV ({e})") from None
    if width != 2:
        raise ClipError(f"{path.name}: {8 * width}-bit samples; only 16-bit PCM is supported")
    data = array("h")
    data.frombytes(raw[:len(raw) - len(raw) % 2])
    if sys.byteorder == "big":
        data.byteswap()
    if channels > 1:
        data = [sum(data[i:i + channels]) // channels for i in range(0, len(data) - channels + 1, channels)]
    return list(data), rate


def write_wav(path: Path, samples, rate: int) -> None:
    data = array("h", samples)
    if sys.byteorder == "big":
        data.byteswap()
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(data.tobytes())


def telephone(samples, rate: int, mulaw: bool = True) -> list:
    """16-bit mono samples at `rate` -> 16-bit samples at 8 kHz as a narrowband call delivers them."""
    out = to_int16(bandlimit_resample(samples, rate, TELEPHONE_RATE, BAND_HZ[0], BAND_HZ[1]))
    return mulaw_roundtrip(out) if mulaw else out


def telephone_name(name: str, suffix: str = "tel") -> str:
    """p01_de_tts.wav -> p01_de_tts-tel.wav; p03_fr.wav -> p03_fr_tel.wav. Other names keep their stem + _tel."""
    m = CLIP_RE.match(name)
    if m:
        base, speaker = m.group(1), m.group(2)
        return f"{base}_{speaker}-{suffix}.wav" if speaker else f"{base}_{suffix}.wav"
    return f"{Path(name).stem}_{suffix}.wav"


def _inside(path: Path, root: Path) -> bool:
    try:
        path.resolve().relative_to(root.resolve())
        return True
    except ValueError:
        return False


def convert_folder(in_dir: Path, out_dir: Path, mulaw: bool = True, log=print) -> list:
    """Telephone copy of every *.wav in in_dir into out_dir (outside the repository). Returns the files written."""
    in_dir, out_dir = Path(in_dir), Path(out_dir)
    if not in_dir.is_dir():
        raise ClipError(f"input folder not found: {in_dir}")
    if _inside(out_dir, REPO_DIR):
        raise ClipError(f"output folder {out_dir.resolve()} is inside the repository; audio stays outside it "
                        "(this repository becomes public)")
    if in_dir.resolve() == out_dir.resolve():
        raise ClipError("write the telephone copies to another folder than the input clips")
    clips = sorted((p for p in in_dir.iterdir() if p.is_file() and p.suffix.lower() == ".wav"),
                   key=lambda p: p.name.lower())
    if not clips:
        raise ClipError(f"no .wav files in {in_dir}")
    out_dir.mkdir(parents=True, exist_ok=True)
    written = []
    for clip in clips:
        samples, rate = read_wav(clip)
        target = out_dir / telephone_name(clip.name)
        write_wav(target, telephone(samples, rate, mulaw), TELEPHONE_RATE)
        written.append(target)
        log(f"{clip.name} ({rate} Hz) -> {target.name} (8000 Hz{', mu-law' if mulaw else ''})")
    return written


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Telephone-quality (8 kHz, 300-3400 Hz, G.711 mu-law) clip copies.")
    ap.add_argument("in_dir", type=Path, help="folder with <clip>_<group>[_<speaker>].wav clips")
    ap.add_argument("out_dir", type=Path, help="folder for the telephone copies, outside the repository")
    ap.add_argument("--no-mulaw", action="store_true", help="skip the G.711 mu-law encode/decode step")
    args = ap.parse_args(argv)
    try:
        written = convert_folder(args.in_dir, args.out_dir, mulaw=not args.no_mulaw)
    except ClipError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    print(f"{len(written)} telephone clips written to {args.out_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
