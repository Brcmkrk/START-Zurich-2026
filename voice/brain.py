"""The LLM brain of the phone loop: a local model holds the conversation, the engine still decides.

Per caller turn (LLMCall.turn):
1. numbers() + redact() on the transcript, then two readers on the same clean text, in parallel:
   the engine's own reader (POST /api/ask, through Call.hear) and the local LLM (voice/llm.py), which returns
   {"facts": {...}, "intent": ..., "say": "...", "end": bool}.
2. LLM facts are validated (contract fields and enum values only; an age must be a number the caller said; a vaccine,
   immune or pregnancy fact must be grounded in the words) and compared with the reader. The Operator console
   (pharmacist) stops before the first /api/decide of the call, whenever a fact that changes the answer changes,
   and for any fact only one side heard or the two disagree. Only a turn where reader and LLM agree on every new
   fact, and nothing that changes the answer moved, is confirmed automatically (--auto-confirm).
3. POST /api/decide with the confirmed facts. Every verdict, age limit, cantonal permission, coverage or doctor
   statement the caller hears is engine text (readback(), coverage()) or fixed text. The model's own words are
   spoken only before the official answer, only when the caller made a statement (not a question), and only if
   they pass guard() (a deny-list of verdict, eligibility, cost, dose, yes/no, record, medicine, brand and identity
   words, and numbers nobody said); otherwise a fixed question. After the official answer the model never speaks:
   repeat / cost / "is it possible for me?" -> engine text, anything else -> fixed text.
The greeting with the disclosure is fixed text and always comes first (Call.t("hello")).
"""
from __future__ import annotations

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

from voice.dialogue import (PATIENT_KEYS, TEXT, TOPIC, VACCINES, Call, ask_text, numbers, readback,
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
    "pneumococcal": r"p?neumo",  # the phone band drops the P: "Neumokokken"
    "meningococcal_acwy": r"mening",
    "rsv": r"\brsv\b|\brs-?virus|\bvrs\b|syncyt",
}
MEDICINE_WORDS = (r"methotrex|cortison|kortison|prednis|biolog|chemo|transplant|\bhiv\b|dialys|rheuma|jak\b|"
                  r"immunsuppress|immunosuppress|immunsystem|immune system|syst[eè]me immunitaire")
# Goodbye words end the call only when the line says nothing else (no new fact, no question, no ask for a person):
# "Ich weiss nichts mehr genau, ich glaube ich bin 70" and "That's all I know, I'm 70" are answers, not a goodbye.
BYE_WORDS = r"\bbye\b|goodbye|tsch[üu]ss|auf wieder|wiederh[öo]ren|\bade\b|au revoir|adieu"
# "Das wär's", "nein danke", "c'est tout": a goodbye only as the whole line (with fillers), never inside a sentence.
SOFT_BYE = (r"that'?s all|that'?s it|nothing else|no thanks?(?: you)?|das w[äa]r'?s|das ist alles|nichts mehr|"
            r"nein,? danke|rien d'autre|non,? merci|c'est tout|[çc]a ira|c'est bon")
BYE_FILLER = (r"okay|ok|gut|also|so|ja|yes|oui|nein|no|non|danke(?: sch[öo]n| vielmals)?|vielen dank|merci(?: beaucoup)?|"
              r"thanks?(?: you)?|alles klar|d'accord|bon|bien|fine|great|super|perfekt|prima|parfait|then|dann|alors")
# The caller asks for a person: the fixed pharmacist line, then the call goes on (callback mode promises a callback).
HUMAN_RX = (r"real (?:person|human|pharmacist)|human being|\ba human\b|(?<!should i )(?<!do i need to )(?<!do i have to )(?:speak|talk) (?:to|with) (?:a |an |the )?"
            r"(?:real |actual )?(?:human|person|someone|somebody|pharmacist|employee|staff|operator)|"
            r"\b(?:get|put|connect|transfer) (?:me )?(?:with |to )?(?:a |the )?(?:pharmacist|someone|somebody|human|"
            r"person)? ?(?:on the (?:phone|line)|through)|"
            r"\b(?:mit|einen?|einer|einem|die|der|den) (?:echten |richtigen )?(?:menschen?|person|mitarbeiter(?:in)?|"
            r"apotheker(?:in)?|jemand(?:em)?)\b[^.?!]{0,30}\b(?:sprechen|reden|verbunden|verbinden)\b|"
            r"verbinden sie mich|ist da (?:jemand|(?:ein|eine) (?:mensch|person))\b|"
            r"(?:echten|richtigen) (?:menschen|person)|vraie personne|personne r[ée]elle|[êe]tre humain|un humain|"
            r"parler (?:[àa]|au|avec) (?:quelqu'un|une personne|un humain|une vraie|(?:la |le |un |une )?"
            r"pharmacien(?:ne)?)|passez-moi|passe-moi")
# After the official answer: a caller line that is only thanks / no / okay closes the call ("Okay, danke.", "No.").
CLOSE_RX = (r"^\W*(?:(?:okay|ok|gut|alles klar|super|perfekt|prima|great|fine|good|all right|alright|d'accord|parfait|"
            r"tr[èe]s bien|bon|ah|aha|so|also|nein|no|non|nope)\W+)*(?:danke(?: sch[öo]n| vielmals)?|vielen dank|"
            r"merci(?: beaucoup| bien)?|thanks?(?: you)?(?: (?:very|so) much)?|nein|no|non|nope|nichts|nothing|rien|"
            r"okay|ok|gut|alles klar|d'accord|all right|alright)\W*$")
# The caller only says yes to "anything else?": ask what, do not repeat the question.
YES_ONLY_RX = r"^\W*(?:ja|jo|yes|yeah|yep|oui|genau|doch|bitte|please|s'il vous plaît)(?:\W+(?:ja|yes|oui|bitte|please))*\W*$"
# A caller line that asks something (Whisper writes the "?"; the words cover a missing one).
QUESTION_RX = (r"\?|^\W*(?:is|are|can|could|do|does|did|should|shall|will|would|may|must|how|what|which|when|why|"
               r"where|who|kann|k[öo]nnen|darf|d[üu]rfen|soll|sollte|ist|sind|muss|m[üu]ssen|brauche|braucht|wie|was|"
               r"welche[rsn]?|wann|warum|wo|wer|zahlt|kostet|est-ce|puis-je|peut|peux|dois|faut|quel(?:le)?s?|combien|"
               r"pourquoi|o[ùu]|quand|qui|y a-t-il)\b|ja oder nein|yes or no|oui ou non|\bor not\b|oder nicht|ou non")
# The caller asks whether the answer applies to them: the engine's read-back answers, never the model.
ELIGIBLE_RX = (r"m[öo]glich|possible|sinnvoll|geeignet|suitable|worth|empfehl|empfohl|recommend|recommand|should i|"
               r"sollte ich|soll ich|dois-je|can i|kann ich|darf ich|puis-je|eligible|qualif|ja oder nein|yes or no|"
               r"oui ou non|bekomme ich|f[üu]r mich|for me|pour moi|safe|sicher|in ordnung|okay for|ok for|erlaubt|"
               r"allowed|autoris|apotheke|pharmac|arzt|doctor|m[ée]decin|brauche ich|do i need|ai-je besoin")

# Details the engine's answer does not hold (doses, intervals, duration): "I cannot answer", never the model.
DETAIL_RX = r"wie viele|wie oft|wie lange|how many|how often|how long|combien|[àa] quelle fr[ée]quence|dosen|doses|dosis"

# guard(): what the LLM may never say on its own. Over-blocking is fine: the fallback is a fixed question.
VERDICT_RX = re.compile(
    r"recommend|empfehl|empfohl|recommand|\bcover|gedeckt|deckung|kassenpflicht|krankenkass|versicher|insur|assuran|"
    r"rembours|pris en charge|prise en charge|bezahl|zahlt|\bpays?\b|\bpaid\b|payer|gratuit|kostenlos|\bfree\b|"
    r"allowed|erlaubt|autoris|permitted|permis\b|zugelassen|doctor|physician|\barzt|[äa]rzt|médecin|medecin|"
    r"eligible|berechtigt|available|verf[üu]gbar|disponible|in stock|lager|en stock|\bsafe\b|ungef[äa]hrlich|"
    r"sans danger|danger|gef[äa]hr|contraindicat|kontraindi|contre-indi|should get|you should|sollten|devriez|"
    r"can get (?:it|the|a|vacc)|get vaccinated|impfen lassen|faire vacciner|vacciner ici|from the age|ab dem alter|"
    r"[àa] partir de|\bdès\b|\bab \d|\bfrom \d|and older|und [äa]lter|et plus|\bnecessary|notwendig|n[ée]cessaire|"
    r"n[öo]tig|f[äa]llig|overdue|\bdue\b|approved|prescri|rezept|ordonnance|verordn|"
    # eligibility in other words
    r"possib|m[öo]glich|sinnvoll|geeignet|suitable|worth|advis|conseill|qualif|in ordnung|\bgeht\b|\bfine\b|"
    r"\bokay\b|\bok\b|bekomm|convient|\bgood (?:idea|choice|news)|gute (?:idee|nachricht)|bonne (?:id[ée]e|nouvelle)|"
    r"great news|sensible|appropriate|angebracht|indicated|indiziert|indiqu|works|wirkt|wirksam|efficac|effective|"
    r"protect|sch[üu]tz|prot[èe]g|side effect|nebenwirk|effets? (?:secondaire|ind[ée]sirable)|\brisk|risiko|risque|"
    r"the vaccine is|the vaccination is|die impfung ist|die impfung w[äa]re|le vaccin est|la vaccination est|"
    r"\bis a (?:moderate|severe|mild)|moderate|severe|mod[ée]r|s[ée]v[èe]re|leicht|mittel|\bschwer|"
    # cost in other words
    r"kostenfrei|kostet|\bcosts?\b|co[uû]t|kasse|caisse|[üu]bernimm|[üu]bernomm|reimburs|franchise|selbstbehalt|"
    r"deductible|selbst zahl|selbstzahl|out of pocket|"
    # doses, schedules, age limits with an allowed number
    r"\bdos(?:e|es|is|en|ierung)\b|\bshots?\b|\bspritzen?\b|\binjection|booster|auffrisch|rappel|twice|zweimal|"
    r"deux fois|j[äa]hrlich|yearly|annual|every year|jedes jahr|chaque ann[ée]e|\bmonths?\b|\bmonate?n?\b|\bmois\b|"
    r"\bweeks?\b|\bwochen\b|\bsemaines?\b|\byears?\b|\bjahre?n?\b|\bans\b|\bolder|[äa]lter als|plus de \d|"
    r"[üu]ber \d|over \d|after \d|apr[èe]s \d|under \d|unter \d|moins de \d|"
    r"\b(?:zwei|drei|vier|f[üu]nf|sechs|sieben|acht|neun|zehn|two|three|four|five|six|seven|eight|nine|ten|deux|"
    r"trois|quatre|cinq|sept|huit|neuf|dix)\b|"
    # the fixed closing copied to make an LLM answer sound official
    r"best[äa]tig|confirm",
    re.IGNORECASE)
# A sentence that starts like an answer to an eligibility question ("Ja, ...", "No, ...", "Bien sûr").
ANSWER_START_RX = re.compile(
    r"(?:^|[.!?;:]\s*)\W*(?:yes|yeah|yep|sure|of course|certainly|absolutely|definitely|no|nope|not|ja|jawohl|genau|"
    r"natürlich|klar|sicher|selbstverständlich|nein|nicht|oui|bien sûr|certainement|absolument|non|pas)\b",
    re.IGNORECASE)
# Facts about the pharmacy itself (hours, stock, prices, appointments): the model does not know them.
PHARMACY_RX = re.compile(r"ge[öo]ffnet|[öo]ffnungszeit|\boffen\b|\bopen\b|ouvert|horaire|\buhr\b|o'clock|\bheures?\b|"
                         r"\bheute\b|\btoday\b|aujourd'hui|\bmorgen\b|tomorrow|demain|termin|appointment|"
                         r"rendez-vous|\bprice|preis|\bprix\b|franken|\bchf\b|\bfr\.|impfzentr|centre de vacc",
                         re.IGNORECASE)
# Claims to look something up (nothing is recorded or checked: the disclosure says so), and medicine advice.
RECORD_RX = re.compile(r"check|pr[üu]f|v[ée]rifi|record|ausweis|b[üu]chlein|buchung|booking|r[ée]serv|carnet|"
                       r"nachschau|schaue? nach|look (?:it )?up|dossier|\bakte|\bfile\b|database|datenbank|"
                       r"\bnote\b|notier|aufschreib|registr|speicher|\bsave", re.IGNORECASE)
MEDICINE_RX = re.compile(MEDICINE_WORDS + r"|paracetamol|ibuprofen|aspirin|dafalgan|panadol|tablet|tablett|pill|"
                         r"comprim|schmerzmittel|painkiller|antidouleur|antibiot|salbe|cream|cr[èe]me|medikament|"
                         r"medicine|medication|m[ée]dicament|nehmen sie|\btake\b|prenez", re.IGNORECASE)
IDENTITY_RX = re.compile(r"\bname\b|\bnamen\b|\bnom\b|geburt|birth|naissance|adress|address|\bahv\b|\bavs\b|"
                         r"nummer|number|num[ée]ro|\b(?:frau|herr|herrn|mr|mrs|ms|miss|madame|monsieur|mme)\b",
                         re.IGNORECASE)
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
COST_RX = (r"kost|bezahl|zahlt|krankenkass|versicher|kasse|insurance|cover|\bcost|\bpay|price|rembours|assurance|"
           r"co[uû]te?|prix|payer|selbst zahl|for free|gratis|gratuit|franchise")
# "55, no wait, 65": the last number after a correction cue is the one the caller means. "55, nein 65" / "55, no,
# 65": a bare no directly before a number is a correction too.
CORRECTION_RX = (r"no,? wait|nein,? (?:warten|moment)|non,? attendez|\bactually\b|eigentlich|vertan|mistake|correction|"
                 r"korrektur|en fait|je me suis tromp|ich meine|i mean|je veux dire|\bsorry\b|entschuldigung|pardon|"
                 r"\b(?:nein|no|non)\b[,.]?\s+(?=\d)")
# A number the caller denies ("72, nicht 62", "not 62 but 72", "pas 62 ans") is never the corrected one, and the
# denial of an age-like number is itself a correction. "nein 65" / "non 65" / "no 65" is not a denial: there it is the
# new number.
NEGATED_RX = r"\b(?:nicht|kein\w*|not|pas)\s+(?:mehr\s+|plus\s+)?(\d{1,3})\b(?:\s*(?:ans|jahre?|years?)\b)?"
# A number that counts something or measures a time span is never an age: "2 Impfungen", "3 doses", "100 Prozent",
# "deux fois", "seit 5 Jahren", "for 3 years", "il y a 10 ans", "10 years ago".
NOT_AGE_AFTER = (r"\s*(?:%|prozent|percent|per cent|pour ?cent|pour ?100|mal\b|fois\b|times?\b|dos(?:en|es|is|e)\b|"
                 r"impfung\w*|vaccin\w*|shots?\b|spritz\w*|piq[uû]res?\b|injections?\b|monat\w*|months?\b|mois\b|"
                 r"wochen?\b|weeks?\b|semaines?\b|tage?n?\b|days?\b|jours?\b|years? ago\b|jahren\b|"
                 r"\w+ (?:ago|her)\b)")
NOT_AGE_BEFORE = r"(?:\bseit|\bvor|\bsince|\bfor|\bdepuis|\bil y a|\bpendant|\bduring|\bwährend)\s*$"


def age_like(text: str, m) -> bool:
    """The number of match m (group 1) could be an age: 2-110, not a count, a percentage or a time span."""
    n = int(m.group(1))
    return (2 <= n <= 110 and not re.match(NOT_AGE_AFTER, text[m.end(1):], re.IGNORECASE)
            and not re.search(NOT_AGE_BEFORE, text[:m.start(1)], re.IGNORECASE))


def digits(text: str, lang: str) -> set:
    return set(re.findall(r"\d+", numbers(text or "", lang)))


def guard(text: str, lang: str, allowed_numbers: set) -> str | None:
    """None if the LLM sentence may be spoken, else why not."""
    if not text or not text.strip():
        return "empty"
    if len(text.split()) > MAX_WORDS:
        return "too long"
    for rx, why in ((VERDICT_RX, "verdict-like"), (ANSWER_START_RX, "yes/no answer"), (BRAND_RX, "brand name"),
                    (IDENTITY_RX, "identity question"), (PHARMACY_RX, "pharmacy fact"), (RECORD_RX, "record claim"),
                    (MEDICINE_RX, "medicine")):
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
- yes or no to any question about the vaccine, the cost or the caller's situation: the system answers those.
- that you check, look up, note or record anything (nothing is recorded); medicine names or medicine advice.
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
        self.confirmed = None  # the facts that change the answer, as the pharmacist last saw them
        self.system = SYSTEM.format(language=LANG_NAME[lang], vaccines=", ".join(VACCINES), **EXAMPLES[lang])

    # ---- speaking -------------------------------------------------------------------------------------------
    def speak(self, segments):
        segments = [(src, txt) for src, txt in segments if txt and txt.strip()]
        text = " ".join(txt.strip() for _, txt in segments)
        self.spoken.append(segments)
        self.history.append({"role": "assistant", "content": text})
        self.io.say(text)

    def allowed_numbers(self) -> set:
        """Numbers the model may say: the caller's confirmed age and the 19 of Covid-19. Nothing else: no age limit,
        dose count or date (a caller's '18 Uhr' echoed back would become a fact about opening hours)."""
        out = {"19"}
        if self.patient["age_years"] is not None:
            out.add(str(self.patient["age_years"]))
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

    def checked(self, text, info):
        """The LLM sentence if it passes the guard, else None (the reason, never the text, in info['guard'])."""
        text = (text or "").strip()
        m = re.search(r"^(.*?[.!?])\s+(.*?[.!?])(?:\s|$)", text)
        text = m.group(0).strip() if m else text  # two sentences at most
        why = guard(text, self.lang, self.allowed_numbers())
        low = text.lower()
        if not why and self.patient["age_years"] is not None and re.search(ASK_AGE_RX, low):
            why = "asks the age again"
        if not why and self.vaccines and re.search(ASK_VACCINE_RX, low):
            why = "asks the vaccine again"
        if why:
            info.setdefault("guard", []).append(why)
            return None
        return text

    def spoken_text(self, text: str) -> str:
        """Engine text made speakable for TTS: no abbreviations read letter by letter, dates as words."""
        months = {"de": "Januar", "fr": "janvier", "en": "January"}[self.lang]
        text = re.sub(r"\b1\.\s?1\.\s?(20\d\d)\b", (r"1. " if self.lang == "de" else r"1 ") + months + r" \1", text)
        text = re.sub(r"\b1 Jan (20\d\d)\b", r"1 January \1", text)
        if self.lang == "de":
            for a, b in ((r"\b(die|der) OKP\b", r"\1 Grundversicherung"), (r"\bvon der OKP\b", "von der Grundversicherung"),
                         (r"\bOKP-", "Grundversicherungs-"), (r"\bOKP\b", "Grundversicherung"),
                         (r"\bArt\.\s?", "Artikel ")):
                text = re.sub(a, b, text)
        elif self.lang == "fr":
            text = re.sub(r"\bl'OKP\b|\bOKP\b|\bAOS\b", "l'assurance de base", text)
            text = re.sub(r"\bart\.\s?", "article ", text, flags=re.IGNORECASE)
        else:
            text = re.sub(r"\bby OKP\b", "by basic health insurance", text)
            text = re.sub(r"\bOKP pays\b", "basic health insurance pays", text)
            text = re.sub(r"\bOKP\b", "basic health insurance", text)
            text = re.sub(r"\bArt\.\s?", "Article ", text)
        return speakable(text)

    def coverage(self, res):
        """The engine's own coverage reasons for each vaccine, whole (never cut at 'Art.'), nothing added."""
        out = []
        for v in res.get("vaccines") or []:
            cov = v.get("coverage") or {}
            today = ((cov.get("today") or {}).get("reason") or "").strip()
            later = ((cov.get("from_2027_01_01") or {}).get("reason") or "").strip()
            if today and today == later:
                out.append(f"{self.t('cov_both')} {self.spoken_text(today)}")
                continue
            for reason, label in ((today, "cov_today"), (later, "cov_2027")):
                if not reason:
                    continue
                dated = re.match(r"(?:ab|from|d[èe]s|vor|before|avant)\s+(?:dem\s+|le\s+)?1", reason, re.IGNORECASE)
                out.append(self.spoken_text(reason) if dated and label == "cov_2027" else
                           f"{self.t(label)} {self.spoken_text(reason)}")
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

    def merge(self, facts: dict, clean: str, info: dict, reader_now: dict) -> list:
        """Fold validated LLM facts into the reader's state. reader_now: what the reader set THIS turn.
        Returns why the Operator must look (empty = agree)."""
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
                if not self.grounded(k, v, clean):
                    info["dropped"].append(f"{k}={v} (not in the caller's words)")
                    continue
                if cur is None:
                    self.patient[k] = v
                    pause.append(f"{k}={json.dumps(v)} heard only by the LLM, not by the reader: check")
                elif k not in reader_now:
                    # the reader's value is from an earlier turn; the caller said something new now
                    self.patient[k] = v
                    pause.append(f"{k}: caller now said {json.dumps(v)} (was {json.dumps(cur)}, the reader heard "
                                 f"nothing this turn); new value pre-filled: check")
                else:
                    tag = "DISAGREE" if k in MATTERS else "disagree"
                    pause.append(f"{tag} {k}: reader {json.dumps(cur)} / LLM {json.dumps(v)}; reader value kept, "
                                 f"type {k}={json.dumps(v)} to take the LLM's")
        return pause

    def corrected_age(self, clean: str):
        """'55, nein Moment, 65' -> 65; 'ich bin 72, nicht 62' -> 72: the last age-like number after a correction cue
        that the caller does not deny, else None. A count, a percentage or a time span is never taken ('nicht 3
        Dosen, nur 2', 'a hundred percent', 'seit 5 Jahren'), and denying one is no correction."""
        low = clean.lower()
        denied = [m for m in re.finditer(NEGATED_RX, low) if age_like(low, m)]
        if not re.search(CORRECTION_RX, low) and not denied:
            return None
        spans = [m.span() for m in denied]
        nums = [int(m.group(1)) for m in re.finditer(r"\b(\d{1,3})\b", low)
                if age_like(low, m) and not any(a <= m.start() < b for a, b in spans)]
        return nums[-1] if nums else None

    def matters(self) -> tuple:
        """Every fact /api/decide uses (the canton is the pharmacy's): a change goes to the pharmacist first."""
        return (tuple(self.vaccines), *(self.patient[k] for k in PATIENT_KEYS if k != "canton"))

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
                notes.append(f"LLM failed ({e}): reader facts and fixed questions this turn")
            info["llm_ms"] = getattr(self.llm, "last_ms", None) if fut else None
        self.history.append({"role": "user", "content": clean})
        out = out if isinstance(out, dict) else None
        facts, dropped = validate_facts((out or {}).get("facts"), self.conditions)
        info["dropped"] += dropped
        intent = (out or {}).get("intent") if (out or {}).get("intent") in INTENTS else "unclear"
        low = clean.lower()

        # what the reader (and the dialogue backups) set this turn, before the LLM's facts are folded in
        reader_now = {k: v for k, v in self.patient.items() if v != before[1].get(k)
                      and k not in ("canton", "immunodeficiency_present")}
        reader_vaccines = [x for x in self.vaccines if x not in before[0]]
        pause = self.merge(facts, clean, info, reader_now)
        fix = self.corrected_age(clean)
        if fix is not None and self.patient["age_years"] != fix:
            pause.append(f"correction heard: age_years {self.patient['age_years']} -> {fix} pre-filled: check")
            self.patient["age_years"] = fix
        # rule 5: a fact only the reader heard is not confirmed automatically (the LLM must have said the same)
        for k, v in reader_now.items():
            if k in facts or self.patient.get(k) != v:
                continue  # disagreement or replaced value: already on the screen
            pause.append(f"{k}={json.dumps(v, ensure_ascii=False)} heard only by the reader, not by the LLM: check")
        for x in reader_vaccines:
            if x not in (facts.get("vaccines") or []):
                pause.append(f"vaccine {x} heard only by the reader, not by the LLM: check")
        # reader notes that need the pharmacist; each one stops the console once per call, not every turn
        flagged = [n for n in notes if n.startswith(("several ages", "immunosuppressive therapy", "reader failed"))
                   and n not in self.flagged]
        self.flagged.update(flagged)
        pause += flagged
        changed = (list(self.vaccines), dict(self.patient)) != before
        will_decide = bool(self.vaccines) and self.patient["age_years"] is not None and (changed or not self.results)
        if will_decide and not pause:
            if not self.results:
                pause.append("first decision of this call: the pharmacist confirms the facts (Enter)")
            elif self.matters() != self.confirmed:
                pause.append("a fact that changes the answer changed: the pharmacist confirms (Enter)")
        for d in info["dropped"]:
            notes.append(f"LLM fact dropped: {d}")
        info["pause"] = pause
        self.log(f"llm: intent={intent} facts={json.dumps(facts, ensure_ascii=False)}")
        prefix = [("fixed", self.t("no_id"))] if removed else []

        if not self.confirm_turn(notes, pause):
            self.log_latency(info)
            return False
        self.confirmed = self.matters()
        changed = (list(self.vaccines), dict(self.patient)) != before
        answered = bool(self.results) and not self.pending

        # the caller asks for a person: the fixed pharmacist line, never the model, then the call goes on
        human = bool(re.search(HUMAN_RX, low))
        # the caller ends the call: our own word lists decide, whatever the model's intent. Only a line that is a
        # goodbye and nothing else: a new fact, a question or an ask for a person keeps the call going.
        if not self.pending and not human and self.says_bye(low, answered, changed):
            if prefix:
                self.speak(prefix)
            self.log_latency(info)
            return False  # run() says the fixed goodbye

        if human:
            prefix = prefix + [("fixed", self.t("off_topic"))]
            info.setdefault("guard", []).append("caller asked for a person: fixed text")

        if self.vaccines and self.patient["age_years"] is not None and (changed or not self.results):
            ok = self.engine_turn(prefix, info)
            self.log_latency(info)
            return ok

        if human:
            self.speak(prefix + [(self.fallback_source(), self.fallback())])
            self.log_latency(info)
            return True

        if answered:
            # after the official answer the model says nothing of its own: engine text or a fixed line
            parts = self.after_answer(self.results[-1], intent, low)
            self.speak(prefix + parts)
            self.log_latency(info)
            return True

        if re.search(QUESTION_RX, low) or intent == "off_topic":
            # a question before the official answer is never answered by the model: ask what the engine needs
            parts = [("fixed", self.t("off_topic"))] if intent == "off_topic" else []
            info.setdefault("guard", []).append("caller asked a question or went off topic: fixed text")
            self.speak(prefix + parts + [(self.fallback_source(), self.fallback())])
            self.log_latency(info)
            return True

        line = self.checked((out or {}).get("say"), info)
        missing = not self.vaccines or self.patient["age_years"] is None
        if line is None:
            self.speak(prefix + [(self.fallback_source(), self.fallback())])
        elif (missing or self.pending) and "?" not in line:
            # an acknowledgement alone would leave the caller waiting: add the open question
            self.speak(prefix + [("llm", line), (self.fallback_source(), self.fallback())])
        else:
            self.speak(prefix + [("llm", line)])
        self.log_latency(info)
        return True

    @staticmethod
    def says_bye(low: str, answered: bool, changed: bool) -> bool:
        """The line is a goodbye and nothing else: 'Auf Wiederhören' / 'bye' anywhere, or a line made only of 'das
        wär's', 'nein danke', 'c'est tout' and fillers; after the answer also a bare 'okay, danke' / 'no'. Never when
        the line brought a new fact or asks something."""
        if changed or "?" in low:
            return False
        if re.search(BYE_WORDS, low):
            return True
        rest = re.sub(rf"\b(?:{SOFT_BYE})(?!\w)", " ", low)
        if rest != low and not re.search(r"\w", re.sub(rf"\b(?:{BYE_FILLER})\b", " ", rest)):
            return True
        return answered and bool(re.search(CLOSE_RX, low))

    def after_answer(self, res, intent, low) -> list:
        """What the caller hears after the official answer: engine text or fixed text, never the model."""
        if intent == "repeat" or re.search(REPEAT_RX, low):
            return [("engine", readback(res, self.lang))]
        if intent == "coverage" or re.search(COST_RX, low):
            return [("engine", self.coverage(res) or readback(res, self.lang))]
        if re.search(YES_ONLY_RX, low):
            return [("fixed", self.t("what_else"))]
        if re.search(ELIGIBLE_RX, low) and not re.search(DETAIL_RX, low):
            return [("engine", readback(res, self.lang))]
        if re.search(QUESTION_RX, low):
            return [("fixed", self.t("cannot")), ("fixed", self.t("anything_else"))]
        if intent == "off_topic":
            return [("fixed", self.t("off_topic")), ("fixed", self.t("anything_else"))]
        return [("fixed", self.t("anything_else"))]

    def confirm_turn(self, notes, pause) -> bool:
        """Auto-confirm only when nothing needs the pharmacist (reader and LLM agree on every new fact, and no new
        decision rests on facts the pharmacist has not seen); otherwise the Operator console."""
        if self.auto_confirm and not pause:
            for n in notes:
                self.log(f"note: {n}")
            self.log("auto-confirmed (reader and LLM agree): " + "  ".join(
                f"{k}={json.dumps(v, ensure_ascii=False)}" for k, v in
                {"vaccines": self.vaccines, **self.patient}.items()))
            return True
        return self.confirm(pause + [n for n in notes if n not in pause])

    def engine_turn(self, prefix, info) -> bool:
        """POST /api/decide; speak only engine text and fixed text (no model words next to a verdict)."""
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
                    self.patient[field] = known[0]  # a text rule, not the reader or the LLM: the pharmacist looks
                    if not self.confirm([f"'{field}'={json.dumps(known[0])} taken from what the caller already "
                                         f"said: check"]):
                        return False
                    self.confirmed = self.matters()
                    continue
                if not q.get("options") or field not in self.patient:
                    self.pending = None
                    self.speak(prefix + [("engine", readback(res, self.lang, cannot=True))])
                    self.last = verdicts(res)
                    return True
                self.pending = q
                self.speak(prefix + [("fixed", self.t("question")), ("engine", ask_text(q, self.lang))])
                return True
            self.pending = None
            now = verdicts(res)
            head = [("fixed", self.t("changed") if now != self.last else self.t("unchanged"))] if self.last is not None else []
            self.last = now
            self.speak(prefix + head + [("engine", readback(res, self.lang))])
            return True

    def answered_once(self) -> bool:
        return self.last is not None or bool(getattr(self, "closed", False))

    def done_misses(self, misses: int) -> bool:
        """Empty or unreadable turns before the call ends: 3 before the answer, 2 after it (one empty Whisper turn
        after the read-back is often a breath or line noise, not the end of the call)."""
        return misses >= (2 if self.answered_once() else 3)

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


__all__ = ["LLMCall", "guard", "validate_facts", "schema", "PATIENT_KEYS", "TEXT"]
