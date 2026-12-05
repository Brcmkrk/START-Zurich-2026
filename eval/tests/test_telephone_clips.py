"""Tests for the telephone-quality clip copies (eval/voice/telephone_clips.py, issues #14, #43). Standard library only;
the audio is generated sine tones, no recordings. From the repo root:

    python -m unittest discover -s eval/tests -t .
"""
from __future__ import annotations

import math
import sys
import tempfile
import unittest
import wave
from pathlib import Path

VOICE_DIR = Path(__file__).resolve().parents[1] / "voice"
if str(VOICE_DIR) not in sys.path:
    sys.path.insert(0, str(VOICE_DIR))

import telephone_clips as tc  # noqa: E402


def tones(rate: int, seconds: float, parts) -> list:
    """Sum of sines: parts = [(Hz, amplitude in int16 units)]."""
    n = int(rate * seconds)
    return [round(sum(a * math.sin(2 * math.pi * f * i / rate) for f, a in parts)) for i in range(n)]


def amplitude(samples, rate: int, freq: float) -> float:
    """Amplitude of one frequency (single-bin DFT) over the middle half of the signal, away from the filter's edges."""
    n = len(samples)
    seg = samples[n // 4: n // 4 + n // 2]
    re = sum(v * math.cos(2 * math.pi * freq * i / rate) for i, v in enumerate(seg))
    im = sum(v * math.sin(2 * math.pi * freq * i / rate) for i, v in enumerate(seg))
    return 2 * math.hypot(re, im) / len(seg)


def db(ratio: float) -> float:
    return 20 * math.log10(max(ratio, 1e-12))


class BandLimitTest(unittest.TestCase):
    """16 kHz input with tones inside and outside the telephone band; 1 s, so every tone sits on a DFT bin."""

    @classmethod
    def setUpClass(cls):
        cls.amp = 8000
        cls.parts = [(100, cls.amp), (1000, cls.amp), (3000, cls.amp), (3800, cls.amp), (5000, cls.amp),
                     (7000, cls.amp)]
        cls.clean = tc.telephone(tones(16000, 1.0, cls.parts), 16000, mulaw=False)

    def test_output_is_8_khz_with_half_the_samples(self):
        self.assertEqual(tc.TELEPHONE_RATE, 8000)
        self.assertEqual(len(self.clean), 8000)

    def test_speech_band_passes(self):
        for f in (1000, 3000):
            self.assertLess(abs(db(amplitude(self.clean, 8000, f) / self.amp)), 0.5, f"{f} Hz should pass")

    def test_energy_above_3400_hz_is_removed(self):
        self.assertLess(db(amplitude(self.clean, 8000, 3800) / self.amp), -50, "3800 Hz should be cut")

    def test_nothing_above_4_khz_folds_back(self):
        # without the anti-alias filter, 5000 Hz would land on 3000 Hz and 7000 Hz on 1000 Hz at 8 kHz
        only_high = tc.telephone(tones(16000, 1.0, [(5000, self.amp), (7000, self.amp)]), 16000, mulaw=False)
        for f in (3000, 1000):
            self.assertLess(db(amplitude(only_high, 8000, f) / self.amp), -50, f"alias at {f} Hz")

    def test_energy_below_300_hz_is_removed(self):
        self.assertLess(db(amplitude(self.clean, 8000, 100) / self.amp), -35, "100 Hz should be cut")
        hum = tc.telephone(tones(16000, 1.0, [(50, self.amp)]), 16000, mulaw=False)
        self.assertLess(db(amplitude(hum, 8000, 50) / self.amp), -60, "50 Hz should be cut")

    def test_other_input_rates(self):
        for rate in (22050, 48000):
            out = tc.telephone(tones(rate, 1.0, [(1000, self.amp), (3800, self.amp)]), rate, mulaw=False)
            self.assertEqual(len(out), 8000, rate)
            self.assertLess(abs(db(amplitude(out, 8000, 1000) / self.amp)), 0.5, rate)
            self.assertLess(db(amplitude(out, 8000, 3800) / self.amp), -50, rate)


class MulawTest(unittest.TestCase):
    def test_known_g711_codes(self):
        self.assertEqual(tc.mulaw_encode(0), 0xFF)
        self.assertEqual(tc.mulaw_encode(32767), 0x80)
        self.assertEqual(tc.mulaw_encode(-32768), 0x00)
        self.assertEqual(tc.mulaw_decode(0xFF), 0)
        self.assertEqual(tc.mulaw_decode(0x80), 32124)
        self.assertEqual(tc.mulaw_decode(0x00), -32124)

    def test_roundtrip_keeps_sign_and_relative_error_small(self):
        for s in (-30000, -1000, -100, 100, 1000, 30000):
            back = tc.mulaw_decode(tc.mulaw_encode(s))
            self.assertEqual(back > 0, s > 0)
            self.assertLess(abs(back - s) / abs(s), 0.07, s)

    def test_codec_keeps_the_tone(self):
        coded = tc.telephone(tones(16000, 1.0, [(1000, 8000)]), 16000, mulaw=True)
        self.assertLess(abs(db(amplitude(coded, 8000, 1000) / 8000)), 0.5)


class FilesTest(unittest.TestCase):
    def test_names(self):
        self.assertEqual(tc.telephone_name("p01_de_tts.wav"), "p01_de_tts-tel.wav")
        self.assertEqual(tc.telephone_name("p03_fr.wav"), "p03_fr_tel.wav")
        self.assertEqual(tc.telephone_name("p05_gsw_s1.wav"), "p05_gsw_s1-tel.wav")

    def test_folder_conversion_writes_8_khz_mono_16_bit(self):
        with tempfile.TemporaryDirectory() as src, tempfile.TemporaryDirectory() as dst:
            path = Path(src) / "p01_de_tts.wav"
            tc.write_wav(path, tones(16000, 0.25, [(1000, 8000)]), 16000)
            written = tc.convert_folder(Path(src), Path(dst), log=lambda _msg: None)
            self.assertEqual([p.name for p in written], ["p01_de_tts-tel.wav"])
            with wave.open(str(written[0]), "rb") as w:
                self.assertEqual((w.getframerate(), w.getnchannels(), w.getsampwidth()), (8000, 1, 2))
                self.assertEqual(w.getnframes(), 2000)

    def test_output_inside_the_repository_is_refused(self):
        with tempfile.TemporaryDirectory() as src:
            tc.write_wav(Path(src) / "p01_de_tts.wav", [0] * 160, 16000)
            with self.assertRaises(tc.ClipError):
                tc.convert_folder(Path(src), tc.REPO_DIR / "eval" / "voice" / "tel", log=lambda _msg: None)
        self.assertFalse((tc.REPO_DIR / "eval" / "voice" / "tel").exists())


if __name__ == "__main__":
    unittest.main()
