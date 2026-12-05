"""Callback mode of the phone loop (`phone_loop --callback`): the agent collects, the pharmacist answers.

The agent asks what the engine asks (the same questions, in the same order, from POST /api/decide) but reads no
verdict to the caller. When the engine has no further question the phone can ask, the caller hears that the answers
were passed to the pharmacy and that the pharmacist will call back, then "anything else?": the call ends on the
caller's goodbye, on silence or when the caller hangs up, never in the middle of what the caller is saying. The collected fields, the engine's result and
what is still open go to the call inbox of the monitor server (GET /calls), for the pharmacist's screen.

The inbox entry holds what POST /api/decide gets and nothing else: canton, age in years, vaccine ids, yes/no and
enum answers. No name, no phone number, no transcript, no audio. The pharmacist finds the number in the pharmacy
phone's own call list, by the time of the call.

CollectCall overrides LLMCall.engine_turn, after_answer and run, and confirm (it never waits for the pharmacist).
"""
from __future__ import annotations

import re
import time

from voice.brain import REPEAT_RX, YES_ONLY_RX, LLMCall
from voice.dialogue import PATIENT_KEYS, ask_text, volunteered
from voice.events import CELLS, safe

class NoAnswer(str):
    """What io.listen() returns when nobody spoke within the no-answer time: empty text, so code that does not know
    it treats it as 'nothing heard', but CollectCall closes the call on it."""


NO_ANSWER = NoAnswer("")

CLOSING = {
    "en": "Thank you. I have noted your answers and passed them to the pharmacy. Your pharmacist will call you "
          "back.",
    "de": "Danke. Ich habe Ihre Angaben notiert und an die Apotheke weitergegeben. Ihre Apothekerin ruft Sie "
          "zurück.",
    "fr": "Merci. J'ai noté vos réponses et je les ai transmises à la pharmacie. Votre pharmacienne vous "
          "rappellera.",
}
# After the closing the caller may still talk: a question gets this, never a verdict (the pharmacist answers it).
LATER = {
    "en": "Your pharmacist will answer that when she calls you back.",
    "de": "Das beantwortet Ihnen die Apothekerin, wenn sie zurückruft.",
    "fr": "La pharmacienne vous répondra quand elle vous rappellera.",
}


class CollectCall(LLMCall):
    """LLMCall that ends with the callback sentence instead of a read-back of the verdicts.

    The call never waits for the pharmacist (decision on issue #43, 5 Dec): the pharmacist is busy elsewhere while the
    agent answers. Facts are taken as heard, after the usual guards and the reader/LLM cross-check (on a disagreement
    the reader's value is kept, as in LLMCall). What would have stopped the console is kept as field names in
    `to_check`; the pharmacist reviews them on the callback, where /api/decide runs again on the facts he accepts."""

    def confirm(self, notes) -> bool:
        self.to_check = sorted(set(getattr(self, "to_check", ())) | {
            k for n in notes for k in ("vaccines", *self.patient) if re.search(rf"\b{re.escape(k)}\b", str(n))})
        for n in notes:
            self.log(f"for the callback review: {n}")
        return True

    def engine_turn(self, prefix, info) -> bool:
        while True:
            t0 = time.perf_counter()
            res = self.decide()
            info["engine_ms"] = (time.perf_counter() - t0) * 1000
            if res is None:
                self.speak(prefix + [("fixed", self.t("engine_down"))])
                return False
            q = res.get("question")
            field = (q or {}).get("field")
            if q and field in self.patient:
                known = volunteered(q, " ".join(self.heard))
                if known is not None and self.patient.get(field) is None:
                    self.patient[field] = known[0]  # a text rule, as in LLMCall: the pharmacist looks
                    if not self.confirm([f"'{field}' taken from what the caller already said: check"]):
                        return False
                    self.confirmed = self.matters()
                    continue
                if q.get("options"):
                    self.pending = q
                    self.speak(prefix + [("fixed", self.t("question")), ("engine", ask_text(q, self.lang))])
                    return True
            # No question left that the phone can ask (a date, the dose history: the pharmacist asks on the callback).
            # The call does not end here: the caller may still want to add something. It ends on a goodbye, on
            # silence or when the caller hangs up.
            self.pending = None
            self.closed = True
            self.speak(prefix + [("fixed", CLOSING[self.lang]), ("fixed", self.t("anything_else"))])
            return True

    def after_answer(self, res, intent, low) -> list:
        """After the closing: no verdict, no cost, no model words. A request to repeat hears the closing again."""
        if intent == "repeat" or re.search(REPEAT_RX, low):
            return [("fixed", CLOSING[self.lang]), ("fixed", self.t("anything_else"))]
        if re.search(YES_ONLY_RX, low):
            return [("fixed", self.t("what_else"))]
        return [("fixed", LATER[self.lang]), ("fixed", self.t("anything_else"))]

    def run(self):
        """LLMCall.run, plus: a question that gets no answer in time (listen() returns NO_ANSWER) ends the call with
        one closing sentence (no 'bye' after it). The inbox entry is written by the caller of run(), as for any call
        that ends. Text that Whisper could not read ('') is still met with 'repeat'."""
        self.speak([("fixed", self.t("hello"))])
        misses = 0
        try:
            while True:
                text = self.io.listen()
                if text is None:
                    break
                if isinstance(text, NoAnswer) and getattr(self, "closed", False):
                    self.log("no answer after the closing: goodbye")
                    break  # the callback was already promised: the usual goodbye, the entry is complete as it is
                if isinstance(text, NoAnswer):
                    self.log("no answer in time: closing the call")
                    self.speak([("fixed", self.t("no_answer"))])
                    self.no_answer = True
                    return
                if not text.strip():
                    misses += 1
                    if self.done_misses(misses):
                        break
                    self.speak([("fixed", self.t("anything_else" if self.answered_once() else "repeat"))])
                    continue
                misses = 0
                if not self.turn(text):
                    break
            self.speak([("fixed", self.t("bye"))])
        except KeyboardInterrupt:
            self.log("hung up by the Operator (Ctrl+C)")
        finally:
            self.heard.clear()
            self.history.clear()


def no_answer_entry(lang: str) -> dict:
    """The inbox entry for a call that was closed because nobody answered, before anything was collected. The closing
    sentence promised a callback, so the pharmacist must see the call: its time (received_at) is how the number is
    found in the pharmacy phone's call list. Nothing else is known."""
    return {"language": lang, "vaccines": [], "patient": {k: None for k in PATIENT_KEYS}, "complete": False,
            "open_question": None, "headline": None, "engine": [], "no_answer": True}


def summary(call, lang: str) -> dict | None:
    """What the pharmacist's screen gets for one call, or None if the caller said nothing we can use. A call closed
    for no answer (the closing promised a callback) always gets an entry, if need be an empty one."""
    no_answer = bool(getattr(call, "no_answer", False))
    if not call.vaccines and call.patient.get("age_years") is None:
        return no_answer_entry(lang) if no_answer else None
    res = call.results[-1] if call.results else {}
    q = res.get("question")
    engine = []
    for v in res.get("vaccines") or []:
        cells = {}
        for name, path in CELLS:
            c = v
            for p in path:
                c = (c or {}).get(p) or {}
            cells[name] = {"value": safe(c.get("value")), "rule_id": safe(c.get("rule_id"))}
        engine.append({"vaccine": safe(v.get("vaccine")), "label": v.get("label"), "status": safe(v.get("status")),
                       **cells})
    return {
        "language": lang,
        "vaccines": safe(list(call.vaccines)),
        "patient": {k: safe(call.patient.get(k)) for k in PATIENT_KEYS},
        # complete: the engine answered with no question left. Otherwise the pharmacist asks on the callback.
        "complete": bool(res) and not q,
        "open_question": ({"field": safe(q.get("field")), "text": q.get("text"),
                           "options": [o.get("label") for o in q.get("options") or []]} if q else None),
        "headline": res.get("headline"),
        "engine": engine,
        "no_answer": no_answer,
        # fields the pharmacist should look at first on the callback (reader and model disagreed, a fact only one of
        # them heard, a fact taken from earlier words): field names only, never the words
        "to_check": safe(list(getattr(call, "to_check", ()))),
    }
