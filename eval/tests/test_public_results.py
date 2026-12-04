"""Tests for eval/public_results.py: nothing but codes, ids and metrics survive. Synthetic data only.

    python -m unittest discover -s eval/tests -t .
"""
from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parents[1]
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

import public_results  # noqa: E402
from evallib.cases import Case, validate_case  # noqa: E402
from evallib.runner import Outcome, Run  # noqa: E402
from evallib.scoring import agreements, aggregate, score_run, signature  # noqa: E402

SECRET = "PLANTED SOURCE TEXT"


def _verdict(value):
    return {"value": value, "rule_id": "rule.x", "reason": SECRET,
            "citations": [{"doc_id": "T01", "page": None, "section": SECRET, "quote": SECRET}]}


def _response(rec):
    return {"decision_id": "d_secret", "rules_version": SECRET, "headline": SECRET, "question": None,
            "vaccines": [{"vaccine": "influenza", "status": "due_now", "label": SECRET,
                          "recommended": _verdict(rec), "pharmacy": _verdict("allowed"),
                          "coverage": {"today": _verdict("not_covered"), "from_2027_01_01": _verdict("not_covered")}}],
            "coadministration": None}


def _case(cid):
    d = {"id": cid, "group": "counter", "title": "t", "origin": "synthetic",
         "request": {"today": "2026-12-05", "language": "de", "vaccines": ["influenza"],
                     "patient": {"canton": "ZH", "age_years": 70, "history": []}},
         "expected": {"influenza": {"status": None, "recommended": "recommended", "pharmacy": None,
                                    "coverage_today": None, "coverage_2027": None}},
         "sources": [{"doc_id": "D01"}], "status": "ready"}
    assert validate_case(d) == [], validate_case(d)
    return Case(d, Path("x.json"))


def raw_payload() -> dict:
    """A results payload shaped like score.py's, with the planted text everywhere it could hide."""
    cases = [_case("counter-01-ok"), _case("counter-02-wrong"), _case("counter-03-422")]
    runs = [Run("counter-01-ok", "de", Outcome(200, _response("recommended"), 0.01)),
            Run("counter-01-ok", "fr", Outcome(200, _response("recommended"), 0.01)),
            Run("counter-02-wrong", "de", Outcome(200, _response("not_recommended"), 0.02)),
            Run("counter-03-422", "de", Outcome(422, None, 0.01, f"http 422: invalid_input: {SECRET} (field x)"))]
    by_id = {c.id: c for c in cases}
    scored = [score_run(by_id[r.case_id], r) for r in runs]
    metrics = aggregate(cases, cases, runs, scored, agreements(cases, runs))
    detail = [{"case": r.case_id, "language": r.language, "error": r.outcome.error,
               "signature": signature(r.response) if r.ok else None, "score": s} for r, s in zip(runs, scored)]
    run = {"when": "2026-12-05T00:00:00Z", "version": "abc1234", "transport": "http http://127.0.0.1:8000",
           "rules_versions": [SECRET], "engine_today": "2026-12-05", "languages": "de,fr",
           "filters": {"group": [], "id": []}, "python": "3.11.0", "results_file": SECRET}
    return {"run": run, "metrics": metrics, "runs": detail}


class PublicResultsTest(unittest.TestCase):
    def test_no_text_survives_and_numbers_do(self):
        raw = raw_payload()
        self.assertIn(SECRET, json.dumps(raw))  # the fixture really carries the text
        out = public_results.strip_results(raw, "python eval/score.py --languages de,fr")
        text = json.dumps(out)
        self.assertNotIn(SECRET, text)
        self.assertNotIn("d_secret", text)
        self.assertNotIn("signature", text)
        self.assertNotIn("quote", text)
        m = out["metrics"]
        self.assertEqual(m["accuracy"]["overall"], {"checked": 4, "correct": 2, "rate": 0.5})
        self.assertEqual(m["errors"], [{"case": "counter-03-422", "language": "de", "error": "http 422"}])
        self.assertIn({"case": "counter-02-wrong", "language": "de", "vaccine": "influenza", "field": "recommended",
                       "expected": "recommended", "got": "not_recommended"}, m["mismatches"])
        self.assertIn("ERROR http 422", [x["got"] for x in m["mismatches"]])
        self.assertEqual(out["failing_case_ids"], ["counter-02-wrong", "counter-03-422"])
        self.assertEqual(m["agreement"]["compared"], 1)
        self.assertEqual(out["run"]["command"], "python eval/score.py --languages de,fr")
        self.assertNotIn("rules_versions", out["run"])

    def test_cli_writes_one_file_for_several_runs(self):
        with tempfile.TemporaryDirectory() as d:
            raw = Path(d) / "raw.json"
            raw.write_text(json.dumps(raw_payload()), encoding="utf-8")
            out = Path(d) / "public.json"
            with contextlib.redirect_stdout(io.StringIO()):
                code = public_results.main([str(raw), str(raw), "--command", "a", "--command", "b",
                                            "--engine-commit", "f" * 40, "--out", str(out)])
            self.assertEqual(code, 0)
            written = out.read_text(encoding="utf-8")
            self.assertNotIn(SECRET, written)
            data = json.loads(written)
            self.assertEqual([r["run"]["command"] for r in data["runs"]], ["a", "b"])
            self.assertEqual(data["engine"]["commit"], "f" * 40)
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(public_results.main([str(raw), "--command", "a", "--command", "b",
                                                      "--engine-commit", "x", "--out", str(out)]), 2)


if __name__ == "__main__":
    unittest.main()
