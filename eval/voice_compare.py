#!/usr/bin/env python3
"""Compare voice_score.py runs of the same personas under different audio conditions (issues #14, #43), for example
16 kHz clips against their telephone copies (eval/voice/telephone_clips.py), and write a file that is safe to commit.

    python eval/voice_compare.py RUN_16K.json RUN_TEL.json --label "16 kHz" --label "8 kHz telephone" \
        --note "synthetic Piper voices, cleaner than real callers" --out eval/results/<date>-voice-telephone

Writes <out>.json and <out>.md with metrics only: per condition and group the word error rate, fields correct and
seconds to transcript; per item the same numbers and the wrong fields (expected vs got). Transcripts, the fields read
and the requests stay in the gitignored run files. Items line up by persona, group and speaker, where a telephone copy
(<speaker>-tel, or tel without a speaker) lines up with its source clip. Standard library only.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parent
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

from evallib.scoring import percentile  # noqa: E402

GROUPS = ("de", "fr", "gsw")
RUN_KEYS = ("when", "version", "mode", "backend", "stt", "clips", "groups", "personas", "network", "python")


def _speaker_root(speaker):
    if speaker in (None, "", "tel"):
        return "-"
    return speaker[:-4] if speaker.endswith("-tel") else speaker


def item_key(rec: dict) -> str:
    return f"{rec['clip_id']}_{rec['group']}_{_speaker_root(rec.get('speaker'))}"


def _rate(num, den):
    return round(num / den, 4) if den else None


def condition_metrics(items: list) -> dict:
    out = {}
    for g in GROUPS:
        recs = [r for r in items if r["group"] == g]
        wers = [r["wer"] for r in recs if r.get("wer")]
        words, errors = sum(w["ref_words"] for w in wers), sum(w["errors"] for w in wers)
        fields = [row for r in recs for row in r["fields"]]
        secs = [r["seconds"]["transcript"] for r in recs if r["seconds"]["transcript"] is not None]
        audio = sum(r["audio_seconds"] or 0 for r in recs if r["seconds"]["transcript"] is not None)
        out[g] = {
            "clips": len(recs), "failed": sum(1 for r in recs if r["error"]),
            "wer": {"rate": _rate(errors, words), "errors": errors, "ref_words": words, "clips": len(wers),
                    **{k: sum(w[k] for w in wers) for k in ("substitutions", "deletions", "insertions")}},
            "fields": {"correct": sum(1 for row in fields if row["correct"]), "checked": len(fields),
                       "rate": _rate(sum(1 for row in fields if row["correct"]), len(fields))},
            "seconds_to_transcript": {"n": len(secs), "p50": percentile(secs, 50), "p95": percentile(secs, 95),
                                      "max": max(secs) if secs else None, "unit": "s"},
            "audio_seconds": round(audio, 3),
            "real_time_factor": round(sum(secs) / audio, 4) if audio and secs else None,
        }
    return out


def item_rows(items: list) -> dict:
    rows = {}
    for r in items:
        rows[item_key(r)] = {
            "item": r["item"], "clip_id": r["clip_id"], "group": r["group"], "audio_seconds": r["audio_seconds"],
            "error": "failed" if r["error"] else None, "wer": r.get("wer"),
            "fields_correct": sum(1 for row in r["fields"] if row["correct"]), "fields_checked": len(r["fields"]),
            "seconds_to_transcript": r["seconds"]["transcript"],
            "wrong_fields": [{"field": row["field"], "expected": row["expected"],
                              "got": row["got"] if row["heard"] else None, "heard": row["heard"]}
                             for row in r["fields"] if not row["correct"]],
        }
    return rows


def compare(runs: list, labels: list, note: str | None, without: list | None = None) -> dict:
    """without: personas (p07, ...) also left out in a second set of metrics, e.g. a line that switches language."""
    conditions = []
    for label, run in zip(labels, runs):
        info = {k: run["run"].get(k) for k in RUN_KEYS if k in run["run"]}
        cond = {"label": label, "run": info, "metrics": condition_metrics(run["items"])}
        if without:
            cond["metrics_without"] = condition_metrics([r for r in run["items"] if r["clip_id"] not in without])
        cond["items"] = item_rows(run["items"])
        conditions.append(cond)
    return {"about": "voice_compare.py: the same personas under different audio conditions; metrics only, no audio "
                     "and no transcripts", "note": note, "without": without or [], "conditions": conditions}


def _pctf(rate) -> str:
    return "n/a" if rate is None else f"{rate * 100:.1f}%"


def markdown(payload: dict, title: str) -> str:
    conds = payload["conditions"]
    lines = [f"# {title}", ""]
    if payload["note"]:
        lines += [f"**{payload['note']}**", ""]
    lines += ["Made by `eval/voice_compare.py` from `eval/voice_score.py` runs. Every number below has its N.", ""]
    for c in conds:
        run, stt = c["run"], c["run"].get("stt") or {}
        stt_text = (f"{stt.get('engine')} {stt.get('version')} `{stt.get('model')}` ({stt.get('device')}, "
                    f"{stt.get('compute_type')}, beam {stt.get('beam_size')}, cpu_threads {stt.get('cpu_threads')}, "
                    f"language fixed per clip, VAD off) on {stt.get('cpu')} ({stt.get('logical_cpus')} logical CPUs), "
                    f"model load {stt.get('load_seconds')} s") if stt else run.get("backend", {}).get("transcribe")
        lines.append(f"- **{c['label']}**: run {run.get('when')} at eval commit {run.get('version')}, "
                     f"{run.get('clips')} clips; speech-to-text: {stt_text}; fields: "
                     f"`{(run.get('backend') or {}).get('fields')}`.")
    lines += ["", "| Group | Condition | Clips (failed) | Word error rate | Fields correct | "
                  "Seconds to transcript p50 / p95 / max | Real-time factor |",
              "|---|---|---|---|---|---|---|"]
    sets = [("metrics", "")]
    if payload.get("without"):
        sets.append(("metrics_without", f" without {', '.join(payload['without'])}"))
    for key, suffix in sets:
        for g in GROUPS:
            for c in conds:
                m = c[key][g]
                if not m["clips"]:
                    lines.append(f"| {g}{suffix} | {c['label']} | 0 | not covered (no clips) | - | - | - |")
                    continue
                w, f, s = m["wer"], m["fields"], m["seconds_to_transcript"]
                secs = "n/a" if not s["n"] else f"{s['p50']:.2f} / {s['p95']:.2f} / {s['max']:.2f} s (N={s['n']})"
                lines.append(f"| {g}{suffix} | {c['label']} | {m['clips']} ({m['failed']}) | {_pctf(w['rate'])} "
                             f"({w['errors']}/{w['ref_words']} words; S {w['substitutions']}, D {w['deletions']}, "
                             f"I {w['insertions']}) | {f['correct']}/{f['checked']} ({_pctf(f['rate'])}) | {secs} | "
                             f"{m['real_time_factor'] if m['real_time_factor'] is not None else 'n/a'} |")
    lines += ["", "Word error rate: (substitutions + deletions + insertions) / words of the line read, summed over the "
              "clips; words are lowercased, punctuation removed, digits kept as digits. Real-time factor: seconds to "
              "transcript / seconds of audio (below 1 = faster than the caller speaks).", ""]
    keys = sorted({k for c in conds for k in c["items"]})
    lines += ["## Per clip", "", "| Clip | " + " | ".join(f"{c['label']}: WER, fields, s" for c in conds) + " |",
              "|---|" + "---|" * len(conds)]
    for k in keys:
        cells = []
        for c in conds:
            it = c["items"].get(k)
            if it is None:
                cells.append("-")
            elif it["error"]:
                cells.append("failed")
            else:
                w = it["wer"]
                wer = "n/a" if not w else f"{w['errors']}/{w['ref_words']}"
                cells.append(f"{wer}, {it['fields_correct']}/{it['fields_checked']}, "
                             f"{it['seconds_to_transcript']:.2f}")
        lines.append(f"| {k} | " + " | ".join(cells) + " |")
    for c in conds:
        wrong = [(k, w) for k, it in sorted(c["items"].items()) for w in it["wrong_fields"]]
        lines += ["", f"### Wrong fields, {c['label']} ({len(wrong)})"]
        lines += [f"- {k}: {w['field']}: expected {json.dumps(w['expected'], ensure_ascii=False)}, got "
                  f"{json.dumps(w['got'], ensure_ascii=False) if w['heard'] else '(not heard)'}" for k, w in wrong]
        if not wrong:
            lines.append("- none")
    return "\n".join(lines) + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Compare voice_score.py runs; writes a metrics-only file to commit.")
    ap.add_argument("runs", nargs="+", type=Path, help="voice_score.py results files (eval/results/voice-*.json)")
    ap.add_argument("--label", action="append", required=True, help="one label per run, in the same order")
    ap.add_argument("--note", help="caveat printed at the top, e.g. which voices the clips come from")
    ap.add_argument("--also-without", action="append", metavar="PERSONA",
                    help="also report every group without these personas, e.g. p07 (repeat or comma-separate)")
    ap.add_argument("--title", default="Voice eval: audio conditions compared", help="Markdown title")
    ap.add_argument("--out", type=Path, required=True, help="output path without extension (.json and .md)")
    args = ap.parse_args(argv)
    if len(args.label) != len(args.runs):
        print("error: give one --label per run", file=sys.stderr)
        return 2
    try:
        runs = [json.loads(p.read_text(encoding="utf-8")) for p in args.runs]
    except (OSError, ValueError) as e:
        print(f"error: cannot read a run file: {e}", file=sys.stderr)
        return 2
    if any(r.get("run", {}).get("mode") != "clips" for r in runs):
        print("error: compare clip runs only (not --transcripts-only)", file=sys.stderr)
        return 2
    without = [x.strip() for v in args.also_without or [] for x in v.split(",") if x.strip()]
    payload = compare(runs, args.label, args.note, without)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.with_suffix(".json").write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
                                             encoding="utf-8")
    md = markdown(payload, args.title)
    args.out.with_suffix(".md").write_text(md, encoding="utf-8")
    try:
        print(md)
    except UnicodeEncodeError:
        print(md.encode("ascii", "replace").decode("ascii"))
    print(f"Wrote {args.out.with_suffix('.json')} and {args.out.with_suffix('.md')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
