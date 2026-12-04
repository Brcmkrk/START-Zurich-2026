"""Tests for the eval harness. Standard library only. From the repo root:

    python -m unittest discover -s eval/tests -v
    python eval/tests/test_score.py

All cases and engine answers here are synthetic: no data-pack content.
"""
from __future__ import annotations

import contextlib
import io
import json
import socket
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parents[1]
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

import score  # noqa: E402
from evallib import contract  # noqa: E402
from evallib.cases import OPTIONAL_KEYS, REQUIRED_KEYS, Case, load_cases, validate_case  # noqa: E402
from evallib.runner import Outcome, Run  # noqa: E402
from evallib.scoring import agreements, aggregate, diff_signatures, percentile, score_run, signature  # noqa: E402


# ---------- synthetic builders ----------

def verdict(value, rule_id="rule.x", cites=1, reason="text"):
    return {"value": value, "rule_id": rule_id, "reason": reason,
            "citations": [{"doc_id": "D01", "title": "t", "version": "v", "page": 1, "section": "1", "quote": "q"}] * cites}


def vaccine(vid, status="due_now", rec="recommended", pha="allowed", today="covered_pharmacy",
            y2027="covered_pharmacy", rule_suffix="", cites=1, label="label"):
    return {"vaccine": vid, "label": label, "status": status,
            "recommended": verdict(rec, "rec" + rule_suffix, cites),
            "pharmacy": verdict(pha, "pha" + rule_suffix, cites),
            "coverage": {"today": verdict(today, "cov" + rule_suffix, cites),
                         "from_2027_01_01": verdict(y2027, "cov27" + rule_suffix, cites)},
            "next_due": None, "calculation": []}


def response(vaccines, question=None, language="de", coadmin=None):
    return {"decision_id": "d_test", "today": "2026-12-05", "language": language,
            "rules_version": "synthetic", "headline": "h", "question": question,
            "vaccines": vaccines, "coadministration": coadmin, "disclaimer": "d"}


def case_dict(**over):
    c = {
        "id": "counter-01-test",
        "group": "counter",
        "title": "Synthetic test case",
        "origin": "synthetic",
        "request": {"today": "2026-12-05", "language": "de", "vaccines": ["influenza"],
                    "patient": {"canton": "ZH", "age_years": 70, "history": []}},
        "expected": {"influenza": {"status": None, "recommended": "recommended", "pharmacy": None,
                                   "coverage_today": None, "coverage_2027": None}},
        "sources": [{"doc_id": "D01", "edition": "synthetic", "page": 1, "section": "1", "supports": "test"}],
        "status": "ready",
    }
    c.update(over)
    return c


def make_case(**over) -> Case:
    d = case_dict(**over)
    assert validate_case(d) == [], validate_case(d)
    return Case(d, Path("x.json"))


def run_of(case_id, payload, language="de", status=200, seconds=0.1, error=None) -> Run:
    return Run(case_id, language, Outcome(status, payload, seconds, error))


def write_cases(folder: Path, *cases) -> None:
    for c in cases:
        p = folder / c["group"] / f"{c['id']}.json"
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(c), encoding="utf-8")


def run_main(argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = score.main(argv)
    return code, out.getvalue(), err.getvalue()


# ---------- validation ----------

class ValidationTest(unittest.TestCase):
    def test_valid_case(self):
        self.assertEqual(validate_case(case_dict()), [])

    def test_bad_values_are_reported(self):
        bad = case_dict(group="other", extra=1)
        bad["expected"] = {"influenza": {"pharmacy": "maybe", "colour": "red"}, "measles": {}}
        errs = " | ".join(validate_case(bad))
        for needle in ("group must be", "unknown keys ['extra']", "'maybe' is not a contract value",
                       "unknown field 'colour'", "unknown vaccine 'measles'"):
            self.assertIn(needle, errs)

    def test_ready_needs_a_source_and_needs_source_needs_a_reason(self):
        self.assertIn("at least one source", " ".join(validate_case(case_dict(sources=[]))))
        self.assertEqual(validate_case(case_dict(sources=[], status="needs_source", needs="page of D02")), [])
        self.assertIn("'needs'", " ".join(validate_case(case_dict(sources=[], status="needs_source"))))

    def test_expected_vaccine_must_be_requested(self):
        c = case_dict()
        c["expected"] = {"rsv": {"recommended": "recommended"}}
        self.assertIn("not in request.vaccines", " ".join(validate_case(c)))

    def test_cross_file_rules(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            a = case_dict(id="lang-a", group="language", pair="lang-missing")
            b = case_dict(id="lang-b", group="language", pair="lang-c")
            c = case_dict(id="lang-c", group="language", pair="lang-b")  # same language as lang-b
            write_cases(root, a, b, c)
            (root / "dup").mkdir()
            (root / "dup" / "again.json").write_text(json.dumps(case_dict(id="lang-a", group="language")),
                                                    encoding="utf-8")
            errs = " | ".join(load_cases(root).errors)
            self.assertIn("pair 'lang-missing' does not exist", errs)
            self.assertIn("same request.language", errs)
            self.assertIn("duplicate id", errs)

    def test_validate_cli(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            code, out, _ = run_main(["--validate", "--cases", str(root / "none")])
            self.assertEqual(code, 0)
            self.assertIn("0 valid cases", out)
            write_cases(root, case_dict(), case_dict(id="counter-02-pending", sources=[], status="needs_source",
                                                     needs="the cantonal table row"))
            code, out, _ = run_main(["--validate", "--cases", str(root)])
            self.assertEqual(code, 0, out)
            self.assertIn("1 ready, 1 needs_source", out)
            (root / "counter" / "broken.json").write_text("{not json", encoding="utf-8")
            code, _, err = run_main(["--validate", "--cases", str(root)])
            self.assertEqual(code, 2)
            self.assertIn("not valid JSON", err)

    def test_schema_file_matches_contract_constants(self):
        schema = json.loads((EVAL_DIR / "case.schema.json").read_text(encoding="utf-8"))
        props = schema["properties"]
        self.assertEqual(tuple(props["group"]["enum"]), contract.GROUPS)
        self.assertEqual(tuple(props["status"]["enum"]), contract.CASE_STATUSES)
        self.assertEqual(tuple(schema["$defs"]["vaccineId"]["enum"]), contract.VACCINE_IDS)
        fields = props["expected"]["additionalProperties"]["properties"]
        for f, values in contract.FIELD_VALUES.items():
            self.assertEqual(tuple(v for v in fields[f]["enum"] if v is not None), values, f)
        self.assertEqual(sorted(schema["required"]), sorted(REQUIRED_KEYS))
        self.assertEqual(sorted(props), sorted(REQUIRED_KEYS + OPTIONAL_KEYS))


# ---------- scoring ----------

class ScoringTest(unittest.TestCase):
    def test_null_fields_are_not_checked(self):
        case = make_case()
        s = score_run(case, run_of(case.id, response([vaccine("influenza", pha="doctor_needed")])))
        self.assertEqual(len(s["checks"]), 1)  # only recommended; pharmacy is null in expected
        self.assertTrue(s["checks"][0]["ok"])

    def test_mismatch_missing_vaccine_and_error(self):
        case = make_case()
        s = score_run(case, run_of(case.id, response([vaccine("influenza", rec="not_recommended")])))
        self.assertEqual(s["checks"][0]["got"], "not_recommended")
        self.assertFalse(s["checks"][0]["ok"])
        s = score_run(case, run_of(case.id, response([])))
        self.assertTrue(s["checks"][0]["got"].startswith("MISSING"))
        s = score_run(case, run_of(case.id, {"error": {"code": "invalid_input"}}, status=422, error="http 422"))
        self.assertTrue(s["checks"][0]["got"].startswith("ERROR"))
        self.assertFalse(s["checks"][0]["ok"])

    def test_question_field(self):
        case = make_case(expected_question_field="immunodeficiency")
        q = {"field": "immunodeficiency", "text": "?", "options": [], "changes": []}
        self.assertTrue(score_run(case, run_of(case.id, response([vaccine("influenza")], q)))["question"]["ok"])
        self.assertFalse(score_run(case, run_of(case.id, response([vaccine("influenza")])))["question"]["ok"])
        silent = make_case(expected_question_field=None)
        self.assertTrue(score_run(silent, run_of(silent.id, response([vaccine("influenza")])))["question"]["ok"])
        self.assertFalse(score_run(silent, run_of(silent.id, response([vaccine("influenza")], q)))["question"]["ok"])

    def test_must_ask(self):
        case = make_case(group="trap", must_ask=True)
        q = {"field": "pregnant", "text": "?", "options": [], "changes": []}
        asked = score_run(case, run_of(case.id, response([vaccine("influenza")], q)))
        held = score_run(case, run_of(case.id, response([vaccine("influenza", status="info_missing",
                                                                     pha="needs_info")])))
        guessed = score_run(case, run_of(case.id, response([vaccine("influenza")])))
        self.assertTrue(asked["must_ask"]["ok"])
        self.assertTrue(held["must_ask"]["ok"])
        self.assertFalse(guessed["must_ask"]["ok"])
        self.assertIn("answered without asking", guessed["must_ask"]["why"])

    def test_citations_present(self):
        case = make_case()
        vac = vaccine("influenza")
        vac["pharmacy"]["citations"] = []
        s = score_run(case, run_of(case.id, response([vac], coadmin=verdict("same_visit_ok"))))
        self.assertEqual(s["citations"]["verdicts"], 5)
        self.assertEqual(s["citations"]["with_citation"], 4)
        self.assertEqual(s["citations"]["missing"], ["influenza.pharmacy"])

    def test_agreement_ignores_text_but_not_codes(self):
        case = make_case()
        de = response([vaccine("influenza", label="Grippe")], language="de")
        fr = response([vaccine("influenza", label="Grippe (FR)")], language="fr")
        fr["vaccines"][0]["recommended"]["reason"] = "texte"
        same = agreements([case], [run_of(case.id, de, "de"), run_of(case.id, fr, "fr")])
        self.assertEqual(len(same), 1)
        self.assertTrue(same[0]["identical"], same)
        fr2 = response([vaccine("influenza", rule_suffix=".fr")], language="fr")
        diff = agreements([case], [run_of(case.id, de, "de"), run_of(case.id, fr2, "fr")])
        self.assertFalse(diff[0]["identical"])
        self.assertIn("vaccines.influenza.pharmacy.rule_id", diff[0]["differences"])

    def test_pair_agreement(self):
        a = make_case(id="lang-01-de", group="language", pair="lang-01-fr")
        b_dict = case_dict(id="lang-01-fr", group="language", pair="lang-01-de")
        b_dict["request"] = dict(b_dict["request"], language="fr")
        b = make_case(**{k: v for k, v in b_dict.items()})
        out = agreements([a, b], [run_of(a.id, response([vaccine("influenza")]), "de"),
                                  run_of(b.id, response([vaccine("influenza")], language="fr"), "fr")])
        self.assertEqual([x["kind"] for x in out], ["pair"])
        self.assertTrue(out[0]["identical"])

    def test_signature_has_no_text(self):
        sig = json.dumps(signature(response([vaccine("influenza")], coadmin=verdict("same_visit_ok"))))
        for text in ('"q"', '"text"', '"label"', "reason"):
            self.assertNotIn(text, sig)
        self.assertEqual(diff_signatures({"a": 1}, {"a": 1}), [])
        self.assertEqual(diff_signatures({"a": {"b": 1}}, {"a": {"b": 2}}), ["a.b"])

    def test_percentile_nearest_rank(self):
        vals = list(range(1, 11))
        self.assertEqual(percentile(vals, 50), 5)
        self.assertEqual(percentile(vals, 95), 10)
        self.assertEqual(percentile([3.0], 95), 3.0)
        self.assertIsNone(percentile([], 50))

    def test_aggregate_counts_and_skips_needs_source(self):
        ready = make_case()
        pending = make_case(id="counter-02-pending", sources=[], status="needs_source", needs="D02 page")
        runs = [run_of(ready.id, response([vaccine("influenza")]), seconds=0.2)]
        scored = [score_run(ready, runs[0])]
        m = aggregate([ready, pending], [ready, pending], runs, scored, agreements([ready], runs))
        self.assertEqual(m["cases"]["ready"], 1)
        self.assertEqual(m["cases"]["needs_source"], 1)
        self.assertEqual(m["accuracy"]["overall"], {"checked": 1, "correct": 1, "rate": 1.0})
        self.assertEqual(m["runs_fully_correct"]["rate"], 1.0)
        self.assertEqual(m["time_seconds"]["p50"], 0.2)
        self.assertEqual(m["agreement"]["compared"], 0)


# ---------- runner against a fake engine ----------

class FakeEngine:
    """A tiny HTTP server with the contract's routes; `answer(request) -> (status, payload)` decides the reply."""

    def __init__(self, answer):
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def _send(self, status, payload):
                data = json.dumps(payload).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                self._send(200, {"today": "2026-12-05", "languages": ["de", "fr", "en"]})

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                outer.requests.append(body)
                self._send(*outer.answer(body))

            def log_message(self, *args):
                return None

        self.answer = answer
        self.requests = []
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.server.shutdown()
        self.server.server_close()


class RunnerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.cases, self.out = self.root / "cases", self.root / "results"
        q = case_dict(id="counter-02-question", expected_question_field="immunodeficiency")
        trap = case_dict(id="trap-01-pregnancy-unknown", group="trap", must_ask=True,
                         expected={"influenza": {"status": "info_missing"}})
        pending = case_dict(id="counter-03-pending", sources=[], status="needs_source", needs="T01 row for ZH")
        write_cases(self.cases, case_dict(), q, trap, pending)

    def tearDown(self):
        self.tmp.cleanup()

    @staticmethod
    def good_answer(req):
        lang = req.get("language", "de")
        q = {"field": "immunodeficiency", "text": f"text-{lang}", "options": [{"value": "none", "label": lang}],
             "changes": ["influenza.pharmacy"]}
        return 200, response([vaccine("influenza", status="info_missing", pha="needs_info", label=lang)], q, lang)

    def test_full_run_two_languages(self):
        with FakeEngine(self.good_answer) as eng:
            code, out, err = run_main(["--url", eng.url, "--cases", str(self.cases), "--out", str(self.out),
                                       "--languages", "de,fr"])
        self.assertEqual(code, 0, err)
        self.assertEqual(len(eng.requests), 6)  # 3 ready cases x 2 languages; needs_source skipped
        self.assertEqual({r["language"] for r in eng.requests}, {"de", "fr"})
        files = list(self.out.glob("*.json"))
        self.assertEqual(len(files), 1)
        result = json.loads(files[0].read_text(encoding="utf-8"))
        m = result["metrics"]
        self.assertEqual(m["cases"]["needs_source"], 1)
        self.assertEqual(m["runs"]["total"], 6)
        self.assertEqual(m["agreement"], {"compared": 3, "identical": 3, "rate": 1.0, "differences": []})
        self.assertEqual(m["must_ask"]["rate"], 1.0)
        self.assertEqual(m["question"]["rate"], 1.0)
        self.assertEqual(m["accuracy"]["by_field"]["status"]["rate"], 1.0)
        self.assertEqual(m["accuracy"]["by_field"]["recommended"]["rate"], 1.0)
        self.assertNotIn("text-de", files[0].read_text(encoding="utf-8"))  # no texts in the results file
        self.assertIn("| Asks instead of guessing (must_ask) | 2/2 (100.0%) |", out)

    def test_engine_error_is_a_result_not_a_crash(self):
        def answer(req):
            if req["patient"].get("age_years") == 70:
                return 422, {"error": {"code": "invalid_input", "message": "synthetic", "field": "patient"}}
            return self.good_answer(req)

        with FakeEngine(answer) as eng:
            code, out, err = run_main(["--url", eng.url, "--cases", str(self.cases), "--no-write"])
        self.assertEqual(code, 0, err)
        self.assertIn("3 runs, 3 failed", out)
        self.assertIn("ERROR http 422", out)
        self.assertFalse(self.out.exists())

    def test_filters(self):
        with FakeEngine(self.good_answer) as eng:
            code, _, err = run_main(["--url", eng.url, "--cases", str(self.cases), "--no-write",
                                     "--group", "trap"])
        self.assertEqual(code, 0, err)
        self.assertEqual(len(eng.requests), 1)

    def test_unreachable_engine_is_a_harness_error(self):
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()
        code, _, err = run_main(["--url", f"http://127.0.0.1:{port}", "--cases", str(self.cases), "--no-write"])
        self.assertEqual(code, 2)
        self.assertIn("navigator.server", err)
        self.assertIn("DATAPACK_DIR", err)

    def test_table_missing_is_a_harness_error(self):
        def answer(req):
            return 503, {"error": {"code": "table_missing", "message": "set DATAPACK_DIR", "field": None}}

        with FakeEngine(answer) as eng:
            code, _, err = run_main(["--url", eng.url, "--cases", str(self.cases), "--no-write"])
        self.assertEqual(code, 2)
        self.assertIn("table_missing", err)

    def test_invalid_cases_stop_the_run(self):
        (self.cases / "counter" / "bad.json").write_text(json.dumps(case_dict(id="bad-1", group="nope")),
                                                         encoding="utf-8")
        code, _, err = run_main(["--url", "http://127.0.0.1:9", "--cases", str(self.cases), "--no-write"])
        self.assertEqual(code, 2)
        self.assertIn("group must be", err)


if __name__ == "__main__":
    unittest.main()
