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

from concurrent.futures import ThreadPoolExecutor

from voice.brain import REPEAT_RX, YES_ONLY_RX, LLMCall, validate_facts
from voice.dialogue import PATIENT_KEYS, ask_text, numbers, redact, verdicts, volunteered
from voice.events import CELLS, safe
from voice.llm import LLMError

class NoAnswer(str):
    """What io.listen() returns when nobody spoke within the no-answer time: empty text, so code that does not know
    it treats it as 'nothing heard', but CollectCall closes the call on it."""


NO_ANSWER = NoAnswer("")

# The caller asks for a person (Efe, 5 Dec): say the pharmacy calls back, and end the call. Deterministic, so it does
# not depend on how the small model labels the turn.
PERSON_RX = re.compile(
    r"\b(?:real|actual|human|live)\s+(?:person|human|being|pharmacist|someone)\b|\b(?:speak|talk)\s+(?:to|with)\s+"
    r"(?:a\s+|the\s+)?(?:person|human|someone|somebody|pharmacist|staff)\b|\bpharmacist\s+please\b|"
    r"\bmit\s+(?:einem|einer|jemandem)\s*(?:echten?\s+)?(?:menschen|person|mitarbeiter\w*|apotheker\w*)?\s*sprechen\b|"
    r"\b(?:echte[nrm]?|richtige[nrm]?)\s+(?:menschen|person|apotheker\w*)\b|\bmit\s+(?:der|dem)\s+apotheker\w*\s+sprechen\b|"
    r"\bparler\s+(?:à|a|avec)\s+(?:quelqu'?\s?un|une?\s+(?:vraie?\s+)?personne|un\s+humain|(?:le|la|un|une)\s+pharmacien\w*)|"
    r"\b(?:vraie?\s+personne|être\s+humain)\b",
    re.I)
TO_PERSON = {
    "en": "Of course. I will pass this on, and your pharmacist will call you back. Goodbye.",
    "de": "Gerne. Ich gebe das weiter, und Ihre Apothekerin ruft Sie zurück. Auf Wiederhören.",
    "fr": "Bien sûr. Je transmets votre demande, et votre pharmacienne vous rappellera. Au revoir.",
}

CLOSING = {
    "en": "Thank you. I have noted your answers and passed them to the pharmacy. Your pharmacist will call you "
          "back.",
    "de": "Danke. Ich habe Ihre Angaben notiert und an die Apotheke weitergegeben. Ihre Apothekerin ruft Sie "
          "zurück.",
    "fr": "Merci. J'ai noté vos réponses et je les ai transmises à la pharmacie. Votre pharmacienne vous "
          "rappellera.",
}
# The call is hung up from the page or the call app before the agent closed it: the agent still says that the
# pharmacist calls back before it leaves the line (Efe, 5 Dec evening: never end without the callback promise).
CALLBACK_BYE = {
    "en": "Your pharmacist will call you back. Goodbye.",
    "de": "Ihre Apothekerin ruft Sie zurück. Auf Wiederhören.",
    "fr": "Votre pharmacienne vous rappellera. Au revoir.",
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
        """LLMCall.run, plus (callback mode, Efe 5 Dec: 'cevap gelmezse kapa kısmı kötü'):
        - silence (listen() returns NO_ANSWER): first 'are you still there?', and only a second silence in a row
          ends the call, with one closing sentence that promises the callback (no 'bye' after it);
        - speech Whisper could not read (''): 'repeat', twice at most in a row; a third ends the call the same way.
        Unreadable speech never ends a call that is still collecting facts with 'bye'. The inbox entry is written by
        the caller of run(), as for any call that ends."""
        self.speak([("fixed", self.t("hello"))])
        misses = silences = 0
        try:
            while True:
                text = self.io.listen()
                if text is None:
                    break
                if isinstance(text, NoAnswer) and getattr(self, "closed", False):
                    self.log("no answer after the closing: goodbye")
                    break  # the callback was already promised: the usual goodbye, the entry is complete as it is
                if isinstance(text, NoAnswer):
                    silences += 1
                    if silences < 2:
                        self.log("no answer in time: asking whether the caller is still there")
                        self.speak([("fixed", self.t("still_there"))])
                        continue
                    self.log("no answer twice: closing the call")
                    self.speak([("fixed", self.t("no_answer"))])
                    self.no_answer = True
                    return
                silences = 0
                if not text.strip():
                    misses += 1
                    closed = bool(getattr(self, "closed", False))  # the callback was already promised
                    if misses >= (2 if closed else 3):
                        if closed:
                            break  # the usual goodbye
                        self.log("three unreadable answers in a row: closing the call")
                        self.speak([("fixed", self.t("no_answer"))])
                        self.no_answer = True
                        return
                    self.speak([("fixed", self.t("anything_else" if closed else "repeat"))])
                    continue
                misses = 0
                if PERSON_RX.search(text):
                    self.log("the caller asks for a person: the pharmacy calls back")
                    self.speak([("fixed", TO_PERSON[self.lang])])
                    self.wants_person = True
                    return
                if not self.turn(text):
                    break
            self.speak([("fixed", self.t("bye"))])
        except KeyboardInterrupt:
            self.log("hung up by the Operator (Ctrl+C)")
        finally:
            self.heard.clear()
            self.history.clear()


# ---- one question (Efe, 5 Dec evening: "simplification") ----------------------------------------------------------
# After the language question the caller hears ONE question that asks for everything at once. "repeat" asks it again;
# what was said before is kept and the next answer only fills what is missing. Then the callback promise, and the
# caller waits in the pharmacist's callback queue. No question per field on the phone, never a verdict.
ONE_QUESTION = {
    "en": "Please tell me everything in one go: which vaccination it is about, your age, whether you are pregnant, "
          "whether you have a weakened immune system or take medicines that weaken it, and whether you have your "
          "vaccination booklet. If you did not understand, say: repeat.",
    "de": "Bitte sagen Sie mir alles auf einmal: um welche Impfung es geht, Ihr Alter, ob Sie schwanger sind, ob Sie "
          "ein geschwächtes Immunsystem haben oder Medikamente nehmen, die es schwächen, und ob Sie Ihr Impfbüchlein "
          "haben. Wenn Sie etwas nicht verstanden haben, sagen Sie: wiederholen.",
    "fr": "Dites-moi tout en une fois : de quel vaccin il s'agit, votre âge, si vous êtes enceinte, si vous avez un "
          "système immunitaire affaibli ou prenez des médicaments qui l'affaiblissent, et si vous avez votre carnet "
          "de vaccination. Si vous n'avez pas compris, dites : répéter.",
}
ONE_HELLO = {
    "en": "Hello, this is the pharmacy's automatic assistant. No audio is recorded; please do not say your name.",
    "de": "Grüezi, hier ist der automatische Assistent der Apotheke. Es wird kein Ton aufgezeichnet; bitte nennen Sie "
          "keinen Namen.",
    "fr": "Bonjour, ici l'assistant automatique de la pharmacie. Aucun son n'est enregistré ; merci de ne pas dire votre "
          "nom.",
}
NOT_GOT = {
    "en": "Sorry, I did not get that.",
    "de": "Entschuldigung, das habe ich nicht verstanden.",
    "fr": "Pardon, je n'ai pas compris.",
}
REPEAT_ONLY_RX = re.compile(r"^\W*(?:(?:please|bitte|s'il vous pla[iî]t|pardon|sorry|entschuldigung|"
                            r"can you|could you|können sie|pouvez-vous|"
                            r"noch ?(?:ein)?mal|wiederholen|repeat(?: that| it| please)?|say (?:that|it) again|"
                            r"once more|r[ée]p[ée]ter|r[ée]p[ée]tez|encore une fois)\W*)+$", re.I)


class OneQuestionCall(CollectCall):
    """CollectCall with one open question instead of the engine's question per field (Efe, 5 Dec evening)."""

    def ask(self, first: bool = False, before=()):
        self.speak(list(before) + ([("fixed", ONE_HELLO[self.lang])] if first else [])
                   + [("fixed", ONE_QUESTION[self.lang])])

    def absorb(self, text: str) -> bool:
        """Facts from one answer, folded into what is known (reader and LLM, the usual guards; a disagreement is kept
        in to_check for the pharmacist). Nothing is spoken. Returns whether personal data was removed."""
        info = {"dropped": [], "llm_ms": None}
        before = (list(self.vaccines), dict(self.patient))
        state = self.state_for_llm()
        clean_preview = redact(numbers(text, self.lang))[0]
        with ThreadPoolExecutor(max_workers=1) as ex:
            fut = ex.submit(self.ask_llm, clean_preview, state) if clean_preview else None
            notes, removed = self.hear(text)
            clean = self.heard[-1]
            try:
                out = fut.result() if fut else {}
            except LLMError as e:
                out = None
                notes.append(f"LLM failed ({e}): reader facts only this turn")
        out = out if isinstance(out, dict) else None
        facts, dropped = validate_facts((out or {}).get("facts"), self.conditions)
        reader_now = {k: v for k, v in self.patient.items() if v != before[1].get(k)
                      and k not in ("canton", "immunodeficiency_present")}
        pause = self.merge(facts, clean, info, reader_now)
        fix = self.corrected_age(clean)
        if fix is not None and self.patient["age_years"] != fix:
            pause.append(f"correction heard: age_years {self.patient['age_years']} -> {fix}: check")
            self.patient["age_years"] = fix
        for k, v in reader_now.items():
            if k not in facts and self.patient.get(k) == v:
                pause.append(f"{k} heard only by the reader, not by the LLM: check")
        pause += [n for n in notes if n.startswith(("several ages", "immunosuppressive therapy", "reader failed"))]
        pause += [f"LLM fact dropped: {d}" for d in dropped]
        if pause:
            self.confirm(pause)
        self.log(f"one question: facts now vaccines={self.vaccines} patient={self.patient}")
        return removed

    def usable(self) -> bool:
        return bool(self.vaccines) or self.patient.get("age_years") is not None

    def finish(self, removed: bool):
        """The callback promise. The engine runs once, silently, so the pharmacist's queue shows its verdict."""
        if self.vaccines and self.patient.get("age_years") is not None:
            res = self.decide()
            if res is not None:
                self.last = verdicts(res)
        self.closed = True
        self.speak(([("fixed", self.t("no_id"))] if removed else []) + [("fixed", CLOSING[self.lang])])

    def run(self):
        self.ask(first=True)
        misses = silences = 0
        removed_any = False
        try:
            while True:
                text = self.io.listen()
                if text is None:  # hung up (page, call app): the callback promise first; the queue gets what was said
                    self.log("hung up: the callback promise, then the line is left")
                    self.speak([("fixed", CALLBACK_BYE[self.lang])])
                    return
                if isinstance(text, NoAnswer):
                    silences += 1
                    if silences < 2:
                        self.log("no answer in time: are you still there?")
                        self.speak([("fixed", self.t("still_there")), ("fixed", ONE_QUESTION[self.lang])])
                        continue
                    self.log("no answer twice: closing the call")
                    if self.usable():
                        self.finish(removed_any)
                    else:
                        self.speak([("fixed", self.t("no_answer"))])
                        self.no_answer = True
                    return
                silences = 0
                if not text.strip():
                    misses += 1
                    if misses >= 3:
                        self.log("three unreadable answers: closing the call")
                        self.speak([("fixed", self.t("no_answer"))])
                        self.no_answer = True
                        return
                    self.ask(before=[("fixed", NOT_GOT[self.lang])])
                    continue
                if PERSON_RX.search(text):
                    self.log("the caller asks for a person: the pharmacy calls back")
                    self.wants_person = True
                    self.speak([("fixed", TO_PERSON[self.lang])])
                    return
                low = redact(numbers(text, self.lang))[0].lower()
                if REPEAT_ONLY_RX.match(low):
                    self.log("the caller asks to repeat")
                    self.ask()
                    continue
                removed_any = self.absorb(text) or removed_any
                if re.search(REPEAT_RX, low):  # some facts, then "repeat": keep them and ask again
                    self.log("facts kept, the caller asks to repeat")
                    self.ask()
                    continue
                if not self.usable():
                    misses += 1
                    if misses >= 3:
                        self.speak([("fixed", self.t("no_answer"))])
                        self.no_answer = True
                        return
                    self.ask(before=[("fixed", NOT_GOT[self.lang])])
                    continue
                self.finish(removed_any)
                return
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
    wants_person = bool(getattr(call, "wants_person", False))
    if not call.vaccines and call.patient.get("age_years") is None:
        if no_answer or wants_person:
            return {**no_answer_entry(lang), "no_answer": no_answer, "wants_person": wants_person}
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
        "no_answer": no_answer,
        "wants_person": wants_person,  # the caller asked for a person: the pharmacist calls back
        # fields the pharmacist should look at first on the callback (reader and model disagreed, a fact only one of
        # them heard, a fact taken from earlier words): field names only, never the words
        "to_check": safe(list(getattr(call, "to_check", ()))),
    }
