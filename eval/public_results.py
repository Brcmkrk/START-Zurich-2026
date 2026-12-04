#!/usr/bin/env python3
"""Make a results file safe to commit to the public repo (issue #38).

score.py's results file keeps, per run, citation locations whose "section" can carry cantonal-table text, engine
error messages and decision ids, so it stays gitignored. This script copies only an allow-list from one or more of
those files: metrics (counts, rates, timings), case ids, expected vs got codes, and run facts (time, eval commit,
languages, command line, engine commit). Anything else, including every citation and every message text, is dropped.

    python eval/public_results.py RAW_DE.json RAW_FR.json \
        --command "python eval/score.py --url http://127.0.0.1:8000 --languages de" \
        --command "python eval/score.py --url http://127.0.0.1:8000 --languages fr" \
        --engine-commit <sha> --engine-branch task/2-engine --out eval/results/<date>-baseline.json

Standard library only.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

RUN_KEYS = ("when", "version", "transport", "languages", "filters", "engine_today", "python")
TALLY_KEYS = ("checked", "correct", "rate")
_ERROR = re.compile(r"^(ERROR )?(timeout|http \d{3})")


def _pick(d: dict, keys) -> dict:
    return {k: d[k] for k in keys if k in d}


def _error_code(text):
    """'http 422: invalid_input: <engine message>' -> 'http 422'; the engine's message text is dropped."""
    if text is None:
        return None
    m = _ERROR.match(str(text))
    return (m.group(1) or "") + m.group(2) if m else "error"


def _got(value):
    if isinstance(value, str) and value.startswith("ERROR"):
        return _error_code(value)
    return value


def _tallies(d: dict) -> dict:
    return {k: _pick(v, TALLY_KEYS) for k, v in d.items()}


def strip_metrics(m: dict) -> dict:
    acc = m["accuracy"]
    return {
        "cases": m["cases"],
        "runs": _pick(m["runs"], ("total", "errors")),
        "accuracy": {"overall": _pick(acc["overall"], TALLY_KEYS), "by_field": _tallies(acc["by_field"]),
                     "by_language": _tallies(acc["by_language"]), "by_group": _tallies(acc["by_group"])},
        "runs_fully_correct": _pick(m["runs_fully_correct"], ("runs", "fully_correct", "rate")),
        "question": _pick(m["question"], TALLY_KEYS),
        "must_ask": _pick(m["must_ask"], ("checked", "asked", "rate")),
        "citations": _pick(m["citations"], ("verdicts", "with_citation", "rate")),
        "agreement": {**_pick(m["agreement"], ("compared", "identical", "rate")),
                      # signature paths such as 'vaccines.covid19.pharmacy.rule_id', never values or citations
                      "differences": [{"kind": d.get("kind"), "a": d.get("a"), "b": d.get("b"),
                                       "paths": [p for p in d.get("differences", []) if isinstance(p, str)]}
                                      for d in m["agreement"].get("differences", [])]},
        "time_seconds": _pick(m["time_seconds"], ("n", "p50", "p95", "max", "target", "over_target", "timeouts")),
        "errors": [{"case": e.get("case"), "language": e.get("language"), "error": _error_code(e.get("error"))}
                   for e in m.get("errors", [])],
        "mismatches": [{"case": x.get("case"), "language": x.get("language"), "vaccine": x.get("vaccine"),
                        "field": x.get("field"), "expected": x.get("expected"), "got": _got(x.get("got"))}
                       for x in m.get("mismatches", [])],
    }


def strip_results(payload: dict, command: str | None = None) -> dict:
    """One raw score.py results payload -> the public part. Per-run detail (signatures, citations) is dropped."""
    m = payload["metrics"]
    failing = sorted({x["case"] for x in m.get("mismatches", [])} | {e["case"] for e in m.get("errors", [])})
    return {"run": {**_pick(payload["run"], RUN_KEYS), "command": command},
            "metrics": strip_metrics(m), "failing_case_ids": failing}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Write a public-safe copy of score.py results files.")
    ap.add_argument("files", nargs="+", type=Path, help="raw results files written by eval/score.py")
    ap.add_argument("--command", action="append", default=[], help="command line of each file, in the same order")
    ap.add_argument("--engine-commit", required=True, help="full commit hash of the engine that answered")
    ap.add_argument("--engine-branch", default="task/2-engine")
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args(argv)
    if a.command and len(a.command) != len(a.files):
        print("error: give one --command per file, or none", file=sys.stderr)
        return 2
    commands = a.command or [None] * len(a.files)
    runs = [strip_results(json.loads(f.read_text(encoding="utf-8")), c) for f, c in zip(a.files, commands)]
    out = {"engine": {"branch": a.engine_branch, "commit": a.engine_commit,
                      "data": "data pack read by the engine from DATAPACK_DIR outside the repo; nothing copied"},
           "runs": runs}
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(out, indent=2, ensure_ascii=True) + "\n", encoding="utf-8")
    print(f"wrote {a.out} ({len(runs)} runs)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
