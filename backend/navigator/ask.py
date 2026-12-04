"""Counter questions in plain language (DE/FR/EN) -> patient facts -> decide().

The reader only extracts facts and shows the words each fact came from; it never decides. A fact it does not find
stays unknown (None), and the engine then asks for it only if it changes a verdict. Works offline: no model call.
A year-only date ("last tetanus 2016") is evaluated at both ends of that year; if the verdicts differ, the exact
date is asked."""
import re
from datetime import date

from .engine import InputError, decide
from .facts import VACCINES, TODAY
from .i18n import LANG_IX, text

CANTON_NAMES = {
    "ZH": ["zürich", "zurich", "zuerich", "winterthur"], "BE": ["bern", "berne", "biel", "bienne", "thun"],
    "LU": ["luzern", "lucerne"], "UR": ["uri"], "SZ": ["schwyz"], "OW": ["obwalden"], "NW": ["nidwalden"],
    "GL": ["glarus", "glaris"], "ZG": ["zug", "zoug"], "FR": ["fribourg", "freiburg"], "SO": ["solothurn", "soleure"],
    "BS": ["basel-stadt", "bâle-ville", "basel stadt", "basel"], "BL": ["basel-landschaft", "basel-land", "baselland", "bâle-campagne", "liestal"],
    "SH": ["schaffhausen", "schaffhouse"], "AR": ["appenzell ausserrhoden", "ausserrhoden"],
    "AI": ["appenzell innerrhoden", "innerrhoden"], "SG": ["st. gallen", "st gallen", "sankt gallen", "saint-gall"],
    "GR": ["graubünden", "graubuenden", "grisons", "chur"], "AG": ["aargau", "argovie", "aarau"],
    "TG": ["thurgau", "thurgovie", "frauenfeld"], "TI": ["ticino", "tessin", "lugano", "bellinzona", "locarno"],
    "VD": ["vaud", "waadt", "lausanne", "montreux"], "VS": ["valais", "wallis", "sion", "sitten"],
    "NE": ["neuchâtel", "neuchatel", "neuenburg", "la chaux-de-fonds"], "GE": ["genève", "geneve", "geneva", "genf"],
    "JU": ["jura", "delémont", "delemont"],
}
CODES = set(CANTON_NAMES)

VACCINE_WORDS = {
    "influenza": ["influenza", "flu", "grippe", "antigrippal", "antigrippale"],
    "covid19": ["covid", "covid19", "corona", "sars-cov-2", "comirnaty", "spikevax"],
    "tbe": ["fsme", "tbe", "tick", "zecke", "zecken", "tique", "tiques", "encéphalite", "encephalitis"],
    "herpes_zoster": ["shingles", "zoster", "gürtelrose", "guertelrose", "zona", "shingrix"],
    "dtp_booster": ["tetanus", "tétanos", "tetanos", "diphtheria", "diphtherie", "diphtérie", "pertussis", "keuchhusten",
                    "coqueluche", "whooping", "boostrix", "dtpa", "dt", "td", "starrkrampf"],
    "pneumococcal": ["pneumococcal", "pneumokokken", "pneumocoque", "pneumocoques", "pneumo", "pcv", "prevenar", "capvaxive"],
    "meningococcal_acwy": ["meningococcal", "meningokokken", "méningocoque", "méningocoques", "meningococcus", "acwy", "menveo", "nimenrix"],
    "rsv": ["rsv", "vrs", "arexvy", "abrysvo", "mresvia"],
}
CONDITION_WORDS = [
    ("autoimmune_immunosuppressed", r"rheumato|polyarthrite|arthrite rhumato|morbus crohn|crohn|colitis|lupus|psoria"),
    ("immunosuppressive_therapy", r"methotrex|méthotrex|\bmtx\b|\bbiologi(?:ka|kum|cs?)\b|biothérap|immunosuppress|immunsuppress|kortison|cortison|prednis"),
    ("cancer_treatment", r"chemo|chimio|krebs|cancer"),
    ("hematologic_cancer", r"leuk|lymphom|myelom|myélome"),
    ("transplant", r"transplant|greffe"),
    ("hiv", r"\bhiv\b|\bvih\b"),
    ("dialysis", r"dialys"),
    ("ckd", r"niereninsuff|insuffisance rénale|kidney (failure|disease)|chronic kidney|\bckd\b"),
    ("asplenia", r"asplen|splenectom|splénectom|milz|without (a )?spleen|sans rate|\brate\b.{0,15}(enlev|retir)"),
    ("copd", r"\bcopd\b|\bbpco\b"),
    ("severe_asthma", r"asthma|asthme"),
    ("heart_failure_severe", r"nyha\s*(iii|iv|3|4)"),
    ("heart_failure", r"herzinsuff|heart failure|insuffisance cardiaque"),
    ("chronic_heart_disease", r"herzkrank|heart disease|cardiopath|maladie cardiaque|koronar|coronar"),
    ("mi_last_12_months", r"(herzinfarkt|heart attack|myocardial infarction|infarctus)\D{0,30}(letzten 12|last (12 months|year)|dernière année|12 derniers mois|this year|dieses jahr)"),
    ("post_mi", r"herzinfarkt|heart attack|myocardial infarction|infarctus"),
    ("resistant_hypertension", r"(therapieresistent|resistant|résistante)\D{0,15}(hypert)|hypert\D{0,25}(endorgan|organ damage|atteinte d.organe)"),
    ("diabetes_organ", r"diabet"),
    ("liver_cirrhosis", r"zirrhose|cirrho"),
    ("chronic_liver_disease", r"leberkrank|liver disease|hépatopath|maladie du foie"),
    ("neurological_disease", r"parkinson|multiple sklerose|sclérose en plaques|multiple sclerosis"),
    ("stroke", r"schlaganfall|stroke|\bavc\b|hirnschlag"),
    ("neuromuscular_breathing", r"myasthen|muskeldystroph|myotone|neuromusk|neuromusc"),
    ("obesity_40", r"bmi\s*(?:of\s*)?(4\d|5\d)|imc\s*(4\d|5\d)"),
    ("frailty", r"gebrechlich|frail|fragile"),
    ("complement_deficiency", r"komplement(?:defekt|mangel|defizienz)|complement (?:component )?defic\w*|déficit en complément|eculizumab"),
    ("trisomy21", r"trisom|down.?syndrom"),
]
# German compounds: "Gürtelroseimpfung", "Zeckenschutz", "Tetanusauffrischung" read as the vaccine they start with
GERMAN_SUFFIX = r"(?:impf\w*|schutz\w*|spritze\w*|auffrisch\w*|vakzin\w*)?"
INJURY = re.compile(r"\b(?:wounds?|wounded|cuts?|bites?|bitten|lacerations?|injur(?:y|ies|ed)|verletz\w*|\w*wunden?|"
                    r"schnittverletz\w*|geschnitten|(?:hunde|katzen|tier)?biss(?:e|es)?|gebissen|plaies?|blessures?|"
                    r"blessée?s?|coupures?|morsures?|mordue?s?)\b")
DIRTY = re.compile(r"\b(?:dirty|verschmutzt\w*|schmutzig\w*|souill\w*|sales?|rusty|rostig\w*|rouill\w*|soil|erde|"
                   r"terre|deep|tiefe?[nrs]?|profonde?s?|(?:\w*)biss(?:e|es|wunden?)?|gebissen|bites?|bitten|morsures?|"
                   r"mordue?s?)\b")
HEALTHY = r"\b(healthy|gesund|en bonne santé|bonne santé|no (chronic )?(disease|conditions|illness)|keine vorerkrankung|keine krankheit|aucune maladie)\b"
LANG_HINTS = {"de": r"\b(und|jahre|jährig|möchte|will|heute|impfung|darf|ich|bezahlt|zusammen|patientin)\b",
              "fr": r"\b(ans|et|veut|aujourd'hui|vaccin|peut|je|remboursé|ensemble|patiente|enceinte|une|est)\b",
              "en": r"\b(years|old|and|wants|today|vaccine|can|covered|together|patient|is|the)\b"}


def _detect_lang(t: str) -> str:
    scores = {k: len(re.findall(p, t)) for k, p in LANG_HINTS.items()}
    return max(scores, key=lambda k: (scores[k], k == "de"))


def _span(m) -> str:
    return m.group(0).strip()


def _date_from(s: str) -> date | None:
    m = re.match(r"(\d{4})-(\d{1,2})-(\d{1,2})$", s) or None
    if m:
        y, mo, d = map(int, m.groups())
    else:
        m = re.match(r"(\d{1,2})[./](\d{1,2})[./](\d{4})$", s)
        if not m:
            return None
        d, mo, y = map(int, m.groups())
    try:
        return date(y, mo, d)
    except ValueError:
        return None


def extract(question: str) -> dict:
    """Return {"language", "vaccines", "patient", "evidence": {fact: words}, "year_only": [(index, year)]}."""
    t = question.lower()
    ev = {}
    patient: dict = {}
    # birth date or age
    m = re.search(r"(?:born|geb\.?|geboren|née?|né le|née le|date de naissance|dob)\s*(?:am|on|le)?\s*(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})", t)
    bd = _date_from(m.group(1)) if m else None
    if m and bd:
        patient["birth_date"] = bd.isoformat()
        ev["birth_date"] = _span(m)
    else:
        m = re.search(r"\b(\d{1,3})\s*(?:-|\s)?(?:years?\s*old|year-old|y/?o\b|yrs?\b|years?\b|jährig\w*|jahre?\b|j\.|ans?\b)", t)
        if m and 0 < int(m.group(1)) < 120:
            patient["age_years"] = int(m.group(1))
            ev["age_years"] = _span(m)
    # canton: two-letter code in the original case, else a name
    for m in re.finditer(r"\b([A-Z]{2})\b", question):
        if m.group(1) in CODES:
            patient["canton"] = m.group(1)
            ev["canton"] = m.group(0)
            break
    if "canton" not in patient:
        best = None
        for code, names in CANTON_NAMES.items():
            for n in names:
                mm = re.search(r"(?<![\w-])" + re.escape(n) + r"(?![\w-])", t)
                if mm and (best is None or len(n) > len(best[1])):
                    best = (code, n, mm)
        if best:
            patient["canton"] = best[0]
            ev["canton"] = _span(best[2])
    # vaccines asked about, in order of mention
    found = []
    for v, words in VACCINE_WORDS.items():
        hits = [mm for w in words for mm in re.finditer(r"(?<![\w-])" + re.escape(w) + GERMAN_SUFFIX + r"(?![\w])", t)]
        if hits:
            first = min(hits, key=lambda mm: mm.start())
            found.append((first.start(), v, _span(first)))
    vaccines = [v for _, v, _ in sorted(found)]
    if vaccines:
        ev["vaccines"] = " + ".join(w for _, _, w in sorted(found))
    # pregnancy
    m = re.search(r"pregnan\w*|schwanger\w*|enceinte|grossesse", t)
    if m:
        neg = re.search(r"(not|nicht|pas|keine?)\s+(\w+\s+)?" + re.escape(m.group(0)), t)
        patient["pregnant"] = not neg
        ev["pregnant"] = _span(neg or m)
        w = re.search(r"\b(?:week|woche|ssw|semaine|sa|sg)\s*(\d{1,2})|(\d{1,2})\s*(?:\.\s*)?(?:weeks?|wochen?|ssw|semaines?)", t)
        if w and patient["pregnant"]:
            patient["pregnancy_week"] = int(w.group(1) or w.group(2))
            ev["pregnancy_week"] = _span(w)
        d = re.search(r"\b(?:due|termin|terme|et|geburtstermin)\D{0,12}(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})", t)
        dd = _date_from(d.group(1)) if d else None
        if d and dd:
            patient["due_date"] = dd.isoformat()
            ev["due_date"] = _span(d)
        else:
            mo = re.search(r"(?:due|termin|terme|geburt|accouchement)\D{0,20}(january|januar|janvier|february|februar|février|march|märz|mars|"
                           r"october|oktober|octobre|november|novembre|december|dezember|décembre|april|avril|may|mai|june|juni|juin|"
                           r"july|juli|juillet|august|août|september|septembre)", t)
            if mo:
                months = {"jan": 1, "feb": 2, "fév": 2, "mar": 3, "mär": 3, "apr": 4, "avr": 4, "may": 5, "mai": 5, "jun": 6,
                          "jui": 7, "jul": 7, "aug": 8, "aoû": 8, "sep": 9, "oct": 10, "okt": 10, "nov": 11, "dec": 12, "dez": 12, "déc": 12}
                name = mo.group(1)
                month = 6 if name == "juin" else 7 if name == "juillet" else months.get(name[:3])
                if month:
                    year = TODAY.year + (1 if month < TODAY.month else 0)
                    patient["due_date"] = date(year, month, 15).isoformat()
                    ev["due_date"] = _span(mo) + " (mid-month assumed)"
    # nursing home
    m = re.search(r"pflegeheim|altersheim|nursing home|care home|\bems\b|établissement médico-social|home médicalisé|long-term care", t)
    if m:
        patient["nursing_home_resident"] = True
        ev["nursing_home_resident"] = _span(m)
    # health
    conds = []
    for code, pat in CONDITION_WORDS:
        mm = re.search(pat, t)
        if mm:
            conds.append(code)
            ev.setdefault("conditions", [])
            ev["conditions"].append(_span(mm))
    # COVID-19 counts heart failure only with NT-proBNP above 125 pg/ml or a cardiomyopathy (D01 p29, D02 4.16):
    # the lab name alone decides nothing, a stated value or a stated cardiomyopathy does
    cardio = re.search(r"(?:kardiomyopath|cardiomyopath)\w*", t)
    cardio_neg = re.search(r"\b(?:kein\w*|no|not|without|ohne|sans|pas\s+de|aucune?)\s+(?:\w+\s+){0,2}?"
                           r"(?:kardiomyopath|cardiomyopath)\w*", t)
    bnp = re.search(r"nt.?pro.?bnp\W{0,3}(?:\w+\W{1,3}){0,2}?(\d+(?:[.,]\d+)?|erhöht\w*|elevated|élevée?|high|hoch|"
                    r"normal\w*|niedrig\w*|low|bas(?:se)?)\b", t)
    crit, crit_ev = None, []
    if bnp:
        val = bnp.group(1)
        if val[0].isdigit():
            crit = float(val.replace(",", ".")) > 125
        else:
            crit = not re.match(r"normal|niedrig|low|bas", val)
        crit_ev.append(_span(bnp))
    if cardio and not cardio_neg:
        crit = True
        conds.append("heart_failure_covid")
        crit_ev.append(_span(cardio))
    elif cardio_neg:
        crit_ev.append(_span(cardio_neg))
    if crit is False and not cardio_neg:
        crit = None  # a low value alone leaves a cardiomyopathy open
    if crit is not None:
        patient["heart_failure_covid_criterion"] = crit
    if crit_ev:
        ev["heart_failure_covid_criterion"] = " + ".join(crit_ev)
    if conds:
        patient["conditions"] = conds
        if any(c in conds for c in ("immunosuppressive_therapy", "autoimmune_immunosuppressed", "hiv", "dialysis")):
            patient["immunodeficiency"] = "moderate"
        if any(c in conds for c in ("cancer_treatment", "hematologic_cancer", "transplant")):
            patient["immunodeficiency"] = "severe"
    else:
        m = re.search(HEALTHY, t)
        if m:
            patient["conditions"] = []
            patient["immunodeficiency"] = "none"
            ev["conditions"] = [_span(m)]
    # record
    m = re.search(r"\b(no|kein\w*|sans|without|ohne)\s+(\w+\s+)?(vaccination )?(booklet|impfausweis|impfbüchlein|carnet|record|dokumentation)", t)
    if m:
        patient["vaccination_record_available"] = False
        ev["vaccination_record_available"] = _span(m)
    elif re.search(r"booklet|impfausweis|carnet", t):
        patient["vaccination_record_available"] = True
    # contacts
    m = re.search(r"\b(bab(?:y|ies)|säugling\w*|nourrissons?|newborns?|neugeboren\w*|grandchild\w*|enkel\w*|"
                  r"petits?-enfants?|works? in (a )?(hospital|care)|pflegefach\w*|infirmi\w*)", t)
    if m:
        patient["contact_with_risk_persons"] = True
        ev["contact_with_risk_persons"] = _span(m)
    # injury
    m = INJURY.search(t)
    if m:
        dirty = DIRTY.search(t)
        patient["injury"] = "other_wound" if dirty else "clean_minor"
        ev["injury"] = _span(m) + (f" + {_span(dirty)}" if dirty else "")
    # history: "<vaccine word> ... <date or year>" within a short window, e.g. "last tetanus 2016", "FSME 3x, letzte 2015"
    hist, year_only = [], []
    for v, words in VACCINE_WORDS.items():
        alt = "|".join(re.escape(w) for w in sorted(words, key=len, reverse=True))
        for mm in re.finditer(r"(?:last|letzte\w*|dernier\w*|derniè\w*)\s+(?:\w+\s+){0,2}?(?:" + alt + r")\w*\D{0,25}?"
                              r"(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2}|(?:19|20)\d{2})", t):
            s = mm.group(1)
            d = _date_from(s)
            if d is None:
                year_only.append((len(hist), int(s)))
                d = date(int(s), 1, 1)
            if d <= TODAY:
                hist.append({"vaccine": v if v != "dtp_booster" else "dT", "date": d.isoformat(), "source": "patient"})
                ev.setdefault("history", []).append(_span(mm))
        n = re.search(r"(\d)\s*(?:x|mal|fois|doses?|dosen)\s*(?:" + alt + r")|(?:" + alt + r")\w*\s*(\d)\s*(?:x|mal|fois|doses?|dosen)", t)
        if n and v == "tbe" and hist and hist[-1]["vaccine"] == "tbe":
            k = int(n.group(1) or n.group(2))
            last = date.fromisoformat(hist[-1]["date"])
            for i in range(k - 1):  # earlier doses: only their count matters for the TBE schedule
                hist.insert(len(hist) - 1, {"vaccine": "tbe", "date": date(last.year - 3 - i, 1, 1).isoformat(), "source": "patient"})
            ev["history"].append(_span(n))
    if hist:
        patient["history"] = hist
        patient.setdefault("vaccination_record_available", True)
    basic = r"(?:grundimmunisierung|basic (?:series|immuni[sz]ation|vaccination)|primovaccination|vaccination de base)"
    full = r"(vollständig\w*|complete|complète|komplett\w*)"
    m = re.search(basic + r"\s*(?:\w+\s+){0,2}?(un|in|not |nicht |pas )?" + full, t) or \
        re.search(r"(un|in|not |nicht |pas )?" + full + r"\s+(?:\w+\s+){0,1}?" + basic, t)
    if m:
        patient["dt_basic_complete"] = not (m.group(1) or "").strip()
        ev["dt_basic_complete"] = _span(m)
    return {"language": _detect_lang(t), "vaccines": vaccines, "patient": patient, "evidence": ev, "year_only": year_only}


def ask(req: dict, table=None) -> dict:
    """req: {"question": str, "language"?: de|fr|en, "patient"?: facts from earlier turns, "vaccines"?: [...]}.
    Facts in req["patient"] (the pharmacist's answers and confirmations) win over facts read from the text."""
    if not isinstance(req, dict) or not isinstance(req.get("question", ""), str):
        raise InputError('Send {"question": "..."}.', "question")
    for k in req:
        if k not in ("question", "language", "patient", "vaccines", "product_has_ipv"):
            raise InputError(f"Unknown field '{k}'. Allowed: question, language, patient, vaccines, product_has_ipv.", k)
    if req.get("patient") is not None and not isinstance(req["patient"], dict):
        raise InputError("patient must be an object of facts.", "patient")
    q = req.get("question") or ""
    x = extract(q)
    lang = req.get("language") or x["language"]
    patient = {**x["patient"], **{k: v for k, v in (req.get("patient") or {}).items() if v is not None}}
    vaccines = req.get("vaccines") or x["vaccines"] or VACCINES
    base = {"patient": patient, "vaccines": vaccines, "language": lang}
    for k in ("product_has_ipv",):
        if k in req:
            base[k] = req[k]
    missing = [f for f in ("canton",) if not patient.get(f)] + \
              ([] if patient.get("birth_date") or patient.get("age_years") is not None else ["age"])
    if missing:
        li = LANG_IX.get(lang, 0)
        labels = {"canton": ("Kanton", "canton", "canton"), "age": ("Alter oder Geburtsdatum", "âge ou date de naissance", "age or birth date")}
        return {"language": lang, "read": x, "missing": missing, "decision": None,
                "answer": text("ask_missing", lang, {"fields": ", ".join(labels[f][li] for f in missing)})}
    out = decide(base, table)
    # a year-only dose date: evaluate both ends of the year; ask for the exact date only if that changes a verdict
    date_question = None
    for i, year in x["year_only"]:
        if i < len(patient.get("history", [])) and patient["history"][i]["date"] == f"{year}-01-01":
            alt = {**base, "patient": {**patient, "history": [dict(h) for h in patient["history"]]}}
            alt["patient"]["history"][i]["date"] = min(date(year, 12, 31), TODAY).isoformat()
            other = decide(alt, table)
            if _sig(other) != _sig(out):
                date_question = {"field": f"history[{i}].date", "text": text("ask_exact_date", lang, {"year": year}),
                                 "options": [], "changes": sorted(k for k in _sig(out) if _sig(out)[k] != _sig(other)[k])}
                out = _blank_changed(out, date_question["changes"], lang)
    if date_question:
        out["question"] = date_question
    return {"language": lang, "read": x, "missing": [], "decision": out, "answer": compose(out, lang)}


def _sig(o: dict) -> dict:
    return {f"{v['vaccine']}.{k}": p["value"] for v in o["vaccines"]
            for k, p in (("recommended", v["recommended"]), ("pharmacy", v["pharmacy"]),
                         ("coverage.today", v["coverage"]["today"]), ("coverage.from_2027_01_01", v["coverage"]["from_2027_01_01"]))}


def _blank_changed(o: dict, keys, lang) -> dict:
    """Verdicts that depend on the exact date are shown as open, never as the January-1 guess."""
    for v in o["vaccines"]:
        for k, path in (("recommended", ("recommended",)), ("pharmacy", ("pharmacy",)),
                        ("coverage.today", ("coverage", "today")), ("coverage.from_2027_01_01", ("coverage", "from_2027_01_01"))):
            if f"{v['vaccine']}.{k}" in keys:
                tgt = v
                for p in path[:-1]:
                    tgt = tgt[p]
                tgt[path[-1]] = {**tgt[path[-1]], "value": "needs_info", "reason": text("need_exact_date", lang)}
                v["status"] = "info_missing"
    return o


def compose(o: dict, lang: str) -> str:
    """Short counter answer built only from the verdict reasons (no generated facts)."""
    lines = []
    for v in o["vaccines"]:
        lines.append(f"{v['label']}: {v['recommended']['reason']} {v['pharmacy']['reason']} "
                     f"{text('ans_today', lang)} {v['coverage']['today']['reason']} "
                     f"{text('ans_2027', lang)} {v['coverage']['from_2027_01_01']['reason']}")
    if o.get("coadministration"):
        lines.append(o["coadministration"]["reason"])
    if o.get("question"):
        lines.append(text("ans_question", lang) + " " + o["question"]["text"])
    return "\n".join(lines)
