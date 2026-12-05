"""Event hook for the live call monitor (voice/monitor.py): one small dict per step of a call.

The call loop is not edited for this. phone_loop.py wraps what it already hands to the Call object (the io, the
reader, the engine client, the LLM client and the log callback) with a Tap, and the Tap emits:

    call_started     lang, canton, brain, mode
    assistant_said   text
    caller_heard     text (after numbers() and redact(), as the loop itself reads it), removed, stt_ms
    facts            stage "proposed": source reader | llm, fields {field: value} heard this turn
                     stage "sent": fields [{field, value, source}], the request body of POST /api/decide
    operator         action auto | confirmed | corrected | hung_up, fields {field: value} typed on the console
    guard            reason (an LLM sentence was replaced by a fixed question)
    verdicts         headline, vaccines [{vaccine, label, status, cells {recommended, pharmacy, coverage_today,
                     coverage_2027: {value, rule_id}}, changed {cell: previous value}}], flipped
    engine_question  id (the field), text, options
    latency          stt_ms, reader_ms, llm_ms, engine_ms, operator_ms, tts_ms, first_sound_ms
    call_ended

Every event also has "turn" (0 = before the caller spoke) and "t" (ms since the call started).

Privacy: a Tap with no sink does nothing and wraps nothing. Caller text is redacted here with the loop's own
redact() before it is emitted; fact values are emitted only if they are a number, a yes/no or a contract id. No audio,
no raw transcript, no file: the sink decides where events go, and the only sink is the in-memory hub of the monitor.
"""
from __future__ import annotations

import json
import re
import threading
import time

from voice.dialogue import PATIENT_KEYS, numbers, redact

FIELDS = ("vaccines",) + PATIENT_KEYS
CELLS = (("recommended", ("recommended",)), ("pharmacy", ("pharmacy",)), ("coverage_today", ("coverage", "today")),
         ("coverage_2027", ("coverage", "from_2027_01_01")))
ID_RX = re.compile(r"[A-Za-z0-9_.-]{1,40}")
OPEN = (None, "needs_info")  # a cell going from these to a value is an answer, not a change


def safe(value):
    """The value if it is a number, a yes/no, a contract id or a list of ids; else None. Never free text."""
    if value is None or isinstance(value, (bool, int)):
        return value
    if isinstance(value, str):
        return value if ID_RX.fullmatch(value) else None
    if isinstance(value, (list, tuple)):
        return [v for v in value if isinstance(v, str) and ID_RX.fullmatch(v)]
    return None


QUOTED_RX = re.compile(r"""(['"])(.*?)\1""")


def safe_note(note) -> str:
    """An Operator note for the page: every quoted value that is not a contract id becomes '…', so raw model text
    and dropped model values never reach the page or /events (the console on this laptop keeps the full note)."""
    return QUOTED_RX.sub(lambda m: m[0] if ID_RX.fullmatch(m[2]) else f"{m[1]}…{m[1]}", str(note))[:200]


def safe_fields(raw) -> dict:
    """Only contract fields with a value that was said, each through safe()."""
    out = {}
    for k, v in (raw.items() if isinstance(raw, dict) else ()):
        v = safe(v) if k in FIELDS else None
        if v is not None and v != []:
            out[k] = v
    return out


def ms(t0: float) -> float:
    return round((time.perf_counter() - t0) * 1000, 1)


class Tap:
    """Wraps the parts of a call and emits events to sink(event). sink=None: every wrapper returns its argument."""

    def __init__(self, sink=None, lang: str = "de"):
        self.sink, self.lang = sink, lang
        self.lock = threading.Lock()
        self.t0 = time.perf_counter()
        self.turn = 0
        self.marks = {}       # (field, json value) -> who said it: reader, llm, operator
        self.pending = None   # field of the engine question we wait on
        self.last = {}        # vaccine -> cells of the last verdict
        self.timing = None    # this turn's latency parts, None once emitted

    @property
    def on(self) -> bool:
        return self.sink is not None

    def emit(self, kind: str, **data):
        if self.sink is None:
            return
        with self.lock:  # the LLM answers on a worker thread
            self.sink({"type": kind, "turn": self.turn, "t": ms(self.t0), **data})

    # ---- call ---------------------------------------------------------------------------------------------------
    def started(self, canton: str, brain: str, mode: str):
        self.t0, self.turn, self.marks, self.pending, self.last, self.timing = time.perf_counter(), 0, {}, None, {}, None
        self.emit("call_started", lang=self.lang, canton=canton, brain=brain, mode=mode)

    def ended(self):
        self.emit("call_ended")
        self.marks, self.last, self.timing = {}, {}, None

    # ---- who said a fact ----------------------------------------------------------------------------------------
    def mark(self, fields: dict, who: str, replace: bool = False):
        for k, v in fields.items():
            if replace:
                for key in [key for key in self.marks if key[0] == k]:
                    del self.marks[key]
            for item in (v if isinstance(v, list) else [v]):
                self.marks.setdefault((k, json.dumps(item)), set()).add(who)

    def source(self, field: str, value) -> str | None:
        if value is None or value == []:
            return None
        if field == "canton":
            return "pharmacy"
        who = set()
        for item in (value if isinstance(value, list) else [value]):
            who |= self.marks.get((field, json.dumps(item)), set())
        if who:
            return "+".join(w for w in ("reader", "llm", "operator") if w in who)
        return "answer" if field == self.pending else "loop"  # the caller's yes/no, or the loop's own age reading

    def add(self, key: str, value):
        if self.timing is not None and value is not None:
            self.timing[key] = round((self.timing.get(key) or 0) + value, 1)

    # ---- wrappers -----------------------------------------------------------------------------------------------
    def io(self, inner):
        return _IO(self, inner) if self.on else inner

    def reader(self, inner):
        return _Reader(self, inner) if self.on else inner

    def llm(self, inner):
        return _LLM(self, inner) if self.on and inner is not None else inner

    def engine(self, inner):
        if not self.on:
            return inner

        def decide(req: dict) -> dict:
            patient = req.get("patient") or {}
            row = {"vaccines": safe(req.get("vaccines")), **{k: safe(patient.get(k)) for k in PATIENT_KEYS}}
            self.emit("facts", stage="sent",
                      fields=[{"field": k, "value": v, "source": self.source(k, v)} for k, v in row.items()])
            t0 = time.perf_counter()
            try:
                res = inner(req)
            finally:
                self.add("engine_ms", ms(t0))
            self.result(res)
            return res
        return decide

    def log(self, inner):
        """The Call's log callback: two of its lines say something no wrapper sees."""
        if not self.on:
            return inner

        def log(line):
            text = str(line)
            if text.startswith("auto-confirmed"):
                self.emit("operator", action="auto", fields={})
            elif text.startswith("guard replaced LLM text: "):
                self.emit("guard", reason=text[len("guard replaced LLM text: "):].split(":")[0].split("(")[0].strip())
            inner(line)
        return log

    # ---- engine result ------------------------------------------------------------------------------------------
    def result(self, res: dict):
        cards, flipped = [], False
        for v in res.get("vaccines") or []:
            cells = {}
            for name, path in CELLS:
                c = v
                for p in path:
                    c = (c or {}).get(p) or {}
                cells[name] = {"value": safe(c.get("value")), "rule_id": safe(c.get("rule_id"))}
            before = self.last.get(v.get("vaccine")) or {}
            changed = {n: before[n]["value"] for n in cells
                       if n in before and before[n]["value"] not in OPEN and before[n]["value"] != cells[n]["value"]}
            flipped = flipped or bool(changed)
            self.last[v.get("vaccine")] = cells
            cards.append({"vaccine": safe(v.get("vaccine")), "label": v.get("label"), "status": safe(v.get("status")),
                          "cells": cells, "changed": changed})
        self.emit("verdicts", headline=res.get("headline"), vaccines=cards, flipped=flipped)
        q = res.get("question")
        self.pending = (q or {}).get("field")
        if q:
            self.emit("engine_question", id=safe(q.get("field")), text=q.get("text"),
                      options=[o.get("label") for o in q.get("options") or []])


class _IO:
    def __init__(self, tap: Tap, inner):
        self.tap, self.inner = tap, inner
        self.heard_at = None
        if hasattr(inner, "on_first_sound"):
            inner.on_first_sound = self.first_sound  # AudioIO calls it when the reply starts to play

    def __getattr__(self, name):
        return getattr(self.inner, name)

    def say(self, text: str):
        self.tap.emit("assistant_said", text=text)
        self.inner.say(text)
        self.first_sound()  # text mode: the reply is on the console now

    def first_sound(self):
        tap, timing = self.tap, self.tap.timing
        if timing is None:
            return
        tap.timing = None
        heard = getattr(self.inner, "timing", None) or {}
        timing["tts_ms"] = heard.get("tts_ms")
        timing["first_sound_ms"] = heard.get("first_sound_ms") or ms(self.heard_at)
        tap.emit("latency", **{k: timing.get(k) for k in ("stt_ms", "reader_ms", "llm_ms", "engine_ms", "operator_ms",
                                                          "tts_ms", "first_sound_ms")})

    def listen(self):
        text = self.inner.listen()
        if text is None:
            return None
        self.heard_at = time.perf_counter()
        clean, removed = redact(numbers(text, self.tap.lang))  # what Call.hear() reads; the raw text is not kept
        stt = (getattr(self.inner, "timing", None) or {}).get("stt_ms")
        self.tap.turn += 1
        self.tap.timing = {"stt_ms": stt}
        self.tap.emit("caller_heard", text=clean, removed=removed, stt_ms=stt)
        return text

    def confirm(self, state, notes):
        t0 = time.perf_counter()
        fixes = self.inner.confirm(state, notes)
        self.tap.add("operator_ms", ms(t0))
        fields = safe_fields(fixes or {})
        if fields:
            self.tap.mark(fields, "operator", replace=True)
        self.tap.emit("operator", action="hung_up" if fixes is None else "corrected" if fixes else "confirmed",
                      fields={k: safe(v) for k, v in (fixes or {}).items() if k in FIELDS})
        return fixes


class _Reader:
    def __init__(self, tap: Tap, inner):
        self.tap, self.inner = tap, inner

    def __getattr__(self, name):
        return getattr(self.inner, name)

    def extract(self, text, lang):
        t0 = time.perf_counter()
        try:
            out = self.inner.extract(text, lang)
        finally:
            self.tap.add("reader_ms", ms(t0))
        fields = safe_fields({**(out.get("patient") or {}), "vaccines": out.get("vaccines")})
        fields.pop("canton", None)  # the loop never applies a canton the caller names
        self.tap.mark(fields, "reader")
        self.tap.emit("facts", stage="proposed", source="reader", fields=fields)
        return out


class _LLM:
    def __init__(self, tap: Tap, inner):
        self.tap, self.inner = tap, inner

    def __getattr__(self, name):  # last_ms, model, ...
        return getattr(self.inner, name)

    def chat(self, messages, schema=None):
        t0 = time.perf_counter()
        try:
            out = self.inner.chat(messages, schema)
        finally:
            self.tap.add("llm_ms", ms(t0))
        if isinstance(out, dict):
            fields = safe_fields(out.get("facts"))
            fields.pop("canton", None)
            self.tap.mark(fields, "llm")
            self.tap.emit("facts", stage="proposed", source="llm", fields=fields, intent=safe(out.get("intent")))
        return out
