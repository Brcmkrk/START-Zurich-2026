"""Counter questions in plain language (DE/FR/EN) -> patient facts -> decide().

The reader only extracts facts and shows the words each fact came from; it never decides. A fact it does not find
stays unknown (None), and the engine then asks for it only if it changes a verdict. Works offline: no model call.

Where the words leave a fact open, the reader says so instead of choosing:
- a year-only or month-only dose date ("last tetanus 2016") is evaluated at both ends of that period;
- a condition named without its grade ("Diabetes Typ 2", "Asthma", "COPD", "Herzinsuffizienz", "Krebs") is evaluated
  at each grade the risk lists distinguish (D01 3.1, D02 4, D05 Table 3);
and if the verdicts differ, they are shown as needs_info and the one question that settles them is asked.
A negated condition ("kein Diabetes", "VIH négatif") is not read as present."""
import re
from datetime import date, timedelta

from .conditions import CONDITIONS
from .engine import InputError, decide
from .facts import VACCINES, TODAY
from .i18n import LANG_IX, text

CANTON_NAMES = {
    "ZH": ["zürich", "zurich", "zuerich", "winterthur"], "BE": ["bern", "berne", "biel", "bienne", "thun"],
    "LU": ["luzern", "lucerne"], "UR": ["uri"], "SZ": ["schwyz"], "OW": ["obwalden"], "NW": ["nidwalden"],
    "GL": ["glarus", "glaris"], "ZG": ["zug", "zoug"], "FR": ["fribourg", "freiburg"], "SO": ["solothurn", "soleure"],
    "BS": ["basel-stadt", "bâle-ville", "basel stadt", "basel", "bâle", "basle"], "BL": ["basel-landschaft", "basel-land", "baselland", "bâle-campagne", "liestal"],
    "SH": ["schaffhausen", "schaffhouse"], "AR": ["appenzell ausserrhoden", "ausserrhoden"],
    "AI": ["appenzell innerrhoden", "innerrhoden"], "SG": ["st. gallen", "st gallen", "sankt gallen", "saint-gall"],
    "GR": ["graubünden", "graubuenden", "grisons", "chur"], "AG": ["aargau", "argovie", "aarau"],
    "TG": ["thurgau", "thurgovie", "frauenfeld"], "TI": ["ticino", "tessin", "lugano", "bellinzona", "locarno"],
    "VD": ["vaud", "waadt", "lausanne", "montreux"], "VS": ["valais", "wallis", "sion", "sitten"],
    "NE": ["neuchâtel", "neuchatel", "neuenburg", "la chaux-de-fonds"], "GE": ["genève", "geneve", "geneva", "genf"],
    "JU": ["jura", "delémont", "delemont"],
}
CODES = set(CANTON_NAMES)
# adjectives of a canton ("Zürcher Impfapotheke", "pharmacie vaudoise"); Appenzeller names two cantons and is left out
DEMONYMS = {
    "ZH": r"zürcher\w*|zurichois\w*", "BE": r"berner\w*|bernois\w*", "LU": r"luzerner\w*|lucernois\w*",
    "UR": r"urner\w*|uranais\w*", "SZ": r"schwyzer\w*|schwytz\w*", "OW": r"obwaldner\w*", "NW": r"nidwaldner\w*",
    "GL": r"glarner\w*|glaronais\w*", "ZG": r"zuger\w*|zougois\w*", "FR": r"freiburger\w*|fribourgeois\w*",
    "SO": r"solothurner\w*|soleurois\w*", "BS": r"basler\w*|bâlois\w*", "BL": r"baselbieter\w*",
    "SH": r"schaffhauser\w*|schaffhousois\w*", "SG": r"st\.? galler\w*|sankt galler\w*|saint-gallois\w*",
    "GR": r"bündner\w*|grisons?|grisonne\w*", "AG": r"aargauer\w*|argovien\w*", "TG": r"thurgauer\w*|thurgovien\w*",
    "TI": r"tessiner\w*|tessinois\w*|ticinese", "VD": r"waadtländer\w*|vaudois\w*", "VS": r"walliser\w*|valaisan\w*",
    "NE": r"neuenburger\w*|neuchâtelois\w*", "GE": r"genfer\w*|genevois\w*", "JU": r"jurassier\w*|jurassien\w*",
}

VACCINE_WORDS = {
    "influenza": ["influenza", "flu", "grippe", "antigrippal", "antigrippale", "vaxigrip", "efluelda", "fluarix", "influvac"],
    "covid19": ["covid", "covid19", "covid-19", "corona", "sars-cov-2", "comirnaty", "spikevax"],
    "tbe": ["fsme", "tbe", "tick", "ticks", "zecke", "zecken", "tique", "tiques", "encéphalite", "encephalitis",
            "frühsommer-meningoenzephalitis", "encepur"],
    "herpes_zoster": ["shingles", "zoster", "gürtelrose", "guertelrose", "zona", "shingrix"],
    "dtp_booster": ["tetanus", "tétanos", "tetanos", "diphtheria", "diphtherie", "diphtérie", "pertussis", "keuchhusten",
                    "coqueluche", "whooping", "boostrix", "dtpa", "dt", "td", "starrkrampf", "revaxis", "td-pur", "dtpa-ipv"],
    "pneumococcal": ["pneumococcal", "pneumokokken", "pneumocoque", "pneumocoques", "pneumo", "pcv", "prevenar", "capvaxive",
                     "pneumovax", "lungenentzündung", "lungenentzuendung", "pneumonie", "pneumonia"],
    "meningococcal_acwy": ["meningococcal", "meningokokken", "méningocoque", "méningocoques", "meningococcus", "acwy",
                           "menacwy", "men-acwy", "menveo", "nimenrix", "méningite", "meningitis", "hirnhautentzündung"],
    "rsv": ["rsv", "vrs", "arexvy", "abrysvo", "mresvia", "rs-virus", "virus respiratoire syncytial"],
}
# vaccines outside the eight of the case: named back, never dropped and never answered
OUT_OF_SCOPE = {
    "yellow_fever": (r"gelbfieber\w*|fi[èe]vre jaune|yellow fever|stamaril", ("Gelbfieber", "Fièvre jaune", "Yellow fever")),
    "hepatitis": (r"hepatitis[- ]?[ab]\b|h[ée]patite[- ]?[ab]\b|engerix\w*|havrix|twinrix", ("Hepatitis A/B", "Hépatite A/B", "Hepatitis A/B")),
    "hpv": (r"\bhpv\b|gardasil\w*|papillom\w*", ("HPV", "HPV", "HPV")),
    "mmr": (r"masern|rougeole|measles|mumps|oreillons|röteln|rubéole|rubella|\bmmr\b|\bror\b|priorix", ("Masern/Mumps/Röteln", "Rougeole/oreillons/rubéole", "Measles/mumps/rubella")),
    "varicella": (r"windpocken|varizellen|varicelle|chickenpox|varivax", ("Windpocken", "Varicelle", "Chickenpox")),
    "rabies": (r"tollwut\w*|\brage\b|rabies|rabipur", ("Tollwut", "Rage", "Rabies")),
    "typhoid": (r"typhus|typho[ïi]de?|typhoid", ("Typhus", "Typhoïde", "Typhoid")),
    "cholera": (r"cholera|choléra|dukoral", ("Cholera", "Choléra", "Cholera")),
    "japanese_encephalitis": (r"japanische\w* enzephalitis|encéphalite japonaise|japanese encephalitis|ixiaro", ("Japanische Enzephalitis", "Encéphalite japonaise", "Japanese encephalitis")),
    "meningococcal_b": (r"(?:meningokokken|méningocoques?|meningococcal|méningite|meningitis)[- ]?b\b|bexsero|trumenba", ("Meningokokken B", "Méningocoque B", "Meningococcal B")),
    "dengue": (r"dengue|qdenga", ("Dengue", "Dengue", "Dengue")),
    "mpox": (r"\bmpox\b|affenpocken|variole du singe|monkeypox", ("Mpox", "Mpox", "Mpox")),
    "chikungunya": (r"chikungunya", ("Chikungunya", "Chikungunya", "Chikungunya")),
}
# a word that only asks about vaccination in general ("Welche Impfungen braucht sie?"): all eight are answered
GENERAL_VACCINE = r"impf\w*|vaccin\w*|vaccine\w*|immuni[sz]\w*|spritze\w*|piq[uû]re\w*|rappel\w*|booster\w*|\bshots?\b|\bjabs?\b|auffrisch\w*"

NEG = r"(?:kein\w*|keine[nrs]?|ohne|nicht|no|not|without|sans|pas\s+(?:de|d['’])|aucune?|ni|never|nie)"
POS_AFTER = r"\W{0,2}(?:negativ\w*|négati\w*|negative)"
# definite codes: the words name one code of /api/meta
CONDITION_WORDS = [
    ("autoimmune_immunosuppressed", r"rheumato\w*|polyarthrite\w*|arthrite rhumato\w*|morbus crohn|crohn\w*|colitis|lupus|psoria\w*"),
    ("immunosuppressive_therapy", r"methotrex\w*|méthotrex\w*|\bmtx\b|\bbiologi(?:ka|kum|cs?)\b|biothérap\w*|immunosuppress\w*|immunsuppress\w*|kortison\w*|cortison\w*|prednis\w*|azathioprin\w*"),
    ("cancer_treatment", r"chemo\w*|chimio\w*"),
    ("hematologic_cancer", r"leuk\w*|leucém\w*|lymphom\w*|lymphome\w*|myelom\w*|myélome\w*"),
    ("transplant", r"\w*transplant\w*|greffe\w*"),
    ("hiv", r"\bhiv\b|\bvih\b"),
    ("dialysis", r"dialys\w*"),
    ("asplenia", r"asplen\w*|splenectom\w*|splénectom\w*|milz\w*|without (?:a )?spleen|sans rate|\brate\b.{0,15}(?:enlev|retir)\w*"),
    ("chronic_heart_disease", r"herzkrank\w*|heart disease|cardiopath\w*|maladie cardiaque|koronar\w*|coronar\w*"),
    ("mi_last_12_months", r"(?:herzinfarkt|heart attack|myocardial infarction|infarctus)\D{0,30}(?:letzten 12|last (?:12 months|year)|dernière année|12 derniers mois|this year|dieses jahr)"),
    ("post_mi", r"herzinfarkt\w*|heart attack|myocardial infarction|infarctus"),
    ("resistant_hypertension", r"(?:therapieresistent\w*|resistant|résistante)\D{0,15}hypert\w*|hypert\w*\D{0,25}(?:endorgan\w*|organ damage|atteinte d.organe)"),
    ("liver_cirrhosis", r"\w*zirrhose|cirrho\w*"),
    ("chronic_liver_disease", r"leberkrank\w*|liver disease|hépatopath\w*|maladie du foie"),
    ("neurological_disease", r"parkinson\w*|multiple sklerose|sclérose en plaques|multiple sclerosis"),
    ("stroke", r"schlaganfall\w*|stroke|\bavc\b|hirnschlag\w*"),
    ("neuromuscular_breathing", r"myasthen\w*|muskeldystroph\w*|myotone?\w*|neuromusk\w*|neuromusc\w*"),
    ("obesity_40", r"bmi\s*(?:of\s*)?(?:4\d|5\d)|imc\s*(?:4\d|5\d)"),
    ("frailty", r"gebrechlich\w*|frail\w*|fragile"),
    ("complement_deficiency", r"komplement(?:defekt|mangel|defizienz)\w*|complement (?:component )?defic\w*|déficit en complément|eculizumab"),
    ("trisomy21", r"trisom\w*|down.?syndrom\w*"),
]
ORGAN = (r"(?:mit|avec|with)\s+(?:\w+\s+){0,4}?(?:auswirkung\w*|atteinte\w*|effect\w*|schäd\w*|schaden|organ\w*|"
         r"nieren?\w*|herz\w*|lunge\w*|kidney\w*|heart|lungs?|reins?|cœur|coeur|poumons?)|nephropath\w*|organschad\w*|"
         r"endorgan\w*|"
         r"(?:nieren?\w*|herz\w*|lunge\w*|kidney\w*|renal\w*|rénal\w*|heart|lungs?|reins?|cœur|coeur|poumons?)\W+(?:\w+\W+){0,3}?"
         r"(?:beeinträchtig\w*|betroffen|geschädigt|affect\w*|impair\w*|damag\w*|atteint\w*|touché\w*|altéré\w*)|"
         r"(?:beeinträchtig\w*|affect\w*|impair\w*|damag\w*|atteint\w*|touché\w*|altér\w*)\s+(?:\w+\s+){0,3}?"
         r"(?:nieren?\w*|herz\w*|lunge\w*|kidney\w*|renal\w*|rénal\w*|heart|lungs?|reins?|cœur|coeur|poumons?)")
# graded conditions: (item, word, codes certain from the word, [(code, words that state the grade)], codes left open)
GRADED = [
    ("diabetes", r"diab[eèé]t\w*|zuckerkrank\w*", [],
     [("diabetes_organ", ORGAN), ("diabetes_uncontrolled", r"hba1c\s*(?:von\s*|de\s*|of\s*)?(?:≥|>=|>|über|plus de|above)?\s*(?:[89]|1\d)|spätkomplikation\w*|complications? tardives?|late complications?")],
     ["diabetes_organ", "diabetes_uncontrolled"]),
    ("asthma", r"asthma\w*|asthme\w*", ["asthma"],
     [("severe_asthma", r"schwer\w*|sévère|severe|kortison\w*|cortison\w*|cortico\w*|steroid\w*|stéroïd\w*|prednis\w*|unkontrolliert\w*|non contrôlé\w*|uncontrolled")],
     ["severe_asthma"]),
    ("copd", r"\bcopd\b|\bbpco\b|chronisch obstruktiv\w*", ["copd"],
     [("copd_severe", r"gold\s*(?:iii|iv|3|4)\b"), ("copd", r"gold\s*(?:ii|2)\b")], ["copd_severe"]),
    ("heart_failure", r"herzinsuff\w*|heart failure|insuffisance cardiaque", ["chronic_heart_disease"],
     [("heart_failure_severe", r"nyha\s*(?:iii|iv|3|4)\b"), ("heart_failure", r"nyha\s*(?:ii|2)\b")],
     ["heart_failure", "heart_failure_severe"]),
    ("ckd", r"niereninsuff\w*|insuffisance rénale|kidney (?:failure|disease)|chronic kidney|\bckd\b|nierenkrank\w*", [],
     [("ckd_stage4", r"gfr\s*(?:<|unter|below)?\s*(?:30|[12]\d)\b|stadi?u?m\s*(?:4|5|iv|v)\b|stade\s*(?:4|5)\b|stage\s*(?:4|5)\b"),
      ("ckd", r"gfr\s*(?:<|unter|below)?\s*(?:[3-5]\d)\b|stadi?u?m\s*(?:3|iii)\b|stade\s*3\b|stage\s*3\b")],
     ["ckd", "ckd_stage4"]),
    ("cancer", r"\w*krebs\w*|cancer\w*|tumou?r\w*|tumeur\w*|karzinom\w*|carcinom\w*", [],
     [("cancer_treatment", r"chemo\w*|chimio\w*|radioth\w*|strahlenth\w*|unter\s+(?:\w+\s+)?behandlung|in behandlung|sous traitement|under treatment|in treatment|immunth\w*")],
     ["cancer_treatment"]),
]
# German compounds: "Gürtelroseimpfung", "Zeckenschutz", "Lungenentzündungsimpfung" read as the vaccine they start with
GERMAN_SUFFIX = r"(?:s?(?:impf|schutz|spritze|auffrisch|vakzin)\w*)?"
INJURY = re.compile(r"\b(?:wounds?|wounded|cuts?|bites?|bitten|lacerations?|injur(?:y|ies|ed)|verletz\w*|\w*wunden?|"
                    r"schnittverletz\w*|geschnitten|(?:hunde|katzen|tier)?biss(?:e|es)?|gebissen|plaies?|blessures?|"
                    r"blessée?s?|coupures?|morsures?|mordue?s?)\b")
DIRTY = re.compile(r"\b(?:dirty|verschmutzt\w*|schmutzig\w*|souill\w*|sales?|rusty|rostig\w*|rouill\w*|soil|erde|"
                   r"terre|deep|tiefe?[nrs]?|profonde?s?|(?:\w*)biss(?:e|es|wunden?)?|gebissen|bites?|bitten|morsures?|"
                   r"mordue?s?)\b")
CLEAN = re.compile(r"\b(?:sauber\w*|oberflächlich\w*|geringfügig\w*|bagatell\w*|kleine?[nrs]?\s+(?:schnitt|wunde|riss)\w*|"
                   r"kratzer\w*|clean|minor|superficial|small cut|propres?|superficielle?s?|petite?s?\s+(?:coupure|plaie)s?|"
                   r"égratignures?)\b")
HEALTHY = (r"\b(?:healthy|gesund(?:e[rsnm]?)?|en bonne santé|bonne santé|no (?:chronic )?(?:diseases?|conditions?|illness\w*)|"
           r"keine (?:chronischen? |anderen? |weiteren? )?(?:vorerkrankung|krankheit|erkrankung)\w*|"
           r"(?:aucune|pas de) (?:autre )?maladie(?:s)?(?: chroniques?)?)\b")
MALE = r"\b(?:mann|herr|vater|sohn|bruder|grossvater|grossvater|opa|ehemann|homme|monsieur|père|fils|frère|grand-père|mari|man|male|father|son|brother|grandfather|husband|gentleman)\b"
FEMALE = (r"\b(?:frau|patientin|mutter|tochter|schwester|grossmutter|oma|ehefrau|femme|madame|patiente|mère|fille|sœur|"
          r"soeur|grand-mère|woman|female|mother|daughter|sister|grandmother|wife|lady|schwanger\w*|enceinte|pregnan\w*)\b")
# pronouns: German "er/ihn/ihm", French "il" (not the impersonal "il y a", "il faut", "il est possible"), English
# "he/him/his"; "sie" is also the polite "you" and "her" is also German "her" ("10 Jahre her"), so neither counts
MALE_PRONOUN = (r"\b(?:er|ihn|ihm|he|him|his)\b|(?<!s')\bil\b(?!\s+(?:y\b|faut\b|s'agit|semble\b|reste\b|existe\b|convient\b|"
                r"vaut\b|est\s+(?:possible|recommandé|conseillé|nécessaire|important|utile|indiqué|prévu|trop|temps|vrai)))")
FEMALE_PRONOUN = r"(?<![-\w])elle\b|\b(?:she|kundin\w*|cliente|née|âgée|werdende)\b"
LANG_HINTS = {"de": r"\b(und|jahre|jährig|möchte|will|heute|impfung|darf|ich|bezahlt|zusammen|patientin)\b",
              "fr": r"\b(ans|et|veut|aujourd'hui|vaccin|peut|je|remboursé|ensemble|patiente|enceinte|une|est)\b",
              "en": r"\b(years|old|and|wants|today|vaccine|can|covered|together|patient|is|the)\b"}
MONTHS = {"jan": 1, "feb": 2, "fév": 2, "fev": 2, "mar": 3, "mär": 3, "apr": 4, "avr": 4, "may": 5, "mai": 5, "jun": 6,
          "jui": 7, "jul": 7, "aug": 8, "aoû": 8, "aou": 8, "sep": 9, "oct": 10, "okt": 10, "nov": 11, "dec": 12, "dez": 12, "déc": 12}
MONTH_RX = (r"(?:january|januar|janvier|jan\.?|february|februar|février|feb\.?|fév\.?|march|märz|mars|april|avril|"
            r"may|mai|june|juni|juin|july|juli|juillet|august|août|september|septembre|sept?\.?|october|oktober|octobre|"
            r"okt\.?|oct\.?|november|novembre|nov\.?|december|dezember|décembre|dez\.?|déc\.?)")


def _month(name: str) -> int | None:
    name = name.rstrip(".")
    if name == "juin":
        return 6
    if name == "juillet":
        return 7
    return MONTHS.get(name[:3])


def _detect_lang(t: str) -> str:
    scores = {k: len(re.findall(p, t)) for k, p in LANG_HINTS.items()}
    return max(scores, key=lambda k: (scores[k], k == "de"))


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


def _negated(t: str, start: int, end: int) -> bool:
    """'kein Diabetes', 'pas de diabète', 'no asthma', 'HIV-negativ', 'VIH négatif'."""
    before = t[max(0, start - 40):start]
    if re.search(r"\b" + NEG + r"(?:\s+|(?<='))(?:\w+\s+){0,2}$", before):
        return True
    return bool(re.match(POS_AFTER, t[end:end + 14]))


LOST_RECORD = (r"ne\s+(?:le\s+|la\s+)?trouve\s+(?:plus|pas)|\bperdu|verloren|\blost\b|can'?t\s+find|cannot\s+find|"
               r"could\s*n'?o?t\s+find|\bfinde\s+(?:\w+\s+){0,3}?nicht|nicht\s+(?:mehr\s+)?(?:dabei|auffindbar)|"
               r"n'ai\s+(?:plus|pas)\s+(?:\w+\s+){0,2}?(?:carnet|livret)|vergessen|oubli[ée]|\bforgot|don'?t\s+have\s+(?:\w+\s+){0,2}?(?:booklet|record)")
UNKNOWN_STATUS = (r"wei(?:ss|ß)\s+nicht,?\s+welche\s+impfung|ne\s+sais\s+pas\s+quels?\s+vaccins|"
                  r"don'?t\s+know\s+(?:which|what)\s+(?:vaccin|shots)|impfstatus\s+(?:ist\s+)?unbekannt|statut\s+vaccinal\s+inconnu")


def _ages(t: str) -> list[tuple[int, re.Match]]:
    """Every stated age of the person, skipping ages at an event ('Boostrix mit 25', 'à 25 ans') and durations
    ('vor 12 Jahren', 'il y a 12 ans', 'alle 10 Jahre', '10 Jahre her')."""
    out = []
    unit = r"(?:years?\s*old|year-old|y/?o\b|yrs?\b|years?\b|jährig\w*|jahre?n?\b|j\.|j\b|ans?\b|y\b)"
    for m in re.finditer(r"\b(\d{1,3})\s*(?:-|\s)?" + unit, t):
        before, after = t[max(0, m.start() - 16):m.start()], t[m.end():m.end() + 14]
        if re.search(r"(?:\bvor|il y a|\bseit|depuis|\bfor|\balle|tous les|every|\bin|dans|\bnach|après|after|\bmit|\bà|\bat|"
                     r"\bwith|\bim alter von|\bâge de|\baged?|abstand|intervall\w*|pendant|während|letzte[nr]?|derni\w+)\s*$", before):
            if not re.search(r"(?:im alter von|âgée? de|aged?)\s*$", before):  # 'im Alter von 70 Jahren' is an age
                continue
        if re.match(r"\s*(?:her\b|ago\b|zurück|plus tard|später|later|lang\b|durant)", after):
            continue
        out.append((int(m.group(1)), m))
    # without a unit: 'Mann, 55', 'Frau 67', 'ist 58', 'bin 70', "I'm 40", 'GE, 35,', '74 seit Juni'
    person = (r"(?:mann|frau|herr|patient\w*|vater|mutter|sohn|tochter|homme|femme|monsieur|madame|père|mère|fils|fille|"
              r"man|woman|male|female|father|mother|son|daughter|kind|enfant|child)")
    stop = r"(?!\s*(?:x\b|mal\b|fois\b|doses?\b|dosen\b|mg|kg|cm|%|ssw\b|sa\b|wochen?\b|semaines?\b|weeks?\b|monat\w*|mois\b|months?\b|cd4|/|\.\d|,\d|\+))"
    pats = [person + r"\s*,?\s*(\d{1,3})\b" + stop,
            r"(?:\b(?:ist|bin|bist|is|est)|\bi am|'m|’m)\s+(?:jetzt\s+|now\s+|bald\s+|déjà\s+)?(\d{1,3})\b" + stop,
            r"\b(\d{1,3})\s+(?:seit|depuis|since)\s+" + MONTH_RX,
            r"(?:^|[,;])\s*(\d{1,3})\s*(?=[,;]|$)"]  # a comma field of its own: 'GE, 35, healthy'

    for pat in pats:
        for m in re.finditer(pat, t):
            out.append((int(m.group(1)), m))
    return [(a, m) for a, m in out if 0 < a < 120]


def _illness(t: str, m: re.Match) -> bool:
    """'bestätigter Covid-Infekt', 'kein bestätigtes Covid', 'had COVID', 'a eu le covid': the illness, not a vaccine
    request. A vaccine named in the same breath ('Covid-Auffrischung') still counts through its other mention."""
    after = t[m.end():m.end() + 16]
    if re.match(r"[- ]?(?:infekt\w*|infektion\w*|erkrank\w*|infection\w*|infected|infizier\w*|positiv\w*|"
                r"krank\w*|durchgemacht|disease|illness|maladie|confirm\w*|bestätigt\w*)", after):
        return True
    before = t[max(0, m.start() - 30):m.start()]
    return bool(re.search(r"(?:bestätigt\w*|confirmed|confirmée?s?|hatte|had|a eu|durchgemacht|überstanden|"
                          r"nach einer?|nach einem|après (?:une?|le|la)|after (?:an?|the))\s+(?:\w+\s+)?(?:le |la |l')?$", before))


def _turns(t: str):
    """'wird am Neujahrstag 65', 'wird am 1. Januar 65', 'turns 65 on 1 January', 'aura 65 ans le 1er janvier': the
    birthday is the next occurrence of that day, so the birth date is exact."""
    day = r"(?:(neujahr\w*|nouvel an|jour de l'an|new year'?s day)|(\d{1,2})\s*(?:\.|er|st|nd|rd|th)?\s*(" + MONTH_RX + r")|(\d{1,2})\.(\d{1,2})\.?)"
    fill = r"(?:[\w,]+\s+){0,3}?"
    for rx, order in ((r"\bwird\s+" + fill + r"(?:am|an)\s+" + day + r",?\s+(\d{1,3})\b", "dn"),
                      (r"\b(?:turns|will turn)\s+(\d{1,3})\s+" + fill + r"on\s+" + day, "nd"),
                      (r"\baura\s+(\d{1,3})\s+ans\s+" + fill + r"(?:le|au)\s+" + day, "nd")):
        m = re.search(rx, t)
        if not m:
            continue
        g = m.groups()
        n, d = (int(g[5]), g[:5]) if order == "dn" else (int(g[0]), g[1:6])
        if d[0]:
            mo, dy = 1, 1
        elif d[2]:
            mo, dy = _month(d[2]), int(d[1])
        else:
            mo, dy = int(d[4]), int(d[3])
        try:
            nxt = date(TODAY.year, mo, dy)
            if nxt <= TODAY:
                nxt = date(TODAY.year + 1, mo, dy)
            return nxt.replace(year=nxt.year - n), m
        except (ValueError, TypeError):
            return None, None
    return None, None


def extract(question: str) -> dict:
    """Return {"language", "vaccines", "out_of_scope", "patient", "evidence": {fact: words}, "open": [...],
    "dates": [(history index, first day, last day)]}."""
    t = question.lower().replace("’", "'")  # one apostrophe; same length, so spans still index the question
    same = len(t) == len(question)

    def span(m, g=0) -> str:
        """The whole words a match touches, as written in the question."""
        a, b = m.start(g), m.end(g)
        while a > 0 and t[a - 1].isalnum():
            a -= 1
        while b < len(t) and t[b].isalnum():
            b += 1
        return (question if same else t)[a:b].strip()

    ev = {}
    patient: dict = {}
    # birth date or age
    m = re.search(r"(?:born|geb\.?|geboren|née?|né le|née le|date de naissance|dob)\s*(?:am|on|le)?\s*(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})", t)
    bd = _date_from(m.group(1)) if m else None
    if not bd:
        m = re.search(r"(?:born|geb\.?|geboren|née?|date de naissance)\s*(?:am|on|le)?\s*(\d{1,2})\s*(?:\.|er|st|nd|rd|th)?\s*("
                      + MONTH_RX + r")\s*,?\s*((?:19|20)\d{2})\b", t)
        if m and _month(m.group(2)):
            try:
                bd = date(int(m.group(3)), _month(m.group(2)), int(m.group(1)))
            except ValueError:
                bd = None
    if not bd:
        bd, m = _turns(t)
    if m and bd:
        patient["birth_date"] = bd.isoformat()
        ev["birth_date"] = span(m)
    else:
        ages = _ages(t)
        if ages and len({a for a, _ in ages}) == 1:  # two different ages: leave it to the pharmacist
            patient["age_years"] = ages[0][0]
            ev["age_years"] = span(ages[0][1])
    # a birth year alone ("Jahrgang 1961", "née en 1961", "born in 1961") is a period: the first day is evaluated and
    # the overlay in ask() evaluates the last day, so a verdict that turns inside the year is asked, never guessed
    birth_year = None
    if "birth_date" not in patient and "age_years" not in patient:
        m = re.search(r"(?:\bjahrgang|\bgeboren(?:\s+im\s+jahr?)?|\bgeb\.|\bn[ée]e?\s+en|\bborn\s+in|"
                      r"\byear\s+of\s+birth|\bann[ée]e\s+de\s+naissance)\s*:?\s*((?:19|20)\d{2})\b", t)
        if m and 1900 <= int(m.group(1)) <= TODAY.year:
            y = int(m.group(1))
            birth_year = [date(y, 1, 1).isoformat(), min(date(y, 12, 31), TODAY).isoformat()]
            patient["birth_date"] = birth_year[0]
            ev["birth_date"] = span(m)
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
            ev["canton"] = span(best[2])
        else:
            hits = [(mm.start(), code, mm) for code, rx in DEMONYMS.items() for mm in [re.search(r"\b(?:" + rx + r")\b", t)] if mm]
            if len({c for _, c, _ in hits}) == 1:
                patient["canton"] = hits[0][1]
                ev["canton"] = span(hits[0][2])
    # TBE: all of Switzerland except Ticino is a risk area (D01 p22); a Ticino resident who stays and does not travel
    if patient.get("canton") == "TI":
        m = re.search(r"\b(?:keine?|no|pas de|aucun\w*|ni)\s+(?:\w+\s+){0,2}?(?:reise\w*|voyages?|travel\w*|trips?)\b|"
                      r"bleibe?\s+hier|reste ici|stays? (?:here|home)", t)
        if m:
            patient["stays_in_tbe_area"] = False
            ev["stays_in_tbe_area"] = span(m)
    # vaccines outside the eight (checked first: 'Meningokokken B' is not ACWY, 'encéphalite japonaise' not TBE)
    oos, oos_spans = [], []
    for name, (pat, _labels) in OUT_OF_SCOPE.items():
        mm = re.search(pat, t)
        if mm:
            oos.append({"vaccine": name, "words": span(mm)})
            oos_spans.append((mm.start(), mm.end()))
    # vaccines asked about, in order of mention (a word negated as 'ni MenACWY ni ...' still names the vaccine asked)
    found = []
    for v, words in VACCINE_WORDS.items():
        hits = [mm for w in words for mm in re.finditer(r"(?<![\w-])" + re.escape(w) + GERMAN_SUFFIX + r"(?![\w])", t)
                if not any(a <= mm.start() < b for a, b in oos_spans) and not _illness(t, mm)]
        if hits:
            first = min(hits, key=lambda mm: mm.start())
            found.append((first.start(), v, span(first)))
    vaccines = [v for _, v, _ in sorted(found)]
    if vaccines:
        ev["vaccines"] = " + ".join(w for _, _, w in sorted(found))
    # sex and pregnancy
    m = re.search(r"pregnan\w*|schwanger\w*|enceinte|grossesse", t)
    if m:
        neg = re.search(r"(?:not|nicht|pas|keine?)\s+(?:\w+\s+)?" + re.escape(m.group(0)), t)
        patient["pregnant"] = not neg
        ev["pregnant"] = span(neg or m)
        week = None
        w = re.search(r"\b(\d{1,2})\s*\.\s*(?:ssw|schwangerschaftswoche)", t)  # 'in der 28. SSW': the 28th week, 27 completed
        if w:
            week = int(w.group(1)) - 1
        else:
            w = re.search(r"\b(\d{1,2})\s*(?:sa|ssw|semaines?|weeks?|wochen?)?\s*\+\s*\d\b", t) or \
                re.search(r"\b(?:week|woche|ssw|semaine|sa|sg)\s*(\d{1,2})\b|\b(\d{1,2})\s*(?:weeks?|wochen?|ssw|semaines?|sa)\b", t)
            if w:
                week = int(next(g for g in w.groups() if g))
        if w and patient["pregnant"] and week and 1 <= week <= 42:
            patient["pregnancy_week"] = week
            ev["pregnancy_week"] = span(w)
        d = re.search(r"\b(?:due|termin|terme|et|geburtstermin|accouchement)\D{0,15}?(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})", t)
        dd = _date_from(d.group(1)) if d else None
        if d and dd:
            patient["due_date"] = dd.isoformat()
            ev["due_date"] = span(d)
        else:
            d = re.search(r"\b(?:due|termin|terme|et|geburtstermin|accouchement)\D{0,15}?(\d{1,2})\.\s?(\d{1,2})\.?(?![\d.])", t)
            mo = None if d else re.search(r"\b(?:due|termin|terme|et|geburt\w*|accouchement)\D{0,20}?(?:(\d{1,2})\.?\s*(?:er\s+)?)?" + "(" + MONTH_RX + ")", t)
            day = month = None
            if d:
                day, month = int(d.group(1)), int(d.group(2))
            elif mo:
                month = _month(mo.group(2))
                day = int(mo.group(1)) if mo.group(1) else None
            if month and 1 <= month <= 12:
                year = TODAY.year + (1 if (month, day or 15) < (TODAY.month, TODAY.day) else 0)
                try:
                    patient["due_date"] = date(year, month, day or 15).isoformat()
                    ev["due_date"] = span(d or mo) + ("" if day else " (mid-month assumed)")
                except ValueError:
                    pass
    if "pregnant" not in patient:
        male = re.search(MALE, t) or re.search(MALE_PRONOUN, t)
        female = re.search(FEMALE, t) or re.search(FEMALE_PRONOUN, t)
        if male and not female:
            patient["pregnant"] = False
            ev["pregnant"] = span(male)
    # nursing home
    m = re.search(r"pflegeheim|altersheim|nursing home|care home|\bems\b|établissement médico-social|home médicalisé|long-term care", t)
    if m:
        patient["nursing_home_resident"] = True
        ev["nursing_home_resident"] = span(m)
    # health: definite codes, then graded ones (negated words skipped)
    conds, cond_ev, open_items, negated = [], [], [], []
    for code, pat in CONDITION_WORDS:
        for mm in re.finditer(pat, t):
            if _negated(t, mm.start(), mm.end()):
                negated.append(span(mm))
                continue
            if code not in conds:
                conds.append(code)
                cond_ev.append(span(mm))
            break
    for item, pat, certain, grades, candidates in GRADED:
        mm = next((x for x in re.finditer(pat, t) if not _negated(t, x.start(), x.end())), None)
        if mm is None:
            neg = re.search(pat, t)
            if neg:
                negated.append(span(neg))
            continue
        # the grade may sit beside any mention ("Diabetes Typ 2. ... dass der Diabetes seine Nierenfunktion beeinträchtigt")
        windows = [t[max(0, x.start() - 40):x.end() + 70] for x in re.finditer(pat, t) if not _negated(t, x.start(), x.end())]
        graded = next((code for code, g in grades for window in windows for gm in [re.search(g, window)]
                       if gm and not re.search(r"\b(?:kein\w*|no|not|ohne|sans|pas|aucune?|nichts|rien|without)\b\s*(?:\S+\s+){0,3}$",
                                               window[max(0, gm.start() - 30):gm.start()])), None)
        cond_ev.append(span(mm))
        if graded:
            for c in [graded] + [c for c in certain if c != graded and not (item == "copd" and graded == "copd_severe")]:
                if c not in conds:
                    conds.append(c)
        else:
            conds.extend(c for c in certain if c not in conds)
            open_items.append({"item": item, "words": span(mm), "candidates": [c for c in candidates if c not in certain]})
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
        crit_ev.append(span(bnp))
    if cardio and not cardio_neg:
        crit = True
        conds.append("heart_failure_covid")
        crit_ev.append(span(cardio))
    elif cardio_neg:
        crit_ev.append(span(cardio_neg))
    if crit is False and not cardio_neg:
        crit = None  # a low value alone leaves a cardiomyopathy open
    if crit is not None:
        patient["heart_failure_covid_criterion"] = crit
    if crit_ev:
        ev["heart_failure_covid_criterion"] = " + ".join(crit_ev)
    # HIV: CD4 below 200/µl is the severe group (D01 p24); a stated higher count fixes the moderate level
    cd4 = re.search(r"cd4\D{0,12}?(\d{2,4})", t)
    if "hiv" in conds and cd4:
        if int(cd4.group(1)) < 200:
            conds.append("hiv_cd4_low")
        else:
            patient["immunodeficiency"] = "moderate"
            ev["immunodeficiency"] = span(cd4)
    # a stated intensity of immunosuppression fixes the level (D01 p24: low-dose methotrexate from 50, strong from 18)
    low = re.search(r"niedrig\s*dosiert\w*|low[- ]dose|faible dose|petite dose|basse dose", t)
    high = re.search(r"hoch\s*dosiert\w*|high[- ]dose|forte dose|haute dose|jak[- ]?inhib\w*|stark immunsupp\w*|intensive?\w* immun\w*", t)
    if high and any(c in conds for c in ("immunosuppressive_therapy", "autoimmune_immunosuppressed")):
        patient["immunodeficiency"] = "severe"
        ev["immunodeficiency"] = span(high)
    elif low and any(c in conds for c in ("immunosuppressive_therapy", "autoimmune_immunosuppressed")):
        patient["immunodeficiency"] = "moderate"
        ev["immunodeficiency"] = span(low)
    # "laut Arzt keine Immunsuppression", "pas d'immunosuppression": a short cortisone course named beside it is not one
    noimm = re.search(r"\b(?:kein\w*|no|not|nicht|ohne|sans|pas\s+d'|pas\s+de|aucune?)\s*(?:\w+\s+)?(?:immuno?suppr\w*|"
                      r"immunsupp\w*|immunschwäche|immunodéficience|immunodeficiency|immunodéprim\w*)", t)
    if noimm:
        conds = [c for c in conds if c != "immunosuppressive_therapy"]
        if not any(CONDITIONS[c].get("immuno") for c in conds) and "immunodeficiency" not in patient:
            patient["immunodeficiency"] = "none"
            ev["immunodeficiency"] = span(noimm)
    if conds or open_items:
        patient["conditions"] = conds
        if cond_ev:
            ev["conditions"] = cond_ev
        if any(CONDITIONS[c].get("immuno") == "severe" for c in conds):
            patient["immunodeficiency"] = "severe"
    else:
        m = re.search(HEALTHY, t)
        if m and not _negated(t, m.start(), m.end()):
            patient["conditions"] = []
            patient["immunodeficiency"] = "none"
            ev["conditions"] = [span(m)]
    if negated:
        ev["not_present"] = negated
    # record: "kein Impfausweis", and a record that is lost or not at hand, or a status the person does not know, is
    # no record (Table 4 note 3 then needs serology or a doctor, D01 p21)
    m = re.search(r"\b(?:no|kein\w*|sans|without|ohne|pas de)\s+(?:\w+\s+)?(?:vaccination )?(?:booklet|impfausweis|impfpass|impfbüchlein|carnet|record|dokumentation)", t)
    if not m:
        for rm in re.finditer(r"booklet|impf?ausweis|\bausweis\b|impfpass|impfbüchlein|carnet|\brecord\b|dokumentation", t):
            lost = re.search(LOST_RECORD, t[max(0, rm.start() - 60):rm.end() + 40])
            if lost:
                m = rm
                break
    if not m:
        m = re.search(UNKNOWN_STATUS, t)
    if m:
        patient["vaccination_record_available"] = False
        ev["vaccination_record_available"] = span(m)
    else:
        m = re.search(r"booklet|impf?ausweis|\bausweis\b|impfpass|impfbüchlein|\bheft\b|\bim pass\b|\blaut pass\b|carnet|record shows|"
                      r"vaccination record|(?:complete|full) record|record confirms", t)
        if m:
            patient["vaccination_record_available"] = True
            ev["vaccination_record_available"] = span(m)
    # contacts
    m = re.search(r"\b(bab(?:y|ies)|säugling\w*|nourrissons?|newborns?|neugeboren\w*|grandchild\w*|enkel\w*|"
                  r"petits?-enfants?|works? in (a )?(hospital|care)|pflegefach\w*|infirmi\w*)", t)
    if m and not _negated(t, m.start(), m.end()) and \
            not re.search(r"\b" + NEG + r"(?:\s+|(?<='))(?:[\w']+\s+){0,4}$", t[max(0, m.start() - 50):m.start()]):
        patient["contact_with_risk_persons"] = True
        ev["contact_with_risk_persons"] = span(m)
    # injury
    m = next((mm for mm in INJURY.finditer(t) if not _negated(t, mm.start(), mm.end())), None)
    if m:
        dirty, clean = DIRTY.search(t), CLEAN.search(t)
        if dirty or clean:
            patient["injury"] = "other_wound" if dirty else "clean_minor"
            ev["injury"] = span(m) + f" + {span(dirty or clean)}"
        else:  # a wound without its kind: D01 Table 10 decides by clean-and-minor versus every other wound, so ask
            open_items.append({"item": "injury", "field": "injury", "words": span(m),
                               "candidates": ["clean_minor", "other_wound"]})
    # history: "<last> <vaccine word> ... <date, month and year, year, or 'N years ago'>"
    hist, dates, taken = [], [], []

    # after a stated basic immunisation (a dT term in D01), "letzte Auffrischung mit 15" / "dernier rappel à 15 ans" is
    # the dT booster, unless the same words name another vaccine
    dt_ctx = re.search(r"grundimmunisier\w*|basic (?:series|immuni[sz]ation)|primary series|primovaccination|"
                       r"vaccination de base|série de base", t)
    others = "|".join(re.escape(w) for v2, ws in VACCINE_WORDS.items() if v2 != "dtp_booster" for w in ws)

    def add(v, lo, hi, mm):
        if v == "dtp_booster" and re.search(r"(?<![\w-])(?:" + others + r")", mm.group(0)):
            return
        if lo > TODAY:
            return
        hi = min(hi, TODAY)
        if lo != hi:
            dates.append((len(hist), lo, hi))
        hist.append({"vaccine": v if v != "dtp_booster" else "dT", "date": lo.isoformat(), "source": "patient"})
        ev.setdefault("history", []).append(span(mm))
        taken.append((mm.start(), mm.end()))

    for v, words in VACCINE_WORDS.items():
        alt = "|".join(re.escape(w) for w in sorted(words, key=len, reverse=True))
        if v == "dtp_booster" and dt_ctx:
            alt += r"|auffrisch|rappel|booster"
        when = (r"(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2}|(" + MONTH_RX + r")\s+((?:19|20)\d{2})\b|((?:19|20)\d{2})\b|"
                r"(?:vor|il y a)\s+(\d{1,2})\s+(?:jahren|ans)|(\d{1,2})\s+(?:years?|jahre?n?|ans)\s+(?:ago|her))")
        for mm in re.finditer(r"(?:last|letzte\w*|dernier\w*|derniè\w*)\s+(?:\w+\s+){0,2}?(?:" + alt + r")\w*.{0,30}?" + when, t):
            full, mon, mon_y, year, ago1, ago2 = mm.group(1), mm.group(2), mm.group(3), mm.group(4), mm.group(5), mm.group(6)
            d = _date_from(full) if full and not (mon or year or ago1 or ago2) else None
            if d:
                lo = hi = d
            elif mon and mon_y and _month(mon):
                mth = _month(mon)
                lo = date(int(mon_y), mth, 1)
                hi = (date(int(mon_y) + (mth == 12), mth % 12 + 1, 1) - timedelta(days=1))
            elif year:
                lo, hi = date(int(year), 1, 1), date(int(year), 12, 31)
            elif ago1 or ago2:
                lo, hi = _ago(int(ago1 or ago2))
            else:
                continue
            add(v, lo, hi, mm)
        # the vaccine before "the last": "3 FSME-Impfungen, die letzte am 12.04.2015", "3 vaccins FSME, le dernier le ..."
        for mm in re.finditer(r"(?:" + alt + r")[\w-]*[^.;?]{0,40}?\b(?:letzte\w*|last|dernier\w*|derniè\w*)\s+"
                              r"(?:(?:one|dose|dosis|impfung|injection)\s+)?(?:(?:am|on|le|im|en|in)\s+)?" + when, t):
            if any(a <= mm.start() < b for a, b in taken):
                continue
            full, mon, mon_y, year = mm.group(1), mm.group(2), mm.group(3), mm.group(4)
            d = _date_from(full) if full and not (mon or year) else None
            if d:
                lo = hi = d
            elif mon and mon_y and _month(mon):
                mth = _month(mon)
                lo, hi = date(int(mon_y), mth, 1), date(int(mon_y) + (mth == 12), mth % 12 + 1, 1) - timedelta(days=1)
            elif year:
                lo, hi = date(int(year), 1, 1), date(int(year), 12, 31)
            else:
                continue
            add(v, lo, hi, mm)
        # without "last": "<vaccine> ... vor 12 Jahren / il y a 12 ans / 12 years ago" and "<vaccine> ... mit 25 / à 25 ans"
        rx = (r"(?:" + alt + r")\w*.{0,25}?(?:(?:vor|il y a)\s+(\d{1,2})\s+(?:jahren|ans)\b|(\d{1,2})\s+(?:years?|jahre?n?|ans)\s+"
              r"(?:ago|her)\b|(?:\bmit|\bà|\bat(?: age)?|\bim alter von|\bâge de|\baged?)\s+(\d{1,2})\b(?!\s*(?:x|mal|fois|doses?|dosen|dosis|impfungen|injections?|spritzen|mg)\b))")
        for mm in re.finditer(rx, t):
            if any(a <= mm.start() < b for a, b in taken):
                continue
            if mm.group(1) or mm.group(2):
                lo, hi = _ago(int(mm.group(1) or mm.group(2)))
            elif patient.get("age_years") is not None and int(mm.group(3)) <= patient["age_years"]:
                lo, hi = _age_at(patient["age_years"], int(mm.group(3)))
            else:
                continue
            add(v, lo, hi, mm)
        cnt = r"\s*(?:x|mal|fois|doses?|dosen|impfungen|injections?)\b"
        n = re.search(r"\b(\d)" + cnt + r"\s*(?:\w+\s+){0,2}?(?:" + alt + r")|(?:" + alt + r")\w*[^.;?]{0,40}?\b(\d)" + cnt +
                      r"|\b(\d)\s+(?:(?:vaccins?|vaccinations?)\s+(?:contre\s+(?:l'|la\s+|le\s+)?)?)?(?:" + alt +
                      r")(?:[\w-]*(?:impfungen|impfung)|\s+(?:shots?|doses?|injections?|vaccinations?|vaccins?|impfungen)\b|"
                      r"(?<=\w)(?=\s*,))", t)
        if n and v == "tbe" and hist and hist[-1]["vaccine"] == "tbe":
            k = int(n.group(1) or n.group(2) or n.group(3))
            last = date.fromisoformat(hist[-1]["date"])
            for i in range(k - 1):  # earlier doses: only their count matters for the TBE schedule
                hist.insert(len(hist) - 1, {"vaccine": "tbe", "date": date(last.year - 3 - i, 1, 1).isoformat(), "source": "patient"})
                dates = [(j + 1 if j >= len(hist) - 2 else j, a, b) for j, a, b in dates]
            ev["history"].append(span(n))
    # "beim Datum ist nur 2026 lesbar", "seule l'année 2026 est lisible": a dose of the vaccine named just before, dated
    # to that year; the date overlay asks for the exact date when the two ends of the year disagree
    for mm in re.finditer(r"(?:nur|only|seule(?:ment)?|lediglich)\s+(?:das\s+jahr\s+|l'année\s+|the\s+year\s+)?"
                          r"((?:19|20)\d{2})\b(?:\s+\w+){0,2}?\s*(?:lesbar|leserlich|lisible|legible|readable)", t):
        prev = [(w.start(), v) for v, words in VACCINE_WORDS.items() for word in words
                for w in re.finditer(r"(?<![\w-])" + re.escape(word), t[:mm.start()])]
        if not prev:
            continue
        at, v = max(prev)
        vac = v if v != "dtp_booster" else "dT"
        if mm.start() - at > 160 or any(h["vaccine"] == vac for h in hist):
            continue
        y = int(mm.group(1))
        add(v, date(y, 1, 1), date(y, 12, 31), mm)
    if hist:
        patient["history"] = hist
        patient.setdefault("vaccination_record_available", True)
    basic = r"(?:grundimmunisierung|basic (?:series|immuni[sz]ation|vaccination)|primary series|primovaccination|vaccination de base|série de base)"
    full = r"(vollständig\w*|complete|complète|komplett\w*|full|entière)"
    m = re.search(basic + r"\s*(?:\w+\s+){0,2}?(un|in|not |nicht |pas )?" + full, t) or \
        re.search(r"(un|in|not |nicht |pas )?" + full + r"\s+(?:\w+\s+){0,1}?" + basic, t) or \
        re.search(r"(nicht |not |pas |un)?(?:vollständig\s+)?grundimmunisiert", t)
    if m:
        patient["dt_basic_complete"] = not (m.group(1) or "").strip()
        ev["dt_basic_complete"] = span(m)
    # 'no vaccine and no fact read' is reported as such, unless the question asks about vaccination in general
    general = re.search(GENERAL_VACCINE, t)
    recognised = bool(vaccines or oos or patient or general or not t.strip())
    return {"language": _detect_lang(t), "vaccines": vaccines, "out_of_scope": oos, "patient": patient, "evidence": ev,
            "open": open_items, "dates": [(i, lo.isoformat(), hi.isoformat()) for i, lo, hi in dates],
            "birth_year": birth_year,
            "recognised": recognised}


def _years_before(d: date, n: int) -> date:
    try:
        return d.replace(year=d.year - n)
    except ValueError:  # 29 February
        return d.replace(year=d.year - n, day=28)


def _ago(n: int):
    """'N years ago' is spoken rounded: the dose lies between N-1 and N+1 years before today. The date overlay asks for
    the exact date only when the verdicts at the two ends differ."""
    return _years_before(TODAY, n + 1), _years_before(TODAY, max(n - 1, 0))


def _age_at(age: int, at: int):
    """A dose 'at age K' for a patient aged A today was given between A-K+1 and A-K-1 years ago (birthday unknown)."""
    return _years_before(TODAY, age - at + 1), _years_before(TODAY, max(age - at - 1, 0))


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
    li = LANG_IX.get(lang, 0)
    given = {k: v for k, v in (req.get("patient") or {}).items() if v is not None}
    patient = {**x["patient"], **given}
    oos_line = text("ask_out_of_scope", lang, {"names": ", ".join(OUT_OF_SCOPE[o["vaccine"]][1][li] for o in x["out_of_scope"])}) \
        if x["out_of_scope"] else None
    if not x["recognised"] and not req.get("vaccines"):
        return {"language": lang, "read": x, "recognised": False, "missing": [], "decision": None,
                "answer": text("ask_nothing", lang)}
    if x["out_of_scope"] and not x["vaccines"] and not req.get("vaccines"):
        return {"language": lang, "read": x, "recognised": True, "missing": [], "decision": None, "answer": oos_line}
    vaccines = req.get("vaccines") or x["vaccines"] or VACCINES
    base = {"patient": patient, "vaccines": vaccines, "language": lang}
    for k in ("product_has_ipv",):
        if k in req:
            base[k] = req[k]
    missing = [f for f in ("canton",) if not patient.get(f)] + \
              ([] if patient.get("birth_date") or patient.get("age_years") is not None else ["age"])
    if missing:
        labels = {"canton": ("Kanton", "canton", "canton"), "age": ("Alter oder Geburtsdatum", "âge ou date de naissance", "age or birth date")}
        answer = text("ask_missing", lang, {"fields": ", ".join(labels[f][li] for f in missing)})
        return {"language": lang, "read": x, "recognised": True, "missing": missing, "decision": None,
                "answer": answer + ("\n" + oos_line if oos_line else "")}
    if any(o.get("field") == "injury" for o in x["open"]) and "injury" not in given:
        patient = {**patient, "injury": "clean_minor"}
        base = {**base, "patient": patient}
    out = decide(base, table)
    sig = _sig(out)
    asks = []  # (question, cells it changes); every changed cell is shown open, one question is asked
    # a dose date known only to its year or month: evaluate the period's first and last day
    if "history" not in given:
        for i, lo, hi in x["dates"]:
            if i < len(patient.get("history", [])) and patient["history"][i]["date"] == lo:
                alt = {**base, "patient": {**patient, "history": [dict(h) for h in patient["history"]]}}
                alt["patient"]["history"][i]["date"] = hi
                changed = _diff(sig, _sig(decide(alt, table)))
                if changed:
                    asks.append(({"field": f"history[{i}].date", "text": text("ask_exact_date", lang, {"year": lo[:4]}),
                                  "options": [], "changes": changed}, "need_exact_date"))
    # a birth year alone: evaluate the last day of the year too
    by = x.get("birth_year")
    if by and "birth_date" not in given and "age_years" not in given and patient.get("birth_date") == by[0]:
        alt = {**base, "patient": {**patient, "birth_date": by[1]}}
        changed = _diff(sig, _sig(decide(alt, table)))
        if changed:
            asks.append(({"field": "birth_date", "text": text("ask_birth_date", lang, {"year": by[0][:4]}),
                          "options": [], "changes": changed}, "need_birth_date"))
    # a condition named without its grade: evaluate each grade the risk lists tell apart
    # a wound named without its kind: evaluate a clean minor wound and every other wound (D01 Table 10)
    inj = next((o for o in x["open"] if o.get("field") == "injury"), None)
    if inj and "injury" not in given:
        alt = {**base, "patient": {**patient, "injury": "other_wound"}}
        changed = _diff(sig, _sig(decide(alt, table)))
        if changed:
            opts = [{"value": c, "label": text("injury_" + c, lang)} for c in inj["candidates"]]
            asks.append(({"field": "injury", "text": text("ask_injury_kind", lang, {"words": inj["words"]}),
                          "options": opts, "changes": changed}, "need_injury_kind"))
    if "conditions" not in given:
        for item in (o for o in x["open"] if o.get("field") is None):
            changed, opts = set(), []
            for code in item["candidates"]:
                alt = {**base, "patient": {**patient, "conditions": list(patient.get("conditions") or []) + [code]}}
                diff = _diff(sig, _sig(decide(alt, table)))
                if diff:
                    changed |= set(diff)
                    opts.append({"value": code, "label": CONDITIONS[code][("de", "fr", "en")[li]]})
            if changed:
                # "none": the condition is present without any listed grade; the frontend sends the read conditions as
                # they are, and a request that carries "conditions" closes this question
                opts.append({"value": "none", "label": text("option_none_of_these", lang)})
                asks.append(({"field": "conditions", "text": text("ask_condition_detail", lang, {"words": item["words"]}),
                              "options": opts, "changes": sorted(changed)}, "need_condition_detail"))
    if asks:
        for qn, key in asks:
            out = _blank_changed(out, qn["changes"], key, lang)
        top = max(asks, key=lambda a: (len(a[0]["changes"]), a[0]["field"] == "conditions"))[0]
        out["question"] = top
    answer = compose(out, lang) + ("\n" + oos_line if oos_line else "")
    return {"language": lang, "read": x, "recognised": True, "missing": [], "decision": out, "answer": answer}


def _sig(o: dict) -> dict:
    return {f"{v['vaccine']}.{k}": p["value"] for v in o["vaccines"]
            for k, p in (("recommended", v["recommended"]), ("pharmacy", v["pharmacy"]),
                         ("coverage.today", v["coverage"]["today"]), ("coverage.from_2027_01_01", v["coverage"]["from_2027_01_01"]))}


def _diff(a: dict, b: dict) -> list:
    return sorted(k for k in a if a[k] != b[k])


# a cell the reader leaves open carries an unknown.* rule id, like the engine's own open cells
BLANK_RULE = {"need_exact_date": "unknown.history_date", "need_condition_detail": "unknown.condition_grade",
              "need_injury_kind": "unknown.injury_kind", "need_birth_date": "unknown.birth_date"}


def _blank_changed(o: dict, keys, reason_key: str, lang: str) -> dict:
    """Verdicts that depend on the open fact are shown as open, never as one reading's guess."""
    for v in o["vaccines"]:
        for k, path in (("recommended", ("recommended",)), ("pharmacy", ("pharmacy",)),
                        ("coverage.today", ("coverage", "today")), ("coverage.from_2027_01_01", ("coverage", "from_2027_01_01"))):
            if f"{v['vaccine']}.{k}" in keys:
                tgt = v
                for p in path[:-1]:
                    tgt = tgt[p]
                tgt[path[-1]] = {**tgt[path[-1]], "value": "needs_info", "reason": text(reason_key, lang),
                                 "rule_id": BLANK_RULE[reason_key]}
                v["status"] = "info_missing"
    return o


def compose(o: dict, lang: str) -> str:
    """Short counter answer built only from the verdict reasons (no generated facts)."""
    def dated(key: str, reason: str) -> str:
        # a reason that already names its date ("Ab 1.1.2027 ...", "Dès 2027 ...") is not labelled a second time
        if re.match(r"(?:ab|dès|des|from|vor dem|avant|before|heute|aujourd'hui|today)\b", reason.lower()):
            return reason
        return f"{text(key, lang)} {reason}"

    lines = []
    for v in o["vaccines"]:
        lines.append(f"{v['label']}: {v['recommended']['reason']} {v['pharmacy']['reason']} "
                     f"{dated('ans_today', v['coverage']['today']['reason'])} "
                     f"{dated('ans_2027', v['coverage']['from_2027_01_01']['reason'])}")
    if o.get("coadministration"):
        lines.append(o["coadministration"]["reason"])
    if o.get("question"):
        q = o["question"]
        opts = " / ".join(str(x["label"]) for x in q.get("options") or [])
        lines.append(text("ans_question", lang) + " " + q["text"] + (f" ({opts})" if opts else ""))
    return "\n".join(lines)
