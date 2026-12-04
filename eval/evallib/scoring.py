"""Compare engine answers with the expected answers of each case, and aggregate the metrics.

Definitions (also in eval/README.md):
- A field is checked only when the case gives a non-null expected value for it.
- A run that failed (HTTP error, timeout) counts every checked field as wrong (got = "ERROR ...").
- must_ask: the run passes if the response has a question, or if every targeted vaccine (the vaccines named in
  "expected", else all vaccines in the response) shows needs_info/doctor_needed in a verdict or
  info_missing/doctor_needed as its status.
- Citations present: share of verdicts in successful responses that carry at least one citation (recommended,
  pharmacy, both coverage verdicts per vaccine, and coadministration when present).
- DE/FR agreement: two runs agree when every status, verdict value, rule_id, citation (doc_id, page, section),
  the question field, its option values and its "changes" list are identical. Texts may differ.
- Percentiles use the nearest-rank method.
"""
from __future__ import annotations

import math
from collections import defaultdict

from .contract import ASK_STATUS_VALUES, ASK_VERDICT_VALUES, FIELDS, TARGET_SECONDS, VERDICT_PATHS


def _vaccine_map(response: dict) -> dict:
    return {v.get("vaccine"): v for v in (response.get("vaccines") or []) if isinstance(v, dict)}


def _verdict(vac: dict, field: str) -> dict | None:
    node = vac
    for key in VERDICT_PATHS[field]:
        node = node.get(key) if isinstance(node, dict) else None
    return node if isinstance(node, dict) else None


def get_value(vac: dict | None, field: str):
    """The code the engine returned for one checkable field of one vaccine (None if absent)."""
    if not isinstance(vac, dict):
        return None
    if field == "status":
        return vac.get("status")
    verdict = _verdict(vac, field)
    return verdict.get("value") if verdict else None


def _question_field(response: dict | None):
    q = (response or {}).get("question")
    return q.get("field") if isinstance(q, dict) else None


def score_run(case, run) -> dict:
    """Score one run of one case. Returns field checks, question check, must_ask check and citation counts."""
    response = run.response
    error = None if run.ok else (run.outcome.error or "error")
    vacs = _vaccine_map(response) if response else {}

    checks = []
    for vid, fields in case.expected.items():
        for f in FIELDS:
            exp = fields.get(f)
            if exp is None:
                continue
            if error:
                got = f"ERROR {error}"
            elif vid not in vacs:
                got = "MISSING vaccine in response"
            else:
                got = get_value(vacs[vid], f)
            checks.append({"vaccine": vid, "field": f, "expected": exp, "got": got, "ok": got == exp})

    question = None
    if case.checks_question:
        exp = case.expected_question_field
        got = f"ERROR {error}" if error else _question_field(response)
        question = {"expected": exp, "got": got, "ok": (not error) and got == exp}

    must_ask = None
    if case.must_ask:
        if error:
            must_ask = {"ok": False, "why": f"ERROR {error}"}
        elif _question_field(response) is not None:
            must_ask = {"ok": True, "why": f"asked: {_question_field(response)}"}
        else:
            targets = list(case.expected) or list(vacs)
            not_asking = []
            for vid in targets:
                vac = vacs.get(vid)
                if vac is None:
                    not_asking.append(f"{vid}: missing")
                    continue
                values = [get_value(vac, f) for f in VERDICT_PATHS]
                if vac.get("status") in ASK_STATUS_VALUES or any(v in ASK_VERDICT_VALUES for v in values):
                    continue
                not_asking.append(f"{vid}: status {vac.get('status')}, verdicts {values}")
            if not targets:
                must_ask = {"ok": False, "why": "no vaccines in the response"}
            elif not_asking:
                must_ask = {"ok": False, "why": "answered without asking: " + "; ".join(not_asking)}
            else:
                must_ask = {"ok": True, "why": "held back the answer (needs_info/doctor_needed)"}

    citations = {"verdicts": 0, "with_citation": 0, "missing": []}
    if response:
        for vid, vac in vacs.items():
            for f in VERDICT_PATHS:
                v = _verdict(vac, f)
                if v is None:
                    continue
                citations["verdicts"] += 1
                if v.get("citations"):
                    citations["with_citation"] += 1
                else:
                    citations["missing"].append(f"{vid}.{f}")
        co = response.get("coadministration")
        if isinstance(co, dict):
            citations["verdicts"] += 1
            if co.get("citations"):
                citations["with_citation"] += 1
            else:
                citations["missing"].append("coadministration")

    return {"case": case.id, "language": run.language, "error": error, "seconds": run.outcome.seconds,
            "checks": checks, "question": question, "must_ask": must_ask, "citations": citations}


def _cite_key(c) -> list:
    if not isinstance(c, dict):
        return [None, None, None]
    return [c.get("doc_id"), c.get("page"), c.get("section")]


def _verdict_sig(v) -> dict | None:
    if not isinstance(v, dict):
        return None
    return {"value": v.get("value"), "rule_id": v.get("rule_id"),
            "citations": [_cite_key(c) for c in (v.get("citations") or [])]}


def signature(response: dict) -> dict:
    """The language-independent part of an answer: codes, rule ids and citation locations, no texts."""
    vacs = {}
    for vid, vac in sorted(_vaccine_map(response).items(), key=lambda kv: str(kv[0])):
        entry = {"status": vac.get("status"), "next_due": vac.get("next_due")}
        for f in VERDICT_PATHS:
            entry[f] = _verdict_sig(_verdict(vac, f))
        vacs[vid] = entry
    q = response.get("question")
    qsig = None
    if isinstance(q, dict):
        qsig = {"field": q.get("field"),
                "options": [o.get("value") if isinstance(o, dict) else o for o in (q.get("options") or [])],
                "changes": sorted(q.get("changes") or [])}
    return {"vaccines": vacs, "question": qsig, "coadministration": _verdict_sig(response.get("coadministration"))}


def diff_signatures(a, b, path: str = "") -> list:
    """Paths where two signatures differ, e.g. 'vaccines.influenza.pharmacy.rule_id'."""
    if isinstance(a, dict) and isinstance(b, dict):
        out = []
        for k in sorted(set(a) | set(b), key=str):
            out += diff_signatures(a.get(k), b.get(k), f"{path}.{k}" if path else str(k))
        return out
    return [] if a == b else [path or "(root)"]


def percentile(values: list, p: float):
    """Nearest-rank percentile (p in 0..100); None for an empty list."""
    vals = sorted(values)
    if not vals:
        return None
    rank = max(1, math.ceil(p / 100.0 * len(vals)))
    return vals[min(rank, len(vals)) - 1]


def _rate(num: int, den: int):
    return round(num / den, 4) if den else None


def _tally() -> dict:
    return {"checked": 0, "correct": 0}


def agreements(cases: list, runs: list) -> list:
    """Compare runs of the same case across languages, and runs of explicit pairs (case.pair)."""
    by_case = defaultdict(list)
    for r in runs:
        by_case[r.case_id].append(r)
    out = []

    def compare(label_a, run_a, label_b, run_b, kind):
        if not (run_a.ok and run_b.ok):
            out.append({"kind": kind, "a": label_a, "b": label_b, "identical": False,
                        "differences": ["one of the runs failed"]})
            return
        diffs = diff_signatures(signature(run_a.response), signature(run_b.response))
        out.append({"kind": kind, "a": label_a, "b": label_b, "identical": not diffs, "differences": diffs})

    for cid, rs in by_case.items():
        base = rs[0]
        for other in rs[1:]:
            compare(f"{cid}[{base.language}]", base, f"{cid}[{other.language}]", other, "languages")

    by_id = {c.id: c for c in cases}
    seen = set()
    for c in cases:
        if not c.pair or c.pair not in by_id:
            continue
        key = tuple(sorted((c.id, c.pair)))
        if key in seen:
            continue
        seen.add(key)
        ra, rb = by_case.get(c.id), by_case.get(c.pair)
        if not ra or not rb:
            continue  # one side not ready or filtered out
        compare(f"{c.id}[{ra[0].language}]", ra[0], f"{c.pair}[{rb[0].language}]", rb[0], "pair")
    return out


def aggregate(all_cases: list, selected: list, runs: list, scored: list, agreement: list) -> dict:
    overall, by_field = _tally(), defaultdict(_tally)
    by_lang, by_group = defaultdict(_tally), defaultdict(_tally)
    group_of = {c.id: c.group for c in selected}
    mismatches = []
    full = {"runs": 0, "fully_correct": 0}
    q, ask, cites = _tally(), {"checked": 0, "asked": 0}, {"verdicts": 0, "with_citation": 0}
    errors = []

    for s in scored:
        lang = s["language"] or "default"
        if s["error"]:
            errors.append({"case": s["case"], "language": s["language"], "error": s["error"]})
        run_ok, run_checked = True, False
        for ch in s["checks"]:
            run_checked = True
            for t in (overall, by_field[ch["field"]], by_lang[lang], by_group[group_of.get(s["case"], "?")]):
                t["checked"] += 1
                t["correct"] += int(ch["ok"])
            if not ch["ok"]:
                run_ok = False
                mismatches.append({"case": s["case"], "language": s["language"], "vaccine": ch["vaccine"],
                                   "field": ch["field"], "expected": ch["expected"], "got": ch["got"]})
        if s["question"] is not None:
            run_checked = True
            q["checked"] += 1
            q["correct"] += int(s["question"]["ok"])
            if not s["question"]["ok"]:
                run_ok = False
                mismatches.append({"case": s["case"], "language": s["language"], "vaccine": None,
                                   "field": "question", "expected": s["question"]["expected"],
                                   "got": s["question"]["got"]})
        if s["must_ask"] is not None:
            run_checked = True
            ask["checked"] += 1
            ask["asked"] += int(s["must_ask"]["ok"])
            if not s["must_ask"]["ok"]:
                run_ok = False
                mismatches.append({"case": s["case"], "language": s["language"], "vaccine": None,
                                   "field": "must_ask", "expected": "ask or hold back",
                                   "got": s["must_ask"]["why"]})
        if run_checked:
            full["runs"] += 1
            full["fully_correct"] += int(run_ok)
        cites["verdicts"] += s["citations"]["verdicts"]
        cites["with_citation"] += s["citations"]["with_citation"]

    times = [s["seconds"] for s in scored if s["seconds"] is not None]
    timeouts = sum(1 for s in scored if s["error"] == "timeout")

    def with_rate(t):
        return {**t, "rate": _rate(t["correct"], t["checked"])}

    by_group_cases = defaultdict(lambda: {"ready": 0, "needs_source": 0})
    for c in all_cases:
        by_group_cases[c.group][c.status] += 1
    identical = sum(1 for a in agreement if a["identical"])

    return {
        "cases": {
            "total": len(all_cases),
            "ready": sum(1 for c in all_cases if c.ready),
            "needs_source": sum(1 for c in all_cases if not c.ready),
            "selected_ready": sum(1 for c in selected if c.ready),
            "by_group": {g: dict(v) for g, v in sorted(by_group_cases.items())},
        },
        "runs": {"total": len(scored), "errors": len(errors)},
        "accuracy": {
            "overall": with_rate(overall),
            "by_field": {f: with_rate(by_field[f]) for f in FIELDS if by_field[f]["checked"]},
            "by_language": {k: with_rate(v) for k, v in sorted(by_lang.items())},
            "by_group": {k: with_rate(v) for k, v in sorted(by_group.items())},
        },
        "runs_fully_correct": {**full, "rate": _rate(full["fully_correct"], full["runs"])},
        "question": with_rate(q),
        "must_ask": {**ask, "rate": _rate(ask["asked"], ask["checked"])},
        "citations": {**cites, "rate": _rate(cites["with_citation"], cites["verdicts"])},
        "agreement": {"compared": len(agreement), "identical": identical,
                      "rate": _rate(identical, len(agreement)),
                      "differences": [a for a in agreement if not a["identical"]]},
        "time_seconds": {
            "n": len(times),
            "p50": round(percentile(times, 50), 3) if times else None,
            "p95": round(percentile(times, 95), 3) if times else None,
            "max": round(max(times), 3) if times else None,
            "target": TARGET_SECONDS,
            "over_target": sum(1 for t in times if t > TARGET_SECONDS),
            "timeouts": timeouts,
        },
        "errors": errors,
        "mismatches": mismatches,
    }
