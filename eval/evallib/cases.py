"""Load and validate eval cases. The rules here are the executable form of eval/case.schema.json.

A case file holds one case object (recommended: eval/cases/<group>/<id>.json) or a JSON array of case objects.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .contract import CASE_STATUSES, FIELD_VALUES, GROUPS, LANGUAGES, VACCINE_IDS

ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]*$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

REQUIRED_KEYS = ("id", "group", "title", "origin", "request", "expected", "sources", "status")
OPTIONAL_KEYS = ("expected_question_field", "must_ask", "needs", "pair", "notes")
SOURCE_KEYS = ("doc_id", "edition", "page", "section", "supports")


@dataclass
class Case:
    data: dict
    path: Path

    @property
    def id(self) -> str:
        return self.data["id"]

    @property
    def group(self) -> str:
        return self.data["group"]

    @property
    def status(self) -> str:
        return self.data["status"]

    @property
    def ready(self) -> bool:
        return self.data["status"] == "ready"

    @property
    def request(self) -> dict:
        return self.data["request"]

    @property
    def expected(self) -> dict:
        return self.data.get("expected") or {}

    @property
    def checks_question(self) -> bool:
        return "expected_question_field" in self.data

    @property
    def expected_question_field(self) -> str | None:
        return self.data.get("expected_question_field")

    @property
    def must_ask(self) -> bool:
        return bool(self.data.get("must_ask", False))

    @property
    def pair(self) -> str | None:
        return self.data.get("pair")

    @property
    def language(self) -> str | None:
        return self.request.get("language")

    def checked_fields(self) -> int:
        return sum(1 for exp in self.expected.values() for v in exp.values() if v is not None)

    def has_checks(self) -> bool:
        return self.checked_fields() > 0 or self.checks_question or self.must_ask


@dataclass
class LoadResult:
    cases: list = field(default_factory=list)
    errors: list = field(default_factory=list)  # "path: id: message"
    files: int = 0


def _is_str(v: Any) -> bool:
    return isinstance(v, str) and v.strip() != ""


def validate_case(c: Any) -> list[str]:
    """Return the problems of one case object (empty list = valid)."""
    errs: list[str] = []
    if not isinstance(c, dict):
        return ["case must be a JSON object"]

    for k in REQUIRED_KEYS:
        if k not in c:
            errs.append(f"missing key '{k}'")
    unknown = sorted(set(c) - set(REQUIRED_KEYS) - set(OPTIONAL_KEYS))
    if unknown:
        errs.append(f"unknown keys {unknown} (allowed: {', '.join(REQUIRED_KEYS + OPTIONAL_KEYS)})")

    if "id" in c and not (isinstance(c["id"], str) and ID_RE.match(c["id"])):
        errs.append("id must be lowercase letters, digits, '.', '_' or '-' (e.g. persona-01-flu-zh)")
    if "group" in c and c["group"] not in GROUPS:
        errs.append(f"group must be one of {', '.join(GROUPS)}")
    for k in ("title", "origin"):
        if k in c and not _is_str(c[k]):
            errs.append(f"{k} must be a non-empty string")
    if "status" in c and c["status"] not in CASE_STATUSES:
        errs.append(f"status must be one of {', '.join(CASE_STATUSES)}")

    # request: a DecideRequest per the contract. Only the shape is checked here; the engine checks the facts.
    req = c.get("request")
    req_vaccines = None
    if "request" in c:
        if not isinstance(req, dict):
            errs.append("request must be an object (a DecideRequest)")
        else:
            if not isinstance(req.get("patient"), dict):
                errs.append("request.patient must be an object")
            elif not _is_str(req["patient"].get("canton")):
                errs.append("request.patient.canton is required (two-letter code)")
            if "language" in req and req["language"] not in LANGUAGES:
                errs.append(f"request.language must be one of {', '.join(LANGUAGES)}")
            if "today" in req and not (isinstance(req["today"], str) and DATE_RE.match(req["today"])):
                errs.append("request.today must be YYYY-MM-DD")
            if "vaccines" in req:
                rv = req["vaccines"]
                if not isinstance(rv, list) or any(v not in VACCINE_IDS for v in rv):
                    errs.append(f"request.vaccines must be a list of {', '.join(VACCINE_IDS)}")
                else:
                    req_vaccines = set(rv)

    # expected: {vaccine_id: {field: value or null}}
    exp = c.get("expected")
    if "expected" in c:
        if not isinstance(exp, dict):
            errs.append("expected must be an object keyed by vaccine id")
        else:
            for vid, fields in exp.items():
                if vid not in VACCINE_IDS:
                    errs.append(f"expected: unknown vaccine '{vid}'")
                    continue
                if req_vaccines is not None and vid not in req_vaccines:
                    errs.append(f"expected: '{vid}' is not in request.vaccines")
                if not isinstance(fields, dict):
                    errs.append(f"expected.{vid} must be an object")
                    continue
                for f, val in fields.items():
                    if f not in FIELD_VALUES:
                        errs.append(f"expected.{vid}: unknown field '{f}' (allowed: {', '.join(FIELD_VALUES)})")
                    elif val is not None and val not in FIELD_VALUES[f]:
                        errs.append(f"expected.{vid}.{f}: '{val}' is not a contract value ({', '.join(FIELD_VALUES[f])})")

    if "expected_question_field" in c and c["expected_question_field"] is not None and not _is_str(c["expected_question_field"]):
        errs.append("expected_question_field must be a patient field name or null")
    if "must_ask" in c and not isinstance(c["must_ask"], bool):
        errs.append("must_ask must be true or false")
    for k in ("needs", "pair", "notes"):
        if k in c and c[k] is not None and not isinstance(c[k], str):
            errs.append(f"{k} must be a string")

    srcs = c.get("sources")
    if "sources" in c:
        if not isinstance(srcs, list):
            errs.append("sources must be a list")
        else:
            for i, s in enumerate(srcs):
                if not isinstance(s, dict):
                    errs.append(f"sources[{i}] must be an object")
                    continue
                if not _is_str(s.get("doc_id")):
                    errs.append(f"sources[{i}].doc_id is required (D01..D05, T01, ...)")
                bad = sorted(set(s) - set(SOURCE_KEYS))
                if bad:
                    errs.append(f"sources[{i}]: unknown keys {bad} (allowed: {', '.join(SOURCE_KEYS)})")
                if "page" in s and s["page"] is not None and not isinstance(s["page"], int):
                    errs.append(f"sources[{i}].page must be a whole number or null")
                for k in ("edition", "section", "supports"):
                    if k in s and s[k] is not None and not isinstance(s[k], str):
                        errs.append(f"sources[{i}].{k} must be a string or null")

    # The rule of this eval: a ready expectation cites its source; anything unsourced is needs_source.
    if c.get("status") == "ready" and not errs:
        case = Case(c, Path("."))
        if case.checked_fields() > 0 or case.checks_question:
            if not srcs:
                errs.append("a ready case with expected answers must list at least one source (else status needs_source)")
        if not case.has_checks() and c.get("group") != "language" and not c.get("pair"):
            errs.append("a ready case checks nothing: fill expected, expected_question_field or must_ask")
    if c.get("status") == "needs_source" and not _is_str(c.get("needs")):
        errs.append("a needs_source case must say in 'needs' what is missing")
    return errs


def load_cases(root: Path) -> LoadResult:
    """Load every *.json under root (sorted), validate each case and the cross-file rules."""
    res = LoadResult()
    root = Path(root)
    if not root.exists():
        return res
    for path in sorted(root.rglob("*.json")):
        res.files += 1
        rel = path.relative_to(root)
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            res.errors.append(f"{rel}: not valid JSON: {e}")
            continue
        items = raw if isinstance(raw, list) else [raw]
        for obj in items:
            cid = obj.get("id", "?") if isinstance(obj, dict) else "?"
            problems = validate_case(obj)
            if problems:
                res.errors.extend(f"{rel}: {cid}: {p}" for p in problems)
            else:
                res.cases.append(Case(obj, path))

    by_id: dict[str, Case] = {}
    for case in res.cases:
        if case.id in by_id:
            res.errors.append(f"{case.path.name}: {case.id}: duplicate id (also in {by_id[case.id].path.name})")
        by_id[case.id] = case
    for case in res.cases:
        if case.pair:
            other = by_id.get(case.pair)
            if other is None:
                res.errors.append(f"{case.path.name}: {case.id}: pair '{case.pair}' does not exist")
            elif (case.language or "de") == (other.language or "de"):
                res.errors.append(f"{case.path.name}: {case.id}: pair '{case.pair}' has the same request.language")
    return res


def select(cases: list, groups=None, ids=None) -> list:
    out = cases
    if groups:
        out = [c for c in out if c.group in groups]
    if ids:
        out = [c for c in out if c.id in ids]
    return out
