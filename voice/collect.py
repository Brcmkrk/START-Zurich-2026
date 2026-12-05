"""Callback mode of the phone loop (`phone_loop --callback`): the agent collects, the pharmacist answers.

The agent asks what the engine asks (the same questions, in the same order, from POST /api/decide) but reads no
verdict to the caller. When the engine has no further question the phone can ask, the caller hears that the answers
were passed to the pharmacy and that the pharmacist will call back. The collected fields, the engine's result and
what is still open go to the call inbox of the monitor server (GET /calls), for the pharmacist's screen.

The inbox entry holds what POST /api/decide gets and nothing else: canton, age in years, vaccine ids, yes/no and
enum answers. No name, no phone number, no transcript, no audio. The pharmacist finds the number in the pharmacy
phone's own call list, by the time of the call.

brain.py is not edited: CollectCall overrides one method of LLMCall.
"""
from __future__ import annotations

import time

from voice.brain import LLMCall
from voice.dialogue import PATIENT_KEYS, ask_text, volunteered
from voice.events import CELLS, safe

CLOSING = {
    "en": "Thank you. I have noted your answers and passed them to the pharmacy. Your pharmacist will call you "
          "back.",
    "de": "Danke. Ich habe Ihre Angaben notiert und an die Apotheke weitergegeben. Ihre Apothekerin ruft Sie "
          "zurück.",
    "fr": "Merci. J'ai noté vos réponses et je les ai transmises à la pharmacie. Votre pharmacienne vous "
          "rappellera.",
}


class CollectCall(LLMCall):
    """LLMCall that ends with the callback sentence instead of a read-back of the verdicts."""

    def engine_turn(self, prefix, lead, info) -> bool:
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
                    self.patient[field] = known[0]
                    if not self.confirm_turn([], [f"'{field}' taken from what the caller already said"]
                                             if not self.auto_confirm else []):
                        return False
                    continue
                if q.get("options"):
                    self.pending = q
                    head = ([("llm", lead), ("fixed", self.t("question_plain"))] if lead
                            else [("fixed", self.t("question"))])
                    self.speak(prefix + head + [("engine", ask_text(q, self.lang))])
                    return True
            # No question left that the phone can ask (a date, the dose history: the pharmacist asks on the callback).
            self.pending = None
            self.speak(prefix + [("fixed", CLOSING[self.lang])])
            return False  # run() says goodbye


def summary(call, lang: str) -> dict | None:
    """What the pharmacist's screen gets for one call, or None if the caller said nothing we can use."""
    if not call.vaccines and call.patient.get("age_years") is None:
        return None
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
    }
