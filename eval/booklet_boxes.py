#!/usr/bin/env python3
"""Audit saved booklet-reader responses; stdlib only, no reader/model calls.

Outputs only aggregate counts/shares and optional truth IoU statistics. Input content,
entry ids, coordinates and paths never appear in the report or error messages.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import json
import math
from pathlib import Path
import statistics
import subprocess
import sys
from typing import Any

EDGE_TOLERANCE = 0.02
Box = tuple[float, float, float, float]


@dataclass(frozen=True)
class BoxCheck:
    state: str
    reason: str | None = None
    box: Box | None = None


def _finite_number(value: Any) -> bool:
    # JS Number.isFinite does not coerce strings, booleans or null.
    if type(value) not in (int, float):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def check_crop(crop: Any) -> BoxCheck:
    """Mirror the lens adapter's none case, then geometry.ts checkNormalizedBox in order."""
    if crop is None:
        return BoxCheck("none")
    values = tuple(crop.get(key) for key in "xywh") if isinstance(crop, dict) else ()
    if len(values) == 4 and all(type(v) in (int, float) and v == 0 for v in values):
        return BoxCheck("none")
    if len(values) != 4 or not all(_finite_number(v) for v in values):
        return BoxCheck("invalid", "not_finite")
    x, y, width, height = map(float, values)
    if not (width > 0) or not (height > 0):
        return BoxCheck("invalid", "not_positive")
    if (x < -EDGE_TOLERANCE or y < -EDGE_TOLERANCE
            or x + width > 1 + EDGE_TOLERANCE or y + height > 1 + EDGE_TOLERANCE):
        return BoxCheck("invalid", "out_of_bounds")
    if x >= 0 and y >= 0 and x + width <= 1 and y + height <= 1:
        return BoxCheck("usable", box=(x, y, width, height))

    def clamp_axis(start: float, size: float) -> tuple[float, float] | None:
        if start < 0:
            size += start
            start = 0.0
        if start + size > 1:
            size = 1 - start
        return (start, size) if size > 0 else None

    cx, cy = clamp_axis(x, width), clamp_axis(y, height)
    if cx is None or cy is None:
        return BoxCheck("invalid", "out_of_bounds")
    return BoxCheck("usable", box=(cx[0], cy[0], cx[1], cy[1]))


def intersection_over_union(a: Box, b: Box) -> float:
    """IoU of two checked/clamped boxes; touching edges have no intersection."""
    x, y, w, h = a
    bx, by, bw, bh = b
    # Scale both axes before taking areas: identical tiny positive boxes must not underflow to IoU 0.
    sx, sy = max(w, bw), max(h, bh)
    iw = max(0.0, min(w - max(0.0, bx - x), bw - max(0.0, x - bx))) / sx
    ih = max(0.0, min(h - max(0.0, by - y), bh - max(0.0, y - by))) / sy
    intersection = iw * ih
    union = (w / sx) * (h / sy) + (bw / sx) * (bh / sy) - intersection
    return min(1.0, max(0.0, intersection / union)) if union > 0 else 0.0


def overlapping_boxes(boxes: list[Box]) -> int:
    """Count boxes with at least one IoU > 0.5 neighbour, once each, within one response."""
    overlapping = set()
    for i, box in enumerate(boxes):
        for j in range(i + 1, len(boxes)):
            if intersection_over_union(box, boxes[j]) > 0.5:
                overlapping.update((i, j))
    return len(overlapping)


class AuditError(ValueError):
    """Safe, fixed messages only: never interpolate input, paths or parser exceptions."""


def _entries(response: Any) -> list[dict]:
    if not isinstance(response, dict) or not isinstance(response.get("entries"), list):
        raise AuditError("invalid response structure")
    if not all(isinstance(entry, dict) for entry in response["entries"]):
        raise AuditError("invalid response structure")
    return response["entries"]


def _metric(count: int, total: int) -> dict:
    return {"count": count, "total": total, "share": count / total if total else None}


def summarize(responses: list[dict]) -> dict:
    """Return an allow-list of aggregate counts/shares, never ids, coordinates or entry text."""
    counts = dict.fromkeys(("none", "invalid", "usable"), 0)
    reasons = dict.fromkeys(("not_finite", "not_positive", "out_of_bounds"), 0)
    total = overlaps = 0
    for response in responses:
        usable = []
        for entry in _entries(response):
            check = check_crop(entry.get("crop"))
            total += 1
            counts[check.state] += 1
            if check.reason:
                reasons[check.reason] += 1
            if check.box is not None:
                usable.append(check.box)
        # Separate responses can be different photos: never compare their boxes.
        overlaps += overlapping_boxes(usable)
    return {
        "responses": len(responses),
        "entries": total,
        "boxes": {key: _metric(value, total) for key, value in counts.items()},
        "invalid_reasons": {key: _metric(value, total) for key, value in reasons.items()},
        "overlapping_usable": _metric(overlaps, counts["usable"]),
    }


REPO_ROOT = Path(__file__).resolve().parents[1]


def repository_roots() -> set[Path]:
    """Protect this checkout and sibling worktrees of the same repo from private output."""
    roots = {REPO_ROOT}
    try:
        result = subprocess.run(["git", "-C", str(REPO_ROOT), "worktree", "list", "--porcelain"],
                                capture_output=True, text=True, encoding="utf-8", timeout=10, check=True)
        roots.update(Path(line[9:]).resolve() for line in result.stdout.splitlines()
                     if line.startswith("worktree "))
    except (OSError, ValueError, subprocess.SubprocessError):
        raise AuditError("cannot verify repository boundaries") from None
    return roots


def output_paths(prefix: Path, synthetic: bool, roots: set[Path]) -> tuple[Path, Path]:
    # Append rather than replace a suffix: --out report.v1 -> report.v1.json/report.v1.md.
    paths = tuple(Path(str(prefix) + suffix).resolve() for suffix in (".json", ".md"))
    synthetic_results = (REPO_ROOT / "eval" / "results").resolve()
    for path in paths:
        if any(path.is_relative_to(root) for root in roots):
            if not synthetic or not path.is_relative_to(synthetic_results):
                raise AuditError("repository output requires --synthetic and eval/results")
    return paths


def response_files(inputs: list[Path], excluded: set[Path]) -> list[Path]:
    """Expand immediate *.json children; deduplicate resolved input paths."""
    found = set()
    for item in inputs:
        item = item.resolve()
        if item.is_dir():
            candidates = sorted(item.glob("*.json"))
        elif item.is_file():
            if item in excluded:
                raise AuditError("an explicit input conflicts with output or truth")
            candidates = [item]
        else:
            raise AuditError("an input path is unavailable")
        for candidate in candidates:
            candidate = candidate.resolve()
            if candidate not in excluded and candidate.is_file():
                found.add(candidate)
    if not found:
        raise AuditError("no response files found")
    return sorted(found)


def load_json(path: Path) -> Any:
    # Accept UTF-8 with a BOM from Windows tools, and NaN/Infinity so they can be classified invalid.
    def unique_keys(pairs):
        value = {}
        for key, item in pairs:
            if key in value:
                raise AuditError("duplicate JSON keys")
            value[key] = item
        return value

    try:
        return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_keys)
    except (OSError, ValueError, RecursionError):
        raise AuditError("cannot read valid JSON") from None


def truth_metrics(responses: dict[str, dict], truth: Any) -> dict:
    """Score every supplied truth box; no file names or entry ids leave this function."""
    if not isinstance(truth, dict) or any(not isinstance(value, dict) for value in truth.values()):
        raise AuditError("invalid truth structure")
    unmatched = sum(len(entries) for name, entries in truth.items() if name not in responses)
    if any(name not in responses for name in truth):
        raise AuditError(f"unmatched truth references: {unmatched}")
    scores = []
    zeros = dict.fromkeys(("missing", "none", "invalid"), 0)
    for name, entries in truth.items():
        predictions = {}
        for entry in _entries(responses[name]):
            entry_id = entry.get("id")
            if not isinstance(entry_id, str) or not entry_id or entry_id in predictions:
                raise AuditError("response entry ids must be nonempty and unique for truth scoring")
            predictions[entry_id] = check_crop(entry.get("crop"))
        for entry_id, value in entries.items():
            checked_truth = check_crop(value)
            if checked_truth.state != "usable":
                raise AuditError("invalid truth box")
            if entry_id not in predictions:
                scores.append(0.0)
                zeros["missing"] += 1
                continue
            prediction = predictions[entry_id]
            if prediction.box is None:
                scores.append(0.0)
                zeros[prediction.state] += 1
            else:
                scores.append(intersection_over_union(prediction.box, checked_truth.box))
    count = sum(score >= 0.5 for score in scores)
    return {"n": len(scores), "median_iou": statistics.median(scores) if scores else None,
            "iou_at_least_0_5": _metric(count, len(scores)), "zero_iou_prediction_counts": zeros}


def markdown(summary: dict) -> str:
    """Render only the numeric allow-list; never interpolate input-derived text."""
    def row(label, metric):
        share = "n/a" if metric["share"] is None else f"{metric['share']:.1%}"
        return f"| {label} | {metric['count']} | {metric['total']} | {share} |"

    lines = ["# Booklet crop box audit", "",
             f"Responses: {summary['responses']}; entries: {summary['entries']}.", "",
             "| Metric | Count | Denominator | Share |", "|---|---:|---:|---:|"]
    for state in ("none", "invalid", "usable"):
        lines.append(row(state, summary["boxes"][state]))
    for reason in ("not_finite", "not_positive", "out_of_bounds"):
        lines.append(row(reason, summary["invalid_reasons"][reason]))
    lines.append(row("usable with another box at IoU > 0.5", summary["overlapping_usable"]))
    lines += ["", "Geometry shares use all entries; overlap share uses usable boxes.",
              "Usable means geometry only; it does not establish correct row localization."]
    truth = summary.get("truth")
    if truth is None:
        lines += ["No truth supplied: localization accuracy is not measured."]
    else:
        lines += ["", "| Truth metric | Count | Denominator | Share |", "|---|---:|---:|---:|",
                  row("truth IoU >= 0.5", truth["iou_at_least_0_5"]),
                  "", f"Truth entries: {truth['n']}; median IoU: "
                  + ("n/a" if truth["median_iou"] is None else f"{truth['median_iou']:.4f}") + ".",
                  "", "| IoU-zero prediction reason | Count |", "|---|---:|"]
        for reason in ("missing", "none", "invalid"):
            lines.append(f"| {reason} | {truth['zero_iou_prediction_counts'][reason]} |")
        lines += ["", "Truth scoring covers supplied truth entries only; it is not booklet extraction accuracy."]
    return "\n".join(lines) + "\n"


class SafeArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        # argparse's default embeds arbitrary argument values, which may be private paths.
        raise AuditError("invalid arguments; use --help")


def main(argv: list[str] | None = None) -> int:
    parser = SafeArgumentParser(description="Audit crop geometry; output contains aggregate numbers only.")
    parser.add_argument("inputs", nargs="+", type=Path, help="response files or folders (immediate *.json files)")
    parser.add_argument("--truth", type=Path, help="truth JSON keyed by response basename, then entry id")
    parser.add_argument("--out", type=Path, required=True, help="output prefix; writes PREFIX.json and PREFIX.md")
    parser.add_argument("--synthetic", action="store_true", help="assert ALL inputs are synthetic; allow eval/results output")
    try:
        args = parser.parse_args(argv)
        paths = output_paths(args.out, args.synthetic, repository_roots())
        excluded = set()
        if args.truth:
            excluded.add(args.truth.resolve())
        files = response_files(args.inputs, excluded)
        # Never overwrite inputs, including a truth file passed separately.
        if any(path in set(files) or (args.truth and path == args.truth.resolve()) for path in paths):
            raise AuditError("output would overwrite input")
        responses = [load_json(path) for path in files]
        summary = summarize(responses)
        summary["truth"] = None
        if args.truth:
            names = [path.name for path in files]
            if len(set(names)) != len(names):
                raise AuditError("duplicate response basenames with --truth")
            summary["truth"] = truth_metrics(dict(zip(names, responses)), load_json(args.truth))
        report = markdown(summary)
        paths[0].parent.mkdir(parents=True, exist_ok=True)
        paths[0].write_text(json.dumps(summary, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        paths[1].write_text(report, encoding="utf-8")
        print(report, end="")
        return 0
    except AuditError as error:
        print(f"error: {error}", file=sys.stderr)
    except (OSError, ValueError, RecursionError, RuntimeError):
        # Do not echo OS/JSON exceptions: they can contain file names or entry contents.
        print("error: cannot complete audit", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
