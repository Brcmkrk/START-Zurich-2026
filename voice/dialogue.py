"""Phone pre-check dialogue: transcript -> fields -> Operator confirms -> POST /api/decide -> spoken reply.

Standard library only, so the logic is testable without audio. The field reader is the engine's own (POST /api/ask,
through eval/voice_score.py VoiceAdapter); this module adds only what a phone turn needs on top of it:
- answers to the engine's question ("Nein", "Ja, den hab ich") mapped to that question's options,
- backups for older reader builds: a fact volunteered before the question ("keine Immunschwäche") and an age
  without "Jahre" ("ich bin 55."); the reader's own value always wins,
- redaction of names and ID numbers before any text leaves this process.
The engine decides; this module never invents a verdict (docs/VOICE.md, docs/PHONE_TEST_SCRIPT.md).
"""
from __future__ import annotations

import re

# Facts this loop tracks and sends (every unknown one as null); never name, birth date or free text.
PATIENT_KEYS = ("canton", "age_years", "pregnant", "immunodeficiency", "immunodeficiency_present", "conditions",
                "vaccination_record_available")
VACCINES = ("influenza", "covid19", "tbe", "herpes_zoster", "dtp_booster", "pneumococcal", "meningococcal_acwy", "rsv")

TEXT = {
    "de": {
        "hello": "Grüezi, Sie sprechen mit dem automatischen Assistenten der Apotheke; es wird kein Ton aufgezeichnet. "
                 "Ich gebe allgemeine Informationen aus den offiziellen Schweizer Impfregeln; entscheiden tut die "
                 "Apothekerin. Bitte nennen Sie keinen Namen. Um welche Impfung geht es?",
        "ask_vaccine": "Um welche Impfung geht es?",
        "ask_age": "Wie alt sind Sie?",
        "ask_both": "Um welche Impfung geht es, und wie alt sind Sie?",
        "repeat": "Entschuldigung, ich habe Sie nicht verstanden. Bitte sagen Sie es noch einmal.",
        "no_id": "Ihren Namen und Ihre Nummer brauche ich nicht; ich habe sie nicht notiert.",
        "question": "Danke. Eine Frage, die die Antwort ändert:",
        "changed": "Danke, das ändert die Antwort.",
        "unchanged": "Danke, das ändert nichts an der Antwort.",
        "doctor": "Bitte sprechen Sie zuerst mit Ihrer Ärztin oder Ihrem Arzt.",
        "cannot": "Das kann ich aus den offiziellen Quellen nicht beantworten; bitte fragen Sie die Apothekerin.",
        "close": "Die Apothekerin bestätigt das, wenn Sie kommen; bitte bringen Sie Ihr Impfbüchlein mit.",
        "engine_down": "Ich kann das gerade nicht prüfen; bitte fragen Sie die Apothekerin.",
        "bye": "Danke für Ihren Anruf. Auf Wiederhören.",
        "no_answer": "Ich beende das Gespräch jetzt. Ihre Apothekerin ruft Sie zurück.",
        "still_there": "Sind Sie noch da? Ich höre Sie gerade nicht.",
        "question_plain": "Eine Frage, die die Antwort ändert:",
        "anything_else": "Kann ich Ihnen sonst noch zu dieser Impfung helfen?",
        "off_topic": "Ich kann nur bei Impffragen helfen; dabei hilft Ihnen die Apothekerin gern.",
        "cov_today": "Kosten heute:",
        "cov_2027": "Ab dem 1. Januar 2027:",
        "cov_both": "Kosten, heute und ab 2027:",
        "what_else": "Was möchten Sie noch wissen?",
    },
    "fr": {
        "hello": "Bonjour, vous parlez avec l'assistant automatique de la pharmacie ; aucun son n'est enregistré. Je donne "
                 "des informations générales tirées des règles suisses officielles ; c'est la pharmacienne qui "
                 "décide. Merci de ne pas donner votre nom. De quel vaccin s'agit-il ?",
        "ask_vaccine": "De quel vaccin s'agit-il ?",
        "ask_age": "Quel âge avez-vous ?",
        "ask_both": "De quel vaccin s'agit-il, et quel âge avez-vous ?",
        "repeat": "Pardon, je n'ai pas compris. Pouvez-vous répéter ?",
        "no_id": "Je n'ai pas besoin de votre nom ni de votre numéro ; je ne les ai pas notés.",
        "question": "Merci. Une question qui change la réponse :",
        "changed": "Merci, cela change la réponse.",
        "unchanged": "Merci, cela ne change pas la réponse.",
        "doctor": "Parlez d'abord à votre médecin, s'il vous plaît.",
        "cannot": "Je ne peux pas répondre à partir des sources officielles ; demandez à la pharmacienne.",
        "close": "La pharmacienne confirme lors de votre visite ; apportez votre carnet de vaccination.",
        "engine_down": "Je ne peux pas vérifier cela maintenant ; demandez à la pharmacienne.",
        "bye": "Merci de votre appel. Au revoir.",
        "no_answer": "Je termine l'appel maintenant. Votre pharmacienne vous rappellera.",
        "still_there": "Êtes-vous toujours là ? Je ne vous entends pas.",
        "question_plain": "Une question qui change la réponse :",
        "anything_else": "Puis-je vous aider pour autre chose concernant ce vaccin ?",
        "off_topic": "Je ne peux aider que pour les vaccinations ; la pharmacienne vous aidera volontiers pour cela.",
        "cov_today": "Prise en charge aujourd'hui :",
        "cov_2027": "Dès le 1er janvier 2027 :",
        "cov_both": "Prise en charge, aujourd'hui et dès 2027 :",
        "what_else": "Que voulez-vous savoir ?",
    },
    "en": {
        "hello": "Hello, you are talking to the pharmacy's automatic assistant; no audio is recorded. I give general "
                 "information from the official Swiss vaccination rules; the pharmacist decides. Please do not say "
                 "your name. Which vaccination is it about?",
        "ask_vaccine": "Which vaccination is it about?",
        "ask_age": "How old are you?",
        "ask_both": "Which vaccination is it about, and how old are you?",
        "repeat": "Sorry, I did not understand. Please say it again.",
        "no_id": "I do not need your name or your number; I have not noted them.",
        "question": "Thank you. One question that changes the answer:",
        "changed": "Thank you, that changes the answer.",
        "unchanged": "Thank you, that does not change the answer.",
        "doctor": "Please talk to your doctor first.",
        "cannot": "I cannot answer this from the official sources; please ask the pharmacist.",
        "close": "The pharmacist confirms when you come in; please bring your vaccination booklet.",
        "engine_down": "I cannot check this right now; please ask the pharmacist.",
        "bye": "Thank you for calling. Goodbye.",
        "no_answer": "I am ending the call now. Your pharmacist will call you back.",
        "still_there": "Are you still there? I cannot hear you.",
        "question_plain": "One question that changes the answer:",
        "anything_else": "Is there anything else about this vaccination I can help with?",
        "off_topic": "I can only help with vaccinations; the pharmacist can help you with that.",
        "cov_today": "Costs today:",
        "cov_2027": "From 1 January 2027:",
        "cov_both": "Costs, today and from 2027:",
        "what_else": "What would you like to know?",
    },
}

# The engine words its questions for the pharmacist ("Hat die Person ..."); on the phone we ask the caller.
# Fields not listed here are spoken as the engine wrote them.
SECOND_PERSON = {
    "de": {"immunodeficiency": "Haben Sie eine Immunschwäche oder nehmen Sie Medikamente, die das Immunsystem "
                               "schwächen?",
           "conditions": "Welche Vorerkrankungen haben Sie? Wenn Sie keine haben, sagen Sie bitte Nein.",
           "pregnant": "Sind Sie schwanger?"},
    "fr": {"immunodeficiency": "Avez-vous une immunodéficience ou prenez-vous des médicaments immunosuppresseurs ?",
           "conditions": "Quelles maladies chroniques avez-vous ? Si vous n'en avez aucune, dites non.",
           "pregnant": "Êtes-vous enceinte ?",
           "vaccination_record_available": "Avez-vous votre carnet de vaccination ?"},
    "en": {"immunodeficiency": "Do you have an immunodeficiency or take medicines that weaken the immune system?",
           "conditions": "Which chronic conditions do you have? If you have none, please say no.",
           "pregnant": "Are you pregnant?",
           "vaccination_record_available": "Do you have your vaccination record?"},
}

YES = {"ja", "jo", "jawohl", "genau", "stimmt", "oui", "exact", "exactement", "yes", "yeah", "yep", "correct"}
NO = {"nein", "nei", "kein", "keine", "keinen", "nicht", "nichts", "nie", "non", "pas", "aucun", "aucune", "rien",
      "no", "not", "none", "nothing", "never"}
NEGATION = NO | {"ohne", "sans", "without"}
# What a volunteered sentence must mention to count as an answer to that engine question.
TOPIC = {
    "immunodeficiency": r"immun\w*schw[äa]ch\w*|immunsuppress\w*|immunod[ée]fici\w*|immunosuppress\w*|"
                        r"immunodeficien\w*",
    "pregnant": r"schwanger\w*|enceinte|grossesse|pregnan\w*",
    "vaccination_record_available": r"impfausweis\w*|impfb[üu]chlein|impfpass|carnet|vaccination record|booklet",
}
NAME_CUE = r"(?:mein name ist|ich hei(?:ss|ß)e|je m'appelle|mon nom est|my name is)[^.,;!?]*"
ID_CUE = (r"(?:versichert\w*nummer|versicherungsnummer|ahv[- ]?nummer|kartennummer|num[ée]ro d'assur[ée]|"
          r"num[ée]ro avs|insurance number|social security number)[^.;!?]*")
LONG_NUMBER = r"\d[\d .'/-]{3,}\d"  # 756.000.123, 12.03.1971: never an age
# A phone number in groups with commas, as Whisper writes a spoken one: "079, 123, 45, 67", "zéro 79, 123, 45, 67".
PHONE = r"\b(?:0|z[ée]ro\s+|null\s+|zero\s+)\d{1,2}(?:\s*[,;]?\s+\d{2,3}){2,}\b"
# A personal name: one to three capitalised words that are not a vaccine or a filler the caller says before it.
_CAP = r"[A-ZÄÖÜÀÂÉÈÊÎÔÛÇ][a-zäöüàâéèêëîïôûùçß'-]+"
_NOT_NAME = (r"(?!(?:Grippe|Covid|Corona|Influenza|G[üu]rtelrose|Zona|Zoster|Herpes|Shingles|FSME|RSV|Tetanus|"
             r"Pneumo\w*|Neumo(?:kok|koc|coc|coq)\w*|Mening\w*|Flu|Diabetiker\w*|Raucher\w*|Rentner\w*|Schwanger\w*|Pregnant|Enceinte|"
             r"About|Calling|Here|Wegen|Pour|Au|Le|La|Les|De|Du|Des|Die|Der|Das|Den|Dem|The|A|An|For|Ich|I)\b)")
_NAME = rf"{_NOT_NAME}{_CAP}(?:[ -]+{_NOT_NAME}{_CAP}){{0,2}}"
TITLE_NAME = (r"\b(?:Frau|Herr|Herrn|Mr|Mrs|Ms|Miss|Madame|Monsieur|Mme|Mlle|Dr)\.?\s+" + _NAME)
# "hier ist / this is / ici / c'est Anna Meier": one capitalised word is a name here.
INTRO_NAME = (r"(?i:\b(?:hier (?:ist|spricht)|am apparat ist|this is|speaking is|ici|c'est|it'?s)\s+)" + _NAME)
# "ich bin / I am / je suis Anna Meier": two capitalised words (German nouns after "ich bin" are capitalised too).
SELF_NAME = (r"(?i:\b(?:ich bin|i am|i'm|je suis)\s+)" + _NOT_NAME + _CAP + r"[ -]+" + _NOT_NAME + _CAP)
_MONTHS = (r"jan(?:uar|uary|vier)?|j[äa]nner|feb(?:ruar|ruary)?|f[ée]vrier|m[äa]rz|march|mars|april|avril|mai|may|"
           r"juni|june|juin|juli|july|juillet|august|ao[ûu]t|sept(?:ember|embre)?|okt(?:ober)?|oct(?:ober|obre)?|"
           r"nov(?:ember|embre)?|dez(?:ember)?|dec(?:ember)?|d[ée]cembre")
# A spoken day or year after a birth cue: "the twenty-first of May", "am einundzwanzigsten März
# neunzehnhundertachtundfünfzig", "le vingt et un mars mille neuf cent cinquante-huit" (after numbers()).
_DATE_WORDS = (r"-?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|\w+teenth|"
               r"\w+tieth)|\w*(?:ersten|zweiten|dritten|vierten|f[üu]nften|sechsten|siebten|achten|neunten|zehnten|"
               r"elften|zw[öo]lften|zigsten|[sß]igsten)|premier|\w+i[eè]me|neunzehnhundert\w*|zweitausend\w*|mille|"
               r"neuf|cent|of|de|du")
# "born" only as its own word: "tick-borne encephalitis" and "airborne" are not a birth date (the \b after "born").
BIRTH = (r"(?i:\b(?:geboren|geburtsdatum|jahrgang|born\b|date of birth|birthday|date de naissance|n[ée]e?\b(?= (?:le|en|am|"
         r"in|on)\b)))(?i:\s+(?:am|im|in|on|the|le|en|is|ist|est|of|:))*(?i:[\s,.:]*(?:\d{1,4}(?:st|nd|rd|th|er)?\.?|"
         + _MONTHS + r"|(?:" + _DATE_WORDS + r")\b))*")
# "55 Baker Street": the English address, number first (STREET has "Bahnhofstrasse 12" and "12 rue du Lac").
STREET_EN = r"\b\d+\w?\s+(?:[A-Z][a-z]+\s+){1,2}(?:Street|Road|Avenue|Lane|Drive|Close|Way|Place)\b"
YEAR = r"\b(?:19\d\d|20[0-2]\d)\b"  # a birth year is never an age
STREET = (r"(?i:\b[\wäöüéèà-]*(?:strasse|straße|str\.|gasse|weg|platz|allee|street|road|avenue|lane)\s*\d+\s*[a-z]?\b"
          r"|\b\d+\s*,?\s*(?:rue|avenue|chemin|route|place)\s+(?:de |du |des |la |le |l')?[\wéèà-]+"
          r"|\b(?:rue|avenue|chemin|route|place)\s+(?:de |du |des |la |le |l')?[\wéèà-]+(?:\s+\d+\w?)?)")
LIVE_AT = r"(?i:\b(?:ich wohne|wohne (?:in|an|am)|i live (?:at|in|on)|my address|meine adresse|j'habite|mon adresse)[^.;!?]*)"
AGE_RX = (r"(?:\bich bin|\bbin|\bj'ai|\bi am|\bi'm|\baged?)\s+(\d{1,3})\b(?!\s*(?:mal|fois|times|dosen|doses|%|prozent|percent|pour\s*cent)\b)",
          r"\b(\d{1,3})\s*(?:jahre|jährig|ans|years|yo)\b")


UNITS_DE = {"ein": 1, "eins": 1, "zwei": 2, "drei": 3, "vier": 4, "fünf": 5, "sechs": 6, "sieben": 7, "acht": 8,
            "neun": 9}
TENS_DE = {"zwanzig": 20, "dreissig": 30, "dreißig": 30, "vierzig": 40, "fünfzig": 50, "sechzig": 60, "siebzig": 70,
           "achtzig": 80, "neunzig": 90}
TEENS_DE = {"zehn": 10, "elf": 11, "zwölf": 12, "dreizehn": 13, "vierzehn": 14, "fünfzehn": 15, "sechzehn": 16,
            "siebzehn": 17, "achtzehn": 18, "neunzehn": 19}
UNITS_FR = {"un": 1, "une": 1, "deux": 2, "trois": 3, "quatre": 4, "cinq": 5, "six": 6, "sept": 7, "huit": 8,
            "neuf": 9}
# Swiss / Belgian septante, huitante, octante, nonante; France's soixante-dix, quatre-vingt-onze are sums (60 + 10).
TENS_FR = {"vingt": 20, "trente": 30, "quarante": 40, "cinquante": 50, "soixante": 60, "septante": 70,
           "huitante": 80, "octante": 80, "nonante": 90, "quatre-vingts": 80, "quatre-vingt": 80}
TEENS_FR = {"dix": 10, "onze": 11, "douze": 12, "treize": 13, "quatorze": 14, "quinze": 15, "seize": 16,
            "dix-sept": 17, "dix-huit": 18, "dix-neuf": 19}
# "hundert Prozent", "a hundred percent", "cent pour cent", "a hundred times": a hundred that is not a number to read
NOT_HUNDRED = r"(?!\s*(?:%|prozent|percent|per cent|pour\s*cent|mal\b|times\b|fois\b))"
UNITS_EN = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9}
TENS_EN = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80,
           "ninety": 90}
TEENS_EN = {"ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
            "seventeen": 17, "eighteen": 18, "nineteen": 19}


def numbers(text: str, lang: str) -> str:
    """Spoken two-digit numbers -> digits, before any reading. Whisper on telephone audio writes German
    'fünfundfünfzig' as '5 und 50' (cem's measurement, #58); left alone, the reader takes that as age 5."""
    def alt(d):
        return "|".join(sorted(d, key=len, reverse=True))
    if lang == "de":
        unit, ten = rf"(\d|{alt(UNITS_DE)})", rf"([2-9]0|{alt(TENS_DE)})"
        val = {**UNITS_DE, **TENS_DE, **TEENS_DE}
        num = lambda w: int(w) if w.isdigit() else val[w.lower()]  # noqa: E731
        text = re.sub(rf"\b(?:ein)?hundert(?:(?:\s*und\s*|\s+)?({alt(TEENS_DE)}|{alt(UNITS_DE)}))?\b{NOT_HUNDRED}",
                      lambda m: str(100 + (num(m[1]) if m[1] else 0)), text, flags=re.IGNORECASE)
        text = re.sub(rf"(?<![\w.,]){unit}\s*und\s*(?:\.\.\.|…|-)", "…", text, flags=re.IGNORECASE)  # cut off
        text = re.sub(rf"(?<![\w.,]){unit}\s*und\s*{ten}\b", lambda m: str(num(m[1]) + num(m[2])), text,
                      flags=re.IGNORECASE)
        text = re.sub(rf"\b({alt(TEENS_DE)}|{alt(TENS_DE)})\b", lambda m: str(num(m[1])), text, flags=re.IGNORECASE)
    elif lang == "fr":
        # Whisper writes the hyphens as hyphens or spaces: "soixante-dix-sept", "soixante dix sept"
        sep = r"(?:\s*-\s*|\s+)"
        fw = lambda d: "|".join(w.replace("-", sep) for w in sorted(d, key=len, reverse=True))  # noqa: E731
        key = lambda w: re.sub(r"[\s-]+", "-", (w or "").lower())  # noqa: E731
        tens, teen, unit = fw(TENS_FR), fw(TEENS_FR), fw(UNITS_FR)
        text = re.sub(rf"\b(?:{tens})(?:\s*(?:\.\.\.|…)|-(?!\s*[a-zà-ÿ]))", "…", text, flags=re.IGNORECASE)  # cut off
        def fr(m):
            low = TENS_FR.get(key(m[2]), 0) + TEENS_FR.get(key(m[3] or m[4]), 0) + UNITS_FR.get(key(m[3]), 0)
            return str((100 if m[1] else 0) + low)
        # [cent] tens [(et) teen|unit] or [cent] teen: "soixante et onze" = 60 + 11, "quatre-vingt-dix-neuf" = 80 + 19.
        # A unit alone ("un vaccin", "deux fois") stays a word.
        text = re.sub(rf"\b(?:(cent){sep})?(?:({tens})(?:(?:{sep}et)?{sep}({teen}|{unit}))?|({teen}))\b", fr, text,
                      flags=re.IGNORECASE)
        text = re.sub(rf"(?<!pour )\bcent(?:{sep}({unit}))?\b{NOT_HUNDRED}", lambda m: str(100 + UNITS_FR.get(key(m[1]), 0)), text,
                      flags=re.IGNORECASE)
    elif lang == "en":
        text = re.sub(rf"\b(?:{alt(TENS_EN)})(?:\s*(?:\.\.\.|…)|-(?![a-z]))", "…", text, flags=re.IGNORECASE)  # cut off
        text = re.sub(rf"\b(?:(?:a|one)\s+)?hundred(?:(?:\s+and)?[\s-]+({alt(TEENS_EN)}|{alt(UNITS_EN)}))?\b{NOT_HUNDRED}",
                      lambda m: str(100 + ({**TEENS_EN, **UNITS_EN}[m[1].lower()] if m[1] else 0)), text,
                      flags=re.IGNORECASE)
        def en(m):
            return str(TENS_EN[m[1].lower()] + (UNITS_EN[m[2].lower()] if m[2] else 0))
        text = re.sub(rf"\b({alt(TENS_EN)})(?:[- ]({alt(UNITS_EN)}))?\b", en, text, flags=re.IGNORECASE)
        text = re.sub(rf"\b({alt(TEENS_EN)})\b", lambda m: str(TEENS_EN[m[1].lower()]), text, flags=re.IGNORECASE)
    # Whisper on phone audio writes one age as its tens, then the whole number: "cinquante, cinquante-cinq" ->
    # "50, 55". A round tens directly followed by a number of the same decade is that number ("50, 55" -> "55"),
    # but only when that number ends the sentence (an age word may follow) and no other number comes just before:
    # "ich bin 80, 84 ist mein Mann", "I'm 60, 65 next year", "079, 50, 55, 20, 22" and "50,55" are left alone.
    def tens(m):
        if re.search(r"\d\s*[,;.…]?\s*$", text[:m.start()]):
            return m[0]
        return ""
    return re.sub(r"(?<![\d.,])\b([2-9])0(?:,|…|\.\.\.)?\s+(?=\1[1-9](?:\s*(?:ans|jahre?|years?)(?:\s+(?:alt|old))?)?"
                  r"\s*(?:[.?!]|$))", tens, text, flags=re.IGNORECASE)


def words(text: str) -> list:
    return re.findall(r"[a-zà-ÿß]+", text.lower().replace("'", " "))


def redact(text: str) -> tuple:
    """(text without names, ID numbers and long digit runs, True if anything was removed)."""
    clean = text
    for rx in (NAME_CUE, ID_CUE, PHONE, LONG_NUMBER):
        clean = re.sub(rx, " ", clean, flags=re.IGNORECASE)
    for rx in (BIRTH, YEAR, LIVE_AT, STREET, STREET_EN, TITLE_NAME, INTRO_NAME, SELF_NAME):  # case matters for the names
        clean = re.sub(rx, " ", clean)
    removed = re.sub(r"\W+", "", clean) != re.sub(r"\W+", "", text)
    if removed:  # tidy the holes: "Hallo, , ich" -> "Hallo, ich"
        clean = re.sub(r"\s+([,.;!?])", r"\1", clean)
        clean = re.sub(r"([,;.])(?:\s*[,;.])+", r"\1", clean)
        clean = re.sub(r"^[\s,;.]+", "", clean)
    return re.sub(r"\s+", " ", clean).strip(), removed


# "il y a 10 ans", "depuis 15 ans", "vor 10 Jahren", "for 20 years", "10 years ago": a time span, not an age
SPAN_BEFORE = r"(?:\bil y a|\bdepuis|\bpendant|\bseit|\bvor|\bsince|\bfor|\bduring)\s*$"
SPAN_AFTER = r"\s*(?:jahre|ans|years)\s+(?:ago|her)\b"


def ages(text: str) -> list:
    """Distinct ages 2-110 stated next to an age cue, in order. Two or more = ask, never pick. A time span is no
    age."""
    found = []
    low = text.lower()
    for rx in AGE_RX:
        for m in re.finditer(rx, low):
            if re.search(SPAN_BEFORE, low[:m.start(1)]) or re.match(SPAN_AFTER, low[m.end(1):]):
                continue
            a = int(m.group(1))
            if 2 <= a <= 110 and a not in found:
                found.append(a)
    return found


def _option(question: dict, yes: bool):
    """The option a plain yes or no stands for, or None (a 'yes' with no yes-like option is left to the Operator)."""
    opts = question.get("options") or []
    no_opt = next((o for o in opts if o.get("value") in (False, "none")
                   or (words(o.get("label", "")) or [""])[0] in NO), None)
    if not yes:
        return no_opt
    yes_opt = next((o for o in opts if o.get("value") is True), None)
    return yes_opt or next((o for o in opts if o is not no_opt), None)


def answer(question: dict, text: str):
    """The caller's direct answer to the question just asked, as (value,) or None if unclear."""
    if question.get("field") == "conditions":
        tokens = words(text)
        if tokens and (set(tokens) <= NO
                       or " ".join(tokens) in {"none of these", "keine davon", "aucune de ces précisions"}):
            return ([],)
        # The reader handles named conditions in free text. Also accept an option as spoken or its exact code.
        choice = text.strip().rstrip(".!?").casefold()
        for opt in question.get("options") or []:
            code = opt["value"]
            if choice and isinstance(code, str) and choice in (code.casefold(), opt["label"].casefold()):
                return ([code],)
        return None
    ws = set(words(text))
    said_no, said_yes = bool(ws & NO), bool(ws & YES)
    if said_no == said_yes:
        return None
    opt = _option(question, yes=said_yes)
    return None if opt is None else (opt["value"],)


def volunteered(question: dict, text: str):
    """An answer the caller already gave before the question ('keine Immunschwäche'), as (value,) or None."""
    rx = TOPIC.get(question.get("field"))
    if not rx:
        return None
    low = text.lower()
    for m in re.finditer(rx, low):
        if set(words(low[:m.start()])[-3:]) & NEGATION:
            opt = _option(question, yes=False)
        elif any(o.get("value") is True for o in question.get("options") or []):
            opt = _option(question, yes=True)  # boolean fact said plainly: "ich bin schwanger"
        else:
            continue  # "Immunschwäche" without a grade: let the engine ask
        if opt is not None:
            return (opt["value"],)
    return None


ABBREV = r"(?:Art|Abs|Ziff|lit|Nr|Bst|ca|bzw|vgl|z\.\s?B|u\.a|al|ch|cf|resp|St|Dr|Prof|Mr|Mrs|Ms|e\.g|i\.e|etc|no)\."


def first_sentence(text: str) -> str:
    """Up to the first full stop that ends a sentence: not after 'Art.' or another abbreviation, and only before a
    capital letter ('Art. 12a KLV' and '1.1.2027' stay whole)."""
    text = (text or "").strip()
    for m in re.finditer(r"[.!?](?=\s+[A-ZÄÖÜÀÂÉÈÊÎÔÇ])", text):
        if not re.search(rf"\b{ABBREV}$", text[:m.end()]):
            return text[:m.end()]
    return text


def speakable(text: str) -> str:
    """'Grippe (saisonal): jetzt fällig' -> 'Grippe, saisonal: jetzt fällig'."""
    text = re.sub(r"\s*\(([^)]*)\)", r", \1", text or "").strip()
    return text if not text or text[-1] in ".!?" else text + "."


def readback(result: dict, lang: str, cannot: bool = False) -> str:
    """At most three sentences from the engine result, then the fixed closing. Nothing added by us.
    cannot: the engine still needs something the phone cannot ask (a date, the dose history)."""
    vs = result.get("vaccines") or []
    sents = [speakable(result.get("headline", ""))]
    if len(vs) == 1:
        sents += [speakable(first_sentence((vs[0].get(k) or {}).get("reason"))) for k in ("recommended", "pharmacy")]
    else:
        sents += [speakable(first_sentence((v.get("recommended") or {}).get("reason"))) for v in vs]
    sents = [s for s in sents if s][:3]
    if any(v.get("status") == "doctor_needed" for v in vs):
        sents.append(TEXT[lang]["doctor"])
    if cannot:
        sents.append(TEXT[lang]["cannot"])
    sents.append(TEXT[lang]["close"])
    return " ".join(sents)


def verdicts(result: dict) -> tuple:
    """What the caller hears change: every verdict value per vaccine."""
    out = []
    for v in result.get("vaccines") or []:
        cov = v.get("coverage") or {}
        out.append((v.get("vaccine"), (v.get("recommended") or {}).get("value"), (v.get("pharmacy") or {}).get("value"),
                    (cov.get("today") or {}).get("value"), (cov.get("from_2027_01_01") or {}).get("value")))
    return tuple(out)


def ask_text(question: dict, lang: str) -> str:
    return SECOND_PERSON.get(lang, {}).get(question.get("field")) or question.get("text", "")


class EngineError(Exception):
    pass


class Call:
    """One phone call. io: say(text), listen() -> str ('' = nothing heard, None = caller gone),
    confirm(state, notes) -> dict of corrections or None to hang up. reader.extract(text, lang) -> {patient, vaccines}
    (VoiceAdapter); engine(request) -> decision dict, raises EngineError."""

    def __init__(self, lang: str, canton: str, reader, engine, io, log=print):
        self.lang, self.reader, self.engine, self.io, self.log = lang, reader, engine, io, log
        self.patient = {k: None for k in PATIENT_KEYS}
        self.patient["canton"] = canton
        self.vaccines = []
        self.heard = []           # this call's utterances, in memory only
        self.pending = None       # the engine question we are waiting on
        self.last = None          # last verdicts read back
        self.results = []         # every engine result of this call

    def t(self, key: str) -> str:
        return TEXT[self.lang][key]

    def request(self) -> dict:
        return {"language": self.lang, "vaccines": list(self.vaccines), "patient": {**self.patient, "history": []}}

    def hear(self, text: str) -> tuple:
        """Update the fields from one utterance. Returns (notes for the Operator, removed personal data?)."""
        clean, removed = redact(numbers(text, self.lang))
        self.heard.append(clean)
        notes = []
        try:
            read = self.reader.extract(clean, self.lang) if clean else {"patient": {}, "vaccines": []}
        except Exception as e:  # reader down or 422: keep going, the Operator fills the fields
            read = {"patient": {}, "vaccines": []}
            notes.append(f"reader failed ({e})")
        for v in read.get("vaccines") or []:
            if v in VACCINES and v not in self.vaccines:
                self.vaccines.append(v)
        for k, v in (read.get("patient") or {}).items():
            if k == "canton":
                notes.append(f"caller named canton {v}: not applied (pharmacy canton stays)")
            elif k in PATIENT_KEYS and v is not None:
                self.patient[k] = v
            elif v is not None:
                notes.append(f"reader also saw {k}: not sent")
        if "age_years" not in (read.get("patient") or {}):
            found = ages(clean)
            if len(found) == 1:
                self.patient["age_years"] = found[0]
            elif len(found) > 1:
                notes.append(f"several ages heard {found}: Operator decides")
        q = self.pending
        if q and q["field"] in self.patient and q["field"] not in (read.get("patient") or {}):
            got = answer(q, clean)
            if got is not None:
                self.patient[q["field"]] = got[0]
            else:
                notes.append(f"no clear answer to '{q['field']}': Operator sets it or Enter to ask again")
        if "immunosuppressive_therapy" in (self.patient["conditions"] or []) and self.patient["immunodeficiency"] == "none":
            notes.append("immunosuppressive therapy heard but immunodeficiency=none: set immunodeficiency=moderate "
                         "or severe")
        if removed:
            notes.append("name / ID number removed from the text before reading")
        return notes, removed

    def confirm(self, notes) -> bool:
        """The pharmacist-confirms step: nothing reaches the engine before this returns True."""
        fixes = self.io.confirm({"vaccines": list(self.vaccines), **self.patient}, notes)
        if fixes is None:
            return False
        for k, v in fixes.items():
            if k == "vaccines":
                self.vaccines = [x for x in v if x in VACCINES]
            elif k in PATIENT_KEYS:
                self.patient[k] = v
        return True

    def decide(self):
        req = self.request()
        self.log("decide request: " + repr(req))
        try:
            res = self.engine(req)
        except EngineError as e:
            self.log(f"engine error: {e}")
            return None
        self.results.append(res)
        for v in res.get("vaccines") or []:
            cov = v.get("coverage") or {}
            cells = [(k, v.get(k) or {}) for k in ("recommended", "pharmacy")]
            cells += [(f"coverage.{k}", cov.get(k) or {}) for k in ("today", "from_2027_01_01")]
            self.log(f"{v.get('vaccine')}: {v.get('status')} | " +
                     " | ".join(f"{k} {c.get('value')} ({c.get('rule_id')})" for k, c in cells))
        return res

    def turn(self, text: str) -> bool:
        """One caller utterance -> the spoken reply. Returns False when the call should end."""
        notes, removed = self.hear(text)
        prefix = [self.t("no_id")] if removed else []
        while True:
            if not self.confirm(notes):
                return False
            notes = []
            if not self.vaccines or self.patient["age_years"] is None:
                key = "ask_both" if not self.vaccines and self.patient["age_years"] is None else (
                    "ask_vaccine" if not self.vaccines else "ask_age")
                self.io.say(" ".join(prefix + [self.t(key)]))
                return True
            res = self.decide()
            if res is None:
                self.io.say(" ".join(prefix + [self.t("engine_down")]))
                return False
            q = res.get("question")
            if q:
                field = q.get("field")
                known = volunteered(q, " ".join(self.heard)) if field in self.patient else None
                if known is not None and self.patient.get(field) is None:
                    self.patient[field] = known[0]
                    notes = [f"'{field}' taken from what the caller already said"]
                    continue  # confirm, then decide again
                if not q.get("options") or field not in self.patient:
                    self.pending = None  # free input (date, history) or a field the phone does not ask
                    self.io.say(" ".join(prefix + [readback(res, self.lang, cannot=True)]))
                    self.last = verdicts(res)
                    return True
                self.pending = q
                self.io.say(" ".join(prefix + [self.t("question"), ask_text(q, self.lang)]))
                return True
            self.pending = None
            now = verdicts(res)
            if self.last is not None:
                prefix.append(self.t("changed") if now != self.last else self.t("unchanged"))
            self.last = now
            self.io.say(" ".join(prefix + [readback(res, self.lang)]))
            return True

    def run(self):
        self.io.say(self.t("hello"))
        misses = 0
        while True:
            text = self.io.listen()
            if text is None:
                break
            if not text.strip():
                misses += 1
                if misses >= (2 if self.last is not None else 3):
                    break  # silence after the answer (twice) or three silent lines end the call
                self.io.say(self.t("anything_else" if self.last is not None else "repeat"))
                continue
            misses = 0
            if not self.turn(text):
                break
        self.io.say(self.t("bye"))
        self.heard.clear()
