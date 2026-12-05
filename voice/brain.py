"""The LLM brain of the phone loop: a local model holds the conversation, the engine still decides.

Per caller turn (LLMCall.turn):
1. numbers() + redact() on the transcript, then two readers on the same clean text, in parallel:
   the engine's own reader (POST /api/ask, through Call.hear) and the local LLM (voice/llm.py), which returns
   {"facts": {...}, "intent": ..., "say": "...", "end": bool}.
2. LLM facts are validated (contract fields and enum values only; an age must be a number the caller said; a vaccine,
   immune or pregnancy fact must be grounded in the words) and compared with the reader. Agreement -> confirmed
   automatically (--auto-confirm); a fact only the LLM heard, or a disagreement, stops on the Operator console with
   both values. The reader's value is kept on disagreement unless the Operator types the LLM's.
3. POST /api/decide with the confirmed facts. Every verdict, age limit, cantonal permission, coverage or doctor
   statement the caller hears is built from that result (readback(), coverage()); the LLM may only add a short
   lead-in. Everything else the LLM says (greeting follow-ups, clarifications, off-topic steering, re-asking the
   engine's question) passes guard(): verdict-like words, numbers nobody said, brand names, identity questions ->
   replaced by a fixed question.
The greeting with the disclosure is fixed text and always comes first (Call.t("hello")).
"""
from __future__ import annotations

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

from voice.dialogue import (PATIENT_KEYS, TEXT, TOPIC, VACCINES, Call, ask_text, first_sentence, numbers, readback,
                            redact, speakable, verdicts, volunteered)
from voice.llm import LLMError

LANG_NAME = {"de": "German (Standard German, formal 'Sie')", "fr": "French (formal 'vous')", "en": "English"}
IMMUNO = ("none", "moderate", "severe")
LLM_FIELDS = ("vaccines", "age_years", "pregnant", "immunodeficiency", "vaccination_record_available", "conditions")
MATTERS = ("vaccines", "age_years", "immunodeficiency", "pregnant")
INTENTS = ("vaccination", "answer", "repeat", "coverage", "off_topic", "goodbye", "unclear")

# Words that must appear in the caller's words before an LLM-only vaccine is believed.
VACCINE_WORDS = {
    "influenza": r"grip|flu\b|influenz",
    "covid19": r"covid|corona|sars",
    "tbe": r"fsme|\btbe\b|zecke|tick|tique|enc[ée]phal",
    "herpes_zoster": r"zoster|shingl|g[üu]rtelros|\bzona\b",
    "dtp_booster": r"tetan|diphth|pertuss|keuchhust|starrkrampf|whooping|coqueluche|\bdtp|\bdt\b",
    "pneumococcal": r"pneumo",
    "meningococcal_acwy": r"mening",
    "rsv": r"\brsv\b|\brs-?virus|\bvrs\b|syncyt",
}
MEDICINE_WORDS = (r"methotrex|cortison|kortison|prednis|biolog|chemo|transplant|\bhiv\b|dialys|rheuma|jak\b|"
                  r"immunsuppress|immunosuppress|immunsystem|immune system|syst[eè]me immunitaire")
BYE_WORDS = (r"\bbye\b|goodbye|that'?s all|nothing else|no thanks|tsch[üu]ss|auf wieder|wiederh[öo]ren|"
             r"das w[äa]r'?s|nichts mehr|nein danke|\bade\b|au revoir|adieu|rien d'autre|non merci|c'est tout")

# guard(): what the LLM may never say on its own. Over-blocking is fine: the fallback is a fixed question.
VERDICT_RX = re.compile(
    r"recommend|empfehl|empfohl|recommand|\bcover|gedeckt|deckung|kassenpflicht|krankenkass|versicher|insur|assuran|"
    r"rembours|pris en charge|prise en charge|bezahl|zahlt|\bpays?\b|\bpaid\b|payer|gratuit|kostenlos|\bfree\b|"
    r"allowed|erlaubt|autoris|permitted|permis\b|zugelassen|doctor|physician|\barzt|[äa]rzt|médecin|medecin|"
    r"eligible|berechtigt|available|verf[üu]gbar|disponible|in stock|lager|en stock|\bsafe\b|ungef[äa]hrlich|"
    r"sans danger|danger|gef[äa]hr|contraindicat|kontraindi|contre-indi|should get|you should|sollten|devriez|"
    r"can get (?:it|the|a|vacc)|get vaccinated|impfen lassen|faire vacciner|vacciner ici|from the age|ab dem alter|"
    r"[àa] partir de|\bdès\b|\bab \d|\bfrom \d|and older|und [äa]lter|et plus|\bnecessary|notwendig|n[ée]cessaire|"
    r"n[öo]tig|f[äa]llig|overdue|\bdue\b|approved|prescri|rezept|ordonnance|verordn",
    re.IGNORECASE)
# Facts about the pharmacy itself (hours, stock, prices, appointments): the model does not know them.
PHARMACY_RX = re.compile(r"ge[öo]ffnet|[öo]ffnungszeit|offen|open|ouvert|horaire|uhr|o'clock|heures?|"
                         r"heute|today|aujourd'hui|morgen|tomorrow|demain|termin|appointment|"
                         r"rendez-vous|price|preis|prix|franken|chf|fr\.|impfzentr|centre de vacc",
                         re.IGNORECASE)
IDENTITY_RX = re.compile(r"\bname\b|\bnamen\b|\bnom\b|geburt|birth|naissance|adress|address|\bahv\b|\bavs\b|"
                         r"nummer|number|num[ée]ro", re.IGNORECASE)
BRANDS = ("shingrix", "zostavax", "fluarix", "vaxigrip", "influvac", "efluelda", "fluad", "flucelvax", "comirnaty",
          "spikevax", "nuvaxovid", "encepur", "fsme-immun", "boostrix", "revaxis", "adacel", "repevax", "prevenar",
          "pneumovax", "vaxneuvance", "capvaxive", "menveo", "nimenrix", "menquadfi", "arexvy", "abrysvo", "mresvia",
          "beyfortus", "pfizer", "biontech", "moderna", "gsk", "glaxo", "sanofi", "msd", "merck", "astrazeneca",
          "novavax", "seqirus", "cslb", "viatris", "metoject", "methrexx", "qwen", "ollama")
BRAND_RX = re.compile(r"\b(?:" + "|".join(re.escape(b) for b in BRANDS) + r")\b", re.IGNORECASE)
MAX_WORDS = 45
# The model re-asking what is already known (a 2B model does this): replaced by the open question.
ASK_AGE_RX = r"how old|your age|wie alt|ihr alter|quel [âa]ge|votre [âa]ge"
ASK_VACCINE_RX = r"which vacc|what vacc|welche impfung|um welche|quel vaccin|de quel vaccin"
# A few words that only one call language uses: two of another language's = the model switched language.
LANG_WORDS = {
    "en": {"the", "you", "your", "thank", "thanks", "please", "with", "what", "how", "which", "have", "can", "help"},
    "de": {"sie", "ich", "und", "der", "die", "das", "nicht", "danke", "bitte", "ihre", "ihnen", "welche", "wie"},
    "fr": {"vous", "je", "est", "les", "merci", "votre", "pour", "avec", "quel", "quelle", "pouvez", "une"},
}
# The caller asks to hear the answer again, or asks about cost: answered from the engine result, not by the model.
REPEAT_RX = r"noch ?(?:ein)?mal|wiederhol|repeat|say (?:that|it) again|once more|r[ée]p[ée]t|encore une fois"
COST_RX = (r"kost|bezahl|zahlt|krankenkass|versicher|kasse|insurance|cover|cost|pay|price|rembours|assurance|"
           r"co[uû]te?|prix|payer")


def digits(text: str, lang: str) -> set:
    return set(re.findall(r"\d+", numbers(text or "", lang)))


def guard(text: str, lang: str, allowed_numbers: set) -> str | None:
    """None if the LLM sentence may be spoken, else why not."""
    if not text or not text.strip():
        return "empty"
    if len(text.split()) > MAX_WORDS:
        return "too long"
    for rx, why in ((VERDICT_RX, "verdict-like"), (BRAND_RX, "brand name"), (IDENTITY_RX, "identity question"),
                    (PHARMACY_RX, "pharmacy fact")):
        m = rx.search(text)
        if m:
            return f"{why} ({m.group(0)!r})"
    ws = set(re.findall(r"[a-zà-ÿß]+", text.lower()))
    for other, marks in LANG_WORDS.items():
        if other != lang and len(ws & marks - LANG_WORDS[lang]) >= 2:
            return f"wrong language ({other})"
    extra = digits(text, lang) - allowed_numbers
    if extra:
        return f"number nobody said ({', '.join(sorted(extra))})"
    if re.search(r"https?:|www\.|@", text):
        return "link"
    return None


def schema(conditions: tuple) -> dict:
    """Ollama structured output: the shape the model must answer in (enforced by its grammar)."""
    facts = {
        "vaccines": {"type": "array", "items": {"type": "string", "enum": list(VACCINES)}},
        "age_years": {"type": ["integer", "null"]},
        "pregnant": {"type": ["boolean", "null"]},
        "immunodeficiency": {"type": ["string", "null"], "enum": [*IMMUNO, None]},
        "vaccination_record_available": {"type": ["boolean", "null"]},
    }
    if conditions:
        facts["conditions"] = {"type": "array", "items": {"type": "string", "enum": list(conditions)}}
    return {"type": "object",
            "properties": {"facts": {"type": "object", "properties": facts},
                           "intent": {"type": "string", "enum": list(INTENTS)},
                           "say": {"type": "string"},
                           "end": {"type": "boolean"}},
            "required": ["facts", "intent", "say", "end"]}


def validate_facts(raw, conditions: tuple) -> tuple:
    """(facts with only contract fields and allowed values, list of what was dropped)."""
    facts, dropped = {}, []
    if not isinstance(raw, dict):
        return facts, ([f"facts not an object: {raw!r}"] if raw not in (None, "") else [])
    for k, v in raw.items():
        if v is None or v == []:
            continue  # not said
        if k == "vaccines":
            vs = v if isinstance(v, list) else [v]
            good = [x for x in dict.fromkeys(vs) if x in VACCINES]
            dropped += [f"vaccines={x!r}" for x in vs if x not in VACCINES]
            if good:
                facts[k] = good
        elif k == "age_years":
            if isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 120:
                facts[k] = v
            else:
                dropped.append(f"age_years={v!r}")
        elif k in ("pregnant", "vaccination_record_available"):
            if isinstance(v, bool):
                facts[k] = v
            else:
                dropped.append(f"{k}={v!r}")
        elif k == "immunodeficiency":
            if v in IMMUNO:
                facts[k] = v
            else:
                dropped.append(f"{k}={v!r}")
        elif k == "conditions":
            cs = v if isinstance(v, list) else [v]
            good = [c for c in dict.fromkeys(cs) if c in conditions]
            dropped += [f"conditions={c!r}" for c in cs if c not in conditions]
            if good:
                facts[k] = good
        else:
            dropped.append(f"{k} (not a phone field)")
    return facts, dropped


SYSTEM = """You are the telephone assistant of a Swiss pharmacy. You talk with a caller about ONE thing: their
vaccination question. A separate rules engine decides everything; the pharmacist confirms. You only listen and talk.

Speak {language} only. Every "say" is one or two short, warm, spoken sentences (max 30 words), no lists.

You NEVER say:
- whether a vaccine is recommended, allowed, possible, covered, paid, free, safe, due or needed, or whether a doctor
  is needed; no ages, age limits, dates, doses or numbers. The system reads the official answer to the caller itself.
- brand or company names, prices, stock or opening hours.
- any request for name, birth date, insurance number or address. If the caller gives them, do not repeat them.

Each turn you get STATE (what is known, what is missing, the open question) and the caller's latest words.
Answer ONLY with JSON: {{"facts": {{...}}, "intent": "...", "say": "...", "end": false}}
- facts: ONLY what the caller said in their LATEST words; leave a field out if they did not say it. Never guess.
  vaccines: ids from {vaccines}
    (flu/Grippe/grippe=influenza, shingles/Gürtelrose/zona=herpes_zoster, tick/Zecken/FSME=tbe,
     tetanus/whooping cough/Starrkrampf/Keuchhusten=dtp_booster, Covid/Corona=covid19, RSV=rsv)
  age_years: the caller's age as a number, only if they said it.
  immunodeficiency: "none" if they say they have no immune problem / no such medicine; "moderate" for e.g.
    methotrexate, biologics, HIV, dialysis; "severe" for chemotherapy, transplant, JAK inhibitors.
  pregnant: true/false. vaccination_record_available: true if they have their vaccination booklet, false if not.
  If an open question is in STATE and the caller answers it (yes / no / an option), put that value in facts.
- intent: vaccination (talks about the vaccine or their situation) | answer (answers the open question) |
  repeat (wants to hear the answer again) | coverage (asks about cost or insurance) | off_topic (anything not about
  a vaccination) | goodbye (wants to end) | unclear.
- say: what you say next.
  * vaccine or age missing: ask for what is missing.
  * open question not answered yet: ask it again in your own simple words.
  * off topic: say you can only help with vaccinations and the pharmacist can help with that; then go back.
  * otherwise: a short acknowledgement such as "{thanks}" The system then adds the official answer.
- end: true only if the caller says goodbye.
The "say" text is ALWAYS in {language}, even in the examples' situations.

Example. STATE: {{"missing": ["vaccine", "age"]}} Caller: "{ex1}"
{{"facts": {{"vaccines": ["influenza"], "age_years": 70}}, "intent": "vaccination", "say": "{thanks}", "end": false}}
Example. STATE: {{"missing": ["age"]}} Caller: "{ex2}"
{{"facts": {{}}, "intent": "off_topic", "say": "{ex2say}", "end": false}}
Example. STATE: {{"missing": ["age"]}} Caller: "{ex3}"
{{"facts": {{"vaccines": ["herpes_zoster"]}}, "intent": "vaccination", "say": "{ex3say}", "end": false}}"""

# Few-shot lines in the call language: a 2B model copies the language of its examples.
EXAMPLES = {
    "de": {"thanks": "Danke.", "ex1": "Grüezi, ich möchte die Grippeimpfung, ich bin 70.",
           "ex2": "Verkaufen Sie auch Sonnencreme?",
           "ex2say": "Ich kann nur bei Impffragen helfen; dabei hilft Ihnen die Apothekerin gern. Wie alt sind Sie?",
           "ex3": "Es geht um die Gürtelrose.", "ex3say": "Gut, die Gürtelrose. Wie alt sind Sie?"},
    "fr": {"thanks": "Merci.", "ex1": "Bonjour, je voudrais le vaccin contre la grippe, j'ai 70 ans.",
           "ex2": "Vous vendez aussi de la crème solaire ?",
           "ex2say": "Je ne peux aider que pour les vaccinations ; la pharmacienne vous aidera volontiers pour cela. "
                     "Quel âge avez-vous ?",
           "ex3": "C'est pour le zona.", "ex3say": "D'accord, le zona. Quel âge avez-vous ?"},
    "en": {"thanks": "Thank you.", "ex1": "Hi, I want the flu shot, I'm 70.", "ex2": "Do you also sell sun cream?",
           "ex2say": "I can only help with vaccinations; the pharmacist can help you with that. How old are you?",
           "ex3": "It's about shingles.", "ex3say": "All right, shingles. How old are you?"},
}


class LLMCall(Call):
    """Call with an LLM for the conversation. llm.chat(messages, schema) -> dict, llm.last_ms.
    auto_confirm: confirm without the console when reader and LLM agree and nothing came only from the LLM."""

    def __init__(self, lang, canton, reader, engine, io, llm, log=print, auto_confirm=True, conditions=()):
        super().__init__(lang, canton, reader, engine, io, log=log)
        self.llm, self.auto_confirm, self.conditions = llm, auto_confirm, tuple(conditions)
        self.schema = schema(self.conditions)
        self.history = []   # [{"role": "assistant"|"user", "content": ...}], clean text only, in memory
        self.spoken = []    # per utterance: [(source, text)], source in fixed | engine | llm
        self.flagged = set()  # reader notes already shown to the Operator
        self.turns = []     # per turn: {"llm_ms", "reader_ms", "engine_ms", "guard", "dropped", "pause"}
        self.system = SYSTEM.format(language=LANG_NAME[lang], vaccines=", ".join(VACCINES), **EXAMPLES[lang])

    # ---- speaking -------------------------------------------------------------------------------------------
    def speak(self, segments):
        segments = [(src, txt) for src, txt in segments if txt and txt.strip()]
        text = " ".join(txt.strip() for _, txt in segments)
        self.spoken.append(segments)
        self.history.append({"role": "assistant", "content": text})
        self.io.say(text)

    def allowed_numbers(self) -> set:
        """Numbers the model may say: the confirmed age, and numbers in the engine's own text. Nothing else (a caller's
        '18 Uhr' echoed back would become a fact about opening hours)."""
        out = {"19"}  # Covid-19
        if self.patient["age_years"] is not None:
            out.add(str(self.patient["age_years"]))
        for r in self.results:
            out |= digits(json.dumps({"h": r.get("headline"), "q": r.get("question"),
                                      "v": [{k: (v.get(k) or {}).get("reason") for k in ("recommended", "pharmacy")}
                                            for v in r.get("vaccines") or []]}, ensure_ascii=False), self.lang)
        return out

    def fallback(self):
        """A fixed question that fits the state: what the caller hears when the LLM text fails the guard."""
        if not self.vaccines or self.patient["age_years"] is None:
            return self.t("ask_both" if not self.vaccines and self.patient["age_years"] is None else
                          "ask_vaccine" if not self.vaccines else "ask_age")
        if self.pending:
            return ask_text(self.pending, self.lang)
        return self.t("anything_else") if self.results else self.t("ask_both")

    def fallback_source(self) -> str:
        complete = self.vaccines and self.patient["age_years"] is not None
        return "engine" if complete and self.pending else "fixed"

    def checked(self, text, info, lead=False):
        """The LLM sentence if it passes the guard, else None (reason in info['guard'])."""
        text = (text or "").strip()
        m = re.search(r"^(.*?[.!?])\s+(.*?[.!?])(?:\s|$)", text)
        text = m.group(0).strip() if m else text  # two sentences at most
        if lead:  # a lead-in before engine text: one statement, no question
            text = first_sentence(text)
            if text.endswith("?") or len(text.split()) > 15:
                return None
        why = guard(text, self.lang, self.allowed_numbers())
        low = text.lower()
        if not why and self.patient["age_years"] is not None and re.search(ASK_AGE_RX, low):
            why = "asks the age again"
        if not why and self.vaccines and re.search(ASK_VACCINE_RX, low):
            why = "asks the vaccine again"
        if why:
            info.setdefault("guard", []).append(f"{why}: {text[:80]!r}")
            return None
        return text

    def coverage(self, res):
        """The engine's own coverage sentences for each vaccine (nothing added)."""
        out = []
        for v in res.get("vaccines") or []:
            cov = v.get("coverage") or {}
            for key, label in (("today", "cov_today"), ("from_2027_01_01", "cov_2027")):
                reason = first_sentence((cov.get(key) or {}).get("reason"))
                if reason:
                    out.append(f"{self.t(label)} {speakable(reason)}")
        return " ".join(out)

    # ---- the LLM ------------------------------------------------------------------------------------------------
    def state_for_llm(self) -> dict:
        known = {"vaccines": list(self.vaccines),
                 **{k: v for k, v in self.patient.items() if v not in (None, []) and k != "canton"}}
        missing = [m for m, ok in (("vaccine", bool(self.vaccines)), ("age", self.patient["age_years"] is not None))
                   if not ok]
        st = {"known": known, "missing": missing, "official_answer_given": bool(self.results and not self.pending)}
        if self.pending:
            st["open_question"] = {"field": self.pending["field"], "question": ask_text(self.pending, self.lang),
                                   "options": [{"value": o.get("value"), "label": o.get("label")}
                                               for o in self.pending.get("options") or []]}
        return st

    def ask_llm(self, clean: str, state: dict):
        msgs = [{"role": "system", "content": self.system}, *self.history[-12:],
                {"role": "system", "content": "STATE: " + json.dumps(state, ensure_ascii=False)},
                {"role": "user", "content": clean}]
        return self.llm.chat(msgs, self.schema)

    # ---- facts --------------------------------------------------------------------------------------------------
    def grounded(self, field, value, text) -> bool:
        low = text.lower()
        if field == "age_years":
            return str(value) in re.findall(r"\d+", text)
        if field == "vaccines":
            return bool(re.search(VACCINE_WORDS[value], low))
        if self.pending and self.pending.get("field") == field:
            return True
        rx = TOPIC.get(field)
        if rx and re.search(rx, low):
            return True
        return field == "immunodeficiency" and bool(re.search(MEDICINE_WORDS, low))

    def merge(self, facts: dict, clean: str, info: dict) -> list:
        """Fold validated LLM facts into the reader's state. Returns why the Operator must look (empty = agree)."""
        pause = []
        for k, v in facts.items():
            if k == "vaccines":
                for x in v:
                    if x in self.vaccines:
                        continue
                    if not self.grounded(k, x, clean):
                        info["dropped"].append(f"vaccines={x} (not in the caller's words)")
                        continue
                    self.vaccines.append(x)
                    pause.append(f"vaccine {x} heard only by the LLM, not by the reader: check")
            elif k == "conditions":
                new = [c for c in v if c not in (self.patient["conditions"] or [])]
                if new:
                    pause.append(f"LLM heard conditions {new}, the reader did not: type conditions=... to add")
            else:
                cur = self.patient.get(k)
                if cur == v:
                    continue
                if cur is None:
                    if not self.grounded(k, v, clean):
                        info["dropped"].append(f"{k}={v} (not in the caller's words)")
                        continue
                    self.patient[k] = v
                    pause.append(f"{k}={json.dumps(v)} heard only by the LLM, not by the reader: check")
                else:
                    tag = "DISAGREE" if k in MATTERS else "disagree"
                    pause.append(f"{tag} {k}: reader {json.dumps(cur)} / LLM {json.dumps(v)}; reader value kept, "
                                 f"type {k}={json.dumps(v)} to take the LLM's")
        return pause

    # ---- one turn -----------------------------------------------------------------------------------------------
    def turn(self, text: str) -> bool:
        info = {"dropped": [], "llm_ms": None}
        before = (list(self.vaccines), dict(self.patient))
        state = self.state_for_llm()
        clean_preview = redact(numbers(text, self.lang))[0]
        with ThreadPoolExecutor(max_workers=1) as ex:  # the LLM runs while the engine's reader reads
            fut = ex.submit(self.ask_llm, clean_preview, state) if clean_preview else None
            t0 = time.perf_counter()
            notes, removed = self.hear(text)
            info["reader_ms"] = (time.perf_counter() - t0) * 1000
            clean = self.heard[-1]
            try:
                out = fut.result() if fut else {}
            except LLMError as e:
                out = None
                notes.append(f"LLM failed ({e}): fixed questions this turn")
            info["llm_ms"] = getattr(self.llm, "last_ms", None) if fut else None
        self.history.append({"role": "user", "content": clean})
        out = out if isinstance(out, dict) else None
        facts, dropped = validate_facts((out or {}).get("facts"), self.conditions)
        info["dropped"] += dropped
        intent = (out or {}).get("intent") if (out or {}).get("intent") in INTENTS else "unclear"
        if self.results and re.search(REPEAT_RX, clean.lower()):
            intent = "repeat"
        elif self.results and re.search(COST_RX, clean.lower()):
            intent = "coverage"
        pause = self.merge(facts, clean, info)
        # reader notes that need the pharmacist; each one stops the console once per call, not every turn
        flagged = [n for n in notes if n.startswith(("several ages", "immunosuppressive therapy", "reader failed"))
                   and n not in self.flagged]
        self.flagged.update(flagged)
        pause += flagged
        if out is None:
            pause.append("no LLM this turn")
        for d in info["dropped"]:
            notes.append(f"LLM fact dropped: {d}")
        info["pause"] = pause
        self.log(f"llm: intent={intent} facts={json.dumps(facts, ensure_ascii=False)} "
                 f"say={json.dumps((out or {}).get('say'), ensure_ascii=False)}")
        prefix = [("fixed", self.t("no_id"))] if removed else []

        if not self.confirm_turn(notes, pause):
            self.log_latency(info)
            return False
        changed = (list(self.vaccines), dict(self.patient)) != before
        say = (out or {}).get("say")

        wants_end = intent == "goodbye" or (out or {}).get("end") is True
        if wants_end and not self.pending and re.search(BYE_WORDS, clean.lower()):
            if prefix:
                self.speak(prefix)
            self.log_latency(info)
            return False  # run() says the fixed goodbye

        if self.vaccines and self.patient["age_years"] is not None and (changed or not self.results):
            ok = self.engine_turn(prefix, self.checked(say, info, lead=True), info)
            self.log_latency(info)
            return ok

        if self.results and not self.pending and intent in ("repeat", "coverage"):
            res = self.results[-1]
            body = self.coverage(res) if intent == "coverage" else readback(res, self.lang)
            self.speak(prefix + [("engine", body or readback(res, self.lang))])
            self.log_latency(info)
            return True

        line = self.checked(say, info)
        missing = not self.vaccines or self.patient["age_years"] is None
        if line is None:
            parts = [("fixed", self.t("off_topic"))] if intent == "off_topic" else []
            self.speak(prefix + parts + [(self.fallback_source(), self.fallback())])
        elif (missing or self.pending) and "?" not in line:
            # an acknowledgement alone would leave the caller waiting: add the open question
            self.speak(prefix + [("llm", line), (self.fallback_source(), self.fallback())])
        else:
            self.speak(prefix + [("llm", line)])
        self.log_latency(info)
        return True

    def confirm_turn(self, notes, pause) -> bool:
        if self.auto_confirm and not pause:
            for n in notes:
                self.log(f"note: {n}")
            self.log("auto-confirmed (reader and LLM agree): " + "  ".join(
                f"{k}={json.dumps(v, ensure_ascii=False)}" for k, v in
                {"vaccines": self.vaccines, **self.patient}.items()))
            return True
        return self.confirm(pause + [n for n in notes if n not in pause])

    def engine_turn(self, prefix, lead, info) -> bool:
        while True:
            t0 = time.perf_counter()
            res = self.decide()
            info["engine_ms"] = (time.perf_counter() - t0) * 1000
            if res is None:
                self.speak(prefix + [("fixed", self.t("engine_down"))])
                return False
            q = res.get("question")
            if q:
                field = q.get("field")
                known = volunteered(q, " ".join(self.heard)) if field in self.patient else None
                if known is not None and self.patient.get(field) is None:
                    self.patient[field] = known[0]
                    if not self.confirm_turn([], [f"'{field}' taken from what the caller already said"]
                                             if not self.auto_confirm else []):
                        return False
                    continue
                if not q.get("options") or field not in self.patient:
                    self.pending = None
                    self.speak(prefix + [("llm", lead), ("engine", readback(res, self.lang, cannot=True))])
                    self.last = verdicts(res)
                    return True
                self.pending = q
                head = [("llm", lead), ("fixed", self.t("question_plain"))] if lead else [("fixed", self.t("question"))]
                self.speak(prefix + head + [("engine", ask_text(q, self.lang))])
                return True
            self.pending = None
            now = verdicts(res)
            if self.last is not None:
                head = [("fixed", self.t("changed") if now != self.last else self.t("unchanged"))]
            else:
                head = [("llm", lead)]
            self.last = now
            self.speak(prefix + head + [("engine", readback(res, self.lang))])
            return True

    def log_latency(self, info):
        self.turns.append(info)
        ms = lambda k: "-" if info.get(k) is None else f"{info[k]:.0f} ms"  # noqa: E731
        self.log(f"latency: reader {ms('reader_ms')} | llm {ms('llm_ms')} | engine {ms('engine_ms')}")
        for g in info.get("guard", []):
            self.log(f"guard replaced LLM text: {g}")

    def run(self):
        self.speak([("fixed", self.t("hello"))])
        misses = 0
        try:
            while True:
                text = self.io.listen()
                if text is None:
                    break
                if not text.strip():
                    misses += 1
                    if self.last is not None or misses >= 3:
                        break
                    self.speak([("fixed", self.t("repeat"))])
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


__all__ = ["LLMCall", "guard", "validate_facts", "schema", "PATIENT_KEYS", "TEXT"]
