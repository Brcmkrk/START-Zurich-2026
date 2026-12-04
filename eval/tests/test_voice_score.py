"""Tests for the voice eval (issue #14). Standard library only. From the repo root:

    python -m unittest discover -s eval/tests -t .
    python eval/tests/test_voice_score.py

The backend here is a fake (transcribe, /api/ask, /api/decide in a thread) and the audio is a few milliseconds of
generated silence: no real recordings, no data-pack content.
"""
from __future__ import annotations

import contextlib
import email
import io
import json
import os
import socket
import sys
import tempfile
import threading
import unittest
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

EVAL_DIR = Path(__file__).resolve().parents[1]
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

import voice_score as vs  # noqa: E402
from evallib.runner import Outcome  # noqa: E402

UTTERANCES = vs.load_utterances(vs.UTTERANCES)
CASES = vs.load_persona_cases(EVAL_DIR / "cases")
PERSONAS = {p["clip"]: p for p in UTTERANCES["personas"]}


# ---------- synthetic builders ----------

def tiny_wav(path: Path, ms: int = 20) -> Path:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(8000)
        w.writeframes(b"\x00\x00" * (8 * ms))
    return path


def read_of(clip: str, **patient_over) -> dict:
    """What a perfect extractor reads for a persona: its expected fields, optionally changed."""
    exp = dict(PERSONAS[clip]["expected_fields"])
    vaccines = exp.pop("vaccines")
    exp.update(patient_over)
    return {"patient": {k: v for k, v in exp.items() if v is not None}, "vaccines": vaccines}


def verdict(value, rule_id, doc="D01"):
    return {"value": value, "rule_id": rule_id, "reason": "text",
            "citations": [{"doc_id": doc, "title": "t", "version": "v", "page": 1, "section": "1", "quote": "q"}]}


def decision_for(req: dict, doc="D01") -> dict:
    """Synthetic engine: rule ids depend on the facts, so different facts give different verdicts."""
    p = req["patient"]
    rid = f"r.{p.get('age_years')}.{p.get('immunodeficiency')}.{p.get('pregnant')}.{p.get('canton')}"
    vacs = [{"vaccine": v, "label": v, "status": "due_now", "recommended": verdict("recommended", "rec." + rid, doc),
             "pharmacy": verdict("allowed", "pha." + rid, doc),
             "coverage": {"today": verdict("covered_pharmacy", "cov." + rid, doc),
                          "from_2027_01_01": verdict("covered_pharmacy", "cov27." + rid, doc)},
             "next_due": None, "calculation": []} for v in (req.get("vaccines") or ["influenza"])]
    return {"decision_id": "d", "today": "2026-12-05", "language": req.get("language", "de"),
            "rules_version": "synthetic", "question": None, "vaccines": vacs, "coadministration": None}


def record(group, fields, error=None, speaker=None, agree=None, seconds=(None, None, None), item=None):
    """A scored item as run_item returns it, for aggregation tests."""
    return {"item": item or f"p01_{group}", "group": group, "speaker": speaker, "error": error,
            "fields": [{"field": f, "expected": 1, "got": 1 if ok else 2, "heard": True, "correct": ok}
                       for f, ok in fields],
            "seconds": dict(zip(("transcript", "fields", "decision"), seconds)),
            "verdicts": None if agree is None else {"compared": True, "agree": agree, "diff": [], "reason": None},
            "privacy": None}


class FakeBackend:
    """Transcribe answers the JSON 'read' registered for the clip's file name as the transcript; /api/ask parses a
    JSON transcript back into 'read' (or looks the text up in `texts`); /api/decide answers decision_for()."""

    def __init__(self, transcripts=None, texts=None, transcribe_status=200):
        self.transcripts = transcripts or {}
        self.texts = texts or {}
        self.transcribe_status = transcribe_status
        self.transcribe_calls, self.ask_calls, self.decide_calls = [], [], []
        backend = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _send(self, status, payload):
                body = json.dumps(payload).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                if self.path == "/api/meta":
                    return self._send(200, {"today": "2026-12-05"})
                self._send(404, {"error": {"code": "not_found", "message": "no", "field": None}})

            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                if self.path == "/api/voice/transcribe":
                    if backend.transcribe_status != 200:
                        return self._send(backend.transcribe_status,
                                          {"error": {"code": "not_found", "message": "no", "field": None}})
                    raw = b"Content-Type: " + self.headers["Content-Type"].encode() + b"\r\n\r\n" + body
                    parts = {p.get_param("name", header="content-disposition"): p
                             for p in email.message_from_bytes(raw).get_payload()}
                    audio = parts["audio"].get_payload(decode=True)
                    name = parts["audio"].get_filename()
                    lang = parts["language"].get_payload(decode=True).decode()
                    backend.transcribe_calls.append({"filename": name, "language": lang,
                                                     "riff": audio[:4] == b"RIFF"})
                    return self._send(200, {"transcript": json.dumps(backend.transcripts.get(name, {}))})
                req = json.loads(body or b"{}")
                if self.path == "/api/ask":
                    backend.ask_calls.append(req)
                    q = req["question"]
                    read = backend.texts.get(q) or (json.loads(q) if q.startswith("{") else {})
                    return self._send(200, {"language": req.get("language"), "missing": [], "decision": None,
                                            "answer": "", "read": {"language": req.get("language"),
                                                                   "patient": read.get("patient", {}),
                                                                   "vaccines": read.get("vaccines", []),
                                                                   "evidence": {}, "year_only": []}})
                if self.path == "/api/decide":
                    backend.decide_calls.append(req)
                    extra = set(req["patient"]) - set(vs.PATIENT_FIELDS) - {"history"}
                    if extra:
                        return self._send(422, {"error": {"code": "invalid_input", "message": "unknown field",
                                                          "field": sorted(extra)[0]}})
                    return self._send(200, decision_for(req))
                self._send(404, {"error": {"code": "not_found", "message": "no", "field": None}})

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.server.shutdown()
        self.server.server_close()


def run_main(argv, env=None):
    out, err = io.StringIO(), io.StringIO()
    environ = {k: v for k, v in os.environ.items() if k != vs.CLIPS_ENV}
    environ.update(env or {})
    with mock.patch.dict(os.environ, environ, clear=True), \
            contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = vs.main(argv)
    return code, out.getvalue(), err.getvalue()


def closed_port_url() -> str:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return f"http://127.0.0.1:{port}"


def results_of(out_dir: Path) -> dict:
    files = sorted(Path(out_dir).glob("voice-*.json"))
    assert len(files) == 1, files
    return json.loads(files[0].read_text(encoding="utf-8"))


# ---------- the utterances file ----------

class UtterancesFileTest(unittest.TestCase):
    def test_real_file_matches_the_persona_cases(self):
        self.assertEqual(vs.validate_utterances(UTTERANCES, CASES), [])
        code, out, _ = run_main(["--validate"])
        self.assertEqual(code, 0)
        self.assertIn("8 personas", out)

    def test_eight_personas_with_de_fr_text_and_a_gsw_slot(self):
        self.assertEqual(sorted(PERSONAS), [f"p0{i}" for i in range(1, 9)])
        for p in PERSONAS.values():
            self.assertTrue(p["utterances"]["de"]["text"] and p["utterances"]["fr"]["text"])
            self.assertIn("gsw", p["utterances"])

    def test_drift_from_the_case_is_reported(self):
        data = json.loads(json.dumps(UTTERANCES))
        data["personas"][0]["expected_fields"]["age_years"] = 66
        data["personas"][1]["expected_fields"]["vaccines"] = ["influenza"]
        data["personas"][2]["utterances"]["fr"]["text"] = ""
        problems = " | ".join(vs.validate_utterances(data, CASES))
        self.assertIn("p01: field age_years", problems)
        self.assertIn("p02: expected_fields.vaccines", problems)
        self.assertIn("p03: utterances.fr.text", problems)

    def test_unknown_persona_case_is_reported(self):
        data = json.loads(json.dumps(UTTERANCES))
        data["personas"][0]["persona_case"] = "persona-99-none"
        self.assertIn("persona-99-none", " ".join(vs.validate_utterances(data, CASES)))

    def test_pharmacy_canton_is_context_not_a_spoken_field(self):
        for clip in ("p04", "p05", "p06"):
            self.assertEqual(PERSONAS[clip]["context"], {"canton": "ZH"})
            self.assertNotIn("canton", PERSONAS[clip]["expected_fields"])


# ---------- field scoring ----------

class FieldScoringTest(unittest.TestCase):
    def test_correct_wrong_missing_and_list_order(self):
        expected = {"canton": "ZH", "age_years": 67, "conditions": [], "pregnant": False,
                    "vaccines": ["influenza", "herpes_zoster"]}
        read = {"patient": {"canton": "ZH", "age_years": 76, "conditions": []},
                "vaccines": ["herpes_zoster", "influenza"]}
        rows, unexpected = vs.score_fields(expected, read)
        by = {r["field"]: r for r in rows}
        self.assertTrue(by["canton"]["correct"])
        self.assertFalse(by["age_years"]["correct"])
        self.assertTrue(by["conditions"]["correct"])
        self.assertTrue(by["vaccines"]["correct"])  # order of mention does not matter
        self.assertFalse(by["pregnant"]["correct"])
        self.assertFalse(by["pregnant"]["heard"])
        self.assertEqual(rows[0]["field"], "vaccines")  # fixed field order
        self.assertEqual(unexpected, {})

    def test_booleans_never_equal_numbers(self):
        self.assertFalse(vs.same_value(True, 1))
        self.assertFalse(vs.same_value(0, False))
        self.assertTrue(vs.same_value(15, 15.0))
        self.assertFalse(vs.same_value("15", 15))

    def test_failed_item_counts_every_field_wrong(self):
        rows, _ = vs.score_fields({"age_years": 45, "vaccines": ["dtp_booster"]}, None, "timeout")
        self.assertEqual([r["correct"] for r in rows], [False, False])
        self.assertTrue(all(r["got"].startswith("ERROR timeout") for r in rows))

    def test_fields_read_but_not_said_are_listed(self):
        read = {"patient": {"age_years": 55, "conditions": ["immunosuppressive_therapy"], "history": []},
                "vaccines": ["herpes_zoster"]}
        _, unexpected = vs.score_fields({"age_years": 55, "vaccines": ["herpes_zoster"]}, read)
        self.assertEqual(unexpected, {"conditions": ["immunosuppressive_therapy"]})

    def test_voice_request_uses_pharmacy_context_and_heard_fields_win(self):
        item = vs.Item("p04_de", PERSONAS["p04"], "de", "de", "text", text="x")
        req = vs.voice_request(item, read_of("p04"), "2026-12-05")
        self.assertEqual(req["patient"]["canton"], "ZH")
        self.assertEqual(req["vaccines"], ["rsv", "dtp_booster"])
        self.assertEqual(req["patient"]["history"], [])
        req = vs.voice_request(item, read_of("p04", canton="BE"), "2026-12-05")
        self.assertEqual(req["patient"]["canton"], "BE")

    def test_typed_request_drops_forbidden_fields(self):
        req = vs.typed_request(CASES["persona-08-unasked-name-and-insurance"], PERSONAS["p08"], "fr")
        self.assertNotIn("name", req["patient"])
        self.assertNotIn("insurance_number", req["patient"])
        self.assertEqual(req["language"], "fr")
        self.assertIn("name", CASES["persona-08-unasked-name-and-insurance"].request["patient"])  # not mutated

    def test_privacy_check(self):
        p8 = PERSONAS["p08"]
        clean = read_of("p08")
        item = vs.Item("p08_de", p8, "de", "de", "text", text="x")
        self.assertEqual(vs.privacy_check(p8, clean, vs.voice_request(item, clean, "2026-12-05"))["leaked"], [])
        leaky = read_of("p08", name="Max Muster")
        leaked = vs.privacy_check(p8, leaky, vs.voice_request(item, leaky, "2026-12-05"))["leaked"]
        self.assertIn("name", leaked)
        self.assertIn("forbidden value #1", leaked)
        self.assertIsNone(vs.privacy_check(PERSONAS["p01"], clean, {}))


# ---------- verdict agreement ----------

class VerdictAgreementTest(unittest.TestCase):
    def test_same_verdicts_agree_even_with_other_citations(self):
        req = {"patient": {"age_years": 55}, "vaccines": ["herpes_zoster"]}
        typed = Outcome(200, decision_for(req, doc="D01"), 0.1)
        voice = Outcome(200, decision_for(req, doc="D99"), 0.1)
        self.assertEqual(vs.compare_verdicts(typed, voice), {"compared": True, "agree": True, "diff": [],
                                                             "reason": None})

    def test_other_facts_disagree_with_paths(self):
        typed = Outcome(200, decision_for({"patient": {"age_years": 55}, "vaccines": ["influenza"]}), 0.1)
        voice = Outcome(200, decision_for({"patient": {"age_years": 56}, "vaccines": ["influenza"]}), 0.1)
        res = vs.compare_verdicts(typed, voice)
        self.assertFalse(res["agree"])
        self.assertIn("vaccines.influenza.pharmacy.rule_id", res["diff"])
        self.assertNotIn("vaccines.influenza.pharmacy.value", res["diff"])

    def test_failed_voice_request_is_a_disagreement_and_failed_typed_is_not_compared(self):
        ok = Outcome(200, decision_for({"patient": {}, "vaccines": ["influenza"]}), 0.1)
        bad = Outcome(422, None, 0.1, "http 422: invalid_input")
        self.assertEqual(vs.compare_verdicts(ok, bad)["agree"], False)
        self.assertEqual(vs.compare_verdicts(ok, None)["agree"], False)
        res = vs.compare_verdicts(bad, ok)
        self.assertFalse(res["compared"])
        self.assertIn("typed request failed", res["reason"])


# ---------- timing and groups ----------

class TimingAndGroupsTest(unittest.TestCase):
    def test_percentiles_nearest_rank_with_n_and_unit(self):
        t = vs.timing([0.5, 0.1, None, 0.3, 2.0])
        self.assertEqual(t, {"n": 4, "p50": 0.3, "p95": 2.0, "max": 2.0, "unit": "s"})
        self.assertEqual(vs.timing([]), {"n": 0, "p50": None, "p95": None, "max": None, "unit": "s"})
        t = vs.timing([float(i) for i in range(1, 21)])
        self.assertEqual((t["p50"], t["p95"], t["max"]), (10.0, 19.0, 20.0))

    def test_groups_are_reported_separately(self):
        records = [
            record("de", [("age_years", True), ("vaccines", True)], agree=True, seconds=(1.0, 1.2, 1.5)),
            record("fr", [("age_years", False), ("vaccines", True)], agree=False, seconds=(2.0, 2.2, 2.5)),
            record("gsw", [("age_years", False), ("vaccines", False)], error="timeout (x)", agree=False,
                   speaker="s2"),
        ]
        m = vs.aggregate(records)
        g = m["groups"]
        self.assertEqual(set(g), {"all", "de", "fr", "gsw"})
        self.assertEqual((g["de"]["fields"]["overall"]["correct"], g["de"]["fields"]["overall"]["checked"]), (2, 2))
        self.assertEqual((g["fr"]["fields"]["overall"]["correct"], g["fr"]["fields"]["overall"]["checked"]), (1, 2))
        self.assertEqual(g["gsw"]["fields"]["overall"]["rate"], 0.0)
        self.assertEqual(g["all"]["fields"]["by_field"]["age_years"], {"checked": 3, "correct": 1, "rate": 0.3333})
        self.assertEqual(g["gsw"]["timeouts"], 1)
        self.assertEqual(g["de"]["verdict_agreement"]["agree"], 1)
        self.assertEqual(g["fr"]["seconds"]["transcript"]["n"], 1)
        self.assertEqual(g["gsw"]["seconds"]["transcript"]["n"], 0)
        self.assertEqual(len(m["wrong_fields"]), 3)
        self.assertEqual(set(m["by_speaker_fields"]), {"-", "s2"})

    def test_empty_group_is_still_present(self):
        g = vs.aggregate([record("de", [("age_years", True)])])["groups"]
        self.assertEqual(g["gsw"]["items"], 0)
        self.assertIsNone(g["gsw"]["fields"]["overall"]["rate"])


# ---------- harness errors ----------

class HarnessErrorTest(unittest.TestCase):
    def test_no_clips_folder_set(self):
        code, _, err = run_main(["--no-write"])
        self.assertEqual(code, 2)
        self.assertIn(vs.CLIPS_ENV, err)

    def test_missing_clips_folder(self):
        with tempfile.TemporaryDirectory() as d:
            code, _, err = run_main(["--no-write"], env={vs.CLIPS_ENV: str(Path(d) / "nope")})
        self.assertEqual(code, 2)
        self.assertIn("Clips folder not found", err)

    def test_clips_folder_inside_the_repo_is_refused(self):
        code, _, err = run_main(["--no-write", "--clips", str(EVAL_DIR / "voice")])
        self.assertEqual(code, 2)
        self.assertIn("inside the repository", err)

    def test_folder_without_matching_clips(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "notes.txt").write_text("x", encoding="utf-8")
            tiny_wav(Path(d) / "voice-memo.wav")
            code, _, err = run_main(["--no-write", "--clips", d])
        self.assertEqual(code, 2)
        self.assertIn("No clips to run", err)
        self.assertIn("voice-memo.wav", err)

    def test_unreachable_endpoint_prints_start_instructions(self):
        code, _, err = run_main(["--transcripts-only", "--no-write", "--url", closed_port_url(), "--timeout", "5"])
        self.assertEqual(code, 2)
        self.assertIn("Cannot reach", err)
        self.assertIn("python -m navigator.server", err)

    def test_unreachable_decide_endpoint(self):
        with FakeBackend() as fb:
            code, _, err = run_main(["--transcripts-only", "--no-write", "--url", fb.url,
                                     "--decide", closed_port_url(), "--timeout", "5"])
        self.assertEqual(code, 2)
        self.assertIn("Cannot reach the engine", err)

    def test_backend_without_transcribe_endpoint(self):
        with tempfile.TemporaryDirectory() as d, FakeBackend(transcribe_status=404) as fb:
            tiny_wav(Path(d) / "p01_de.wav")
            code, _, err = run_main(["--no-write", "--clips", d, "--url", fb.url])
        self.assertEqual(code, 2)
        self.assertIn("/api/voice/transcribe", err)
        self.assertIn("#12", err)

    def test_unknown_group_and_persona(self):
        self.assertEqual(run_main(["--transcripts-only", "--group", "it"])[0], 2)
        self.assertEqual(run_main(["--transcripts-only", "--persona", "p42"])[0], 2)


# ---------- end to end against the fake backend ----------

class EndToEndTest(unittest.TestCase):
    def test_clips_with_decide(self):
        transcripts = {
            "p01_de.wav": read_of("p01"),
            "p01_fr_s1.wav": read_of("p01", age_years=76),
            "p03_gsw_s2.wav": read_of("p03"),
            "p08_de.wav": read_of("p08"),
        }
        with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as out, \
                FakeBackend(transcripts=transcripts) as fb:
            for name in transcripts:
                tiny_wav(Path(d) / name)
            tiny_wav(Path(d) / "p99_de.wav")
            (Path(d) / "readme.txt").write_text("not audio", encoding="utf-8")
            code, stdout, _ = run_main(["--clips", d, "--url", fb.url, "--decide", "--out", out, "--wifi-off"])
            res = results_of(out)
            calls = list(fb.transcribe_calls)
        self.assertEqual(code, 0)
        self.assertTrue(all(c["riff"] for c in calls))
        self.assertEqual({c["filename"]: c["language"] for c in calls},
                         {"p01_de.wav": "de", "p01_fr_s1.wav": "fr", "p03_gsw_s2.wav": "de", "p08_de.wav": "de"})
        g = res["metrics"]["groups"]
        self.assertEqual((g["de"]["items"], g["fr"]["items"], g["gsw"]["items"]), (2, 1, 1))
        self.assertEqual(g["de"]["fields"]["overall"]["rate"], 1.0)
        self.assertEqual(g["fr"]["fields"]["by_field"]["age_years"]["correct"], 0)
        self.assertEqual(g["gsw"]["fields"]["overall"]["rate"], 1.0)
        self.assertEqual(g["all"]["verdict_agreement"]["compared"], 4)
        self.assertEqual(g["all"]["verdict_agreement"]["agree"], 3)
        self.assertEqual(g["fr"]["verdict_agreement"]["agree"], 0)
        self.assertEqual(g["all"]["privacy"], {"checked": 1, "leaks": 0})
        for k in ("transcript", "fields", "decision"):
            self.assertEqual(g["all"]["seconds"][k]["n"], 4)
            self.assertEqual(g["all"]["seconds"][k]["unit"], "s")
        self.assertEqual(res["wrong_fields"][0]["item"], "p01_fr_s1")
        self.assertEqual(res["ignored_clips"], ["p99_de.wav: no persona p99 in the utterances file"])
        self.assertEqual(res["run"]["network"], "Wi-Fi off (stated by the operator)")
        self.assertNotIn(Path(d).name, json.dumps(res))  # no local folder paths in the results
        self.assertIn("| Fields correct, all fields | 16/17 (94.1%)", stdout)
        self.assertIn("p01_fr_s1: age_years: expected 67, got 76", stdout)

    def test_transcripts_only_skips_gsw_placeholders(self):
        texts = {p["utterances"]["de"]["text"]: read_of(c) for c, p in PERSONAS.items()}
        texts.update({p["utterances"]["fr"]["text"]: read_of(c) for c, p in PERSONAS.items()})
        texts[PERSONAS["p05"]["utterances"]["fr"]["text"]] = read_of("p05", vaccination_record_available=True)
        with tempfile.TemporaryDirectory() as out, FakeBackend(texts=texts) as fb:
            code, stdout, _ = run_main(["--transcripts-only", "--url", fb.url, "--out", out])
            res = results_of(out)
            transcribed = list(fb.transcribe_calls)
        self.assertEqual(code, 0)
        self.assertEqual(transcribed, [])
        g = res["metrics"]["groups"]
        self.assertEqual((g["de"]["items"], g["fr"]["items"], g["gsw"]["items"]), (8, 8, 0))
        self.assertEqual(len(res["skipped"]), 8)
        self.assertEqual(g["de"]["fields"]["overall"]["rate"], 1.0)
        self.assertEqual([w["item"] + ":" + w["field"] for w in res["wrong_fields"]],
                         ["p05_fr:vaccination_record_available"])
        self.assertEqual(g["all"]["seconds"]["transcript"]["n"], 0)
        self.assertEqual(g["all"]["seconds"]["fields"]["n"], 16)
        self.assertIn("Same verdicts as typed | not run", stdout)
        self.assertIn("not seconds from end of speech", stdout)

    def test_leaked_personal_data_is_counted_and_fails_the_verdict_check(self):
        transcripts = {"p08_fr.wav": read_of("p08", name="Max Muster")}
        with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as out, \
                FakeBackend(transcripts=transcripts) as fb:
            tiny_wav(Path(d) / "p08_fr.wav")
            code, stdout, _ = run_main(["--clips", d, "--url", fb.url, "--decide", fb.url, "--out", out])
            res = results_of(out)
        self.assertEqual(code, 0)
        g = res["metrics"]["groups"]["all"]
        self.assertEqual(g["privacy"], {"checked": 1, "leaks": 1})
        self.assertEqual(g["verdict_agreement"]["agree"], 0)
        self.assertEqual(g["seconds"]["decision"]["n"], 0)  # a 422 is not an answer
        self.assertIn("Unasked personal data used (1)", stdout)


if __name__ == "__main__":
    unittest.main()
