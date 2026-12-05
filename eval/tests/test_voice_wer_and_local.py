"""Tests for the word error rate, the in-process faster-whisper adapter (--stt local) and voice_compare.py (issues #14,
#43). Standard library only: faster-whisper is replaced by a fake module, the backend by the fake of
test_voice_score.py, and the audio is generated silence. From the repo root:

    python -m unittest discover -s eval/tests -t .
"""
from __future__ import annotations

import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

TESTS_DIR = Path(__file__).resolve().parent
EVAL_DIR = TESTS_DIR.parent
for p in (str(EVAL_DIR), str(TESTS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import test_voice_score as tvs  # noqa: E402  (helpers only; its test classes are collected from their own module)
import voice_compare as vc  # noqa: E402
import voice_score as vs  # noqa: E402

P01_DE = tvs.PERSONAS["p01"]["utterances"]["de"]["text"]
P01_FR = tvs.PERSONAS["p01"]["utterances"]["fr"]["text"]


class WerTest(unittest.TestCase):
    def test_words_are_normalised_the_same_way_on_both_sides(self):
        self.assertEqual(vs.wer_words("Bonjour, j'ai 67 ans ; Gürtelrose-Impfung ? 000.0000.00"),
                         ["bonjour", "j", "ai", "67", "ans", "gürtelrose", "impfung", "000", "0000", "00"])

    def test_substitution_deletion_insertion(self):
        self.assertEqual(vs.word_errors("a b c d".split(), "a x c d e".split()),
                         {"ref_words": 4, "errors": 2, "substitutions": 1, "deletions": 0, "insertions": 1})
        self.assertEqual(vs.word_errors("a b c".split(), [])["deletions"], 3)
        self.assertEqual(vs.word_errors([], ["a"])["insertions"], 1)
        self.assertEqual(vs.word_errors("a b".split(), "a b".split())["errors"], 0)

    def test_spoken_number_split_in_two_counts_as_errors(self):
        # "55" heard as "5 und 50": one substitution and two insertions; the field reader then misses the age
        w = vs.word_errors(vs.wer_words("ich bin 55 Jahre"), vs.wer_words("ich bin 5 und 50 Jahre"))
        self.assertEqual((w["errors"], w["ref_words"]), (3, 4))


class FakeWhisper:
    """Stands in for the faster_whisper module: WhisperModel.transcribe returns `texts[language]` as one segment."""

    def __init__(self, texts):
        self.texts, self.calls, self.loaded = texts, [], []
        fake = self

        class WhisperModel:
            def __init__(self, name, device, compute_type, cpu_threads):
                fake.loaded.append((name, device, compute_type, cpu_threads))

            def transcribe(self, audio, language, beam_size):
                fake.calls.append({"language": language, "beam_size": beam_size, "riff": audio.read(4) == b"RIFF"})
                return iter([types.SimpleNamespace(text=" " + fake.texts[language])]), None

        self.module = types.SimpleNamespace(WhisperModel=WhisperModel, __version__="0.0-fake")


class LocalWhisperTest(unittest.TestCase):
    def test_clips_are_transcribed_in_process_and_scored_with_wer(self):
        heard_de = P01_DE.replace("gern", "gerne")  # one substitution in 18 words
        fake = FakeWhisper({"de": heard_de, "fr": P01_FR})
        texts = {heard_de: tvs.read_of("p01"), P01_FR: tvs.read_of("p01")}
        with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as out, \
                tvs.FakeBackend(texts=texts) as fb, mock.patch.dict(sys.modules, {"faster_whisper": fake.module}):
            for name in ("p01_de_tts-tel.wav", "p01_fr_tts-tel.wav"):
                tvs.tiny_wav(Path(d) / name)
            code, stdout, _ = tvs.run_main(["--stt", "local", "--clips", d, "--url", fb.url, "--out", out])
            res = tvs.results_of(out)
            http_transcribe = list(fb.transcribe_calls)
        self.assertEqual(code, 0)
        self.assertEqual(http_transcribe, [])
        self.assertEqual(fake.loaded, [("small", "cpu", "int8", 0)])
        self.assertEqual(sorted(c["language"] for c in fake.calls), ["de", "fr"])
        self.assertTrue(all(c["riff"] and c["beam_size"] == 5 for c in fake.calls))
        g = res["metrics"]["groups"]
        self.assertEqual((g["de"]["wer"]["errors"], g["de"]["wer"]["ref_words"]), (1, 18))
        self.assertEqual(g["fr"]["wer"]["errors"], 0)
        self.assertEqual(g["all"]["fields"]["overall"]["rate"], 1.0)
        stt = res["run"]["stt"]
        self.assertEqual((stt["engine"], stt["model"], stt["compute_type"], stt["version"]),
                         ("faster-whisper", "small", "int8", "0.0-fake"))
        self.assertIn("| Word error rate vs the line read | 2.4% (1 errors / 41 words, 2 clips)", stdout)
        self.assertIn("in-process faster-whisper small", stdout)

    def test_missing_faster_whisper_is_a_harness_error(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(sys.modules, {"faster_whisper": None}):
            tvs.tiny_wav(Path(d) / "p01_de.wav")
            code, _, err = tvs.run_main(["--stt", "local", "--clips", d, "--no-write"])
        self.assertEqual(code, vs.HARNESS_ERROR)
        self.assertIn("pip install faster-whisper", err)


def _item(clip, group, speaker, wer_errors, correct, seconds, error=None):
    fields = [{"field": "age_years", "expected": 55, "got": 55 if correct else None, "heard": correct,
               "correct": correct}]
    return {"item": f"{clip}_{group}_{speaker}", "clip_id": clip, "group": group, "speaker": speaker,
            "audio_seconds": 6.0, "error": error, "transcript": "text that must not reach the compare file",
            "wer": {"ref_words": 10, "errors": wer_errors, "substitutions": wer_errors, "deletions": 0,
                    "insertions": 0}, "fields": fields, "seconds": {"transcript": seconds}}


def _run(items):
    return {"run": {"mode": "clips", "when": "2026-12-05T00:00:00Z", "version": "abc", "clips": len(items),
                    "backend": {"fields": "/api/ask"}, "stt": None}, "items": items}


class CompareTest(unittest.TestCase):
    def setUp(self):
        self.wide = _run([_item("p01", "de", "piper", 1, True, 2.0), _item("p07", "de", "piper", 8, False, 4.0),
                          _item("p01", "fr", "piper", 0, True, 3.0)])
        self.tel = _run([_item("p01", "de", "piper-tel", 2, True, 2.5), _item("p07", "de", "piper-tel", 9, False, 5.0),
                         _item("p01", "fr", "piper-tel", 1, False, 3.5)])

    def test_telephone_copies_line_up_with_their_source_clip(self):
        self.assertEqual(vc.item_key({"clip_id": "p01", "group": "de", "speaker": "piper-tel"}), "p01_de_piper")
        self.assertEqual(vc.item_key({"clip_id": "p01", "group": "de", "speaker": "tel"}), "p01_de_-")
        self.assertEqual(vc.item_key({"clip_id": "p01", "group": "de", "speaker": None}), "p01_de_-")

    def test_metrics_per_condition_group_and_without_a_persona(self):
        payload = vc.compare([self.wide, self.tel], ["16 kHz", "8 kHz"], "synthetic", ["p07"])
        wide, tel = payload["conditions"]
        self.assertEqual(wide["metrics"]["de"]["wer"]["rate"], 0.45)
        self.assertEqual(tel["metrics"]["de"]["wer"]["rate"], 0.55)
        self.assertEqual(wide["metrics_without"]["de"]["wer"]["rate"], 0.1)
        self.assertEqual(tel["metrics"]["fr"]["fields"], {"correct": 0, "checked": 1, "rate": 0.0})
        self.assertEqual(wide["metrics"]["de"]["seconds_to_transcript"]["p50"], 2.0)
        self.assertEqual(wide["metrics"]["de"]["real_time_factor"], 0.5)
        self.assertEqual(wide["metrics"]["gsw"]["clips"], 0)
        self.assertEqual(sorted(wide["items"]), sorted(tel["items"]))
        self.assertNotIn("must not reach", json.dumps(payload))
        md = vc.markdown(payload, "t")
        self.assertIn("| gsw | 16 kHz | 0 | not covered (no clips) |", md)
        self.assertIn("| de without p07 | 8 kHz | 1 (0) | 20.0% (2/10 words", md)
        self.assertIn("**synthetic**", md)

    def test_main_writes_json_and_markdown(self):
        with tempfile.TemporaryDirectory() as d:
            a, b = Path(d) / "a.json", Path(d) / "b.json"
            a.write_text(json.dumps(self.wide), encoding="utf-8")
            b.write_text(json.dumps(self.tel), encoding="utf-8")
            with mock.patch("sys.stdout"):
                code = vc.main([str(a), str(b), "--label", "16 kHz", "--label", "8 kHz", "--out", str(Path(d) / "c")])
            self.assertEqual(code, 0)
            self.assertTrue((Path(d) / "c.json").is_file() and (Path(d) / "c.md").is_file())
            with mock.patch("sys.stderr"):
                self.assertEqual(vc.main([str(a), "--label", "x", "--label", "y", "--out", str(Path(d) / "e")]), 2)


if __name__ == "__main__":
    unittest.main()
