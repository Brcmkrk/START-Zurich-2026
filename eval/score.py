#!/usr/bin/env python3
"""Score the vaccine navigator against the eval cases (issue #8). Every accuracy, agreement and timing number in the
pitch comes from this script (AGENTS.md section 7, docs/PITCH.md section 4).

    python eval/score.py --validate                      # check the case files only, no engine needed
    python eval/score.py --url http://127.0.0.1:8000     # run all ready cases over HTTP
    python eval/score.py --languages de,fr               # run each case in DE and FR and compare the answers
    python eval/score.py --inprocess --backend ../START-Zurich-2026-engine/backend   # no server, import the engine

Exit code 0 when the run completed (mismatches are results, not failures); 2 on harness errors: invalid case files,
engine unreachable, cantonal table not loaded, bad backend path. Standard library only, Python 3.9+.
"""
from __future__ import annotations

import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parent
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

from evallib.cases import load_cases, select  # noqa: E402
from evallib.contract import LANGUAGES  # noqa: E402
from evallib.report import git_version, markdown_summary, write_results  # noqa: E402
from evallib.runner import HarnessError, HttpTransport, InProcessTransport, run_cases  # noqa: E402
from evallib.scoring import agreements, aggregate, score_run, signature  # noqa: E402

HARNESS_ERROR = 2


def _csv(values) -> list:
    out = []
    for v in values or []:
        out += [x.strip() for x in v.split(",") if x.strip()]
    return out


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description="Score the navigator engine against eval/cases.")
    ap.add_argument("--cases", type=Path, default=EVAL_DIR / "cases", help="folder with case files (default eval/cases)")
    ap.add_argument("--validate", action="store_true", help="only validate the case files; no engine needed")
    ap.add_argument("--url", default="http://127.0.0.1:8000", help="engine base URL (default http://127.0.0.1:8000)")
    ap.add_argument("--inprocess", action="store_true", help="import the engine instead of calling it over HTTP")
    ap.add_argument("--backend", type=Path, default=EVAL_DIR.parent / "backend",
                    help="backend folder with navigator/ for --inprocess (default ./backend)")
    ap.add_argument("--group", action="append", help="only these groups (repeat or comma-separate)")
    ap.add_argument("--id", action="append", help="only these case ids (repeat or comma-separate)")
    ap.add_argument("--languages", help="run every case in each of these languages, e.g. de,fr")
    ap.add_argument("--timeout", type=float, default=60.0, help="seconds per request before it counts as a timeout")
    ap.add_argument("--out", type=Path, default=EVAL_DIR / "results", help="folder for the results file")
    ap.add_argument("--no-write", action="store_true", help="do not write a results file")
    return ap.parse_args(argv)


def _print(text: str = "", err: bool = False) -> None:
    stream = sys.stderr if err else sys.stdout
    try:
        print(text, file=stream)
    except UnicodeEncodeError:
        print(text.encode("ascii", "replace").decode("ascii"), file=stream)


def validate(cases_dir: Path) -> int:
    res = load_cases(cases_dir)
    for e in res.errors:
        _print(f"invalid: {e}", err=True)
    ready = sum(1 for c in res.cases if c.ready)
    groups = {}
    for c in res.cases:
        groups[c.group] = groups.get(c.group, 0) + 1
    by_group = ", ".join(f"{g} {n}" for g, n in sorted(groups.items())) or "none"
    _print(f"{len(res.cases)} valid cases in {res.files} files under {cases_dir} "
           f"({ready} ready, {len(res.cases) - ready} needs_source; by group: {by_group}); "
           f"{len(res.errors)} problems")
    return HARNESS_ERROR if res.errors else 0


def main(argv=None) -> int:
    args = parse_args(argv)
    if args.validate:
        return validate(args.cases)

    languages = _csv([args.languages]) if args.languages else None
    bad = [x for x in languages or [] if x not in LANGUAGES]
    if bad:
        _print(f"error: unknown languages {bad}; use {', '.join(LANGUAGES)}", err=True)
        return HARNESS_ERROR

    loaded = load_cases(args.cases)
    if loaded.errors:
        for e in loaded.errors:
            _print(f"invalid: {e}", err=True)
        _print(f"error: {len(loaded.errors)} problems in the case files; fix them (see --validate) before scoring.",
               err=True)
        return HARNESS_ERROR
    selected = select(loaded.cases, set(_csv(args.group)), set(_csv(args.id)))
    ready = [c for c in selected if c.ready]
    if not ready:
        _print(f"No ready cases to run ({len(loaded.cases)} loaded, {len(selected)} selected). Nothing measured.")
        return 0

    try:
        transport = InProcessTransport(args.backend) if args.inprocess else HttpTransport(args.url, args.timeout)
        meta = transport.meta()
        runs = run_cases(ready, transport, languages)
    except HarnessError as e:
        _print(f"error: {e}", err=True)
        return HARNESS_ERROR

    by_id = {c.id: c for c in selected}
    scored = [score_run(by_id[r.case_id], r) for r in runs]
    agreement = agreements(ready, runs)
    metrics = aggregate(loaded.cases, selected, runs, scored, agreement)

    when = datetime.now(timezone.utc)
    version = git_version(EVAL_DIR)
    rules_versions = sorted({r.response.get("rules_version") for r in runs if r.ok and r.response.get("rules_version")})
    run_info = {
        "when": when.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "version": version,
        "transport": transport.describe(),
        "rules_versions": rules_versions,
        "engine_today": meta.get("today"),
        "languages": ",".join(languages) if languages else None,
        "filters": {"group": _csv(args.group), "id": _csv(args.id)},
        "python": sys.version.split()[0],
    }
    detail = [{
        "case": r.case_id, "language": r.language, "http_status": r.outcome.status, "seconds": r.outcome.seconds,
        "error": r.outcome.error, "decision_id": (r.response or {}).get("decision_id"),
        "signature": signature(r.response) if r.ok else None,
        "score": s,
    } for r, s in zip(runs, scored)]

    if not args.no_write:
        path = write_results(args.out, {"run": run_info, "metrics": metrics, "runs": detail}, when, version)
        try:
            run_info["results_file"] = str(path.relative_to(EVAL_DIR.parent))
        except ValueError:
            run_info["results_file"] = str(path)
    _print(markdown_summary(metrics, run_info))
    return 0


if __name__ == "__main__":
    sys.exit(main())
