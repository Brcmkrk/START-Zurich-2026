"""Results file and Markdown summary.

The results file holds codes, rule ids, citation locations and timings, never citation quotes or other text from
the data pack: the pack stays internal and this repo goes public.
"""
from __future__ import annotations

import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path


def git_version(repo_dir: Path) -> str:
    """Short commit of the eval code, with '-dirty' when there are uncommitted changes; 'nogit' outside git."""
    try:
        sha = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=repo_dir, capture_output=True,
                             text=True, timeout=10).stdout.strip()
        dirty = subprocess.run(["git", "status", "--porcelain"], cwd=repo_dir, capture_output=True,
                               text=True, timeout=10).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return "nogit"
    if not sha:
        return "nogit"
    return f"{sha}-dirty" if dirty else sha


def write_results(out_dir: Path, payload: dict, when: datetime, version: str) -> Path:
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{when.astimezone(timezone.utc):%Y%m%d-%H%M%S}-{version}.json"
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path


def _pct(rate) -> str:
    return "n/a" if rate is None else f"{rate * 100:.1f}%"


def _frac(t: dict, num: str = "correct", den: str = "checked") -> str:
    return f"{t[num]}/{t[den]} ({_pct(t.get('rate'))})"


def markdown_summary(m: dict, run_info: dict, max_mismatches: int = 20) -> str:
    """Short ASCII Markdown summary for the terminal and for pasting into an issue."""
    c, acc, t = m["cases"], m["accuracy"], m["time_seconds"]
    lines = [
        f"## Eval run {run_info['when']} ({run_info['version']})",
        "",
        f"Engine: {run_info['transport']}; rules version: {', '.join(run_info['rules_versions']) or 'n/a'}; "
        f"languages: {run_info['languages'] or 'as in each case'}",
        f"Cases: {c['total']} total, {c['ready']} ready, {c['needs_source']} need a source (skipped); "
        f"{c['selected_ready']} ready cases run, {m['runs']['total']} runs, {m['runs']['errors']} failed",
        "",
        "| Metric | Result |",
        "|---|---|",
        f"| Verdict fields correct (all) | {_frac(acc['overall'])} |",
    ]
    for f, tally in acc["by_field"].items():
        lines.append(f"| - {f} | {_frac(tally)} |")
    lines += [
        f"| Runs with every check correct | {_frac(m['runs_fully_correct'], 'fully_correct', 'runs')} |",
        f"| Decisive question correct | {_frac(m['question'])} |",
        f"| Asks instead of guessing (must_ask) | {_frac(m['must_ask'], 'asked', 'checked')} |",
        f"| Verdicts with a citation | {_frac(m['citations'], 'with_citation', 'verdicts')} |",
        f"| DE/FR (and pair) agreement | {_frac(m['agreement'], 'identical', 'compared')} |",
        f"| Time to answer p50 / p95 / max | {t['p50']} s / {t['p95']} s / {t['max']} s (n={t['n']}) |",
        f"| Over the {t['target']:.0f} s target / timeouts | {t['over_target']} / {t['timeouts']} |",
    ]
    if acc["by_language"]:
        lines += ["", "By language: " + "; ".join(f"{k} {_frac(v)}" for k, v in acc["by_language"].items())]
    if acc["by_group"]:
        lines += ["By group: " + "; ".join(f"{k} {_frac(v)}" for k, v in acc["by_group"].items())]
    if m["mismatches"]:
        lines += ["", f"### Mismatches ({len(m['mismatches'])})", "",
                  "| Case | Lang | Vaccine | Field | Expected | Got |", "|---|---|---|---|---|---|"]
        for x in m["mismatches"][:max_mismatches]:
            lines.append(f"| {x['case']} | {x['language'] or '-'} | {x['vaccine'] or '-'} | {x['field']} | "
                         f"{x['expected']} | {x['got']} |")
        if len(m["mismatches"]) > max_mismatches:
            lines.append(f"| ... {len(m['mismatches']) - max_mismatches} more in the results file | | | | | |")
    diffs = m["agreement"]["differences"]
    if diffs:
        lines += ["", f"### Language disagreements ({len(diffs)})", ""]
        for d in diffs[:max_mismatches]:
            lines.append(f"- {d['a']} vs {d['b']}: {', '.join(d['differences'][:6])}")
    if run_info.get("results_file"):
        lines += ["", f"Full detail: {run_info['results_file']}"]
    # ASCII only, so a Windows console code page never breaks the run.
    return "\n".join(lines).encode("ascii", "replace").decode("ascii")
