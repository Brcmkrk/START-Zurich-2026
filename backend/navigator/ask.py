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
from .facts import VACCINES, TODAY, add_months, resolve_dose_name
from .places import MUNICIPALITIES
from . import sources as S
from .i18n import LABELS, LANG_IX, QUESTIONS, fmt_date, text
from .rules import cantonal_cite
from .sources import Cite

CANTON_NAMES = {
    "ZH": ["zürich", "zurich", "zuerich", "winterthur", "winterthour", "uster", "dübendorf", "duebendorf", "dietikon", "wetzikon", "kloten", "bülach", "buelach", "horgen", "wädenswil", "waedenswil", "thalwil", "adliswil", "regensdorf", "schlieren", "opfikon", "wallisellen", "volketswil", "meilen", "küsnacht", "illnau-effretikon", "effretikon", "oerlikon", "affoltern am albis", "stäfa", "richterswil"], "BE": ["bern", "berne", "biel", "bienne", "thun", "köniz", "koeniz", "burgdorf", "langenthal", "ostermundigen", "spiez", "steffisburg", "münsingen", "interlaken", "lyss", "worb", "saint-imier", "tramelan", "biel/bienne", "ittigen", "zollikofen", "belp"],
    "LU": ["luzern", "lozärn", "lucerne", "emmen", "kriens", "horw", "ebikon", "sursee", "hochdorf", "willisau", "entlebuch"], "UR": ["uri", "altdorf", "andermatt", "erstfeld"], "SZ": ["schwyz", "einsiedeln", "freienbach", "küssnacht", "lachen", "arth", "goldau"], "OW": ["obwalden", "sarnen", "engelberg", "kerns", "alpnach"], "NW": ["nidwalden", "stans", "hergiswil", "buochs"],
    "GL": ["glarus", "glaris", "näfels", "glarus nord", "glarus süd"], "ZG": ["zug", "zoug", "baar", "cham", "steinhausen", "risch", "rotkreuz", "unterägeri", "oberägeri"], "FR": ["fribourg", "freiburg", "bulle", "villars-sur-glâne", "marly", "murten", "morat", "düdingen", "estavayer", "estavayer-le-lac", "romont", "châtel-saint-denis"], "SO": ["solothurn", "soleure", "olten", "grenchen", "zuchwil", "dornach", "balsthal"],
    "BS": ["basel-stadt", "bâle-ville", "basel stadt", "basel", "bâle", "basle", "riehen", "bettingen"], "BL": ["basel-landschaft", "basel-land", "baselland", "bâle-campagne", "liestal", "allschwil", "muttenz", "pratteln", "binningen", "münchenstein", "sissach", "arlesheim", "birsfelden", "laufen"],
    "SH": ["schaffhausen", "schaffhouse", "neuhausen am rheinfall", "neuhausen", "stein am rhein"], "AR": ["appenzell ausserrhoden", "ausserrhoden", "herisau", "teufen", "speicher", "heiden"],
    "AI": ["appenzell innerrhoden", "innerrhoden", "appenzell"], "SG": ["st. gallen", "st gallen", "sankt gallen", "saint-gall", "wil", "rapperswil-jona", "rapperswil", "jona", "gossau", "uzwil", "altstätten", "flawil", "rorschach", "wattwil", "sargans", "bad ragaz"],
    "GR": ["graubünden", "graubuenden", "grisons", "chur", "coire", "davos", "st. moritz", "st moritz", "sankt moritz", "landquart", "domat/ems", "ilanz", "klosters", "arosa", "poschiavo", "thusis", "scuol"], "AG": ["aargau", "argovie", "aarau", "baden", "wettingen", "brugg", "lenzburg", "rheinfelden", "zofingen", "oftringen", "spreitenbach", "aarburg", "bremgarten", "mellingen"],
    "TG": ["thurgau", "thurgovie", "frauenfeld", "kreuzlingen", "arbon", "weinfelden", "amriswil", "romanshorn", "bischofszell"], "TI": ["ticino", "tessin", "lugano", "bellinzona", "bellinzone", "locarno", "mendrisio", "chiasso", "giubiasco", "biasca", "ascona", "minusio", "airolo"],
    "VD": ["vaud", "waadt", "lausanne", "montreux", "nyon", "yverdon-les-bains", "yverdon", "renens", "vevey", "morges", "pully", "prilly", "gland", "ecublens", "aigle", "payerne", "la tour-de-peilz", "rolle", "epalinges", "bex", "villeneuve", "moudon", "coppet", "leysin"], "VS": ["valais", "wallis", "sion", "sitten", "martigny", "monthey", "sierre", "siders", "brig", "brig-glis", "visp", "naters", "zermatt", "verbier", "crans-montana", "saas-fee", "leukerbad"],
    "NE": ["neuchâtel", "neuchatel", "neuenburg", "la chaux-de-fonds", "le locle", "val-de-ruz", "boudry", "fleurier", "cernier"], "GE": ["genève", "geneve", "geneva", "genf", "carouge", "vernier", "lancy", "meyrin", "onex", "thônex", "thonex", "versoix", "plan-les-ouates", "chêne-bougeries", "grand-saconnex", "le grand-saconnex"],
    "JU": ["jura", "delémont", "delemont", "porrentruy", "saignelégier", "moutier"],
}
CODES = set(CANTON_NAMES)
# every other Swiss municipality, read only after a place word ('wohnt in Frutigen', 'z Frutige', 'au Landeron', 'from
# Walenstadt'), so that a municipality named like an ordinary word never sets the canton
_PLACE_NAMES = dict(MUNICIPALITIES)
_PLACE_NAMES.update({k[:-1]: v for k, v in MUNICIPALITIES.items()  # Swiss German drops the final n: 'z Frutige', 'vo Altstätte'
                     if k.endswith("en") and len(k) >= 7 and " " not in k and k[:-1] not in MUNICIPALITIES})
# 'des Breuleux', 'du Locle', 'aux Genevez': a name with its article, read after a place word without it
_PLACE_NAMES.update({k.split(" ", 1)[1]: v for k, v in MUNICIPALITIES.items()
                     if re.match(r"(?:les|le|la) [^()]+$", k) and k.split(" ", 1)[1] not in MUNICIPALITIES
                     and k.split(" ", 1)[1] not in {"bois", "lieu", "vaud", "roche", "enfers", "flon"}})
PLACE_RX = re.compile(r"(?:(?<![\w'])(?:in|im|aus|von|vo|us|z|ze|zu|à|a|au|aux|de|du|des|from|at|near|bei|nach|wohnort:?|domicile|"
                      r"home\s+is|lives\s+in|living\s+in)\s+|\bd'|\bl')(?:(?:der|dem|le|la|les)\s+|l')?("
                      + "|".join(re.escape(n) for n in sorted(_PLACE_NAMES, key=len, reverse=True)) + r")(?![\w-])")
# a place written as the patient's home ('I live in Fideris', 'Hallau ist mein Wohnort', 'Giswil resident', 'ma commune,
# c'est Courgenay') decides over any other place in the question (a hospital, a workplace, a holiday)
# municipalities named like an everyday word (left out of the gazetteer) count where the text says the patient lives
# there ('habite à Fully', 'wohnt in Heiden'); Swiss German drops the final n of short names too ('wohne z Teufe')
_HOME_ONLY = {"alle": "JU", "arch": "BE", "bassins": "VD", "bettingen": "BS", "bière": "VD", "bure": "JU", "cama": "GR",
              "concise": "VD", "court": "BE", "egg": "ZH", "eich": "LU", "fey": "VD", "founex": "VD", "fully": "VS",
              "gais": "AR", "gams": "SG", "gy": "GE", "heiden": "AR", "horn": "TG", "inden": "VS", "ins": "BE", "lax": "VS",
              "lema": "TI", "linden": "BE", "mies": "VD", "missy": "VD", "nods": "BE", "orges": "VD", "paradiso": "TI",
              "prez": "FR", "pura": "TI", "rances": "VD", "rossa": "GR", "sauge": "BE", "saxon": "VS", "segl": "GR",
              "sins": "AG", "thal": "SG", "trey": "VD", "trin": "GR", "valbirse": "BE", "vex": "VS", "vich": "VD", "widen": "AG"}
_HOME_ONLY.update({k[:-1]: v for k, v in MUNICIPALITIES.items()
                   if k.endswith("en") and 5 <= len(k) < 7 and " " not in k and k[:-1] not in MUNICIPALITIES})
_HOME_NAMES = {**_HOME_ONLY, **_PLACE_NAMES, **{n: c for c, ns in CANTON_NAMES.items() for n in ns}}
_HOME_ALT = "|".join(re.escape(n) for n in sorted(_HOME_NAMES, key=len, reverse=True))
HOME_RX = re.compile(
    r"(?:\blives?\s+in|\bliving\s+in|\bwohn(?:e|t|en|i)?\s+(?:in|im|z|ze|zu)|\bwohnhaft\s+(?:in\s+)?|\bwohnort:?\s*(?:ist\s+)?|"
    r"\bhabite\w*\s+(?:à|a|au|aux|en)|\bvit\s+(?:à|au|aux|en)|\bdomicil\w*\s*(?:à|au|aux|en)?|\brésid\w*\s+(?:à|au|aux|en)|"
    r"\bhome\s+(?:is\s+(?:in\s+)?|address:?\s*(?:is\s+)?(?:in\s+)?|in\s+)|\bcommune,?\s+(?:c'est\s+)?|\bresident\s+of|"
    r"\bmoved\s+(?:from\s+[\w'-]+(?:\s+[\w'-]+)?\s+)?to|\b(?:umgezogen|gezügelt|zügelt|gezogen)\s+nach|"
    r"\bdéménagée?\s+(?:de\s+[\w'-]+(?:\s+[\w'-]+)?\s+)?(?:à|a|au|aux)|"
    r"\b(?:cliente?|patiente?|kundin|kunde|client|customer|dame|woman|frau)\s+(?:de|d'|aus|from|vo|von))\s*"
    r"(?:(?:der|dem|le|la|les)\s+|l')?(" + _HOME_ALT + r")(?![\w-])|"
    r"(?<![\w'])(" + _HOME_ALT + r")(?:\s*,)?\s+(?:residents?\b|ist\s+mein\s+wohnort|est\s+ma\s+commune)")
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
    "herpes_zoster": ["shingles", "zoster", "gürtelrose", "guertelrose", "gürtelrosä", "gürteliros", "zona", "shingrix"],
    "dtp_booster": ["tetanus", "tétanos", "tetanos", "diphtheria", "diphtherie", "diphtérie", "pertussis", "keuchhusten",
                    "coqueluche", "whooping", "keuchhueschte", "chüchhueste", "boostrix", "dtpa", "tdap", "adacel", "repevax", "dt", "td", "starrkrampf", "starrchrampf", "revaxis", "td-pur", "dtpa-ipv", "ditéper", "diteper", "ditepol", "ditépol", "dtpa-ipv"],
    "pneumococcal": ["prevenar 13", "prevenar 20", "prevenar-13", "prevenar-20", "prevenar13", "prevenar20", "pcv13", "pcv 13", "pcv15", "pcv 15", "pcv20", "pcv 20", "pcv21", "pcv 21",
                     "pneumococcal", "pneumokokken", "pneumokokke", "pneumocoque", "pneumocoques", "antipneumococcique", "pneumo", "pcv", "prevenar", "capvaxive",
                     "ppv23", "ppv 23", "ppsv23", "pneumovax-23", "pneumovax", "vaxneuvance", "apexxnar", "lungenentzündung", "lungenentzuendung", "pneumonie", "pneumonia"],
    "meningococcal_acwy": ["meningococcal", "meningokokken", "meningokokke", "méningocoque", "méningocoques", "meningococcus", "acwy",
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
# Where to look for a vaccine outside the eight (/api/ask, read.out_of_scope[].pointer). A vaccine the Swiss plan covers
# points to its chapter of the Schweizerischer Impfplan 2026 (D01; the DE and FR editions share their page numbers);
# travel vaccines point to a travel-medicine consultation, because D01 3.3 a says the travel recommendations are
# published by the EKRM and are not in the plan; the rest point to a doctor. Every quote is verbatim on its page
# (tests/test_ask_scope.py runs the quote checker on them).
_D01_TRAVEL = [
    Cite("D01", 38, "3.3 a", "Für Auslandreisende bestehen internationale Impfvorschriften und Empfehlungen des Expertenkomitees "
                            "für Reisemedizin (EKRM), welche regelmässig aktualisiert und auf www.healthytravel.ch publiziert werden."),
    Cite("D01", 38, "3.3 a", "Diese Impfempfehlungen sind im Impfplan nicht aufgeführt.")]
OOS_POINTER = {
    "hpv": ("plan", [Cite("D01", 14, "1.4 b", "Impfung gegen humane Papillomviren (HPV) bei 20- bis 26-jährigen jungen Erwachsenen")]),
    "mmr": ("plan", [Cite("D01", 16, "2", "gegen Masern, Mumps und Röteln (für alle nach 1963 geborenen Personen)")]),
    "varicella": ("plan", [Cite("D01", 16, "2", "gegen Varizellen (für nicht-immune ungeimpfte oder unvollständig geimpfte Personen "
                                                "jünger als 40 Jahre)"),
                           Cite("D01", 31, "3.1 n", "Varizellen: Impfung für Personen ≥ 40 Jahre mit einem erhöhten Komplikations- "
                                                    "oder Übertragungsrisiko")]),
    "hepatitis": ("plan", [Cite("D01", 22, "3.1 b", "Hepatitis-A: Impfung für Personen mit einem erhöhten Expositions- oder "
                                                    "Komplikationsrisiko"),
                           Cite("D01", 23, "3.1 c", "Hepatitis-B: Impfung für Personen mit einem erhöhten Komplikations-, "
                                                    "Expositions- oder Übertragungsrisiko")]),
    "meningococcal_b": ("plan", [Cite("D01", 16, "2", "ggf. fehlende Impfung gegen Meningokokken B und ACWY (bis zum 5. bzw. bis "
                                                      "zum 20. Geburtstag)")]),
    "rabies": ("plan", [Cite("D01", 30, "3.1 l", "Tollwut: Impfung für Personen mit einem erhöhten Expositionsrisiko oder nach "
                                                 "Exposition")]),
    "yellow_fever": ("travel", _D01_TRAVEL), "typhoid": ("travel", _D01_TRAVEL), "cholera": ("travel", _D01_TRAVEL),
    "japanese_encephalitis": ("travel", _D01_TRAVEL), "dengue": ("travel", _D01_TRAVEL),
    "chikungunya": ("travel", _D01_TRAVEL), "travel_vaccines": ("travel", _D01_TRAVEL),
    "mpox": ("doctor", []),
}
# a trip abroad named without a vaccine ('fliegt nächste Woche nach Peru'): one travel item, never the eight
TRAVEL = (r"\b(?:reise\w*|auslandreise\w*|voyage\w*|voyager|travel\w*|trips?|ferien|vacances|urlaub|holidays?|vacation|"
          r"flieg\w*|fliegt|reist|(?<!à )(?<!de ma )(?<!de sa )(?<!de ta )(?<!d'une )(?<!pour )part|partir|flying|flies|fly)\b")
ABROAD = r"\b(?:ausland\w*|(?:à|a) l'étranger|abroad|overseas|tropen\w*|tropiques|tropics|fernreise\w*)\b"
TRAVEL_TO = (r"\s+(?:[\w'-]+\s+){0,3}?(?:nach|in|im|ins|en|au|aux|to|vers|à)\s+(?:die\s+|den\s+|der\s+|the\s+|la\s+|le\s+|les\s+|l')?"
             r"([a-zà-ÿ][a-zà-ÿ'-]+)")
TRAVEL_TO_ONE = (r"(?<![\w'-])(?:nach|in|im|ins|en|au|aux|to|vers|à)\s+(?:die\s+|den\s+|der\s+|the\s+|la\s+|le\s+|les\s+|l')?"
                 r"([a-zà-ÿ][a-zà-ÿ'-]+)")
_NOT_A_PLACE = {"hause", "haus", "home", "maison", "der", "die", "das", "ein", "eine", "the", "a", "une", "un"}
# a question about something other than vaccination: medicines and their dosing
OTHER_TOPIC = (r"\b(?:dosierung\w*|dosage|posologie|paracetamol|paracétamol|ibuprofen|ibuprofène|aspirin\w*|antibiotik\w*|"
               r"antibiotique\w*|antibiotics?|schmerzmittel\w*|painkillers?|antidouleur\w*|tablette\w*|comprimés?|pills?)\b")
# after-care ('Sauna am Abend nach der Impfung?', 'effets secondaires'): not in the data of this tool
_SHOT = r"(?:[\w-]*(?:impfung|spritze)|(?:\w+\s+)?(?:shot|jab|vaccin\w*|vaccination))"
_CARE = r"(?:sport\w*|alkohol|alcool|alcohol|duschen|douche|shower|sauna|baden|joggen|jogging|exercise|training|trinken|boire|drink\w*)"
AFTERCARE = (r"\b(?:nebenwirkung\w*|impfreaktion\w*|effets?\s+(?:secondaires?|indésirables?)|side[- ]effects?|"
             r"(?:nach|after|après)\s+(?:der|dem|the|la|le|l')?\s*" + _SHOT + r"\b[^.?!]{0,40}?\b" + _CARE + r"|"
             + _CARE + r"\b[^.?!]{0,40}?\b(?:nach|after|après)\s+(?:der|dem|the|la|le|l')?\s*" + _SHOT + r")\b")
# 'darf er danach duschen', 'boire de l'alcool ensuite': the vaccination is named elsewhere in the question
# a bare closing 'après' ('faire du sport après ?') is French for 'afterwards'
_THEN = r"(?:danach|nachher|anschliessend|anschließend|ensuite|afterwards|after\s+that|après\s+(?:ça|cela)|après(?=\s*(?:[?.!]|$)))"
AFTERCARE_THEN = r"\b" + _THEN + r"\b[^.?!]{0,30}?\b" + _CARE + r"\b|\b" + _CARE + r"\b[^.?!]{0,30}?\b" + _THEN + r"(?![\w'])"
_SIDE_EFFECT = re.compile(r"nebenwirkung|impfreaktion|effets?\s|side[- ]effect")
# a stated absence of side effects ('Nebenwirkungen bisher keine', 'no side effects so far') is a fact, not a question
_NONE_AFTER = r"\s*(?::\s*)?(?:\w+\s+){0,2}?(?:keine|keiner|nie|aucun\w*|jamais|none|never)\b"
# a question that asks for a medicine: 'was soll sie nehmen', 'welches Medikament', 'que prendre', 'which medicine'
MEDICINE_QUESTION = (r"\bwas\s+(?:\w+\s+){0,4}?(?:nehmen|einnehmen|geben)\b|"
                     r"\bwelche[smnr]?\s+(?:\w+\s+)?(?:medikament|mittel|tablette|arznei|salbe|tropfen|sirup)\w*|"
                     r"\bque\s+(?:\w+\s+){0,3}?(?:prendre|donner)\b|"
                     r"\bquel(?:le)?s?\s+(?:\w+\s+)?(?:médicament|traitement|remède|comprimé|pommade|sirop)s?\b|"
                     r"\bwhat\s+(?:\w+\s+){0,4}?(?:take|give)\b|"
                     r"\bwhich\s+(?:\w+\s+)?(?:medicines?|medications?|drugs?|tablets?|pills?|treatments?)\b")
# 'was tun', 'que faire', 'what to do' asked about a symptom or a disorder
DO_QUESTION = (r"\bwas\s+(?:\w+\s+){0,3}?(?:tun|machen|hilft|helfen)\b|\bque\s+(?:\w+\s+){0,3}?faire\b|"
               r"\bqu'est-ce\s+qu[ei']\s*(?:\w+\s+){0,3}?faire\b|\bwhat\s+(?:\w+\s+){0,3}?(?:do|helps?)\b")
# acute complaints only: a chronic condition ('Bluthochdruck, was tun?') is a fact the eight-vaccine screen uses
_SYMPTOM_WORDS = (r"kopfschmerz\w*|kopfweh|fieber\w*|schmerz\w*|husten|schnupfen|halsweh|halsschmerz\w*|durchfall|übelkeit|"
           r"erbrechen|ausschlag|juckreiz|verstopfung|sodbrennen|migräne|schlaflos\w*|"
           r"fièvre|douleur\w*|mal\s+(?:de|à|au|aux)\s+\w+|maux\s+de\s+\w+|toux|rhume|diarrhée|nausée\w*|vomissement\w*|"
           r"éruption|démangeaison\w*|insomnie|constipation|migraine|brûlures?\s+d'estomac|"
           r"headache|fever|pain|cough|cold|sore\s+throat|diarrh\w*|nausea|vomiting|rash|itch\w*|"
           r"insomnia|heartburn")
SYMPTOM = r"\b(?:" + _SYMPTOM_WORDS + r")\b"
# a symptom after a vaccination ('Schmerzen im Arm nach der Grippeimpfung, was tun?'): an after-care question, but it can
# also tell a past reaction beside a new request, so it never replaces the verdict
AFTER_SYMPTOM = (r"\b(?:" + _SYMPTOM_WORDS + r")\b[^.?!]{0,30}?\b(?:nach|after|après)\s+(?:der|dem|the|la|le|l')?\s*" + _SHOT + r"\b|"
                 r"\b(?:nach|after|après)\s+(?:der|dem|the|la|le|l')?\s*" + _SHOT + r"\b[^.?!]{0,30}?\b(?:" + _SYMPTOM_WORDS + r")\b")
CONTRACEPTION = (r"\b(?:pille\s+danach|notfallverhütung|notfallkontrazepti\w*|verhütung\w*|pilule\s+du\s+lendemain|"
                 r"contracepti\w*|morning[- ]after\s+pill)\b")
# words that ask for the vaccination verdict itself, beside an after-care question
ELIGIBILITY = (r"\b(?:fällig|empfohlen|empfiehlt|bezahlt|zahlt|kasse|krankenkasse|heute|today|due|recommended|covered|pays?|"
               r"insurance|rembours\w*|recommandé\w*|aujourd'hui|assurance|caisse|braucht|needs?|besoin|soll\w*|should|"
               r"impfen\s+lassen|se\s+faire\s+vacciner|get\s+(?:the|a|her|his)\s+\w+\s+(?:shot|jab|vaccine))\b")
# Liechtenstein: the cantonal table covers the 26 cantons only
LIECHTENSTEIN = r"\b(?:liechtenstein\w*|vaduz|schaan|triesen\w*|balzers|ruggell)\b"


def _medicine_for_illness(t: str, med: re.Match) -> bool:
    """'welches Medikament gegen Grippe?', 'was soll er gegen Grippe nehmen?', 'que prendre contre la grippe ?': a medicine
    asked against the illness a vaccine is named after. True only when the illness stands in the medicine question's own
    sentence after gegen/contre/for/against and no vaccine is named anywhere else, so a vaccine asked beside a medicine
    question ('Grippe? Welches Medikament gegen Kopfschmerzen?') keeps its verdict."""
    if med.re.pattern != MEDICINE_QUESTION:
        return False
    a = max(t.rfind(c, 0, med.start()) for c in ".;!?") + 1
    ends = [i for i in (t.find(c, med.start()) for c in ".;!?") if i >= 0]
    b = min(ends) if ends else len(t)
    named = lambda s: any(re.search(r"(?<![\w-])" + re.escape(w) + GERMAN_SUFFIX + r"(?![\w])", s)
                          for ws in VACCINE_WORDS.values() for w in ws)
    against = re.search(r"\b(?:gegen|contre|for|against)\b(.*)", t[a:b])
    return bool(against and named(against.group(1)) and not named(_mask(t, [(a, b)])))


def _pointer(name: str) -> dict:
    kind, cites = OOS_POINTER.get(name, ("doctor", []))
    return {"kind": kind, "citations": [c.to_json() for c in cites]}


# a word that only asks about vaccination in general ("Welche Impfungen braucht sie?"): all eight are answered
GENERAL_VACCINE = r"impf\w*|vaccin\w*|vaccine\w*|immuni[sz]\w*|spritze\w*|piq[uû]re\w*|rappel\w*|booster\w*|\bshots?\b|\bjabs?\b|auffrisch\w*"

NEG = (r"(?:kein\w*|kei|ohne|nicht|no|not|without|sans|pas(?:\s+(?:de\b|d['’]))?|aucun\w*|ni|never|nie|jamais|"
       r"(?:did|do|does|has|have|had|is|are|was|were|would|should)n['’]t|won['’]t)")
POS_AFTER = (r"\W{0,2}(?:negativ\w*|négati\w*|negative)|\s+(?:habe|hat|hatte|hab)\s+(?:ich|sie|er|der patient|die patientin)\s+"
             r"(?:nicht|kein\w*|nie)\b|\s*,?\s+(?:je\s+n'en\s+ai|elle\s+n'en\s+a|il\s+n'en\s+a)\s+pas\b|\s+(?:I|she|he)\s+(?:don'?t|doesn'?t)\s+have\b")
IMMUNE_STATUS = (r"\b(?:immunocompromised|immunodeficiency|immunodéficien\w*|immunodéprim\w*|immunosupprim\w*|"
                 r"immungeschwächt\w*|immunschwäche|immundefizien\w*)\b")
PERTUSSIS_DOSE = r"(?:boostrix(?:[- ]polio)?|dtpa(?:-ipv)?|tdap(?:-ipv)?|adacel(?:-polio)?|repevax|covaxis)"
# a pertussis dose named by product or in plain words, for 'given in this pregnancy'
PERTUSSIS_ANY = (r"(?:" + PERTUSSIS_DOSE[3:-1] + r"|(?:vaccin|rappel|dose)\w*\s+(?:contre\s+la\s+|de\s+|anti-?)?coqueluche|"
                 r"keuchhusten\w*(?:impf\w*|booster|auffrisch\w*|spritze)|keuchhusten\b(?=(?:[^.;!?]|(?<=\d)\.(?=\d)){0,60}\b(?:geimpft|verabreicht|erhalten|bekommen)\b)|"
                 r"vaccin\w*\s+(?:contre\s+la\s+)?coqueluche|(?:pertussis|whooping\s+cough)\s+(?:vaccin\w*|jab|shot|booster|dose))")
# immunosuppressants named by their active substance. D01 p24 (3.1 d, herpes zoster) puts JAK inhibitors among the
# severely immunosuppressed and "Personen unter Biologika, Azathioprin, niedrig dosiertem Methotrexat" in the lower
# group; the footnote on D01 p30 (to 3.1 k, Covid-19) names "B-Zell-depletierende Therapien" (anti-CD20) and a
# "Kombinationstherapie verschiedener immunsupprimierender Medikamente" among the treatments causing severe
# immunosuppression.
# active substances and their Swiss brand names ('nimmt Humira'): a brand is read as its substance, never recommended
JAK_INHIBITORS = r"tofacitinib\w*|baricitinib\w*|upadacitinib\w*|filgotinib\w*|ruxolitinib\w*|xeljanz|olumiant|rinvoq|jyseleca|jakavi"
B_CELL_DEPLETING = r"rituximab\w*|ocrelizumab\w*|ofatumumab\w*|obinutuzumab\w*|mabthera|rixathon|truxima|ocrevus|kesimpta|gazyvaro"
IMMUNOSUPPRESSANT_DRUGS = (r"adalimumab\w*|infliximab\w*|etanercept\w*|étanercept\w*|certolizumab\w*|golimumab\w*|"
                           r"tocilizumab\w*|sarilumab\w*|abatacept\w*|ustekinumab\w*|secukinumab\w*|vedolizumab\w*|"
                           r"mycoph[eé]nol\w*|ciclosporin\w*|cyclosporin\w*|tacrolimus|sirolimus|everolimus|"
                           r"évérolimus|cyclophosphamid\w*|leflunomid\w*|léflunomide|fingolimod\w*|"
                           r"humira|hyrimoz|amgevita|imraldi|idacio|yuflyma|hulio|remicade|inflectra|remsima|enbrel|benepali|"
                           r"erelzi|cimzia|simponi|actemra|roactemra|kevzara|orencia|stelara|cosentyx|entyvio|cellcept|"
                           r"myfortic|sandimmun\w*|prograf|advagraf|envarsus|rapamune|certican|endoxan|arava|gilenya|"
                           + JAK_INHIBITORS + "|" + B_CELL_DEPLETING)
# definite codes: the words name one code of /api/meta
CONDITION_WORDS = [
    ("autoimmune_immunosuppressed", r"rheumato\w*|polyarthrite\w*|arthrite rhumato\w*|morbus crohn|crohn\w*|colitis|lupus|psoria\w*"),
    ("immunosuppressive_therapy", r"methotrex\w*|méthotrex\w*|\bmtx\b|\bbiologi(?:ka|kum|cs?)\b|biothérap\w*|immunosuppress\w*|immunsuppress\w*|kortison\w*|cortison\w*|prednis\w*|azathioprin\w*|" + IMMUNOSUPPRESSANT_DRUGS),
    ("cancer_treatment", r"chemo\w*|chimio\w*"),
    ("hematologic_cancer", r"leuk\w*|leucém\w*|lymphom\w*|lymphome\w*|myelom\w*|myélome\w*"),
    ("transplant", r"\w*transplant\w*|greff\w*|spenderniere|spenderorgan\w*|(?:reçu|received|got|bekommen|erhalten|übercho)\s+(?:\w+\s+){0,2}?"
     r"(?:rein|kidney|niere|foie|liver|leber|cœur|coeur|poumons?|lungs?|lunge)\b(?!\s*(?:stones?|steine?|calculs?|infection|disease|failure|problem\w*))"),
    ("hiv", r"\bhiv\b|\bvih\b"),
    ("dialysis", r"dialys\w*|blutwäsche\w*|bluetwäsch\w*|bluetwösch\w*|blood\s+filter\w*|kidney machine|rein artificiel"),
    ("asplenia", r"(?:keine|ohne)\s+milz\b(?:\s+mehr)?|no\s+(?:longer\s+(?:a|any)\s+)?spleen\b(?!\s+(?:problems?|issues?|troubles?|diseases?|disorders?|complaints?))|spleen\s+(?:was\s+)?removed|removed\s+(?:her|his|the)\s+spleen|milz\s+(?:wurde\s+)?(?:entfernt|operativ entfernt)|(?:pas|plus|sans)\s+de\s+rate\b|asplen\w*|splenectom\w*|splenektom\w*|splénectom\w*|milz\w*|without (?:a )?spleen|sans rate|\brate\b.{0,15}(?:enlev|retir)\w*|(?:enlev|retir|ôt)\w*\s+(?:la\s+)?rate\b|"
     r"spleen\s+(?:was\s+|got\s+|had\s+been\s+)?(?:taken\s+out|cut\s+out|out)\b|(?:took|take|taken)\s+out\s+(?:my|her|his|the)\s+spleen"),
    ("ischemic_heart_symptomatic", r"(?:symptomatisch\w*|symptomatic|symptomatique|sympt\.)\s*(?:\w+\s+)?(?:khk|koronar\w*|ischäm\w*|ischem\w*|ischém\w*|coronar\w*|cardiopathie)\w*|"
     r"(?:khk|koronare herzkrankheit|cardiopathie ischémique|ischemic heart disease|coronary (?:artery|heart) disease)\s+(?:\w+\s+)?(?:symptomatisch\w*|symptomatic|symptomatique)|"
     r"angina pectoris|angine de poitrine|stable angina"),
    ("chronic_heart_disease", r"herzkrank\w*|heart disease|cardiopath\w*|maladie cardiaque|koronar\w*|coronar\w*|\bkhk\b"),
    ("mi_last_12_months", r"(?:herzinfarkt|heart attack|myocardial infarction|infarctus|crise cardiaque|herzattacke)\D{0,30}(?:letzten 12|last (?:12 months|year)|dernière année|12 derniers mois|this year|dieses jahr)"),
    ("post_mi", r"herzinfarkt\w*|heart attack|myocardial infarction|infarctus|crise cardiaque|herzattacke"),
    ("resistant_hypertension", r"(?:therapieresistent\w*|resistant|résistante)\D{0,15}hypert\w*|hypert\w*\D{0,25}(?:endorgan\w*|organ damage|atteinte d.organe)"),
    ("liver_cirrhosis", r"\w*zirrhose|cirrho\w*"),
    ("chronic_liver_disease", r"leberkrank\w*|liver disease|hépatopath\w*|maladie du foie"),
    ("neurological_disease", r"parkinson\w*|multiple sklerose|sclérose en plaques|multiple sclerosis"),
    ("stroke", r"schlaganfall\w*|stroke|\bavc\b|hirnschlag\w*|attaque\s+cérébrale|accident\s+vasculaire\s+cérébral"),
    ("neuromuscular_breathing", r"myasthen\w*|muskeldystroph\w*|myotone?\w*|neuromusk\w*|neuromusc\w*"),
    ("obesity_40", r"bmi\s*(?:of\s*)?(?:4\d|5\d)|imc\s*(?:4\d|5\d)"),
    ("frailty", r"gebrechlich\w*|frail\w*|fragile"),
    ("complement_deficiency", r"komplement(?:defekt|mangel|defizienz)\w*|complement (?:component )?defic\w*|déficit en complément|eculizumab"),
    ("trisomy21", r"trisom\w*|down.?syndrom\w*"),
    ("celiac", r"zöliak\w*|zoeliak\w*|coeliac\w*|celiac\w*|cœliaque\w*|coeliaque\w*|\bsprue\b"),
    ("cochlear_implant", r"cochlea\w*|cochlé\w*|cochlear\w*|kochlea\w*"),
    ("nephrotic_syndrome", r"nephrotisch\w*|néphrotique\w*|nephrotic\w*"),
    ("primary_immunodeficiency", r"\bcvid\b|angeboren\w*\s+immundefekt\w*|primär\w*\s+immundefekt\w*|primary immun\w*\s+defic\w*|"
     r"déficit immunitaire (?:congénital|primaire)\w*|inborn immun\w*"),
    ("chronic_lung_disease", r"lungenfibrose\w*|fibrose pulmonaire|pulmonary fibrosis|lung fibrosis|interstitiel\w* lung|"
     r"interstitielle lungen\w*|pneumopathie interstitielle"),
    ("obesity_35", r"bmi\s*(?:of\s*|von\s*|de\s*)?3[5-9]\b|imc\s*(?:de\s*)?3[5-9]\b"),
]
ORGAN = (r"(?:mit|avec|with)\s+(?:(?!und\b|and\b|et\b|diab\w*\b|type\b|typ\b)\w+\s+){0,4}?(?:auswirkung\w*|atteinte\w*|effect\w*|schäd\w*|schaden|organ\w*|"
         r"nieren?\w*|herz\w*|lunge\w*|kidney\w*|heart|lungs?|reins?|cœur|coeur|poumons?)|nephropath\w*|organschad\w*|"
         r"endorgan\w*|"
         r"(?:nieren?\w*|herz\w*|lunge\w*|kidney\w*|renal\w*|rénal\w*|heart|lungs?|reins?|cœur|coeur|poumons?)\W+(?:\w+\W+){0,3}?"
         r"(?:beeinträchtig\w*|betroffen|geschädigt|affect\w*|impair\w*|damag\w*|atteint\w*|touché\w*|altéré\w*|abîmé\w*|endommagé\w*|kaputt\w*)|"
         r"(?:beeinträchtig\w*|affect\w*|impair\w*|damag\w*|atteint\w*|touché\w*|altér\w*|abîm\w*|endommag\w*|schädig\w*|harm\w*)\s+(?:\w+\s+){0,3}?"
         r"(?:nieren?\w*|herz\w*|lunge\w*|kidney\w*|renal\w*|rénal\w*|heart|lungs?|reins?|cœur|coeur|poumons?)")
# graded conditions: (item, word, codes certain from the word, [(code, words that state the grade)], codes left open)
GRADED = [
    ("diabetes", r"diab[eèé]t\w*|\bdm\s*[12]\b|zuckerkrank\w*|\b(?:blut)?zucker\b|langzeit-?zucker\w*|langziit-?zucker\w*|\bhba1c\b", [],
     [("diabetes_organ", ORGAN), ("diabetes_uncontrolled", r"hba1c\s*(?:von\s*|de\s*|of\s*)?(?:≥|>=|>|über|plus de|above)?\s*(?:[89]|1\d)|(?:langzeit|langziit)-?zucker\w*\D{0,20}(?:[89]|1\d)(?:[.,]\d)?\s*(?:%|prozent|percent)|schle?ä?cht\s+(?:ein|ii)?gestellt|schlächt\s+iigstellt|nicht\s+(?:gut\s+|ausreichend\s+|optimal\s+|richtig\s+)?eingestellt|unzureichend\s+eingestellt|unkontrolliert\w*|pas\s+(?:bien\s+)?équilibré\w*|insuffisamment\s+(?:équilibré|contrôlé)\w*|not\s+(?:well\s+)?controlled|uncontrolled|entgleist\w*|mal\s+équilibré\w*|mal\s+contrôlé\w*|déséquilibré\w*|poorly\s+controlled|badly\s+controlled|spätkomplikation\w*|complications? tardives?|late complications?")],
     ["diabetes_organ", "diabetes_uncontrolled"]),
    ("asthma", r"asthma\w*|asthme\w*", ["asthma"],
     [("severe_asthma", r"oral\w*\s+(?:\w+\s+)?(?:kortison\w*|cortison\w*|cortico\w*|steroid\w*|stéroïd\w*)|"
                        r"(?:cortico\w*|steroid\w*|stéroïd\w*)\s+oraux|predniso[nl]\w*")],
     ["severe_asthma"]),
    ("copd", r"\bcopd\b|\bbpco\b|chronisch obstruktiv\w*", ["copd"],
     [("copd_severe", r"gold\s*(?:iii|iv|3|4)\b|\b(?:schwer\w*|severe)\s+(?:copd|bpco)\b|\b(?:copd|bpco)\s+(?:schwer\w*|sévère|severe)\b"), ("copd", r"gold\s*(?:ii|2)\b")], ["copd_severe"]),
    ("heart_failure", r"herzinsuff\w*|heart failure|insuffisance cardiaque", ["chronic_heart_disease"],
     [("heart_failure_severe", r"nyha\s*(?:iii|iv|3|4)\b"), ("heart_failure", r"nyha\s*(?:ii|2)\b")],
     ["heart_failure", "heart_failure_severe"]),
    ("ckd", r"niereninsuff\w*|insuffisance rénale|kidney (?:failure|disease)|chronic kidney|\bckd\b|nierenkrank\w*|"
            r"\b(?:e?gfr|dfg)\b[^.;!?\d]{0,25}?(?<!\d)[1-5]?\d\b(?![.,]\d|\s*%)", [],
     [("ckd_stage4", r"(?:gfr|dfg)\s*(?:<|unter|below|under|moins\s+de|inférieur\w*\s+à)\s*30\b|(?:e?gfr|dfg)\b[^.;!?\d]{0,25}?(?<!\d)[12]?\d\b(?![.,]\d|\s*%)|stadi?u?m\s*(?:4|5|iv|v|vier|fünf)\b|"
                     r"stade\s*(?:4|5|iv|v|quatre|cinq)\b|stage\s*(?:4|5|iv|v|four|five)\b"),
      ("ckd", r"(?:e?gfr|dfg)\b[^.;!?\d]{0,25}?(?<!\d)[345]\d\b(?![.,]\d)|stadi?u?m\s*(?:3|iii|drei)\b|stade\s*(?:3|iii|trois)\b|stage\s*(?:3|iii|three)\b")],
     ["ckd", "ckd_stage4"]),
    ("cancer", r"\w*krebs\w*|cancer\w*|tumou?r\w*|tumeur\w*|karzinom\w*|carcinom\w*", [],
     [("cancer_treatment", r"chemo\w*|chimio\w*|radioth\w*|strahlenth\w*|unter\s+(?:\w+\s+)?behandlung|in behandlung|sous traitement|under treatment|in treatment|immunth\w*")],
     ["cancer_treatment"]),
]
# German compounds: "Gürtelroseimpfung", "Zeckenschutz", "Lungenentzündungsimpfung" read as the vaccine they start with
# words that name an illness at least as often as the vaccine: a vaccine asked only next to a vaccination word
ILLNESS_NAMES = {"pneumonia", "pneumonie", "lungenentzündung", "lungenentzuendung"}
RELATIVE = (r"(?:\b(?:dad|daddy|mom|mum|mommy|papa)\b|\b(?:my|her|his|their|our|mein\w*|ihr\w*|sein\w*|unser\w*|mi|mis|mini|min|minä|mon|ma|mes|son|sa|ses|notre|leur)\s+"
            r"(?:sister|brother|mother|father|husband|wife|son|daughter|partner|child|kids?|grand\w+|parents?|"
            r"schwester|bruder|mutter|vater|mann|frau|sohn|tochter|kind\w*|enkel\w*|gross\w+|eltern|partner\w*|mueter|muetter|vatter|ätti|schwöschter|brüeder|frou|fründin|maa|"
            r"sœur|soeur|frère|frere|mère|mere|père|pere|mari|femme|fils|fille|enfant\w*|petit\w*|grand\w+|conjoint\w*|parents?|"
            r"tante|oncle|cousine?|neveu|nièce|niece|belle-mère|beau-père|belle-sœur|beau-frère|"
            r"aunt|uncle|cousin|nephew|mother-in-law|father-in-law|sister-in-law|brother-in-law|"
            r"onkel|cousine|neffe|nichte|schwager|schwägerin|schwieger\w+|bueb|büebli|meitli|chind|gotte|götti)\b|"
            r"\b(?:tochter|sohn|daughter|son|fille|fils|enfant|kind|child)\s*[,:(]\s*(?=(?:geb\.?|geboren|born|née?|né)(?![\w])|$))")
# a child of the patient's named without a possessive ('Her baby was born on ...', 'le bébé est né le ...')
CHILD = r"\b(?:baby|babys|bébé|säugling|newborn|neugeborene?s?|kleine?|the child|das kind|l'enfant|le petit|la petite)\b"
# a dated mention that is no dose of the patient's: refused, planned, postponed, 'since', a lab test, an illness
NOT_A_DOSE = (r"\b(?:refus\w*|declin\w*|abgelehnt|verweigert|lehnte|cancel\w*|annul\w*|abgesagt|storniert|verpasst|missed|"
              r"geplant\w*|planned|scheduled|booked|gebucht|prévu\w*|termin\w*|rendez-vous|appointment|putting off|put off|"
              r"postpon\w*|verschoben|reporté\w*|since|seit|depuis|sérolog\w*|serolog\w*|titer|titre|antikörper\w*|"
              r"anticorps|antibod\w*|caught|attrapé\w*|eingefangen|erkrankt|malade|sick|infect\w*|infiz\w*)\b|" + RELATIVE)


def _not_a_dose(t: str, mm: re.Match) -> bool:
    """The sentence part around a dated 'last' mention says it is no dose of the patient's ('die letzte FSME-Impfung am
    12.09.2025 habe ich abgelehnt', 'last shingles shot since ...', 'dernière sérologie tétanos', a sister's dose)."""
    a = max(t.rfind(c, 0, mm.start()) for c in ".;?!") + 1
    ends = [i for i in (t.find(c, mm.end()) for c in ";?!") if i >= 0] + [m.start() for m in re.finditer(r"\.(?!\d)", t[mm.end():])][:1]
    ends = [e if e >= mm.end() else mm.end() + e for e in ends]
    sent = t[a:min(ends) if ends else len(t)]
    part = next((p for p in re.split(r"\b(?:aber|mais|but|however|jedoch|cependant)\b", sent) if mm.group(0)[:12] in p), sent)
    # a list of dated entries ('16 Oct 2025 pneumococcal vaccine given, 18 Nov 2026 RSV appointment cancelled'): each
    # entry is judged on its own words
    entries = re.split(r",\s*(?=(?:\d{1,2}\s*[./]\s*\d|\d{1,2}\.?\s+[a-zà-ÿ]{3}|\d{4}-\d))", part)
    if len(entries) > 1:
        part = next((e for e in entries if mm.group(0)[:12] in e), part)
    return _dose_mention_excluded(part, mm.group())


def _dose_mention_excluded(part: str, words: str) -> bool:
    mention = re.search(re.escape(words), part)
    cue = _ADMINISTERED.search(part)
    anchors = [m for m in (mention, cue) if m]
    return bool(re.search(NOT_A_DOSE, part)) or _fact_negated(part, *anchors)


FIRST_PERSON = r"\b(?:ich|i|i'm|je|moi|me|mich|mir|myself|selbst)\b|\bj'"
PATIENT_NOUN = r"\b(?:kund\w*|patient\w*|client\w*|customer|bewohner\w*|résident\w*|resident)\b"


def _relative_sentences(t: str) -> str:
    """When the speaker asks for themself ('Kann ich mich ... impfen lassen?'), a sentence about a relative that has no
    first person ('Meine Mutter, 81, lebt im Pflegeheim.') and the pronoun sentences that follow it ('Mon fils habite à
    Tramelan. Il a 12 ans et de l'asthme.') are blanked, so their age, home and illnesses are not read as the patient's."""
    sents = list(re.finditer(r"(?:[^.;!?]|(?<=\d)\.(?=\d))+[.;!?]?", t))
    if not any(re.search(FIRST_PERSON + "|" + PATIENT_NOUN, x.group()) and not re.search(RELATIVE, x.group()) for x in sents):
        return t
    out, prev = t, False
    for x in sents:
        g = x.group()
        pron = re.match(r"\s*(?:il|elle|ils|elles|er|sie|he|she|they)\b", g)
        # 'Elle a reçu un rein de son frère.': the patient is the subject and the relative only the donor
        if not re.search(FIRST_PERSON + "|" + PATIENT_NOUN, g) and (
                (re.search(RELATIVE, g) and not (pron and not prev)) or (prev and pron)):
            out, prev = out[:x.start()] + " " * len(g) + out[x.end():], True
        else:
            prev = False
    return out


# Full dates and ordinal dose/week abbreviations stay inside the sentence.
_FACT_SENTENCE = re.compile(
    r"(?:[^.;!?]|(?<=\d)\.(?=\d|\s*(?:dosis|dose|impfung|spritze|teilimpfung|ssw|"
    r"schwangerschaftswoche|woche|wuche|semaine|week|lebensjahr|monat)\b))+[.;!?]?"
)
_RELATIVE_ENTRY = re.compile(
    r"\b(?:tochter|sohn|daughter|son|fille|fils|enfant|kind|child)\s*[,:(]\s*"
    r"(?:geb\.?|geboren|born|née?|né)(?![\w])(?:[^.;!?»\"“”]|(?<=\d)\.(?=\d))*"
)
_SPOUSE = re.compile(r"\b(?:my|her|his|mein\w*|ihr\w*|sein\w*|mon|ma|son|sa)\s+"
                     r"(?:mann|frau|ehemann|ehefrau|partner\w*|wife|husband|femme|mari|conjoint\w*)\b")
_SUBJECT_RESET = re.compile(
    r"\b(?:ich|i|je|moi|er|sie|he|she|il|elle)\s+(?:selbst\s+|même\s+)?"
    r"(?:bin|bi|habe|hatte|möchte|will|brauche|am|have|had|want|need|suis|voudrais|souhaite|a|hat)\b"
    r"|\b(?:er|sie|he|she|il|elle)\s+selbst\b|\bmoi\b|\bj'|\bi'm\b"
)


def _other_people(t: str) -> list[tuple[int, int]]:
    """Relative clauses when a separate subject is established as the patient."""
    own = re.search(r"\b(?:ich|i|je|moi)\s+(?:bin|bi|am|suis|möchte|will|want|voudrais|souhaite)\b|"
                    r"\b(?:kann ich mich|can i get|pour moi)\b|\bi'm\b|\bj'ai\s+\d", t)
    named = re.search(PATIENT_NOUN + r"|(?<!\w)(?:herr|mann|frau|man|woman|homme|femme)\s*[,]?\s*\d{1,3}\b", t)
    direct = own or (named and not any(m.start() <= named.start() < m.end() for m in re.finditer(RELATIVE, t)))
    if not direct:
        return []
    out = []
    for sentence in _FACT_SENTENCE.finditer(t):
        for relative in re.finditer(RELATIVE, sentence.group()):
            a = sentence.start() + relative.start()
            # Entry lists have a separate splitter that keeps their birth and dose dates together.
            if re.match(r"\s*[,:(]\s*(?:geb\.?|geboren|born|née?|né)\b", t[sentence.start() + relative.end():]) \
                    or re.search(r"\b(?:tochter|sohn|daughter|son|fille|fils|enfant|kind|child)\s*[,:(]\s*$", relative.group()):
                continue
            # A possessive mention after a patient-led verb may be an object or donor.
            lead = t[sentence.start():a].rsplit(",", 1)[-1]
            if re.search(r"\b(?:de|from|von|durch|für|for|pour|chez|mit|with|avec)\s*$", lead):
                continue
            reset = _SUBJECT_RESET.search(t, sentence.start() + relative.end(), sentence.end())
            b = reset.start() if reset else sentence.end()
            if reset is None and a > sentence.start() and not own and not _SPOUSE.match(t, a):
                comma = t.find(",", a, b)
                if comma != -1:
                    b = comma
            out.append((a, b))
    return out


def _mask(t: str, spans: list[tuple[int, int]]) -> str:
    for a, b in spans:
        t = t[:a] + " " * (b - a) + t[b:]
    return t


def _vaccine_beside(t: str, mm: re.Match) -> bool:
    """'Pneumonie-Impfung', 'pneumonia vaccine', 'vaccin contre la pneumonie': the illness word names the vaccine."""
    return bool(re.match(r"(?:\s+cough)?[\s-]{0,2}(?:\w*impf|vakzin|vacc|shot|jab|booster|spritze)", t[mm.end():mm.end() + 22])
                or re.search(r"(?:\bgegen|\bagainst|\bcontre(?:\s+la)?|\bvaccin\w*|\bimpfung)\s+(?:die\s+|the\s+|une?\s+|la\s+)?$",
                             t[max(0, mm.start() - 22):mm.start()]))


GERMAN_SUFFIX = r"(?:s?(?:impf|schutz|spritze|sprütz|auffrisch|vakzin|booster)\w*)?"
INJURY = re.compile(r"\b(?:wounds?|wounded|cuts?|bites?|bitten|lacerations?|injur(?:y|ies|ed)|verletz\w*|\w*wunden?|"
                    r"schnittverletz\w*|geschnitten|(?:hunde|katzen|tier)?biss(?:e|es)?|gebissen|plaies?|blessures?|"
                    r"blessée?s?|coupures?|morsures?|mordue?s?)\b")
DIRTY = re.compile(r"\b(?:dirty|verschmutzt\w*|schmutzig\w*|souill\w*|sales?|rusty|rostig\w*|rouill\w*|soil|erde|"
                   r"terre|deep|tiefe?[nrs]?|profonde?s?|(?:\w*)biss(?:e|es|wunden?)?|gebissen|bites?|bitten|morsures?|"
                   r"mordue?s?)\b")
CLEAN = re.compile(r"\b(?:sauber\w*|oberflächlich\w*|geringfügig\w*|bagatell\w*|kleine?[nrs]?\s+(?:schnitt|wunde|riss)\w*|"
                   r"kratzer\w*|clean|minor|superficial|small cut|propres?|superficielle?s?|petite?s?\s+(?:coupure|plaie)s?|"
                   r"égratignures?)\b")
HEALTHY = (r"(?<!wieder )(?<!again )\b(?:healthy|gsund\w*|gesund(?:e[rsnm]?)?|en bonne santé|bonne santé|no (?:chronic )?(?:diseases?|conditions?|illness\w*)|"
           r"(?:keine|ohne) (?:chronischen? |anderen? |weiteren? |bekannten? )?(?:vorerkrankung|krankheit|erkrankung)\w*|"
           r"(?:aucune|pas de|sans) (?:autre )?maladie(?:s)?(?: chroniques?)?|"
           r"sans antécédents?(?: (?:médicaux|particuliers|notables|pathologiques))?(?!\s+(?:de\s+|d')?vacc)|"
           r"no (?:relevant |significant )?(?:past )?medical history|no pre-?existing conditions?)\b")
MALE = r"\b(?:mann|herr|vater|sohn|bruder|grossvater|grossvater|opa|ehemann|homme|monsieur|père|fils|frère|grand-père|mari|(?<!kann )(?<!darf )(?<!muss )(?<!soll )(?<!sollte )(?<!wann )(?<!wie )(?<!wo )(?<!ob )(?<!was )(?<!wenn )(?<!dass )man(?!\s+(?:sich|das|die|den|dem|es|noch|auch|nicht|im|bei|ab|eine?[nmrs]?|mit|nach|vor|hier|jetzt|heute|schon|gegen|bereits)\b)|male|father|son|brother|grandfather|husband|gentleman)\b"
FEMALE = (r"\b(?:frau|patientin|mutter|tochter|schwester|grossmutter|oma|ehefrau|femme|madame|patiente|mère|fille|sœur|"
          r"soeur|grand-mère|woman|female|mother|daughter|sister|grandmother|wife|lady|schwanger\w*|enceinte|pregnan\w*)\b")
# pronouns: German "er/ihn/ihm", French "il" (not the impersonal "il y a", "il faut", "il est possible"), English
# "he/him/his"; "sie" is also the polite "you" and "her" is also German "her" ("10 Jahre her"), so neither counts
MALE_PRONOUN = (r"\b(?:er|ihn|ihm|he|him|his)\b|(?<!s')(?<!-)\bil\b(?!\s+(?:y\b|faut\b|(?:me|te|lui|nous|vous|leur)\s+faut\b|s'agit|semble\b|reste\b|existe\b|convient\b|"
                r"vaut\b|est\s+(?:possible|recommandé|conseillé|nécessaire|important|utile|indiqué|prévu|trop|temps|vrai)))")
FEMALE_PRONOUN = r"(?<![-\w])elle\b|\b(?:she|kundin\w*|cliente|née|âgée|werdende(?!\s+(?:vater|vatter|papi|papa)))\b"
LANG_HINTS = {"de": r"\b(und|jahre|jährig|möchte|will|heute|impfung|darf|ich|bezahlt|zusammen|patientin|am|ist|nicht|der|"
                    r"die|das|sie|hat|braucht|soll|kann|eine?|möglich|bekommen|geimpft|wohne|bin|mir|mein\w*|mit|für|im|zu|wurde|"
                    r"chan|isch|hüt|gäge|bi|mis|mini|het|händ|lah|nöd|nüt|scho|öppis|dehei|impfe|zerscht|wott|möcht|bruch|"
                    r"chani|mer|em|de|d|iigstellt|"
                    # pharmacist shorthand has no function words: 'Frau, 67, ZH, Grippe + Gürtelrose, bezahlt?'
                    r"frau|mann|herr|gürtelrose|keuchhusten|starrkrampf|zecken\w*|ssw|schwanger\w*|hier|krankenkasse|kasse|"
                    r"auffrischung|lungenentzündung|abklären|rezept)\b",
              "fr": r"\b(ans|et|veut|aujourd'hui|vaccin|peut|je|remboursé|ensemble|patiente|enceinte|une|est|rappel|dernière|dernier|"
                    r"puis|suis|j'ai|mon|ma|mes|le|la|les|des|du|avec|pour|possible|"
                    r"femme|homme|mme|zona|coqueluche|semaines|ici|tiques|ordonnance|pneumocoques|enceinte)\b",
              "en": r"\b(years|old|and|wants|today|vaccine|can|covered|together|patient|is|the|my|i|am|have|had|got|"
                    r"shot|series|record|booster|due|this|she|he|her|his|with|for|of|no|"
                    r"woman|man|mrs|mr|ms|weeks|pregnant|whooping|cough|shingles|flu|here|pays|insurance|tick|"
                    r"prescription|pneumococcal|tetanus)\b"}  # not 'am': German 'am <date>'
MONTHS = {"jan": 1, "feb": 2, "fév": 2, "fev": 2, "mar": 3, "mär": 3, "apr": 4, "avr": 4, "may": 5, "mai": 5, "jun": 6,
          "jui": 7, "jul": 7, "aug": 8, "aoû": 8, "aou": 8, "sep": 9, "oct": 10, "okt": 10, "nov": 11, "dec": 12, "dez": 12, "déc": 12}
MONTH_RX = (r"(?:january|januar|janvier|jan\.?|february|februar|février|feb\.?|fév\.?|march|märz|mars|april|avril|"
            r"may|mai|june|juni|juin|july|juli|juillet|august|août|september|septembre|sept?\.?|october|oktober|octobre|"
            r"okt\.?|oct\.?|november|novembre|nov\.?|december|dezember|décembre|dez\.?|déc\.?|dec\.?|"
            r"mar\.?|apr\.?|jun\.?|jul\.?|aug\.?|avr\.?|juil\.?)(?![a-zà-ÿ])")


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


def _exact_day(t: str, mm: re.Match) -> date | None:
    """'letzte FSME-Dosis am 12. April 2016', 'last shot on May 4, 2023': the day written before the month or year the
    dose pattern matched."""
    try:
        mon, y = mm.group(2), mm.group(3)
        if mon and y and _month(mon):
            b = re.search(r"(\d{1,2})\.?\s*(?:er\s+)?$", t[max(0, mm.start(2) - 8):mm.start(2)])
            if b:
                return date(int(y), _month(mon), int(b.group(1)))
        yr = mm.group(4)
        if yr:
            b = re.search(r"(" + MONTH_RX + r")\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*$", t[max(0, mm.start(4) - 22):mm.start(4)])
            if b and _month(b.group(1)):
                return date(int(yr), _month(b.group(1)), int(b.group(2)))
    except (ValueError, IndexError):
        return None
    return None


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


TYPE1_DIABETES = (r"diab\w*(?:\s+mellitus)?(?:\s+de)?[\s-]+(?:typ|type)[\s-]*(?:1|i)\b|\b(?:typ|type)[\s-]*1[\s-]*diab|"
                  r"\bdm\s*1\b|\bt1d\b")
TYPE2_DIABETES = (r"diab\w*(?:\s+mellitus)?(?:\s+de)?[\s-]+(?:typ|type)[\s-]*(?:2|ii)\b|\b(?:typ|type)[\s-]*2[\s-]*diab|"
                  r"\bdm\s*2\b|\bt2d\b|altersdiabetes")
# 'vielleicht COPD', 'peut-être une BPCO', 'maybe asthma': a condition the speaker is not sure of stays open
HEDGE = (r"\b(?:vielleicht|eventuell|evtl\.?|möglicherweise|wahrscheinlich|vermutlich|fraglich\w*|verdacht\s+auf|"
         r"peut[- ]être|possiblement|probablement|soupçon\s+de|suspicion\s+de|maybe|possibly|perhaps|probably|"
         r"suspected|might\s+have|may\s+have)\b")


def _hedged(t: str, start: int) -> bool:
    """A hedge earlier in the same clause, at most four words before the condition."""
    before = re.split(r"[,;.!?]", t[max(0, start - 50):start])[-1]
    return bool(re.search(HEDGE + r"(?:\s+\S+){0,4}\s*$", before))


def _negated(t: str, start: int, end: int) -> bool:
    """'kein Diabetes', 'pas de diabète', 'no asthma', 'HIV-negativ', 'VIH négatif'."""
    before = t[max(0, start - 40):start]
    if re.search(r"\b" + NEG + r"(?:\s+|(?<='))(?:\w+\s+){0,2}$", before):
        return True
    return bool(re.match(POS_AFTER, t[end:end + 40]))


_FACT_SEPARATOR = re.compile(r"(?<!\d),|,(?!\d)|\b(?:aber|sondern|mais|but|however|jedoch|cependant)\b")
_UNCONFIRMED_EVENT = re.compile(
    r"\b(?:geplant\w*|planned|scheduled|prévu\w*|will|soll\w*|möchte|veux|voudrais|"
    r"to be|va|vais|if|whether|ob|si|possibly|maybe|vielleicht|peut-être|"
    r"refus\w*|declin\w*|abgelehnt|verweigert|cancel\w*|annul\w*|abgesagt)\b")
_ADMINISTERED = re.compile(
    r"\b(?:bekommen|erhalten|geimpft|verabreicht|gegeben|reçu\w*|fait\w*|vaccinée?|"
    r"administ(?:ré\w*|ered)|received|had|given|gave|got)\b")
_PERTUSSIS_MENTION = re.compile(r"\b(?:" + PERTUSSIS_ANY + r"|coqueluche)\b")
_RECORDED = re.compile(
    r"\b(?:steht\b.*\bim (?:impf)?(?:heft|ausweis)|im (?:impf)?(?:heft|ausweis) steht|eingetragen|"
    r"dokumentiert|recorded|documented|(?:record|booklet) shows|(?:carnet|livret) (?:indique|mentionne)|"
    r"inscrit\w*|noté\w*)\b")
_THIS_PREGNANCY = re.compile(
    r"\b(?:(?:in|während|woche) dieser schwangerschaft|(?:pendant|de|durant|pour) cette grossesse|"
    r"(?:during |of )?this pregnancy)\b")
_OTHER_PREGNANCY = re.compile(
    r"\b(?:(?:letzte\w*|vorige\w*|frühere\w*|vorherige\w*|vorangegangene\w*)\s+schwangerschaft|"
    r"(?:previous|prior|last)\s+pregnancy|grossesse\s+(?:précédente|passée)|"
    r"(?:précédente|dernière)\s+grossesse)\b")
_OUTSIDE_PREGNANCY = re.compile(
    r"\b(?:before|prior to|earlier than|after|avant|après|vor|bevor|nach)\b\s+"
    r"(?:(?:the (?:start|end) of|le (?:début|terme) de|(?:beginn|ende))\s+)?"
    r"(?:this pregnancy|cette grossesse|dieser schwangerschaft)\b")
_GESTATION = re.compile(
    r"\b(?P<ordinal>\d{1,2})\s*(?:\.\s*(?:ssw|schwangerschaftswoche|woche|wuche)|"
    r"(?:e|ème|eme|è)\s+semaine|(?:st|nd|rd|th)\s+week)\b|"
    r"\b(?P<precise>\d{1,2})(?:\s*(?:sa|ssw|semaines?|weeks?|wochen?))?\s*\+\s*(?P<day>[0-6])\b|"
    r"\b(?P<days_week>\d{1,2})\s*(?:sa|ssw|semaines?|weeks?|wochen?)\s*(?:et|and|und|,)\s*"
    r"(?P<days>[0-6])\s*(?:jours?|days?|tage?n?)\b|"
    r"\b(?:week|woche|ssw|semaine|sa|sg)\s*(?P<week_first>\d{1,2})\b(?!\s*\+)|"
    r"\b(?P<number_first>\d{1,2})\s*(?:weeks?|wks?|wochen?|ssw|semaines?|sa)\b")
_CURRENT_TIME = r"(?:heute|aktuell|derzeit|jetzt|today|currently|now|aujourd'hui|actuellement|maintenant)"


def _fact_clauses(t: str):
    """Keep negation and event timing inside their statement, with offsets into the original text."""
    for sentence in _FACT_SENTENCE.finditer(t):
        start = sentence.start()
        for separator in _FACT_SEPARATOR.finditer(t, start, sentence.end()):
            if separator.start() > start:
                yield start, t[start:separator.start()]
            start = separator.end()
        if start < sentence.end():
            yield start, t[start:sentence.end()]


def _fact_negated(words: str, *anchors: re.Match) -> bool:
    return any(_negated(words, m.start(), m.end()) or re.match(
        r"\s+(?:(?:was|is|were|sind|ist|wurde|est|était)\s+)?\b" + NEG + r"\s*[.!?]?$", words[m.end():])
        for m in anchors)


def _gestation_value(m: re.Match) -> tuple[int, int | None]:
    week = next(m[g] for g in ("ordinal", "precise", "days_week", "week_first", "number_first") if m[g])
    day = m["day"] or m["days"]
    return int(week) - (m["ordinal"] is not None), int(day) if day is not None else None


def _pertussis_statements(t: str):
    for start, words in _fact_clauses(t):
        vaccine = _PERTUSSIS_MENTION.search(words)
        cue = _ADMINISTERED.search(words) or _RECORDED.search(words) or _UNCONFIRMED_EVENT.search(words)
        if not vaccine or not cue or words.endswith("?"):
            continue
        weeks = []
        for week in _GESTATION.finditer(words):
            before, after = words[:week.start()], words[week.end():]
            if re.search(r"\b" + _CURRENT_TIME + r"\s+(?:(?:ssw|sa|week|woche|semaine)\s+)?$", before) or re.match(
                    r"\s*(?:" + _CURRENT_TIME + r"|pregnant|enceinte|schwanger)\b", after):
                continue
            if vaccine.end() <= week.start() or re.search(r"\b(?:in|at|for|à|pour|für|nach) (?:d[ei]r?\s+|the\s+)?$", before):
                weeks.append(week)
        confirmed = not (_fact_negated(words, vaccine, cue) or _UNCONFIRMED_EVENT.search(words)
                         or _OTHER_PREGNANCY.search(words) or _OUTSIDE_PREGNANCY.search(words))
        yield start, words, weeks, confirmed


LOST_RECORD = (r"ne\s+(?:le\s+|la\s+)?trouve\s+(?:plus|pas)|\bperdu|verloren|verlore\b|\blost\b|\b[ée]gar[ée]\w*|\bmisplac\w*|verlegt|(?:have|has|got)\s+none\b|n'en\s+ai\s+(?:pas|plus|aucun)|habe\s+keine[ns]?\b(?!\s+\w)|can'?t\s+find|cannot\s+find|"
               r"could\s*n'?o?t\s+find|\bfinde[nt]?\s+(?:\w+\s+){0,3}?nicht|nicht\s+(?:mehr\s+)?(?:dabei|auffindbar)|unauffindbar|can'?t\s+be\s+found|cannot\s+be\s+found|not\s+be\s+found|introuvable|nicht\s+zu\s+finden|somewhere|irgendwo|quelque\s+part|n'a\s+pas\s+(?:son|sa|le|mon|ma)\s+(?:carnet|livret)|\bat\s+home\b|zu\s*hause|daheim|à\s+la\s+maison|chez\s+(?:moi|elle|lui|eux)|pas\s+sur\s+(?:moi|elle|lui)|not\s+with\s+(?:me|her|him|them)|nicht\s+bei\s+(?:mir|ihr|ihm)|"
               r"n'ai\s+(?:plus|pas)\s+(?:\w+\s+){0,2}?(?:carnet|livret)|vergessen|vergässe\w*|findi?\w*\s+(?:\w+\s+){0,2}?(?:nüme|nümm|nüm|nöd|nid)\b|nüme\s+find\w*|\bleft\s+(?:it|them|(?:her|his|my|the|their)\s+(?:\w+\s+)?(?:card|booklet|record|certificate))\b|liegen\s*(?:ge)?lass\w*|laissé\w*\s+(?:à|chez|sur)\b|dihei|deheim|dehei\b|oubli[ée]|\bforgot|don'?t\s+have\s+(?:\w+\s+){0,2}?(?:booklet|record)")
UNKNOWN_STATUS = (r"wei(?:ss|ß)\s+nicht,?\s+welche\s+impfung|ne\s+sais\s+pas\s+quels?\s+vaccins|"
                  r"don'?t\s+know\s+(?:which|what)\s+(?:vaccin|shots)|impfstatus\s+(?:ist\s+)?unbekannt|statut\s+vaccinal\s+inconnu|(?:vaccin\w*|vaccination|impf)\s*status\s+(?:is\s+|ist\s+)?unknown|status\s+unknown|"
                  r"unknown\s+(?:vaccin\w*\s+)?status|unbekannte[rnm]?\s+impfstatus|statut\s+(?:vaccinal\s+)?inconnu|impfstatus\s+unklar|no idea (?:what|which) (?:jabs|shots|vaccines?|vaccinations?)|"
                  r"(?:weiss|weiß) nicht,? was (?:sie|er|ich) (?:schon )?(?:für )?impfungen|aucune idée (?:des|de ses|de mes) vaccins|"
                  r"(?:don'?t|do\s+not|doesn'?t|does\s+not)\s+know\s+(?:her|his|their|the|my)\s+(?:vaccin\w*|immuni[sz]ation)\s+(?:status|history)|"
                  r"(?:vaccin\w*|immuni[sz]ation)\s+(?:history|status|record)\s+(?:is\s+|ist\s+|est\s+)?(?:unknown|unbekannt|inconnu\w*|unclear|unklar)|"
                  r"kenne\w*\s+(?:ihren|seinen|den|meinen)\s+impfstatus\s+nicht|impfstatus\s+(?:ist\s+)?nicht\s+bekannt|"
                  r"ne\s+conna[iî]\w*\s+pas\s+(?:son|leur|le|mon)\s+statut|"
                  r"ne\s+sai[st]\s+(?:pas|plus)\s+si\s+(?:elle|il|je)\s+(?:a|ai|est|suis)\s+(?:été\s+)?vaccin\w*|"
                  r"(?:wei(?:ss|ß)|weiß)\s+nicht,?\s+ob\s+(?:sie|er|ich)\s+(?:\w+\s+){0,3}?geimpft|"
                  r"(?:doesn'?t|does\s+not|don'?t|do\s+not)\s+know\s+(?:if|whether)\s+(?:she|he|they|i)\s+(?:was|were|has\s+been|have\s+been|got|had)\s+(?:\w+\s+)?vaccinated")


# words for a vaccination record; the no-record, lost-record and record-present checks all use this one list. The
# vaccination words always name the record; a generic one ('Heft', 'carnet', 'Ausweis', 'record') only in a sentence
# that speaks of vaccines or doses ('carnet d'adresses', 'Heft mit den Öffnungszeiten', 'no record of this booking')
RECORD_WORDS = r"vaccine card|(?<=my )card|(?<=her )card|(?<=his )card|vaccination certificate|certificat\w*\s+(?:électronique|de vaccination)|impfzertifikat|yellow card|impfbüechli|impfbüchlein|impfbüchli|vaccination card|impfkarte|carte de vaccination|booklet|impf?ausweis|\bausweis\b|impfpass|impfbüchlein|impfheft|impfbuch\w*|carnet|livret|impfuu?swii?s|vaccination book\w*|yellow (?:vaccination )?book\w*"
RECORD_SPECIFIC = r"impf|vaccin|booklet"  # "booklet" at a vaccination counter is the vaccination booklet


def _record_word(t: str, m: re.Match) -> bool:
    """True when the record word in m is a vaccination record: a vaccination word itself or a sentence about vaccines."""
    if re.search(RECORD_SPECIFIC, m.group(0)):
        return True
    # an own generic record ('son carnet', 'sein Heft'; not 'Ausweis', most often an identity card) with no other object
    if not re.fullmatch(r"ausweis", m.group(0)) \
            and re.search(r"\b(?:son|sa|mon|ma|votre|sein|seine[nm]?|ihr|ihre[nm]?|mein|meine[nm]?|his|her|my|your)\s+$", t[max(0, m.start() - 8):m.start()]) \
            and not re.match(r"\s*(?:d'|de\b|des\b|du\b|mit\b|with\b|of\b|for\b|für\b|pour\b|vom\b|von\b|zum\b|zur\b)", t[m.end():m.end() + 8]):
        return True
    if re.fullmatch(r"ausweis", m.group(0)) or re.match(
            r"\s+(?:d'|de\b|des\b|du\b|mit\b|with\b|of\b|for\b|für\b|pour\b|vom\b|von\b|zum\b|zur\b)(?!\s*(?:vaccin|impf|(?:son|sa|ses|mon|ma|mes|"
            r"votre|leur|his|her|my|their|seine[mrn]?|ihre[mrn]?|meine[mrn]?)\b))", t[m.end():m.end() + 20]):
        return False  # 'Ausweis mit Foto' (identity card), 'carnet de rendez-vous', 'record of the booking'
    a = max(t.rfind(c, 0, m.start()) for c in ".;?!") + 1
    ends = [i for i in (t.find(c, m.end()) for c in ".;?!") if i >= 0]
    sent = t[a:min(ends) if ends else len(t)]
    return bool(re.search(r"(?:" + GENERAL_VACCINE + r"|\bdos(?:e|es|is|en)\b|\b(?:"
                          + "|".join(re.escape(w) for ws in VACCINE_WORDS.values() for w in ws) + r")\b)", sent))


def _number_words() -> dict:
    """Number words 1 to 42 in French, English and German ('trente', 'thirty-two', 'zweiunddreissig')."""
    units = {"fr": "un deux trois quatre cinq six sept huit neuf".split(), "en": "one two three four five six seven eight nine".split(),
             "de": "ein zwei drei vier fünf sechs sieben acht neun".split()}
    teens = {"fr": "dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf".split(),
             "en": "ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(),
             "de": "zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn".split()}
    tens = {"fr": ["vingt", "trente", "quarante"], "en": ["twenty", "thirty", "forty"], "de": ["zwanzig", "dreissig", "vierzig"]}
    out = {}
    for lang in units:
        for i, w in enumerate(units[lang], 1):
            out[w] = i
        for i, w in enumerate(teens[lang], 10):
            out[w] = i
        for k, w in enumerate(tens[lang], 2):
            out[w] = 10 * k
            for i, u in enumerate(units[lang], 1):
                if 10 * k + i > 42:
                    break
                if lang == "fr":
                    out[f"{w} et un" if i == 1 else f"{w}-{u}"] = 10 * k + i
                    out[f"{w}-et-un" if i == 1 else f"{w} {u}"] = 10 * k + i
                elif lang == "en":
                    out[f"{w}-{u}"] = out[f"{w} {u}"] = 10 * k + i
                else:
                    out[f"{u}und{w}"] = 10 * k + i
    out["une"] = out["eins"] = 1
    out["dreißig"], out["vierzig"] = 30, 40
    return out


NUMBER_WORDS = _number_words()
NUMBER_WORD_RX = re.compile(r"\b(" + "|".join(re.escape(w) for w in sorted(NUMBER_WORDS, key=len, reverse=True)) + r")\b(?=\s+(?:"
                            r"(?:completed|full|vollendete\w*|abgeschlossene\w*|complètes?|révolues?)\s+)?(?:semaines?|weeks?|wochen?))")


def _ages(t: str) -> list[tuple[int, re.Match]]:
    """Every stated age of the person, skipping ages at an event ('Boostrix mit 25', 'à 25 ans') and durations
    ('vor 12 Jahren', 'il y a 12 ans', 'alle 10 Jahre', '10 Jahre her')."""
    out = []
    unit = r"(?:years?\s*old|year-old|y/?o\b|yrs?\b|years?\b|jährig\w*|jahre?n?\b(?:\s+alt\b)?|jahr\s+alt\b|j\.|j\b|ans?\b|y\b)"
    for m in re.finditer(r"\b(\d{1,3})\s*(?:-|\s)?" + unit, t):
        before, after = t[max(0, m.start() - 16):m.start()], t[m.end():m.end() + 14]
        if re.search(r"(?:\bvor|il y a|\bseit|depuis|\bfor|\balle|tous les|every|\bin|dans|\bnach|après|after|\bmit|\bà|\bat|"
                     r"\bwith|\bim alter von|\bâge de|\baged?|abstand|intervall\w*|pendant|während|letzte[nr]?|derni\w+)\s*$", before):
            # 'im Alter von 70 Jahren' is an age; so is 'enceinte à 36 ans' or 'deuxième grossesse à 34 ans' (the pregnancy
            # now), unless the words around it place that pregnancy in the past
            wide, past = t[max(0, m.start() - 40):m.start()], t[m.end():m.end() + 30]
            now_preg = (re.search(r"(?:enceinte|(?:deuxième|troisième|quatrième|\d+e|cette|nouvelle|actuelle)\s+grossesse)"
                                  r"\s+à\s*$", wide)
                        and not re.search(r"précédente|passée", wide)
                        and not re.match(r"\s*,?\s*(?:il y a|autrefois|jadis)", past))
            if not (re.search(r"(?:im alter von|âgée? de|aged?)\s*$", before) or now_preg):
                continue
        if re.match(r"\s*(?:her\b|ago\b|zurück|plus tard|später|later|lang\b|durant)", after) or re.search(r"\+\s*$", before):
            continue  # '... 10 years ago', '19 SA + 5 j' (days of a pregnancy week)
        out.append((int(m.group(1)), m))
    # without a unit: 'Mann, 55', 'Frau 67', 'ist 58', 'bin 70', "I'm 40", 'GE, 35,', '74 seit Juni'
    person = (r"(?:mann|frau|herr|patient\w*|vater|mutter|sohn|tochter|homme|femme|monsieur|madame|père|mère|fils|fille|"
              r"man|woman|male|female|father|mother|son|daughter|kind|enfant|child|lady|gentleman|client\w*|customer|kund\w*|"
              r"résident\w*|bewohner\w*|dame|senior\w*|student\w*|oma|opa|grosi)")
    stop = (r"(?!\s*(?:x\b|mal\b|fois\b|doses?\b|dosen\b|mg|kg|cm|%|ssw\b|sa\b|wochen?\b|semaines?\b|weeks?\b|monat\w*|mois\b|"
            r"months?\b|tage?n?\b|jours?\b|days?\b|minuten\b|minutes?\b|min\b|stunden?\b|heures?\b|hours?\b|uhr\b|h\b|"
            r"chf\b|fr\.|franken\b|francs?\b|cd4|/|\.\d|,\d|\+|prozent\b|percent\b|pour\s*cent\b))")
    vaccine_prefix = "|".join(re.escape(word) for words in VACCINE_WORDS.values() for word in words)
    canton_suffix = r"\s+(?=(?:" + "|".join(c.lower() for c in sorted(CODES)) + r")\b)"
    pats = [r"^\s*(?:" + vaccine_prefix + r")\s+(\d{1,3})" + canton_suffix,
            person + r"\s*,?\s*(?:aged?\s+|âgée?\s+de\s+)?(\d{1,3})\b" + stop,
            r"(?:\b(?:ist|bin|bist|is|est)|\bi\s+bi|^bi|\bi am|'m|’m)\s+(?:jetzt\s+|now\s+|bald\s+|déjà\s+)?(\d{1,3})\b" + stop,
            r"\b(\d{1,3})\s+(?:seit|depuis|since)\s+" + MONTH_RX,
            r"\b(\d{1,3})\s*(?:ans|jahre?n?|years?(?:\s*old)?)\s+(?:seit|depuis|since)\s+" + MONTH_RX,
            r"\b(?:seit|depuis|since)\s+" + MONTH_RX + r"\s+(\d{1,3})\b" + stop,
            r"(?:^|[,;])\s*(\d{1,3})\s*(?=[,;]|$)",  # a comma field of its own: 'GE, 35, healthy'
            r"(?:^|[,;])\s*(\d{2,3})\s*\.(?!\d)(?!\s*(?:ssw|sa\b|schwangerschaftswoche|woche|wuche|semaine|week|lebensjahr|monat|mois|month))",
            # 'Patient aus Menzingen, 72.', 'Giswil resident, 69.', not '34. SSW'
            r"(?:^|[,;])\s*(?:(?:frau|mann|herr|mme|mr|mrs|ms|[fmwh])\.?\s*,?\s*)?(\d{1,3})\s*,?" + canton_suffix,
            # counter shorthand: '55 ZH Grippe', 'F 32 VD'
            r"\b[a-zà-ÿ]{2,}\s+\((\d{1,3})\s*(?=[,)])",  # 'Herr Keller (67)', 'Ms Okafor (45, Basel)'
            r"\b(?:pat\.?|pt\.?|patient\w*)\s+(?:[wmfh]\.?\s+)?(?:aged?\s+|of\s+)?(\d{1,3})\b" + stop,  # 'Pat w 45', 'pt 58 m'
            r"(?:^|[\s,;(])(\d{2})\s?[mfwh](?=[\s,;)]|$)",  # '33F', '58 m' at the counter
            r"\b(\d{2,3})i\b"]  # Swiss German 'si isch 52i', 'e frau vo Willisau, 61i'

    for pat in pats:
        for m in re.finditer(pat, t):
            if re.search(r"(?:ticket|nummer|nr\.?|no\.?|#|zimmer|room|chambre|numéro|n°)\s*$", t[max(0, m.start() - 12):m.start()]):
                continue
            out.append((int(m.group(1)), m))
    return [(a, m) for a, m in out if 0 < a < 120 and not re.search(
        r"\b(?:fast|knapp|bald|presque|bientôt|almost|nearly|soon)\s*$", t[:m.start(1)])]


def _illness(t: str, m: re.Match) -> bool:
    """'bestätigter Covid-Infekt', 'kein bestätigtes Covid', 'had COVID', 'a eu le covid': the illness, not a vaccine
    request. A vaccine named in the same breath ('Covid-Auffrischung') still counts through its other mention."""
    return _illness_at(t, m.start(), m.end())


# product names are never an illness: 'had Shingrix', 'a eu Boostrix' is a dose
PRODUCTS = (r"(?:shingrix|boostrix|tdap|dtpa\S*|adacel|repevax|revaxis|td-pur|comirnaty|spikevax|vaxigrip\w*|efluelda|fluarix|"
            r"influvac|prevenar\w*|capvaxive|pneumovax|nimenrix|menveo|menquadfi|arexvy|abrysvo|mresvia|encepur|fsme-immun|ticovac|pcv\w*)")


def _illness_at(t: str, start: int, end: int) -> bool:
    if re.fullmatch(PRODUCTS + r"[\w-]*", t[start:end]):
        return False
    after = t[end:end + 16]
    if re.match(r"[\s-]{0,2}(?:\w*impf|vakzin|vacc|shot|jab|booster|spritze)", after):
        return False  # 'after the flu shot', 'nach der Grippe-Impfung': the vaccine, not the illness
    if re.match(r"[- ]?(?:infekt\w*|infektion\w*|erkrank\w*|infection\w*|infected|infizier\w*|positiv\w*|"
                r"krank\w*|durchgemacht|gehabt|getestet|tested|test\w*|disease|illness|maladie|confirm\w*|bestätigt\w*)", after):
        return True
    before = t[max(0, start - 30):start]
    # 'pneumonie le 3 février et COVID le 12 août': named in a list of illnesses, it is the illness too
    if re.search(r"(?<!gegen )(?<!against )(?<!contre )(?<!contre la )(?<!contre une )"
                 r"(?:pneumoni\w*|lungenentzündung\w*|bronchit\w*|angine|infekt\w*|infection)\b(?:[^.;!?]|(?<=\d)\.){0,40}?"
                 r"\b(?:et|und|and|puis|dann|then|sowie)\s+(?:le |la |l'|die |der |das |the |a |an |une? |eine? )?$",
                 t[max(0, start - 70):start]):
        return True
    return bool(re.search(r"(?:bestätigt\w*|confirmed|confirmée?s?|hatte|had|a eu|ai eu|(?:a|ai|avait|as)\s+fait|durchgemacht|überstanden|"
                          r"nach einer?|nach einem|après (?:une?|le|la)|after (?:an?|the))\s+"
                          # 'après le vaccin grippe', 'after the shot flu': the word between names the vaccine, not the illness
                          r"(?:(?!vaccin|impf|shot|jab|rappel|booster|spritze|piq)\w+\s+)?(?:le |la |l')?$", before))


# A confirmed COVID-19 infection with its date (D01 p16 and p30: the next dose comes at least six months after it). Read
# before the vaccine and dose scanners, which then see its words blanked: an infection is never a dose or a request.
COV = (r"(?<![\w-])(?:covid(?:[- ]?19)?|corona(?:virus)?|sars-cov-2)"
       r"(?:(?![\w])|(?=(?:schnell|selbst)?test|infekt|erkrank))")  # 'Coronatest', 'Covidinfektion': the compound's tail
_MON = r"(?<![\w])(?:" + MONTH_RX + r"|dec\.?)(?![\w])"  # 'had covid in Dec'
INF_DATE = (r"(?P<iso>\d{4}-\d{2}-\d{2})|(?P<nd>\d{1,2})\.\s?(?P<nm>\d{1,2})\.?(?:\s?(?P<ny>(?:19|20)\d{2})|(?<=\.)(?P<ny2>\d{2}))?(?![\d])|"
            r"(?P<sd>\d{1,2})/(?P<sm>\d{1,2})/(?P<sy>(?:19|20)\d{2})|"
            r"(?P<qm>\d{1,2})[./](?P<qy>(?:19|20)\d{2})(?![\d])|"  # '10/2026', '10.2026': a month
            r"(?P<dd>\d{1,2})(?:\.|er|st|nd|rd|th)?\s+(?P<dmon>" + _MON + r")(?:\s+(?P<dy>(?:19|20)\d{2}))?|"
            r"(?P<mdmon>" + _MON + r")\s+(?P<mdd>\d{1,2})(?:st|nd|rd|th)?(?![\d])(?:,?\s+(?P<mdy>(?:19|20)\d{2}))?|"  # 'November 3rd'
            r"(?:(?:(?:im|in|en|au\s+mois\s+d'|au\s+mois\s+de)\s+)?(?:anfangs?|mitte|ende|début|fin|early|mid|late)[-\s]+"
            r"(?:de\s+|d'|of\s+)?|(?:im|in|en|au\s+mois\s+d'|au\s+mois\s+de)\s+)"
            r"(?P<mon>" + _MON + r")(?:\s+(?P<my>(?:19|20)\d{2}))?|"
            r"(?P<bmon>" + _MON + r")\s+(?P<by>(?:19|20)\d{2})(?![\d])|"
            r"(?:(?:vor|il\s+y\s+a)\s+(?P<rn>\d{1,2})\s+(?P<ru>monat\w*|mois|woche\w*|semaines?|tag\w*|jours?)|"
            r"(?P<en>\d{1,2})\s+(?P<eu>months?|weeks?|days?)\s+ago)\b")  # 'Oktober 2025' with its year
INF_DATE_ANY = re.sub(r"\(\?P<\w+>", "(?:", INF_DATE)  # the same dates without group names, to use twice in one pattern
INF_PREP = r"(?:(?:am|on|le|vom|du|seit|since|depuis)\s+)?"
# the words that make a COVID mention an illness or a test: before it (within its clause) or right after it
INF_BEFORE = (r"(?:\bhatte\w*|\bhabe\b|\bhad\b|\ba\s+eu\b|\bai\s+eu\b|\bavait\s+eu\b|\bdurchgemacht\b|\binfection\b|"
              r"\binfiziert\w*|\berkrankt\w*|\bbestätigt\w*|\bconfirm\w*|\bpositi\w*|\btest\w*|\bgetestet\b|\bnegati\w*|\bnégati\w*|"
              r"\beu\b|\bcaught\b|\battrap\w*|\bverdacht\w*|\bsuspect\w*|\bsuspicion\b|\bsoupçon\w*)")
INF_AFTER = (r"[- ]?(?:infekt\w*|infektion\w*|erkrankung\w*|infection\w*|schnelltest\w*|selbsttest\w*|pcr\w*|antigen\w*|test\w*|getestet|positi\w*|negati\w*|"
             r"négati\w*|confirm\w*|bestätigt\w*|gehabt|durchgemacht)")
INF_VACCINE = r"[- ]?(?:impf|vakzin|auffrisch|booster|spritz|dos[ie]s?\b|shots?\b|jabs?\b|vacc|rappel)"
INF_VACCINE_BEFORE = r"(?:impf\w*|vaccin\w*|vaccine\w*|shots?|jabs?|booster|rappel|dose|dosis|spritze)\s+(?:[\w']+\s+){0,2}$"
INF_BLOCK = r"\b(?:und|and|et|aber|but|mais|möchte\w*|will|wants?|veut|voudrait|brauch\w*|needs?|besoin|wünsch\w*|souhait\w*)\b"
INF_DOUBT = (r"\b(?:vielleicht|möglicherweise|eventuell|vermutlich|wahrscheinlich|verdacht\w*|peut[- ]être|probablement|"
             r"soupçon\w*|suspicion|suspect\w*|maybe|perhaps|possibly|probably|might|presumably)\b")
INF_NEG = r"\b" + NEG + r"\b|n'(?:a|ai|avait)\b"
INF_OTHER = (r"\b(?:mein\w*|dein\w*|sein\w*|ihr\w*|unser\w*|euer\w*|eure\w*|mon|ma|mes|ton|ta|tes|son|sa|ses|notre|nos|"
             r"votre|vos|leurs?|my|your|his|her|our|their)\s+(?:[\w-]+\s+)?(?:mann|ehemann|frau|ehefrau|partner\w*|kind\w*|"
             r"sohn|tochter|mutter|vater|eltern|bruder|schwester|enkel\w*|oma|opa|nachbar\w*|kolleg\w*|freund\w*|familie|"
             r"mari|femme|époux|épouse|conjoint\w*|compagn\w*|enfants?|fils|fille|mère|père|parents|frère|s(?:œ|oe)ur|"
             r"petit\w*|grand-\w+|voisin\w*|collègue\w*|ami\w*|copain|copine|famille|husband|wife|child\w*|kids?|son|"
             r"daughter|mother|father|brother|sister|grand\w*|neighbou?r\w*|colleague\w*|friend\w*|spouse|family)\b")
# someone else without a possessive: an article before a relative ('die Kollegin', 'the wife'), or a noun that never
# describes the patient ('Kollegin hatte', 'wife tested'); 'Frau', 'Mann', 'femme' and a bare 'Sohn' can be the patient
_KIN = (r"ehemann|ehefrau|partner\w*|kind\w*|sohn|tochter|mutter|vater|eltern|bruder|schwester|enkel\w*|oma|opa|"
        r"nachbar\w*|kolleg\w*|freund\w*|familie|mari|époux|épouse|conjoint\w*|compagn\w*|enfants?|fils|fille|mère|"
        r"père|parents|frère|s(?:œ|oe)ur|petits?-enfants?|petite?-fille|petit-fils|grand-\w+|voisin\w*|collègue\w*|"
        r"amie?s?|copain|copine|famille|husband|wife|child\w*|kids?|son|daughter|mother|father|brother|sister|"
        r"grand(?:ma|pa|mother|father|parents?|child\w*|son|daughter|kids?)|neighbou?r\w*|colleague\w*|friend\w*|spouse|family")
INF_OTHER_BARE = (r"\b(?:der|die|das|dem|den|des|the|le|la|les|un|une|an|ein\w*)\s+(?:[\w-]+\s+)?(?:" + _KIN + r")\b|"
                  r"(?<!\w)l'(?:" + _KIN + r")\b|"
                  r"\b(?:ehemann|ehefrau|kolleg\w*|nachbar\w*|freund\w*|husband|wife|spouse|colleague\w*|neighbou?r\w*|"
                  r"friend\w*|mari|époux|épouse|collègue\w*|voisin\w*)\b")
# any relative or acquaintance named in the clause ('Sohn hatte Covid', 'Arbeitskollege positiv getestet'): leaving a
# real infection unread keeps the engine's unknown-infection question, reading someone else's moves the dose wrongly
INF_KIN_ANY = (r"\b(?:\w*(?:kolleg|sohn|söhn|tochter|töchter|mutter|vater|bruder|schwester|enkel|partner|nachbar|"
               r"freund|eltern|grand(?:ma|pa|mother|father|parent|child|son|daughter|kid|dad|mom|mum))\w*|\w*kind(?:er|es|ern)?|"
               + _KIN + r")\b")
# a contact or exposure, not an infection: 'Kontakt mit Covid-Positivem', 'contact with someone who tested positive'
INF_CONTACT = (r"\b(?:kontakt\w*|contact\w*|exponiert\w*|exposed|exposure|exposition|jemand\w*|someone|somebody|"
               r"quelqu'un|haushalt\w*|household|foyer|ménage|wg)\b|covid-positiv(?:e[mnr]|en)\b|"
               r"\b(?:another|other|andere\w*|autres?)\s+(?:person\w*|personne\w*|patient\w*)\b")
# a clause end before the mention; a day before its month name ('am 5. Juni') is none, and a 'd.m.' date is none only
# when the mention follows within two words ('am 1.7. Covid', 'am 3.11. positiv auf Covid'), see _head_clause
_CLAUSE = re.compile(r"[;?!,:]|\.\s+(?!\d)(?!(?<=\b\d\.\s)" + MONTH_RX + r"|(?<=\b\d\d\.\s)" + MONTH_RX + r")")
# what follows the noun before its date: a colon is part of it ('letzte Covid-Infektion: Oktober 2025')
_CLAUSE_AFTER = re.compile(r"[;?!,]|\.(?<!\d\.\d\.)(?<!\d\.\d\d\.)(?<!\d\d\.\d\.)(?<!\d\d\.\d\d\.)\s+(?!\d)"
                           r"(?!(?<=\b\d\.\s)" + MONTH_RX + r"|(?<=\b\d\d\.\s)" + MONTH_RX + r")")
# the words an undated illness allows between its trigger and the pathogen: 'hatte letzte Woche Covid', 'a eu le covid'
INF_FILL = (r"\s*(?:(?:im|in|en|am|au|à|on|at|letzte\w*|last|vor|il|y|a|ago|\d{1,4}|le|la|l'|die|das|den|the|an|schon|bereits|"
            r"already|auch|also|mal|einmal|kürzlich|recently|récemment|auf|of|de|du|for|\w*monat\w*|\w*woche\w*|\w*jahr\w*|"
            r"mois|semaines?|ans?|months?|weeks?|years?|herbst|sommer|winter|frühling|automne|été|hiver|printemps|autumn|"
            r"fall|summer|spring)\s+|l')*")
# an undated or year-only illness ('letzte Covid-Infektion 2025', '... vor 2 Jahren'): its time words are blanked with it
INF_VAGUE = (r"\s*:?\s*(?:(?:im|in|en|seit)\s+)?(?:(?:19|20)\d{2}\b|(?:vor|il\s+y\s+a)\s+(?:\d{1,2}|\w+)\s+\w+|"
             r"\d{1,2}\s+\w+\s+(?:ago|her)\b|(?:letzte\w*|vergangene\w*|last|past)\s+(?:woche|monat|jahr|week|month|year)\w*|"
             r"(?:la\s+semaine|le\s+mois|l'année)\s+derni\w+)")

# a repeat of the illness ('und nochmals am 2.7.', 'and again on 2 July', 'puis le 2 juillet', 'und im Oktober wieder'):
# the latest date sets the interval, and a repeat whose date stays unread leaves the infection unread, never early
INF_REPEAT = r"(?:nochmals|nochmal|erneut|wieder|again|encore|à\s+nouveau|de\s+nouveau)"
_INF_CONT = re.compile(r"\s*,?\s*(?:(?P<cj>und|and|et|puis|dann|then|sowie)\s+)?(?:(?P<cr>" + INF_REPEAT + r")\s+)?"
                       + INF_PREP + r"(?:" + INF_DATE + r")(?:\s+(?P<cr2>" + INF_REPEAT + r")\b)?")
# the rest of the sentence after a mention: a comma does not end it ('am 3.11., nochmals am 28.11.')
_SENT_AFTER = re.compile(r"[;?!]|\.(?<!\d\.\d\.)(?<!\d\.\d\d\.)(?<!\d\d\.\d\.)(?<!\d\d\.\d\d\.)\s+(?!\d)"
                         r"(?!(?<=\b\d\.\s)" + MONTH_RX + r"|(?<=\b\d\d\.\s)" + MONTH_RX + r")")
# a positive result the same sentence takes back: a false positive, a negative PCR after a rapid test, '? Nein'
INF_RETRACT = (r"falsch\w*[- ]?positiv\w*|false[- ]positive|faux[- ]positif|\bpcr\w*\s+(?:\w+\s+){0,2}?(?:negati\w*|négati\w*)|"
               r"(?:negati\w*|négati\w*)\s+(?:\w+\s+)?pcr\b|^\s*\?\s*(?:nein|no|non)\b|nicht\s+bestätigt|not\s+confirmed|"
               r"non\s+confirmé\w*|widerlegt|ruled\s+out|ausgeschlossen")
# a hedge anywhere in the sentence ('Ich glaube, ich hatte ...', 'I think I had', 'je pense avoir eu'): not confirmed
INF_HEDGE = (r"\b(?:glaube\w*|denke|vermute\w*|wohl|anscheinend|scheinbar|angeblich|evtl|vllt|unsicher|nicht\s+sicher|"
             r"think|believe|guess|suppose|assume|not\s+sure|unsure|likely|pense|crois|semble|pas\s+sûre?|sans\s+doute|"
             r"probable\w*)\b")
# an infection that may have happened or was never tested ('könnte Covid gehabt haben', 'could have had covid',
# 'Covid-Symptome, kein Test', 'Covid-ähnlicher Infekt', 'Covid (nicht getestet)'): not a confirmed infection
INF_UNCONFIRMED = (r"\b(?:könnte\w*|could|might|may\s+have|aurai[st]|pourrai[st]|serait|würde\w*|"
                   r"(?:nicht|nie|not|never|pas|jamais)\s+(?:\w+\s+)?(?:getestet|tested|testée?|confirm\w*|bestätigt)|"
                   r"(?:kein\w*|no|without|ohne|sans|pas\s+de)\s+(?:\w+\s+)?(?:test\w*|pcr|nachweis\w*|confirmation))")
# symptoms of COVID or a look-alike illness ('Covid-Symptome', 'Covid-ähnlicher Infekt', 'covid-like'): unconfirmed
# unless a positive test is stated; 'hatte Covid, mit Symptomen' is the illness itself
INF_LOOKALIKE = r"\b(?:symptom\w*|symptôm\w*|ähnlich\w*|like|type|artig\w*)\b"
# who had it: with no patient pronoun around the trigger, the word in the subject slot before it ('Chef hatte',
# 'my roommate tested', 'le colocataire a eu') must be the patient, an age, a place or a time word, and a definite
# article after the trigger must not introduce someone else ('Im Oktober hatte der Mitbewohner Covid'); any other
# noun is someone else, whatever the noun is. Adverbs and adjectives ('leider', 'a mild covid infection') stay free.
_SUBJ_OK = re.compile(
    r"(?:ich|i|je|j'|j'ai|ai|er|sie|he|she|il|elle|man|patient\w*|person|personne|frau|mann|herr|woman|lady|gentleman|"
    r"femme|homme|monsieur|madame|mme|mr|mrs|ms|client\w*|kund\w*|mamie|papi|senior\w*|rentner\w*|retraitée?|"
    r"(?!mit)\w*bewohner\w*|resident\w*|résident\w*|"
    r"der|die|das|the|a|an|le|la|l'|un|une|ein\w*|diese\w*|this|cette|ce|"
    r"\d[\w.'/-]*|\w*jährig\w*|\w*-year-old|years?|old|alt|ans|jahre?n?|j|de|of|aged?|âgée?s?|aus|from|"
    r"saison|season|heute|today|gestern|yesterday|letzt\w*|last|dernier\w*|derni\w*|vor|ago|il|y|"
    r"dann|danach|anschlie(?:ss|ß)end|später|daraufhin|then|later|afterwards|after|puis|ensuite|après|"
    r"im|in|en|am|on|au|à|seit|since|depuis|und|and|et|auch|also|aussi|bereits|schon|already|selbst|"
    r"ist|bin|is|est|wurde|was|war|has|hat|habe|have|got|kürzlich|recently|récemment|mal|einmal|"
    r"auf|for|mit|with|par|by|positi\w*|negati\w*|\w*test\w*|getestet|pcr\w*|antigen\w*|bestätigt\w*|confirm\w*|"
    r"\w*monat\w*|\w*woche\w*|\w*jahr\w*|mois|semaines?|months?|weeks?|herbst|sommer|winter|frühling|automne|été|"
    r"hiver|printemps|autumn|fall|summer|spring)")
_TITLE = r"(?:herr|frau|mr|mrs|ms|mme|monsieur|madame|m)"
_PATIENT_PRONOUN = r"\b(?:ich|i|je|j'ai|j'|sie|er|she|he|il|elle|moi|me|myself|herself|himself)(?![\w'])"
_PLACES = {n.lower() for ns in CANTON_NAMES.values() for n in ns}
# the pharmacy's place, when the text names it ('Apotheke in Zürich', 'pharmacie à Lausanne', 'in einer Zürcher Apotheke',
# 'pharmacie genevoise', 'Apotheke im Kanton Thurgau'): the canton of the pharmacy decides what the pharmacy may do
_PHARMACY_NAMES = {**_PLACE_NAMES, **{n: c for c, ns in CANTON_NAMES.items() for n in ns}}
_PHARMACY = r"(?:apotheke|pharmacie|pharmacy|drugstore)"
PHARMACY_PLACE = re.compile(
    r"\b" + _PHARMACY + r"\s+(?:in|im|à|a|en|au|aux|at|de|du|bei|z|ze)\s+(?:der\s+|dem\s+|la\s+|le\s+|les\s+|the\s+|l')?"
    r"(?:(?:kanton|canton)\s+(?:de\s+|du\s+|of\s+|d')?)?("
    + "|".join(re.escape(n) for n in sorted(_PHARMACY_NAMES, key=len, reverse=True)) + r")(?![\w-])")
PHARMACY_CODE = re.compile(r"(?i:\b" + _PHARMACY + r")\s+(?i:in|im|à|en|at|de|du)\s+(?i:(?:kanton|canton)\s+)?([A-Z]{2})\b")
PHARMACY_DEMONYM = re.compile(r"\b(?:(" + "|".join(f"(?:{rx})" for rx in DEMONYMS.values()) + r")\s+" + _PHARMACY + r"\w*|"
                              + _PHARMACY + r"\s+(" + "|".join(f"(?:{rx})" for rx in DEMONYMS.values()) + r"))\b")
# a question about what pharmacies in a canton may do, with no person in it ('Ab welchem Alter darf eine Apotheke im
# Kanton Thurgau gegen Gürtelrose impfen?'): the cantonal table answers it without the person's age
PERMISSION_QUESTION = (
    r"\bab welchem alter\b|\bab wie vielen? jahren\b|\bmindestalter\b|\balterslimite\b|"
    r"\b(?:à partir de|dès) quel âge\b|\bâge (?:minimum|minimal)\b|\blimite d'âge\b|"
    r"\b(?:from|at) what age\b|\bminimum age\b|\bage limit\b|"
    r"\b(?:darf|dürfen|kann|können)\s+(?:eine|die)\s+apotheke\w*\s+(?:im\s+kanton\s+[\w-]+\s+|in\s+[\w-]+\s+)?(?:gegen\s+[\w-]+\s+)?impfen\b|"
    r"\b(?:darf|dürfen|kann|können)\s+apotheken\b|"
    r"\b(?:une|la|les)\s+pharmacies?\s+(?:\w+\s+){0,3}?(?:peu[vt]\w*|a-t-elle le droit|ont-elles le droit|"
    r"(?:est|sont)-elles? autorisées?)\b|"
    r"\b(?:can|may)\s+(?:a\s+|the\s+)?pharmac(?:y|ies|ists?)\b")


def _pharmacy_canton(t: str, question: str):
    """(canton code, match) of the pharmacy the text names, or (None, None)."""
    m = PHARMACY_PLACE.search(t)
    if m:
        return _PHARMACY_NAMES[m.group(1)], m
    m = PHARMACY_CODE.search(question)
    if m and m.group(1) in CODES:
        return m.group(1), m
    m = PHARMACY_DEMONYM.search(t)
    if m:
        word = m.group(1) or m.group(2)
        code = next((c for c, rx in DEMONYMS.items() if re.fullmatch(rx, word)), None)
        if code:
            return code, m
    return None, None


def _subject_ok(w: str, prev: str = "") -> bool:
    return bool(_SUBJ_OK.fullmatch(w) or re.fullmatch(_MON, w) or w.upper() in CODES or w in _PLACES
                or re.fullmatch(_TITLE, prev))


def _someone_else(pre: str, trig: str, gap: str) -> bool:
    """'Chef hatte Covid', 'my roommate tested positive', 'Im Oktober hatte der Mitbewohner Covid': someone else."""
    m = re.search(r"\b(?:der|die|das|the|le|la|les)\s+([\w'-]+)\s", gap)
    if m and not _subject_ok(m.group(1)):
        return True
    if re.search(r"bestätig|confirm", trig) or re.search(_PATIENT_PRONOUN, gap) \
            or re.search(_PATIENT_PRONOUN + r"(?:\s+[\w'-]+){0,2}\s*$", pre):  # 'Leider hatte ich', 'j'ai malheureusement eu'
        return False
    toks = re.findall(r"[\w'-]+", pre)
    return bool(toks) and not _subject_ok(toks[-1], toks[-2] if len(toks) > 1 else "")


def _past(y: int | None, m: int, d: int | None) -> str | None:
    """A stated infection date as covid19_infection; an omitted year is its most recent past occurrence. None when the
    date is not real or lies after the case date."""
    try:
        first = date(y or TODAY.year, m, d or 1)
    except ValueError:
        return None
    if y is None and first > TODAY:
        try:
            first = date(TODAY.year - 1, m, d or 1)
        except ValueError:
            return None
    if first > TODAY:
        return None
    return first.isoformat() if d else first.isoformat()[:7]


def _inf_value(dm: re.Match) -> str | None:
    g = dm.groupdict()
    if g.get("rn") or g.get("en"):
        n = int(g["rn"] or g["en"])
        unit = g["ru"] or g["eu"]
        if unit.startswith("m"):
            return add_months(TODAY, -n).isoformat()[:7]
        return (TODAY - timedelta(days=n * (7 if unit.startswith(("w", "s")) else 1))).isoformat()
    if g["iso"]:
        try:
            return _past(*map(int, g["iso"].split("-")))
        except ValueError:
            return None
    if g["nd"]:
        y = int(g["ny"]) if g["ny"] else 2000 + int(g["ny2"]) if g["ny2"] else None  # '3.11.26': 2026
        return _past(y, int(g["nm"]), int(g["nd"]))
    if g["sd"]:
        return _past(int(g["sy"]), int(g["sm"]), int(g["sd"]))
    if g["qm"]:
        return _past(int(g["qy"]), int(g["qm"]), None) if 1 <= int(g["qm"]) <= 12 else None
    if g["dd"]:
        mo = _month(g["dmon"])
        return _past(int(g["dy"]) if g["dy"] else None, mo, int(g["dd"])) if mo else None
    if g["mdmon"]:
        mo = _month(g["mdmon"])
        return _past(int(g["mdy"]) if g["mdy"] else None, mo, int(g["mdd"])) if mo else None
    if g["bmon"]:
        mo = _month(g["bmon"])
        return _past(int(g["by"]), mo, None) if mo else None
    mo = _month(g["mon"])
    return _past(int(g["my"]) if g["my"] else None, mo, None) if mo else None


# a COVID mention that is no infection of the patient and no vaccine request: a contact, an exposure, a suspicion,
# Long Covid, an outbreak ('Covid-Kontakt am 3.11.', 'exposed to covid', 'Long Covid seit Oktober 2025')
NOINF_BEFORE = (r"(?:\b(?:kontakt\w*|contact|exponiert\w*|exposed|exposure|exposition)\s+(?:with|to|mit|zu|avec|à|au|"
                r"aux)\s+(?:(?:an?|the|einem?|einer|une?|le|la|des)\s+)?(?:close\s+|engem?\s+)?|\b(?:long|post)[- ]?)$")
NOINF_AFTER = (r"-(?:exposition\w*|exposure|kontakt\w*|contact\w*)\b|"  # 'Covid Kontakt mit Risikopersonen' is a request
               r"[- ]?(?:verdacht\w*|cases?\b|fall\b|fälle\b|cas\b|ausbruch\w*|outbreak\w*|suspected|soupçonné\w*|suspect\b|"
               r"ausgeschlossen|excluded|exclue?s?\b|station\w*|ward\b|zertifikat\w*|certifica\w*|probable\b)|"
               r"-f(?:all|äll)(?:s|es|e|en)?\b|\s+ruled\s+out|"  # 'Kontaktperson eines Covid-Falls', 'Covid ausgeschlossen'
               r"\s+(?:in|im)\s+(?:der|unserer|meiner|seiner|ihrer)\s+familie|\s+in\s+(?:the|my|our|his|her)\s+family|"
               r"\s+dans\s+(?:la|ma|sa|notre)\s+famille")
NOINF_IF = (r"\b(?:falls|wenn|if|sollte)\s+(?:ich|er|sie|i|he|she)\b(?:\s+[\w']+){0,3}\s*$|"
            r"\bs(?:i\s+|')(?:je|j'|il|elle)\b(?:\s*[\w']+){0,3}\s*$", r"\s*(?:bekomm\w*|krieg\w*|get|gets|catch\w*|"
            r"attrap\w*)\b")
# 'wenn ich heute Covid bekomme, zahlt die Kasse?': a dose asked for now, not an illness
NOINF_NOW = r"\b(?:heute|jetzt|today|now|maintenant|aujourd'hui)\b"
# a vaccine named right after a date: the date belongs to that dose ('Covid im Mai und am 3.11. Grippeimpfung')
_DOSE_NEXT = re.compile(r"\s*(?:[\w']+\s+){0,2}?(?:\w*(?:impf|vaccin|booster|rappel|spritz)\w*|shots?|jabs?|dos[ie]s?|" +
                        "|".join(re.escape(w) for ws in VACCINE_WORDS.values() for w in ws) + r")\b")
# a month abbreviation's dot ('im Okt. Covid') is no sentence end: read as a space, same length
_ABBR = re.compile(r"\b(jan|janv|feb|févr?|fev|mär|mrz|apr|avr|jun|jul|juil|aug|sept?|okt|oct|nov|dez|déc|dec|"
                   r"evtl|vllt|ca|bzw|ggf)\.(?=\s)")  # 'hatte im Oktober evtl. Covid': no sentence end either


def _inf_key(dm: re.Match) -> str:
    """A date match ordered by its value; a month counts as its last day, an unreadable date first."""
    v = _inf_value(dm)
    return "" if not v else v if len(v) == 10 else v + "-31"


def _infections(t: str) -> list[tuple[str | None, int, int]]:
    """Every dated COVID illness or test mention as (covid19_infection or None, start, end). None marks one that is not
    the patient's confirmed infection: a negative or unconfirmed test, a suspicion, a negation, someone else's."""
    out = []
    t = _ABBR.sub(lambda x: x.group(1) + " ", t)
    for m in re.finditer(COV, t):
        after = t[m.end():m.end() + 40]
        cut = _CLAUSE_AFTER.search(after)
        after = after[:cut.start()] if cut else after
        if re.match(INF_VACCINE, t[m.end():m.end() + 14]):
            continue  # "Covid-Impfung", "covid shot", "vaccin covid": a dose or a request, not an illness
        head = t[max(0, m.start() - 60):m.start()]
        cuts = [c for c in _CLAUSE.finditer(head)
                if not (re.search(r"\b\d{1,2}\.\d{1,2}\.$", head[:c.start() + 1])
                        and len(re.findall(r"[\w']+", head[c.end():])) <= 2)]
        clause = head[cuts[-1].end():] if cuts else head
        if re.search(INF_VACCINE_BEFORE, clause):
            continue
        nb = re.search(NOINF_BEFORE, clause)
        na = re.match(NOINF_AFTER, t[m.end():m.end() + 20])
        cond = re.search(NOINF_IF[0], clause)  # 'falls ich ... Covid bekomme', 'si j'attrape le covid', 'if I get covid'
        nif = (cond and not re.search(NOINF_NOW, cond.group(0) + " " + after)
               and (re.match(NOINF_IF[1], after) or re.search(NOINF_IF[1].replace(r"\s*", r"\b", 1), cond.group(0))))
        if nb or na or nif:  # never the patient's infection, never a request; a date that follows goes with it
            end = m.end() + (na.end() if na else 0)
            dm = re.match(r"\s*,?\s*(?:(?:am|on|le|vom|du|seit|since|depuis|im|in|en)\s+)?(?:" + INF_DATE + r")", t[end:end + 40])
            out.append((None, m.start() - (len(nb.group(0)) if nb else 0), end + (dm.end() if dm else 0)))
            continue
        trig = None
        for tm in re.finditer(INF_BEFORE, clause):
            gap = clause[tm.end():]
            dates_only = re.fullmatch(r"(?:\s*" + INF_PREP + r"(?:(?:im|in|en)\s+)?(?:" + INF_DATE + r")\s*(?:und|and|et)?)+\s*", gap)
            if dates_only or (len(re.findall(r"[\w']+", gap)) <= 5 and not re.search(INF_BLOCK, gap)):
                trig = tm
                break
        ta = re.match(r"\s*(?:" + INF_AFTER + r"\s*){1,3}", after)
        date_m, start, end = None, m.start(), m.end()
        am = re.match(r"\s*(?:" + INF_AFTER + r"\s*){0,3}?(?:war\s+|was\s+|est\s+|ist\s+)?(?:" + INF_AFTER + r"\s*)?(?:\([^)]{0,30}\)\s*)?"
                      r"(?:(?:par|by|per|mit|durch|via)\s+(?:pcr|antigen\w*|schnelltest\w*|test\w*)\s*)?[,:]?\s*"
                      + INF_PREP + r"(?:" + INF_DATE + r")", after)
        late = am and re.match(r"\s*(?:(?:gehabt|durchgemacht)\b|\((?:[^()]{0,25}?\b)?positi\w*[^()]{0,20}\))",
                                after[am.end():])  # "Covid im Oktober gehabt", "covid en octobre (test positif)"
        if not (trig or ta or late or (am and re.search(r"\b(?:gehabt|durchgemacht)\b", after[am.end():]))):
            continue
        if am:
            date_m, end = am, m.end() + am.end() + (late.end() if late else 0)
            pos = am.end() + (late.end() if late else 0)
        else:
            bm = None
            for x in re.finditer(INF_PREP + r"(?:" + INF_DATE + r")\s+(?:[\w']+\s+){0,3}$", clause):
                bm = x
            if bm:  # 'hatte im März und im Oktober Covid': the latest date before the mention counts
                date_m = max(re.finditer(INF_DATE, clause[bm.start():]), key=_inf_key)
                start = m.start() - len(clause) + bm.start()
            pos = ta.end() if ta else 0
        # further dates of the same illness after it, over the whole sentence: the latest one counts
        tail = t[m.end():m.end() + 160]
        cut = _SENT_AFTER.search(tail, pos)
        tail = tail[:cut.start()] if cut else tail
        dates = [date_m] if date_m else []
        while x := _INF_CONT.match(tail, pos):
            again = x.group("cr") or x.group("cr2")
            if not (again or (x.group("cj") and date_m)) or _DOSE_NEXT.match(t, m.end() + x.end()) \
                    or re.match(r"\s*(?:negati|négati)", tail[x.end():]):
                break
            dates.append(x)
            pos = x.end()
            end = max(end, m.end() + pos)
        if dates:
            date_m = max(dates, key=_inf_key)
        # a repeat named but its date not read ('und nochmals Anfang Juli'): never fall back to the earlier date
        lost_repeat = re.search(INF_REPEAT + r"(?:\s+\S+){0,3}?\s+(?:" + INF_PREP + r"(?:" + INF_DATE_ANY + r")|positi\w*|covid|"
                                r"corona|infiz\w*|infekt\w*|erkrankt|krank|malade|sick|ill)\b|(?:" + INF_DATE_ANY + r")\s+"
                                + INF_REPEAT + r"\b(?!\s*(?:negati|négati))", tail[pos:]) \
            or re.match(r"\s*,?\s*(?:und|and|et|puis|dann|then|sowie)\s+" + INF_REPEAT  # 'and again later'
                        + r"\b(?!\s*(?:\w*impf|geimpft|vacc|boost|negati|négati))", tail[pos:])
        if not date_m:
            if not (ta or (trig and re.fullmatch(INF_FILL, clause[trig.end():]))):
                continue
            end = max(end, m.end() + ta.end()) if ta else end
            vm = re.match(INF_VAGUE, t[end:end + 30])
            end += vm.end() if vm else 0
        if trig:
            start = min(start, m.start() - len(clause) + trig.start())
        while start > 0 and (t[start - 1].isalnum() or t[start - 1] == "'"):  # whole words: "j'ai eu", not "ai eu"
            start -= 1
        if ta:
            end = max(end, m.end() + ta.end())
        words = t[start:end] + " " + clause
        positive = re.search(r"positi(?:v|f|ve)\w*", words) and not re.search(r"\bnegati\w*|\bnégati\w*", words)
        tested = re.search(r"\btest\w*|schnelltest\w*|getestet|\w*test\b", words)
        own = not (re.search(INF_DOUBT, clause + t[m.end():end]) or re.search(INF_NEG, clause + t[m.end():end])
                   or re.search(INF_OTHER, clause) or re.search(INF_OTHER_BARE, clause)
                   or re.search(INF_KIN_ANY, clause) or re.search(INF_CONTACT, clause + t[m.start():end])
                   or re.search(r"\bnegati\w*|\bnégati\w*", words)
                   or (tested and not positive))
        # the whole sentence for a hedge, and its rest for a retraction; who had it, by the subject slot
        sent = [c.end() for c in re.finditer(r"(?<!\d)[.!?;](?=\s|$)", t[:m.start()])]
        rest = t[end:end + 80]
        rcut = re.search(r"[;!]|\.(?<!\d\.)\s+(?!\d)", rest)
        rest = rest[:rcut.start()] if rcut else rest
        lead = t[sent[-1] if sent else 0:m.start() - len(clause)]  # 'Ich glaube, ich hatte ...': a hedge leading in
        own = own and not (re.search(INF_HEDGE, clause + t[m.start():end])
                           or re.search(INF_UNCONFIRMED, clause + t[m.start():end] + " " + rest)
                           or ((re.match(r"[- ]?(?:" + INF_LOOKALIKE + r")", t[m.end():m.end() + 14])
                                or re.search(r"\b(?:symptom\w*|symptôm\w*)\s+(?:of|von|de|du|d'un)\s*(?:the\s+|le\s+|la\s+)?$", clause))
                               and not re.search(r"positi(?:v|f|ve)\w*", words + " " + rest)
                               and not re.search(r"\b(?:kein\w*|no|pas\s+de|sans|ohne|without)\s+symptom", rest))
                           or re.search(r"\b(?:glaube\w*|denke|vermute\w*|think|believe|guess|suppose|pense|crois)"
                                        r"(?:\s+(?:ich|i|je|que|dass|that))?\s*[,:]?\s*$", lead)
                           or re.search(INF_RETRACT, words) or re.search(INF_RETRACT, rest)
                           or _someone_else(clause[:trig.start()] if trig else clause, trig.group(0) if trig else "",
                                            clause[trig.end():] if trig else "")
                           or lost_repeat)
        out.append(((_inf_value(date_m) or "") if date_m and own else "" if own else None, start, end))
    return out


def _turns(t: str):
    """'wird am Neujahrstag 65', 'wird am 1. Januar 65', 'turns 65 on 1 January', 'aura 65 ans le 1er janvier': the
    birthday is the next occurrence of that day, so the birth date is exact."""
    day = r"(?:(neujahr\w*|nouvel an|jour de l'an|new year'?s day)|(\d{1,2})\s*(?:\.|er|st|nd|rd|th)?\s*(" + MONTH_RX + r")|(\d{1,2})\.(\d{1,2})\.?)"
    fill = r"(?:[\w,]+\s+){0,3}?"
    for rx, order in ((r"\bwird\s+" + fill + r"(?:am|an)\s+" + day + r",?\s+(\d{1,3})\b", "dn"),
                      (r"\bam\s+" + day + r",?\s+wird\s+" + fill + r"(\d{1,3})\b", "dn"),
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


# Italian: the tool answers in German, French or English only. An Italian question is read through a word list into the
# French reader (the closest one: same word order for age, pregnancy and dates), and the answer says so in Italian.
ITALIAN_HINTS = (r"\b(?:anni|donna|uomo|signora|signore|vaccino|vaccinazione|vaccinarsi|incinta|settimane|gravidanza|contro|"
                 r"della|dello|degli|antinfluenzale|zecche|richiamo|pertosse|tetano|sano|sana|ultima|oggi|può|vorrebbe|"
                 r"nel|farmacia|fuoco|malattia|malattie|anche|sono|nessuna|dose\s+nel|pneumococco|meningococco)\b")
_IT_MONTHS = {"gennaio": "janvier", "febbraio": "février", "marzo": "mars", "aprile": "avril", "maggio": "mai",
              "giugno": "juin", "luglio": "juillet", "agosto": "août", "settembre": "septembre", "ottobre": "octobre",
              "dicembre": "décembre"}
ITALIAN_WORDS = [
    (r"(\d{1,3})\s*anni\s+fa\b", r"il y a \1 ans"), (r"(\d{1,3})\s*-?enne\b", r"\1 ans"), (r"\banni\b", "ans"),
    (r"\banno\b", "an"), (r"\bdonna\b", "femme"), (r"\bsignora\b", "madame"), (r"\buomo\b", "homme"),
    (r"\bsignore\b", "monsieur"), (r"\bpaziente\b", "patient"), (r"\bnon\s+(?:è\s+)?incinta\b", "pas enceinte"),
    (r"\bincinta\b", "enceinte"), (r"\bsettiman[ae]\b", "semaines"), (r"\bgravidanza\b", "grossesse"),
    (r"\bvaccino\s+antinfluenzale\b", "vaccin contre la grippe"), (r"\bantinfluenzale\b", "contre la grippe"),
    (r"\bvaccin(?:o|azione|azioni|arsi|are)\b", "vaccin"), (r"\bzecch[ea]\b", "tiques"), (r"\bencefalite\b", "encéphalite"),
    (r"\bfuoco\s+di\s+sant'?\s*antonio\b", "zona"), (r"\btetano\b", "tétanos"), (r"\bpertosse\b", "coqueluche"),
    (r"\bdifterite\b", "diphtérie"), (r"\brichiamo\b", "rappel"), (r"\bpneumococc(?:o|hi|ico)\b", "pneumocoque"),
    (r"\bmeningococc(?:o|hi|ico)\b", "méningocoque"), (r"\bvirus\s+respiratorio\s+sinciziale\b", "vrs"),
    (r"\bin\s+buona\s+salute\b", "en bonne santé"), (r"\bsan[oa]\b", "en bonne santé"),
    (r"\b(?:nessuna|senza)\s+malatti[ae](?:\s+cronich?[ea])?\b", "aucune maladie"),
    (r"\bnessuna\s+immunodeficienza\b", "pas d'immunodéficience"), (r"\bimmunodepress\w*|immunosoppress\w*", "immunosupprimé"),
    (r"\bdiabete\b", "diabète"), (r"\basma\b", "asthme"), (r"\bultim[ao]\b", "dernière"), (r"\bprima\s+dose\b", "première dose"),
    (r"\bseconda\s+dose\b", "deuxième dose"), (r"\bnel\s+((?:19|20)\d{2})\b", r"en \1"), (r"\boggi\b", "aujourd'hui"),
    (r"\bcontro\b", "contre"), (r"\bfarmacia\b", "pharmacie"), (r"\bcassa\s+malati\b", "caisse maladie"),
    (r"\bnon\b", "pas"), (r"\b(" + "|".join(_IT_MONTHS) + r")\b", lambda m: _IT_MONTHS[m.group(1)]),
]


def _italian(t: str) -> bool:
    """Two distinct Italian words that are neither German nor French."""
    return len(set(re.findall(ITALIAN_HINTS, t))) >= 2


def _from_italian(t: str) -> str:
    for rx, rpl in ITALIAN_WORDS:
        t = re.sub(rx, rpl, t)
    return t


def _repair_vaccine_typo(t: str) -> str:
    if not re.search(GENERAL_VACCINE, t):
        return t
    words = {word for synonyms in VACCINE_WORDS.values() for word in synonyms if word.isalpha()}
    if any(match.group() in words for match in re.finditer(r"\b\w+\b", t)):
        return t
    for m in re.finditer(r"\b[^\W\d_]{6,}\b", t):
        w = m.group()
        fixes = {w[:i] + w[i + 1] + w[i] + w[i + 2:] for i in range(len(w) - 1)} & words
        if len(fixes) == 1:
            return t[:m.start()] + fixes.pop() + t[m.end():]
    return t


def _short_birth_date(t: str):
    m = re.search(r"\b(?:geb\.?|geboren|born|née?|né le)\s*(\d{1,2})[./](\d{1,2})[./](\d{2})\b", t)
    dates = []
    if m:
        day, month, year = map(int, m.groups())
        for century in (TODAY.year // 100 * 100, TODAY.year // 100 * 100 - 100):
            try:
                candidate = date(century + year, month, day)
            except ValueError:
                continue
            if _years_before(TODAY, 120) <= candidate <= TODAY:
                dates.append(candidate)
    return (dates[0], m) if len(dates) == 1 else (None, None)


def _birthday_for_stated_age(t: str, age: int):
    m = re.search(r"\bam\s+(\d{1,2})\.?\s*(" + MONTH_RX + r")\s+geburtstag\b", t)
    if m:
        try:
            birthday = date(TODAY.year, _month(m.group(2)), int(m.group(1)))
            return _years_before(birthday, age + (birthday > TODAY)), m
        except (ValueError, TypeError):
            pass
    return None, None


def _upcoming_age(t: str):
    """The next age and any stated birthday month, without assuming a day."""
    when = r"(?:(?:im|in|en)\s+(" + MONTH_RX + r")|nächste\w*\s+woche|next week|la semaine prochaine)"
    forms = (
        (r"\bwird\s+" + when + r"\s+(\d{1,3})\b", 2, 1),
        (r"\b(?:turns|will turn|will be|i'll be)\s+(\d{1,3})\s+" + when, 1, 2),
    )
    for rx, age_group, month_group in forms:
        m = re.search(rx, t)
        if m and 1 < int(m.group(age_group)) <= 120:
            month = m.group(month_group)
            return int(m.group(age_group)) - 1, _month(month) if month else None, m
    return None, None, None


_BIRTH_NUMERIC = (r"(?:born|geb\.?|geboren|née?|né le|née le|date de naissance|d\.?o\.?b\.?|date of birth|geburtsdatum)\s*:?\s*"
                  r"(?:am|on|le)?\s*(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})")
_BIRTH_AFTER = r"\b(?:am|le|on)\s+(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})\s+(?:geboren|née?|born)\b"
_BIRTH_NAMED = (r"(?:born|geb\.?|geboren|née?|date de naissance|d\.?o\.?b\.?|date of birth|geburtsdatum)\s*:?\s*(?:am|on|le)?\s*"
                r"(\d{1,2})\s*(?:\.|er|st|nd|rd|th)?\s*(" + MONTH_RX + r")\s*,?\s*((?:19|20)\d{2})\b")
# a pregnancy word that states the person's state now (a wish, a plan or a question states nothing)
_PREG_STATE = r"pregnan\w*|schwanger\w*|enceinte|incinta"
_PREG_NOT_STATED = (r"(?:werden|become|get|tomber|ob|whether|si|wish|wunsch|souhaite)\s*$", r"\s*(?:werden|zu\s+werden|\?|geplant|planned|prévue?|wish)")
_PREG_DENIED_AFTER = r"\s*(?:[:,?]\s*)?(?:nein|non|no|ausgeschlossen|exclue?|excluded|ruled\s+out)\b"
# 'schwanger? ja', 'enceinte ? oui': a question answered in the text is a statement
_PREG_CONFIRMED_AFTER = r"\s*[:?]\s*(?:ja|oui|yes)\b"


def _preg_wishes(gestation: str) -> list[tuple[int, int]]:
    """Pregnancy words that state no pregnancy: a wish or plan ('möchte schwanger werden', 'souhaite tomber enceinte',
    'wants to get pregnant') or an unanswered question ('schwanger?'). An answered question ('schwanger? nein') states."""
    out = []
    for pm in re.finditer(_PREG_STATE, gestation):
        before, after = gestation[max(0, pm.start() - 30):pm.start()], gestation[pm.end():pm.end() + 30]
        if re.match(_PREG_DENIED_AFTER, after) or re.match(_PREG_CONFIRMED_AFTER, after):
            continue
        if re.search(_PREG_NOT_STATED[0], before) or re.match(_PREG_NOT_STATED[1], after):
            out.append(pm.span())
    return out
# subject words without the pregnancy words, to tell a woman from a man
FEMALE_SUBJECT = FEMALE.replace(r"|schwanger\w*|enceinte|pregnan\w*", "")


def _age_on(bd: date, on: date = TODAY) -> int:
    return on.year - bd.year - ((on.month, on.day) < (bd.month, bd.day))


def _birth_candidates(t: str, t_rel: str) -> list:
    """Every birth date the text states for the person (a relative's birth date excluded), in order, without repeats."""
    found = []
    for rx in (_BIRTH_NUMERIC, _BIRTH_AFTER, _BIRTH_NAMED):
        for bm in re.finditer(rx, t_rel):
            if re.search(r"(?:" + RELATIVE + "|" + CHILD + r")[^.;!?]{0,25}$", t[max(0, bm.start() - 40):bm.start()]):
                continue
            if bm.lastindex == 3:
                try:
                    d = date(int(bm.group(3)), _month(bm.group(2)), int(bm.group(1))) if _month(bm.group(2)) else None
                except ValueError:
                    d = None
            else:
                d = _date_from(bm.group(1))
            if d and d <= TODAY and d not in [x for x, _ in found]:
                found.append((d, bm))
    return sorted(found, key=lambda x: x[1].start())


def _earliest_birth(patient: dict) -> date | None:
    """The earliest day the person can have been born: the birth date, else the first day the stated age allows."""
    if patient.get("birth_date"):
        try:
            return date.fromisoformat(patient["birth_date"])
        except ValueError:
            return None
    if patient.get("age_years") is not None:
        return _years_before(TODAY, patient["age_years"] + 1) + timedelta(days=1)
    return None


def _vaccine_id(kind: str) -> str:
    """A history entry's vaccine ('dT', 'PCV20', 'ppv23') as the vaccine id of /api/meta."""
    if kind == "dT":
        return "dtp_booster"
    if kind.lower().startswith(("pcv", "ppv")):
        return "pneumococcal"
    return kind


_ANAPHYLAXIS = re.compile(
    r"anaphyla\w*|allergische\w* schock\w*|schwere\w* allergische\w* reaktion\w*|choc\w* allergique\w*|"
    r"réactions? allergiques? (?:grave|sévère)s?|severe allergic reactions?|allergic shock")
_EGG = re.compile(r"\b(?:ei|eier|hühnerei\w*|eiweiss\w*|œufs?|oeufs?|eggs?)\b|\bei-?allergi\w*|hühnereiallergi\w*")
_EGG_ALLERGY = re.compile(
    r"\b(?:hühner)?ei-?allergi\w*|allergi\w*\s+(?:gegen|auf)\s+(?:hühner)?(?:ei|eier|eiweiss)\b|"
    r"allergi\w*\s+aux\s+(?:œufs?|oeufs?)|\begg\s+allerg\w*|allerg\w*\s+to\s+eggs?\b")
# a cause that is not a vaccine: bee or wasp sting, food, a drug, latex, contrast agent
_OTHER_ALLERGEN = re.compile(
    r"\b(?:biene\w*|wespe\w*|insekt\w*|stich\w*|bees?|wasps?|insects?|stings?|abeilles?|guêpes?|piqûres?|"
    r"nüsse\w*|nuss|erdnüsse\w*|erdnuss\w*|nuts?|peanuts?|arachides?|noix|lebensmittel\w*|food|aliment\w*|"
    r"penicillin\w*|pénicilline|antibiotik\w*|antibiotiques?|antibiotics?|medikament\w*|médicaments?|medications?|drugs?|"
    r"latex|kontrastmittel\w*|contrast)\b")
_VACCINE_WORD = re.compile(r"impf\w*|vaccin\w*|spritze\w*|piqûre\w*|\bshots?\b|\bjabs?\b|\bdose\w*|bestandteil\w*|"
                           r"composant\w*|component\w*")
# 'piqûre' is also the French word for an injection: an insect's piqûre is removed before the vaccine word is looked for
_INSECT_PIQURE = re.compile(r"piqûres?\s+(?:de\s+|d')\s*(?:guêpes?|abeilles?|insectes?|frelons?|bourdons?|moustiques?|"
                            r"tiques?|méduses?)")
# a fever, or a severe acute illness named in words (D01 p43, 5 c: 'schweren, akuten Erkrankung'): the intensifier is
# part of the pattern, because a mild illness does not postpone a vaccination
_FEVER = re.compile(r"\b(?:fieber(?:n|s|t|haft\w*)?|fiebrig\w*|febril\w*|fébrile\w*|fièvre|fevers?|feverish)\b|"
                    r"\b(?:akut|schwer|sehr|ernsthaft)\w*\s+(?:erkrankt|krank)\b|"
                    r"\bmaladie\s+(?:aiguë|grave)\b|\b(?:gravement|très|sévèrement|sérieusement|fortement)\s+malade\b|"
                    r"\b(?:acutely|seriously|severely|very|badly|really)\s+(?:ill|sick|unwell)\b|"
                    r"\bsevere(?:ly)?\s+(?:acute\s+)?(?:ill(?:ness)?|sick(?:ness)?)\b")
# a disease named with the word fever is not a fever today: yellow fever, Dengue-Fieber, fièvre jaune, hay fever
_FEVER_DISEASE_BEFORE = re.compile(
    r"(?:yellow|dengue|hay|typhoid|paratyphoid|scarlet|rheumatic|\bq|glandular|lassa|valley|nile|rift|ha?emorrhagic|"
    r"spotted|relapsing|marburg|ebola|enteric|gelb|typhus|zecken|pfeiffer\w*|drei[- ]?tage)[\s-]*$")
_FEVER_DISEASE_AFTER = re.compile(
    r"\s*(?:jaune|typho\w*|paratypho\w*|aphteuse|hémorragique|q\b|de\s+lassa|du\s+nil|récurrente|boutonneuse|"
    r"de\s+la\s+vallée|de\s+dengue)")
# a fever named only as what a medicine is for ('que prendre contre la fièvre ?', 'was gegen Fieber nehmen',
# 'what to take for fever') states no fever now; 'gegen ihr Fieber', 'hat Fieber, was nehmen' still do
_FEVER_AS_PURPOSE = re.compile(r"\b(?:gegen|contre|for|against)\s+(?:(?:la|le|l'|das|the|a)\s*)?$")
_MEDICINE_ASK = re.compile(r"\b(?:nehmen|einnehmen|geben|prendre|donner|take|give|medikament\w*|médicaments?|medicines?|"
                           r"medications?|mittel|sirops?|syrups?|tablette\w*|comprimés?|pills?)\b")
_NO_FEVER = re.compile(r"fieberfrei|afebril\w*|apyrétique|fever-free|without\s+(?:a\s+)?fever|sans\s+fièvre")
_PAST = re.compile(r"\b(?:hatte\w*|gehabt|letzte\w*|vorige\w*|früher\w*|vor\s+(?:\d+|einer|einem|zwei|drei|wenigen)\b|"
                   r"had|last|ago|previous\w*|earlier|avait|eu|derniers?|dernière?s?|passée?s?|précédente?s?|"
                   r"il\s+y\s+a|nach\s+der|after|après)\b")
_NOW = re.compile(r"\b(?:heute|aktuell|derzeit|jetzt|momentan|seit|anhaltend\w*|today|currently|now|right now|since|"
                  r"ongoing|aujourd'hui|actuellement|en\s+ce\s+moment|depuis)\b")  # 'seit', 'since': still ill


_CLAUSE_END = re.compile(r"[;!?]|(?<!\d)[.,]|[.,](?!\d)")  # '39,5 Grad' stays in one clause
# a joined second statement: 'keine Immunschwäche aber Anaphylaxie', 'kein Fieber und anaphylaktischer Schock'
_JOIN = re.compile(r"\b(?:aber|sondern|jedoch|und|sowie|mais|et|cependant|but|and|however|whereas)\b")
# the words that may stand between a negation and what it negates ('n'a jamais eu de choc anaphylactique', 'has never
# had an anaphylactic reaction', 'hatte noch nie einen anaphylaktischen Schock'): a closed list, so a negation of
# another fact earlier in the statement does not reach the contraindication
_FILLER = (r"(?:eu|fait|présenté|de|d'|du|des|la|le|l'|un|une|gehabt|hatte|hat|habe|einen|eine|einer|ein|eines|noch|"
           r"je|jemals|mehr|plus|had|has|have|ever|an|a|any|experienced|suffered|is|est|ist|choc|chocs|réactions?|"
           r"reactions?|reaktion|schock|shock|allergische\w*|allergic|schwere\w*|severe|sévère|grave|hohes|high|"
           r"forte|starkes|longer)")
_LOCAL_NEG = re.compile(r"\b" + NEG + r"(?:\s+|(?<='))(?:" + _FILLER + r"(?:\s+|(?<=')))*$")
# a no that answers the question: the word alone, before punctuation or the end ('? Nein.'), never the first word of
# the next statement ('? Kein Impfausweis.', '? No record.')
_ANSWER_NO = re.compile(r"\s*(?:nein|non|no|nope|never|nie|jamais|aucune?|keine?)\s*(?:[.,;!]|$)")


def _clause_bounds(t: str, m: re.Match) -> tuple[int, int]:
    """The comma-separated statement around a match: its start and end offsets."""
    a = max((x.end() for x in _CLAUSE_END.finditer(t, 0, m.start())), default=0)
    b = _CLAUSE_END.search(t, m.end())
    return a, b.start() if b else len(t)


def _clause_at(t: str, m: re.Match) -> str:
    a, b = _clause_bounds(t, m)
    return t[a:b]


def _part_at(t: str, m: re.Match) -> str:
    """The part of the statement that holds the match, between joining words: 'war gestern noch gesund und hat 39
    Grad Fieber' -> 'hat 39 Grad Fieber', so a time word of the other part does not date this one."""
    a, b = _clause_bounds(t, m)
    before = [j.end() for j in _JOIN.finditer(t, a, m.start())]
    after = _JOIN.search(t, m.end(), b)
    return t[before[-1] if before else a:after.start() if after else b]


def _denied(t: str, m: re.Match) -> bool:
    """The statement says the fact is absent: a negation just before it in its own part of the statement ('nie',
    'n'a jamais eu de', 'never had an'), or a no answering it as a question ('Anaphylaxie nach Impfung? Nein.')."""
    a, b = _clause_bounds(t, m)
    before = t[a:m.start()]
    joins = list(_JOIN.finditer(before))
    if joins:
        before = before[joins[-1].end():]
    if _LOCAL_NEG.search(before + " ") or re.match(POS_AFTER, t[m.end():m.end() + 40]):
        return True
    return t[b:b + 1] == "?" and bool(_ANSWER_NO.match(t, b + 1))


def _contraindication_facts(t: str, patient: dict, ev: dict, span) -> None:
    """D01 p43, 5 c: anaphylaxis after an earlier vaccination or to a vaccine component (severe_vaccine_reaction), a
    severe acute illness today (acute_illness: the vaccination is postponed), and an egg allergy. Anaphylaxis to a
    cause that is not a vaccine (a sting, a food, a drug) is not read; anaphylaxis to egg is read as both, because
    egg protein can be a vaccine component. A fever in the past or after an earlier vaccination is not acute now."""
    for m in _ANAPHYLAXIS.finditer(t):
        clause = _clause_at(t, m)
        if _denied(t, m):
            patient.setdefault("severe_vaccine_reaction", False)
            continue
        egg = _EGG.search(clause)
        if egg:
            patient["egg_allergy"] = True
            ev["egg_allergy"] = span(m)
        elif _OTHER_ALLERGEN.search(clause) and not _VACCINE_WORD.search(_INSECT_PIQURE.sub(" ", clause)):
            continue
        patient["severe_vaccine_reaction"] = True
        ev["severe_vaccine_reaction"] = span(m)
        break
    m = _EGG_ALLERGY.search(t)
    if m and not _negated(t, m.start(), m.end()) and "egg_allergy" not in patient:
        patient["egg_allergy"] = True
        ev["egg_allergy"] = span(m)
    for m in _FEVER.finditer(t):
        if _FEVER_DISEASE_BEFORE.search(t[max(0, m.start() - 25):m.start()]) or _FEVER_DISEASE_AFTER.match(t, m.end()):
            continue
        clause = _clause_at(t, m)
        if _FEVER_AS_PURPOSE.search(t[_clause_bounds(t, m)[0]:m.start()]) and _MEDICINE_ASK.search(clause):
            continue
        if _NO_FEVER.search(clause) or _denied(t, m):
            patient["acute_illness"] = False
            ev["acute_illness"] = span(m)
            continue
        part = _part_at(t, m)
        if _PAST.search(part) and not _NOW.search(part):
            continue
        patient["acute_illness"] = True
        ev["acute_illness"] = span(m)
        break


def extract(question: str) -> dict:
    """Return {"language", "vaccines", "out_of_scope", "patient", "evidence": {fact: words}, "open": [...],
    "dates": [(history index, first day, last day)]}."""
    t = question.lower().replace("’", "'")
    italian = _italian(t)
    if italian:
        t = _from_italian(t)
    t = _repair_vaccine_typo(t)  # offsets still index the original question
    same = len(t) == len(question)

    def span(m, g=0) -> str:
        """The whole words a match touches, as written in the question."""
        a, b = m.start(g), m.end(g)
        while a > 0 and t[a - 1].isalnum():
            a -= 1
        while b < len(t) and t[b].isalnum():
            b += 1
        return (question if same else t)[a:b].strip()

    def _due_word(dm) -> bool:
        """'ET 12.03.2027' is the German due date; the French 'et' ('le 01.10.2026 et le 01.11.2026') is 'and'."""
        w = re.match(r"\w+", t[dm.start():])
        return not (w and w.group() == "et") or (same and question[dm.start():dm.start() + 2] == "ET") or _detect_lang(t) == "de"

    ev = {}
    patient: dict = {}
    other_people = _other_people(t) + [entry.span() for entry in _RELATIVE_ENTRY.finditer(t)]
    proxy = re.search(r"\b(?:fragt\s+für|asks?\s+for|demande\s+pour)\s+(?=" + RELATIVE + r")", t)
    if proxy:
        other_people.append((0, proxy.end()))
    t_rel = _mask(_relative_sentences(t), other_people)
    fact_conflicts = []
    # two different birth dates of the person ('geb. 02.02.1971 ... laut Karte geboren am 03.02.1975'): a stated age that fits only
    # one of them decides; otherwise neither is read and the pharmacist is asked which is right
    births = _birth_candidates(t, t_rel)
    birth_conflict = False
    if len(births) > 1:
        stated = {a for a, _ in _ages(t_rel)}
        fit = [(d, bm) for d, bm in births if len(stated) == 1 and next(iter(stated)) == _age_on(d)]
        if len(fit) != 1:
            birth_conflict = True
            fact_conflicts.append({"field": "birth_date", "item": "conflict", "words": [span(bm) for _, bm in births],
                                   "options": [d.isoformat() for d, _ in births]})
    # birth date or age
    m = re.search(r"(?:born|geb\.?|geboren|née?|né le|née le|date de naissance|d\.?o\.?b\.?|date of birth|geburtsdatum)\s*:?\s*(?:am|on|le)?\s*(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})", t_rel) or \
        re.search(r"\b(?:am|le|on)\s+(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})\s+(?:geboren|née?|born)\b", t_rel)
    if m and re.search(r"(?:" + RELATIVE + "|" + CHILD + r")[^.;!?]{0,25}$", t[max(0, m.start() - 40):m.start()]):
        m = None  # 'my son was born on ...'
    bd = _date_from(m.group(1)) if m else None
    if not bd:
        m = re.search(r"(?:born|geb\.?|geboren|née?|date de naissance|d\.?o\.?b\.?|date of birth|geburtsdatum)\s*:?\s*(?:am|on|le)?\s*"
                      r"(\d{1,2})\s*(?:\.|er|st|nd|rd|th)?\s*(" + MONTH_RX + r")\s*,?\s*((?:19|20)\d{2})\b", t_rel)
        if m and re.search(r"(?:" + RELATIVE + "|" + CHILD + r")[^.;!?]{0,25}$", t[max(0, m.start() - 40):m.start()]):
            m = None
        if m and _month(m.group(2)):
            try:
                bd = date(int(m.group(3)), _month(m.group(2)), int(m.group(1)))
            except ValueError:
                bd = None
    if not bd:
        bd, m = _short_birth_date(t_rel)
    if not bd:
        bd, m = _turns(t_rel)
    if birth_conflict:
        bd = m = None
    elif len(births) > 1:
        bd, m = next((d, bm) for d, bm in births if _age_on(d) in {a for a, _ in _ages(t_rel)})
    if m and bd:
        patient["birth_date"] = bd.isoformat()
        ev["birth_date"] = span(m)
        stated = {a for a, _ in _ages(t_rel)}  # '67F ... Born 05 Dec 1959': a stated age that agrees is kept beside it
        if len(stated) == 1 and next(iter(stated)) == TODAY.year - bd.year - ((TODAY.month, TODAY.day) < (bd.month, bd.day)):
            patient["age_years"] = next(iter(stated))
            ev["age_years"] = str(patient["age_years"])
    else:
        ages = _ages(t_rel)
        # 'My brother, 71, ...' / 'Ma sœur, qui a 68 ans': a relative's age right after the relative is not the patient's
        own = [(a, am) for a, am in ages
               if not re.search(RELATIVE + r"[^.;!?]{0,20}$", t[max(0, am.start() - 40):am.start()])]
        if own and len({a for a, _ in own}) == 1 and len(own) < len(ages):
            ages = own
        elif ages and not own and re.search(r"\b(?:cliente?|kundin|kunde|patient\w*|customer|client)\b", t):
            ages = []  # 'Ma cliente ... Son mari, 82 ans': the only age is a relative's, and the patient is someone else
        if ages and len({a for a, _ in ages}) == 1:  # two different ages: leave it to the pharmacist
            patient["age_years"] = ages[0][0]
            ev["age_years"] = span(ages[0][1])
            months = {_month(m.group()): age_match for _, age_match in ages
                      if (m := re.search(MONTH_RX, age_match.group()))}
            if len(months) == 1:
                month, age_match = next(iter(months.items()))
                patient["birth_month"] = month
                ev["birth_month"] = span(age_match)
    if "birth_date" not in patient:
        upcoming_age, birthday_month, upcoming = _upcoming_age(t_rel)
        if upcoming and patient.get("age_years", upcoming_age) == upcoming_age:
            patient["age_years"] = upcoming_age
            ev.setdefault("age_years", span(upcoming))
            if birthday_month:
                patient["birth_month"] = birthday_month
                ev["birth_month"] = span(upcoming)
    if "age_years" in patient and "birth_date" not in patient:
        birthday, bm = _birthday_for_stated_age(t_rel, patient["age_years"])
        if birthday:
            patient["birth_date"] = birthday.isoformat()
            ev["birth_date"] = span(bm)
    # a birth year alone ("Jahrgang 1961", "née en 1961", "born in 1961") is a period: the first day is evaluated and
    # the overlay in ask() evaluates the last day, so a verdict that turns inside the year is asked, never guessed
    birth_year = None
    if "birth_date" not in patient and "age_years" not in patient and not birth_conflict:
        m = re.search(r"(?:\bjahrgang|\bjg\.|(?<!\w)\*|\bgeboren(?:\s+im\s+jahr?)?|\bgeb\.|\bn[ée]e?\s+en|\bborn\s+in|"
                      r"\byear\s+of\s+birth|\bann[ée]e\s+de\s+naissance)\s*:?\s*((?:19|20)\d{2})\b", t)
        if m and 1900 <= int(m.group(1)) <= TODAY.year:
            y = int(m.group(1))
            birth_year = [date(y, 1, 1).isoformat(), min(date(y, 12, 31), TODAY).isoformat()]
            patient["birth_date"] = birth_year[0]
            ev["birth_date"] = span(m)
    pharmacy_canton, pharmacy_m = _pharmacy_canton(t, question)
    t_home = t if not pharmacy_m else t[:pharmacy_m.start()] + " " * (pharmacy_m.end() - pharmacy_m.start()) + t[pharmacy_m.end():]
    # canton: two-letter code in the original case, else a name
    for m in re.finditer(r"\b([A-Z]{2})\b", question):
        if pharmacy_m and pharmacy_m.start() <= m.start() < pharmacy_m.end():
            continue
        if m.group(1) in CODES:
            patient["canton"] = m.group(1)
            ev["canton"] = m.group(0)
            break
    if "canton" not in patient:
        # a relative's place is not the patient's when the speaker asks for themselves ('I'm 52. Dad lives in Muri bei
        # Bern. Could I get ...'); when the question is about the relative ('mon père ... habite à Genève. Peut-il ...'),
        # the relative is the patient and the place stands
        self_ask = re.search(r"\b(?:i|i'm|ich|je|me|mich|mir|moi|myself|selbst)\b|\bj'", t)
        # (an unpunctuated 'min vater ... wohnt z herisau ich wohne z teufe' ends the relative's part at the first person)
        t_place = re.sub(RELATIVE + r"(?:(?!" + FIRST_PERSON + r")[^.;!?,])*", lambda x: " " * len(x.group()), t_home) if self_ask else t_home
        # a stay, a holiday or a trip elsewhere ('séjour prévu à Davos', 'Ferien in Zermatt', 'on holiday in Lugano')
        t_place = re.sub(r"\b(?:séjour\w*|vacances|ferien|urlaub|holidays?|vacation|trip|reise\w*|voyage\w*|travel\w*|"
                         r"spending\s+the\s+(?:winter|summer|holidays?)|passe\s+l'hiver|verbringt\s+den\s+winter)\b"
                         r"(?:\s+(?:prévu\w*|planned|geplant\w*|nach|to|en|in|à|au|aux|à\s+la|in\s+the|im|ins))*\s+[\w'-]+(?:\s+[\w'-]+)?",
                         lambda x: " " * len(x.group()), t_place)
        best = None
        homes = [(mm, _HOME_NAMES[mm.group(1) or mm.group(2)]) for mm in HOME_RX.finditer(t_place)]
        if homes and len({c for _, c in homes}) == 1:
            best = (homes[0][1], homes[0][0].group(1) or homes[0][0].group(2), homes[0][0])
        for code, names in ({} if best else CANTON_NAMES).items():
            for n in names:
                mm = re.search(r"(?<![\w-])" + re.escape(n) + r"(?![\w-])", t_place)
                if mm and (best is None or len(n) > len(best[1])):
                    best = (code, n, mm)
        if not best:
            hits = [(mm, _PLACE_NAMES[mm.group(1)]) for mm in PLACE_RX.finditer(t_place)]
            if hits and len({c for _, c in hits}) == 1:
                best = (hits[0][1], hits[0][0].group(1), hits[0][0])
        if best:
            patient["canton"] = best[0]
            ev["canton"] = span(best[2])
        else:
            hits = [(mm.start(), code, mm) for code, rx in DEMONYMS.items() for mm in [re.search(r"\b(?:" + rx + r")\b", t_home)] if mm]
            if len({c for _, c, _ in hits}) == 1:
                patient["canton"] = hits[0][1]
                ev["canton"] = span(hits[0][2])
    # the pharmacy's canton decides what the pharmacy may do (its cantonal rules, T01); a different home canton is kept
    home_canton = None
    if pharmacy_canton:
        if patient.get("canton") and patient["canton"] != pharmacy_canton:
            home_canton = {"canton": patient["canton"], "words": ev["canton"]}
            patient["home_canton"] = home_canton["canton"]
        patient["canton"] = pharmacy_canton
        ev["canton"] = span(pharmacy_m)
        # D01 p22: the whole of Switzerland except Ticino is a TBE risk area, and the vaccination is recommended for
        # people 'die in einem Risikogebiet wohnen': a person living outside Ticino at a Ticino pharmacy lives in one
        if pharmacy_canton == "TI" and home_canton and home_canton["canton"] != "TI":
            patient["stays_in_tbe_area"] = True
            ev["stays_in_tbe_area"] = home_canton["words"]
    # D01 p22: a Ticino resident can still be exposed during time spent in a risk area.
    if patient.get("canton") == "TI" and "stays_in_tbe_area" not in patient:
        m = re.search(r"\b(?:wandert?|randonne\w*|hikes?)\b[^.!?;]{0,80}?\b(?:urner\s+wald|canton\s+d'uri)\b", t)
        if m and not _negated(t, m.start(), m.end()) and not re.search(r"\b(?:nicht|pas|never|nie|jamais)\b", m.group()):
            patient["stays_in_tbe_area"] = True
            ev["stays_in_tbe_area"] = span(m)
        elif m := re.search(r"\b(?:keine?|no|pas de|aucun\w*|ni)\s+(?:\w+\s+){0,2}?(?:reise\w*|voyages?|travel\w*|trips?)\b|"
                            r"bleibe?\s+hier|reste ici|stays? (?:here|home)", t):
            patient["stays_in_tbe_area"] = False
            ev["stays_in_tbe_area"] = span(m)
    # vaccines outside the eight (checked first: 'Meningokokken B' is not ACWY, 'encéphalite japonaise' not TBE)
    oos, oos_spans = [], []
    for name, (pat, _labels) in OUT_OF_SCOPE.items():
        mm = re.search(pat, t)
        if mm:
            oos.append({"vaccine": name, "words": span(mm), "pointer": _pointer(name)})
            oos_spans.append((mm.start(), mm.end()))
    # a trip abroad: one travel item, unless a travel vaccine already points to the travel-medicine consultation
    trip = None
    if not any(o["pointer"]["kind"] == "travel" for o in oos):
        for tm in list(re.finditer(ABROAD, t)) + list(re.finditer(TRAVEL, t)):
            if _negated(t, tm.start(), tm.end()):
                continue
            if re.fullmatch(ABROAD, tm.group()):
                trip = (tm.start(), tm.end())
                break
            # the first place word after the travel word, skipping a month ('fliegt im März nach Vietnam')
            tail = re.split(r"[.;!?]", t[tm.end():tm.end() + 70])[0]
            for dest in re.finditer(TRAVEL_TO_ONE, tail):
                if len(tail[:dest.start()].split()) > 4:
                    break
                a, b = tm.end() + dest.start(1), tm.end() + dest.end(1)
                word = dest.group(1)
                if re.fullmatch(MONTH_RX, word):
                    continue
                upper = (question if same else t)[a:a + 1].isupper()
                if upper and word not in _HOME_NAMES and word not in _NOT_A_PLACE:
                    trip = (tm.start(), b)
                break
            if trip:
                break
        if trip:
            words = (question if same else t)[trip[0]:trip[1]].strip()
            oos.append({"vaccine": "travel_vaccines", "words": words, "pointer": _pointer("travel_vaccines")})
    # a confirmed COVID-19 infection and its date (the latest one counts); its words are blanked for every scanner below
    t_read = t
    infs = _infections(t)
    own = [(v, a, b) for v, a, b in infs if v]
    if own:
        v, a, b = max(own, key=lambda x: x[0][:7] + ("-00" if len(x[0]) == 7 else x[0][7:]))
        last_day = v if len(v) == 10 else v + "-31"  # a month: compared as text, any day of it counts
        if not (patient.get("birth_date") and last_day < patient["birth_date"]):  # never a value the engine refuses
            patient["covid19_infection"] = v
            ev["covid19_infection"] = (question if same else t)[a:b].strip()
    for _, a, b in infs:
        t = t[:a] + " " * (b - a) + t[b:]
    # vaccines asked about, in order of mention (a word negated as 'ni MenACWY ni ...' still names the vaccine asked)
    found = []
    for v, words in VACCINE_WORDS.items():
        hits = [mm for w in words for mm in re.finditer(r"(?<![\w-])" + re.escape(w) + GERMAN_SUFFIX + r"(?![\w])", t)
                if not any(a <= mm.start() < b for a, b in oos_spans) and not _illness(t, mm)
                and not (w in ILLNESS_NAMES and not _vaccine_beside(t, mm))]
        if hits:
            first = min(hits, key=lambda mm: mm.start())
            found.append((first.start(), v, span(first)))
    vaccines = [v for _, v, _ in sorted(found)]
    if vaccines:
        ev["vaccines"] = " + ".join(w for _, _, w in sorted(found))
    # sex and pregnancy, read with a relative's clause blanked ('His wife is 31 weeks pregnant', 'sa femme est enceinte')
    t_all = t
    blank = lambda x: " " * len(x.group())
    t_clause = _mask(_relative_sentences(t), other_people)
    t = t_clause
    # 'pt 58 m ..., Frau schwanger 31+2', 'he asks; wife is 30 weeks pregnant': a male patient's partner is the pregnant one
    if re.search(r"(?:^|[\s,;(])\d{2}\s?m(?=[\s,;)]|$)|\b(?:pat|pt)\.?\s+(?:\d{1,3}\s+)?m\b|\b(?:male|man|homme|herr|mr|monsieur)\b|"
                 + MALE_PRONOUN, t) and not re.search(FEMALE_PRONOUN + r"|\b(?:patientin|patiente|kundin|cliente)\b", t):
        t = re.sub(r"\b(?:frau|ehefrau|wife|femme|épouse|partner\w*|freundin|girlfriend|copine|compagne)\b(?:[^.;!?,]|(?<=\d)\.(?=\d|\s*(?:ssw|schwangerschaftswoche|woche|wochen|semaine|lebensjahr|monat)))*", blank, t)
    # A gestational week can date a dose or describe the patient now. Keep the two uses separate.
    pertussis_statements = list(_pertussis_statements(t))
    dose_weeks = [(start + w.start(), start + w.end()) for start, _, weeks, _ in pertussis_statements for w in weeks]
    gestation = _mask(_OTHER_PREGNANCY.sub(blank, t), dose_weeks)
    wishes = _preg_wishes(gestation)
    m = re.search(r"pregnan\w*|schwanger\w*|enceinte|grossesse|\bssw\b|"  # 'SSW' is the pregnancy week
                  r"(?<=\d)\s*sa\b|\b\d{1,2}\s+sa\s*\+|\b\d{1,2}(?:e|ème|eme)\s+semaine\b|"  # '24 SA' (semaines d'aménorrhée)
                  r"(?:terme|accouchement)\s+prévu|geburtstermin|\bet\s+(?:am|ist|ca\.?)\s+\d|\bdue\s+(?:date|on|in)\b",
                  _mask(gestation, wishes))  # 'möchte schwanger werden' states no pregnancy
    if not m and (re.search(FEMALE, t) or re.search(FEMALE_PRONOUN, t)):
        m = re.search(r"(?<![\d.,/])\d{1,2}\s*\+\s*[0-6](?![\d%]|[.,/]\d)", gestation)  # a woman at '22+6': the gestational age
    due_span = None
    preg_conflict = None
    if m:
        neg = _negated(t, m.start(), m.end())
        stated = {}
        for pm in re.finditer(_PREG_STATE, gestation):
            before, after = gestation[max(0, pm.start() - 30):pm.start()], gestation[pm.end():pm.end() + 30]
            if pm.span() in wishes:
                continue
            denied = _negated(gestation, pm.start(), pm.end()) or bool(re.match(_PREG_DENIED_AFTER, after))
            # the statement's own words: from the clause start ('nicht schwanger', 'en fait enceinte')
            a = max(max(gestation.rfind(c, 0, pm.start()) for c in ",;.:!?") + 1, pm.start() - 40)
            stated.setdefault(not denied, (question if same else t)[a:pm.end()].strip())
        if len(stated) == 2:
            # 'zuerst nicht schwanger, dann doch schwanger in Woche 15': read neither; the week and due date are kept for
            # the 'pregnant' reading the question evaluates
            preg_conflict = {"field": "pregnant", "item": "conflict", "words": [stated[False], stated[True]]}
            neg = False
        elif stated:
            # one polarity stated ('möchte schwanger werden, nicht schwanger', 'schwanger? nein'): that statement decides,
            # not the first pregnancy word
            neg = not next(iter(stated))
        patient["pregnant"] = not neg
        ev["pregnant"] = span(m)
        gestation = NUMBER_WORD_RX.sub(lambda x: str(NUMBER_WORDS[x.group(1)]).ljust(len(x.group(1))), gestation)
        gestation = re.sub(r"(?<=\d)(\s+)(completed|full|vollendete\w*|abgeschlossene\w*|complètes?|révolues?)(?=\s+(?:semaines?|weeks?|wochen?))",
                           blank, gestation)
        # A week with its day is more precise than an ordinal or plain week.
        w = min(_GESTATION.finditer(gestation), default=None,
                key=lambda g: (g["day"] is None and g["days"] is None, g["ordinal"] is None))
        if w and patient["pregnant"]:
            week, day = _gestation_value(w)
            if 1 <= week <= 42:
                patient["pregnancy_week"] = week
                ev["pregnancy_week"] = span(w)
                if day is not None:
                    patient["pregnancy_day"] = day
                    ev["pregnancy_day"] = span(w)
        d = next((x for x in re.finditer(r"\b(?:due|termin|terme|et|geburtstermin|accouchement|dpa)\D{0,15}?"
                                         r"(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})", t) if _due_word(x)), None) \
            if patient["pregnant"] else None
        dd = _date_from(d.group(1)) if d else None
        if d and dd:
            patient["due_date"] = dd.isoformat()
            ev["due_date"] = span(d)
            due_span = d.span()
        elif patient["pregnant"]:
            d = next((x for x in re.finditer(r"\b(?:due|termin|terme|et|geburtstermin|accouchement)\D{0,15}?(\d{1,2})\.\s?(\d{1,2})\.?(?![\d.])",
                                             t) if _due_word(x)), None)
            mo = None if d else next((x for x in re.finditer(r"\b(?:due|termin|terme|et|geburt\w*|accouchement)\D{0,20}?(?:(\d{1,2})\.?\s*(?:er\s+)?)?" + "(" + MONTH_RX + r")"
                                          r"(?:\s+(\d{1,2})(?:st|nd|rd|th)?\b,?)?(?:\s+((?:19|20)\d{2})\b)?", t) if _due_word(x)), None)
            day = month = given_year = None
            if d:
                day, month = int(d.group(1)), int(d.group(2))
            elif mo:
                month = _month(mo.group(2))
                day = int(mo.group(1) or mo.group(3)) if (mo.group(1) or mo.group(3)) else None  # '9. April', 'January 23'
                given_year = int(mo.group(4)) if mo.group(4) else None
            if month and 1 <= month <= 12:
                year = given_year or TODAY.year + (1 if (month, day or 15) < (TODAY.month, TODAY.day) else 0)
                try:
                    patient["due_date"] = date(year, month, day or 15).isoformat()
                    ev["due_date"] = span(d or mo) + ("" if day else " (mid-month assumed)")
                    due_span = (d or mo).span()
                except ValueError:
                    pass
        if preg_conflict:
            preg_conflict["if_true"] = {k: patient.pop(k) for k in ("pregnancy_week", "pregnancy_day", "due_date") if k in patient}
            for k in ("pregnant", "pregnancy_week", "pregnancy_day", "due_date"):
                ev.pop(k, None)
            patient.pop("pregnant")
    delivery_pattern = re.compile(r"\b(?:entbunden|accouché[e]?|gave birth|geboren|"
                                  r"(?:gestern|heute|yesterday|hier)\s+(?:einen?\s+)?kaiserschnitt)\b")
    delivery = next(((start, words, d) for start, words in _fact_clauses(t)
                     if (d := delivery_pattern.search(words)) and not _fact_negated(words, d)
                     and not _UNCONFIRMED_EVENT.search(words)
                     and (d.group() != "geboren" or re.search(r"\bhat\b", words[:d.start()]))), None)
    if delivery:
        start, words, mention = delivery
        d = delivery_pattern.search(t, start + mention.start(), start + mention.end())
        patient["pregnant"] = False
        preg_conflict = None  # a delivery settles it
        for field in ("pregnancy_week", "pregnancy_day", "due_date"):
            patient.pop(field, None)
            ev.pop(field, None)
        ev["pregnant"] = span(d)
        timing = re.search(r"\b(?:gestern|heute|yesterday|hier|aujourd'hui)\b|"
                           r"(?:vor|il y a)\s+(\d{1,2})\s+(wochen?|semaines?|tag\w*|jours?)\b|"
                           r"\b(\d{1,2})\s+(weeks?|days?)\s+ago\b",
                           words)
        if timing:
            count = timing.group(1) or timing.group(3)
            unit = timing.group(2) or timing.group(4) or ""
            days = (int(count) * (7 if unit.startswith(("w", "s")) else 1) if count
                    else 0 if timing.group() in ("heute", "aujourd'hui") else 1)
            if days <= 28:
                patient["delivery_date"] = (TODAY - timedelta(days=days)).isoformat()
                ev["delivery_date"] = span(d)
    if "pregnant" not in patient and not preg_conflict:
        # French 'son' is the possessive ('son carnet'), not the English noun
        male_rx = (MALE.replace("|son|", "|") if _detect_lang(t) == "fr" else MALE) + r"|\b\d{1,3}[- ]jähriger\b"
        male = next((x for x in re.finditer(male_rx, t) if not re.search(RELATIVE + r"$", t[max(0, x.start() - 12):x.end()])), None) \
            or re.search(MALE_PRONOUN, t) or re.search(
            r"\b\d{1,3}\s*(?:j|jahre?|ans|y|yo|yrs?)?\.?\s*,\s*(?:m|h)\b(?![.'’]?\w)|\b(?:mr|hr)\b\.?|\bm\.\s+(?=[a-zà-ÿ]{2,})|"
            r"\brésident\b|\bdialysé\b|\b(?:pour|avec|chez) lui\b|(?:^|[\s,;(])\d{2}\s?m(?=[\s,;)]|$)|\b(?:pat|pt)\.?\s+m\b|"
            r"werdende[rn]?\s+(?:vater|vatter|papi|papa)|futur\s+papa|expectant\s+father|father-to-be|dad-to-be", t) or re.search(
            # "I'm her husband": read on the full text, since the relative's clause is blanked above
            r"\bi'?m\s+(?:her|the|his)\s+(?:husband|partner|father|boyfriend|dad)\b|\bje\s+suis\s+(?:son|le)\s+(?:mari|conjoint|père|compagnon)\b|"
            r"\bich\s+bin\s+(?:ihr|der)\s+(?:mann|partner|vater|freund)\b", t_all)
        female = re.search(FEMALE, t) or re.search(FEMALE_PRONOUN, t)
        if male and not female:
            patient["pregnant"] = False
            ev["pregnant"] = span(male)
    elif patient.get("pregnant"):
        # 'Mann 45, schwanger': a pregnancy stated for a person the text names only as a man is not read; the pharmacist
        # is asked
        male_rx = (MALE.replace("|son|", "|") if _detect_lang(t) == "fr" else MALE) + r"|\b\d{1,3}[- ]jähriger\b"
        male = next((x for x in re.finditer(male_rx, t) if not re.search(RELATIVE + r"$", t[max(0, x.start() - 12):x.end()])), None)
        if male and not re.search(FEMALE_SUBJECT, t) and not re.search(FEMALE_PRONOUN, t):
            preg_conflict = {"field": "pregnant", "item": "conflict", "kind": "male", "words": [span(male), ev.get("pregnant", "")],
                             "if_true": {k: patient.pop(k) for k in ("pregnancy_week", "pregnancy_day", "due_date") if k in patient}}
            for k in ("pregnant", "pregnancy_week", "pregnancy_day", "due_date"):
                ev.pop(k, None)
            patient.pop("pregnant")
    if preg_conflict:
        fact_conflicts.append(preg_conflict)
    t = t_clause
    # nursing home ('I schaffe im Altersheim', 'works at a care home': staff, not a resident)
    m = next((x for x in re.finditer(r"pflegeheim|altersheim|nursing home|care home|\bems\b|établissement médico-social|home médicalisé|"
                                     r"long-term care", t)
              if not re.search(r"\b(?:arbeit\w*|schaff\w*|work\w*|travaill\w*|employ\w*|angestellt\w*|staff|pflegefach\w*|"
                               r"nurse|infirmi\w*)\b[^.;!?,]{0,25}$", t[max(0, x.start() - 40):x.start()])), None)
    if m:
        patient["nursing_home_resident"] = True
        ev["nursing_home_resident"] = span(m)
    _contraindication_facts(t, patient, ev, span)
    # health: definite codes, then graded ones (negated words skipped)
    conds, cond_ev, open_items, negated = [], [], [], []
    diabetes_controlled = False
    for code, pat in CONDITION_WORDS:
        for mm in re.finditer(pat, t):
            if _negated(t, mm.start(), mm.end()):
                negated.append(span(mm))
                continue
            if _hedged(t, mm.start()):
                if code not in conds and not any(code in o["candidates"] for o in open_items):
                    open_items.append({"item": code, "words": span(mm), "candidates": [code]})
                break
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
                       if gm and not _negated(window, gm.start(), gm.end())), None)
        if all(_hedged(t, x.start()) for x in re.finditer(pat, t) if not _negated(t, x.start(), x.end())):
            # 'vielleicht COPD': every grade the risk lists tell apart is a candidate, none is read as present
            open_items.append({"item": item, "words": span(mm), "candidates": list(dict.fromkeys(certain + candidates))})
            continue
        cond_ev.append(span(mm))
        mild_asthma = False
        if item == "asthma":
            around_asthma = re.split(r"[,;!?]|\b(?:aber|mais|but)\b", t[:mm.start()])[-1] + mm.group() + \
                re.split(r"[,;!?]|\b(?:aber|mais|but)\b", t[mm.end():])[0]
            explicit_severity = re.search(
                r"\b(?:schwer\w*|severe)\s+asthma\w*|asthm\w*\s+(?:sévère|severe|schwer\w*)\b", around_asthma)
            rsv_therapy = re.search(r"biologi(?:ka|cs?)|biothérap\w*|exazerbation\w*|exacerbation\w*", around_asthma)
            inhaled = re.search(r"inhala\w*|inhaled|inhalés?|\bics\b", around_asthma)
            mild_asthma = bool(inhaled or re.search(
                r"\b(?:leicht\w*|mild)\s+asthma\w*|asthm\w*\s+(?:léger|mild|leicht\w*)\b", around_asthma))
            for match, code in ((explicit_severity, "asthma_severe"), (rsv_therapy, "asthma_rsv_risk")):
                if match and not _negated(around_asthma, match.start(), match.end()):
                    conds.append(code)
            # Drug names alone do not turn inhaled asthma treatment into systemic immunosuppression.
            if inhaled and "immunosuppressive_therapy" in conds and not re.search(
                    r"methotrex\w*|\bmtx\b|biologi\w*|prednis\w*|azathioprin\w*|\b(?:immunosuppress|immunsuppress)\w*|"
                    + IMMUNOSUPPRESSANT_DRUGS, t):
                conds.remove("immunosuppressive_therapy")
        if item == "diabetes" and graded is None:
            for window in windows:
                hba1c = re.search(r"\bhba1c\s*[:=]?\s*(\d+(?:[.,]\d+)?)(?!\d|[.,]\d)(?!\s*mmol)\s*%?", window)
                no_complications = re.search(r"\b(?:kein\w*|no|sans|pas de)\s+"
                                             r"(?:komplikation\w*|complications?|organschad\w*)\b", window)
                if hba1c and no_complications and float(hba1c.group(1).replace(",", ".")) < 8:
                    diabetes_controlled = True
                    break
        if item == "diabetes" and graded == "diabetes_uncontrolled" and re.search(
                TYPE1_DIABETES, t):
            graded = "diabetes_type1_uncontrolled"
        if graded:
            for c in [graded] + [c for c in certain if c != graded and not (item == "copd" and graded == "copd_severe")]:
                if c not in conds:
                    conds.append(c)
        else:
            conds.extend(c for c in certain if c not in conds)
            if not (mild_asthma or (item == "diabetes" and diabetes_controlled)):
                cands = [c for c in candidates if c not in certain]
                if item == "diabetes" and not re.search(TYPE2_DIABETES, t):
                    cands.append("diabetes_type1_uncontrolled")  # a herpes zoster indication from 50 (D01 p24)
                open_items.append({"item": item, "words": span(mm), "candidates": cands})
    # 'Herzinfarkt am 01.02.2026', 'heart attack in March 2026': a dated infarct inside the 12 months before today is the
    # recent-infarct group; a month that straddles the boundary stays the general one
    if "post_mi" in conds and "mi_last_12_months" not in conds:
        for mi in re.finditer(r"herzinfarkt\w*|heart attack|myocardial infarction|infarctus|crise cardiaque|herzattacke", t):
            rel = re.search(r"(?:vor|il y a)\s+(\d{1,2}|einem|einer|un|une)\s+(monat\w*|mois|woche\w*|semaines?|tag\w*|jours?)|"
                            r"(\d{1,2}|a|one)\s+(months?|weeks?|days?)\s+ago", t[mi.end():mi.end() + 30])
            near = t[mi.end():mi.end() + 30]
            if not re.search(r"\d{1,2}[./]\d{1,2}[./](?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2}|(?:19|20)\d{2}\b", near):
                near = t[max(0, mi.start() - 30):mi.start()]  # 'am 6.12.2025 einen Herzinfarkt' 
            dm = re.search(r"\d{1,2}[./]\d{1,2}[./](?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2}", near)
            mm_ = None if dm else re.search(r"(?:(\d{1,2})\.?\s*(?:er\s+)?)?(" + MONTH_RX + r")\s+((?:19|20)\d{2})\b", near)
            when = _date_from(dm.group()) if dm else None
            first = when
            if mm_ and _month(mm_.group(2)):
                mth, yr = _month(mm_.group(2)), int(mm_.group(3))
                try:
                    first = when = date(yr, mth, int(mm_.group(1))) if mm_.group(1) else date(yr, mth, 1)
                except ValueError:
                    first = None
            if rel:
                n_, unit_ = (rel.group(1), rel.group(2)) if rel.group(1) else (rel.group(3), rel.group(4))
                n_ = int(n_) if n_.isdigit() else 1
                days_ = n_ * (30 if unit_[0] == "m" else 7 if unit_[0] in "ws" else 1)
                first = TODAY - timedelta(days=days_) if days_ <= 330 else None
            if first and first <= TODAY and (TODAY - first).days <= 365:
                conds[conds.index("post_mi")] = "mi_last_12_months"
                cond_ev.append(span(mi) + " " + (rel or dm or mm_).group())
                break
    # COVID-19 counts heart failure only with NT-proBNP above 125 pg/ml or a cardiomyopathy (D01 p29, D02 4.16):
    # the lab name alone decides nothing, a stated value or a stated cardiomyopathy does
    cardio = re.search(r"(?:kardiomyopath|cardiomyopath)\w*", t)
    cardio_neg = re.search(r"\b(?:kein\w*|no|not|without|ohne|sans|pas\s+de|aucune?)\s+(?:\w+\s+){0,2}?"
                           r"(?:kardiomyopath|cardiomyopath)\w*", t)
    bnp = re.search(r"(?:nt.?pro.?bnp|\bbnp)\W{0,3}(?:\w+\W{1,3}){0,2}?(\d+(?:[.,]\d+)?|erhöht\w*|elevated|élevée?|high|hoch|"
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
            conds[conds.index("hiv")] = "hiv_cd4_low"  # the specific group replaces the generic one
        else:
            patient["immunodeficiency"] = "moderate"
            ev["immunodeficiency"] = span(cd4)
    # a stated intensity of immunosuppression fixes the level (D01 p24: low-dose methotrexate from 50, strong from 18)
    low = re.search(r"niedrig\s*dosiert\w*|low[- ]dose|faible dose|petite dose|basse dose", t)
    high = re.search(r"hoch\s*dosiert\w*|high[- ]dose|forte dose|haute dose|jak[- ]?inhib\w*|stark immunsupp\w*|intensive?\w* immun\w*|"
                     + JAK_INHIBITORS + "|" + B_CELL_DEPLETING, t)
    sustained_prednisone = re.search(
        r"\bpredniso[nl]\w*\s+(\d+(?:[.,]\d+)?)\s*mg\s+(?:täglich|daily|par jour)\s+"
        r"(?:seit|for|depuis)\s+(\d+)\s+(monat\w*|months?|mois|wochen?|weeks?|semaines?|tag\w*|days?|jours?)\b", t)
    if sustained_prednisone and not _negated(t, sustained_prednisone.start(), sustained_prednisone.end()):
        amount, duration, unit = sustained_prednisone.groups()
        days = int(duration) * (28 if unit.startswith("m") else 7 if unit.startswith(("w", "s")) else 1)
        if float(amount.replace(",", ".")) > 20 and days > 14:
            high = sustained_prednisone
    # two different immunosuppressants together are a combination therapy (D01 p30 footnote): severe
    if not high:
        named = {}
        for dm in re.finditer(r"\b(?:" + IMMUNOSUPPRESSANT_DRUGS + r"|methotrex\w*|méthotrex\w*|\bmtx\b|azathioprin\w*)", t):
            if not _negated(t, dm.start(), dm.end()):
                g = dm.group().replace("é", "e")
                named.setdefault("methotr" if g == "mtx" else g[:7].replace("ciclosp", "cyclosp"), dm)
        if len(named) >= 2:
            first, last = min(m.start() for m in named.values()), max(m.end() for m in named.values())
            high = re.compile(re.escape(t[first:last])).search(t, first)
    if high and any(c in conds for c in ("immunosuppressive_therapy", "autoimmune_immunosuppressed")):
        patient["immunodeficiency"] = "severe"
        ev["immunodeficiency"] = span(high)
    elif low and any(c in conds for c in ("immunosuppressive_therapy", "autoimmune_immunosuppressed")):
        patient["immunodeficiency"] = "moderate"
        ev["immunodeficiency"] = span(low)
    immune = next((mm for mm in re.finditer(IMMUNE_STATUS, t) if not _negated(t, mm.start(), mm.end())), None)
    if immune:
        patient["immunodeficiency_present"] = True
        ev["immunodeficiency_present"] = span(immune)
    # "laut Arzt keine Immunsuppression", "pas d'immunosuppression": a short cortisone course named beside it is not one
    noimm = next((m for m in re.finditer(IMMUNE_STATUS + r"|\b(?:immuno?suppr\w*|immunsupp\w*)\b", t)
                  if _negated(t, m.start(), m.end())), None)
    if noimm:
        conds = [c for c in conds if c != "immunosuppressive_therapy"]
        if not any(CONDITIONS[c].get("immuno") for c in conds) and "immunodeficiency" not in patient:
            patient["immunodeficiency"] = "none"
            ev["immunodeficiency"] = span(noimm)
    if conds or open_items or diabetes_controlled:
        patient["conditions"] = conds
        if cond_ev:
            ev["conditions"] = cond_ev
        if any(CONDITIONS[c].get("immuno") == "severe" for c in conds):
            patient["immunodeficiency"] = "severe"
    else:
        m = re.search(HEALTHY, t)
        if m and not _negated(t, m.start(), m.end()) and not immune:
            patient["conditions"] = []
            patient["immunodeficiency"] = "none"
            ev["conditions"] = [span(m)]
    if negated:
        ev["not_present"] = negated
    open_items.extend(fact_conflicts)
    t = t_clause
    # record: "kein Impfausweis", and a record that is lost or not at hand, or a status the person does not know, is
    # no record (Table 4 note 3 then needs serology or a doctor, D01 p21)
    m = next((mm for mm in re.finditer(r"\b(?:no|kein\w*|sans|without|ohne|pas de|plus de)\s+(?:\w+\s+)?(?:vaccination )?(?:"
                                       + RECORD_WORDS + r"|record|dokumentation)", t)
              if _record_word(t, mm) or (re.search(r"(?:carnet|livret|booklet)$", mm.group())
                                         and not re.match(r"\s*(?:d'|de\b|des\b|du\b|of\b|for\b|pour\b)", t[mm.end():mm.end() + 8]))), None)
    if not m:
        for rm in re.finditer(RECORD_WORDS + r"|\brecord\b|dokumentation", t):
            lost = re.search(LOST_RECORD, t[max(0, rm.start() - 60):rm.end() + 40])
            if lost and (_record_word(t, rm) or re.fullmatch(r"carnet|livret|booklet|impfheft|heft", rm.group())):
                m = rm
                break
    if not m:
        m = re.search(UNKNOWN_STATUS, t)
    if not m:  # 'Das Büchlein vom Sohn ist da; mis eigets findi nüm', 'her own booklet is at home': the patient's own record
        for own in re.finditer(r"\b(?:(?:mis|mini|min|mein\w*|my|her|his|son|sa|mon|ma|ihr\w*|sein\w*|den|the)\s+(?:eige\w*|own|propre)|"
                               r"le\s+sien|la\s+sienne|les\s+siens)\b[^.;!?]{0,50}", t):
            a = max(t.rfind(c, 0, own.start()) for c in ".;!?") + 1
            if re.search(LOST_RECORD, t[max(a, own.start() - 40):own.end()]):
                m = own
                break
    if m:
        patient["vaccination_record_available"] = False
        ev["vaccination_record_available"] = span(m)
    else:
        m = next((mm for mm in re.finditer(RECORD_WORDS + r"|\bheft\b|\bim pass\b|\blaut pass\b|record shows|"
                                           r"vaccination record|(?:complete|full) record|record confirms|record in hand|records? (?:at|in) hand|"
                                           r"on (?:her|his|their|the|my) record|in (?:her|his|their|the|my) record|"
                                           r"according to (?:her|his|their|the|my) record|"
                                           r"(?:laut|gemäss|gemäß)\s+(?:dem\s+)?(?:dossier|akte|unterlagen|krankenakte)|(?:d'après|selon)\s+(?:le|son)\s+dossier|"
                                           r"according to (?:her|his|their|the) (?:file|chart)|(?:the|her|his) (?:file|chart) (?:says|shows|lists|confirms|records)|"
                                           r"from (?:her|his|their|the) (?:record|chart|file)|\brecord for\b|"
                                           r"j'ai\s+(?:son|sa|le|la)\s+(?:certificat|carnet|livret|dossier)|confirmation sous les yeux|"
                                           r"(?:hausarzt|hausärztin|ärztin|arzt|doctor|gp|médecin)\w*\s+(?:bestätigt|confirms?|confirme)\s+(?:\w+\s+){0,2}?[\w-]*(?:impf|vacc|shot|jab|dose)", t)
                  if _record_word(t, mm)), None)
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
    for a, b in other_people:
        if not _SPOUSE.match(t_all, a):
            continue
        for code, pattern in CONDITION_WORDS + [(c[2][0], c[1]) for c in GRADED if c[2]]:
            risk = next((m for m in re.compile(pattern).finditer(t_all, a, b) if not _negated(t_all, m.start(), m.end())), None)
            if risk and CONDITIONS[code].get("flu"):
                patient["contact_with_risk_persons"] = True
                ev["contact_with_risk_persons"] = (question if same else t_all)[a:risk.end()]
                break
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
    if due_span:
        t = _mask(t, [due_span])
    # the person's own birth date is never a dose ('geb. 01.06.1982 BS Td 01.03.2007', typed without commas)
    t = re.sub(r"(?:\bborn|\bgeb\.?|\bgeboren|\bnée?|\bné le|date de naissance|\bd\.?o\.?b\.?|date of birth|geburtsdatum|^\*|(?<=[\s,;])\*)"
               r"\s*:?\s*(?:am|on|le)?\s*(?:\d{1,2}[./]\d{1,2}[./](?:\d{4}|\d{2})\b|\d{4}-\d{2}-\d{2})", blank, t)
    # history: "<last> <vaccine word> ... <date, month and year, year, or 'N years ago'>"
    hist, dates, taken = [], [], []

    if patient.get("pregnant"):
        current_week = patient.get("pregnancy_week")
        for start, words, weeks, confirmed in pertussis_statements:
            in_this_pregnancy = _THIS_PREGNANCY.search(words)
            if confirmed and (in_this_pregnancy or (weeks and current_week is not None)) and all(
                    0 <= _gestation_value(w)[0] <= (current_week if current_week is not None else 42) for w in weeks):
                patient["pertussis_this_pregnancy"] = True
                ev["pertussis_this_pregnancy"] = (question if same else t)[start:start + len(words)].strip()
                break

    for start, words in _fact_clauses(t):
        if words.endswith("?"):
            continue
        evidence = (question if same else t)[start:start + len(words)].strip()
        rsv_product = re.search(r"\b(?:abrysvo|arexvy|mresvia)\b", words)
        administration = _ADMINISTERED.search(words)
        if rsv_product and not _UNCONFIRMED_EVENT.search(words):
            anchors = (rsv_product, administration) if administration else (rsv_product,)
            denied = _fact_negated(words, *anchors)
            if denied or administration:
                # A denial about one occasion does not erase a documented earlier dose.
                if not patient.get("rsv_previous_dose"):
                    patient["rsv_previous_dose"] = not denied
                    ev["rsv_previous_dose"] = evidence
                taken.append((start + rsv_product.start(), start + rsv_product.end()))
        infant_mab = re.search(
            r"\b(?:beyfortus|nirsevimab|mab|(?:(?:rsv|vrs|monoklonal\w*|monoclonal\w*)[- ]+)?"
            r"(?:antikörper\w*|anticorps|antibod\w*))\b", words)
        plan = re.search(
            r"\b(?:soll\w*|bekommt|erhält|bekommen|erhalten|geplant|vorgesehen|prévu\w*|recevra|va recevoir|"
            r"planned|scheduled|will receive|will get|is getting|received)\b", words)
        if infant_mab and plan and re.search(CHILD + r"|\b(?:kind|infant|nourrisson|enfant)\b", words):
            denied = _fact_negated(words, infant_mab, plan)
            rsv_specific = re.search(r"\b(?:rsv|vrs|beyfortus|nirsevimab|mab|monoklonal\w*|monoclonal\w*)\b", words)
            if denied or rsv_specific:
                patient["infant_rsv_antibody"] = not denied
                ev["infant_rsv_antibody"] = evidence

    # after a stated basic immunisation (a dT term in D01), "letzte Auffrischung mit 15" / "dernier rappel à 15 ans" is
    # the dT booster, unless the same words name another vaccine
    dt_ctx = re.search(r"grundimmunisier\w*|basic (?:series|immuni[sz]ation)|primary series|primovaccination|"
                       r"vaccination de base|série de base", t)
    others = "|".join(re.escape(w) for v2, ws in VACCINE_WORDS.items() if v2 != "dtp_booster" for w in ws)

    def ill(mm, alt) -> bool:
        """'letzte Grippe-Erkrankung 2025', 'last had flu in 2025': the vaccine word names the illness, not a dose."""
        w = re.search(r"(?<![\w-])(?:" + alt + r")\w*", mm.group(0))
        if not w or re.search(r"impf|vakzin|auffrisch|booster|spritz|schutz|vacc", w.group(0)):  # 'Tetanusimpfung': a dose
            return False
        a, b = mm.start() + w.start(), mm.start() + w.end()
        if w.group(0).split("-")[0] in ILLNESS_NAMES and not _vaccine_beside(t, re.compile(r".+", re.S).match(t, a, b)):
            return True  # 'letztes Jahr Lungenentzündung, am 16.12.2025 entlassen': the illness
        sick = (r"(?:infekt\w*|infektion\w*|erkrank\w*|infection\w*|infected|infizier\w*|krank\w*|disease|illness|maladie\w*|"
                r"(?:i|she|he|we)\s+caught|caught|attrapé\w*|eingefangen)")
        return bool(re.match(r"[- ]?" + sick, t[b:b + 16]) or re.search(sick + r"$", w.group(0))
                    or re.search(r"\b" + sick + r"\b", t[mm.start():a]))

    date_pattern = re.compile(r".+", re.S)

    def history_kind(v, product):
        if v != "pneumococcal":
            return "dT" if v == "dtp_booster" else v
        named = resolve_dose_name(product)
        if named in ("pcv13", "pcv15", "pcv20", "pcv21"):
            return named.upper()
        return "ppv23" if named == "ppv23" or re.fullmatch(r"ppv\s*23", product.lower()) else v

    def add(v, lo, hi, mm, vaccine_match=None):
        if v == "dtp_booster" and re.search(r"(?<![\w-])(?:" + others + r")", mm.group(0)):
            return
        if lo > TODAY:
            return
        hi = min(hi, TODAY)
        if lo != hi:
            dates.append((len(hist), lo, hi))
        vx = vaccine_match or next(iter(vac_rx[v].finditer(t, mm.start(), mm.end())), None)
        entry = {"vaccine": history_kind(v, vx.group() if vx else ""), "date": lo.isoformat(), "source": "patient"}
        if v == "dtp_booster":
            product = re.search(r"\b" + PERTUSSIS_DOSE + r"\b", mm.group())
            if product:
                entry["product"] = product.group()
        hist.append(entry)
        ev.setdefault("history", []).append(span(mm))
        taken.append((mm.start(), mm.end()))

    vac_alt = {v: "|".join(re.escape(w) for w in sorted(ws, key=len, reverse=True)) for v, ws in VACCINE_WORDS.items()}
    vac_rx = {v: re.compile(r"(?<![\w-])(?:" + alt + r")" + GERMAN_SUFFIX + r"(?![\w])") for v, alt in vac_alt.items()}

    latest = r"(?:last|letzte\w*|zuletzt|zletscht|dernier\w*|derniè\w*)"
    history_clauses = list(_fact_clauses(t))
    series_counts = {}
    for v, words in VACCINE_WORDS.items():
        alt = vac_alt[v]
        if v == "dtp_booster" and dt_ctx:
            alt += r"|auffrisch|rappel|booster"
        when = (r"(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2}|(" + MONTH_RX + r")\s+((?:19|20)\d{2})\b|((?:19|20)\d{2})\b|"
                r"(?:vor|il y a)\s+(\d{1,2})\s+(?:jahren|ans)|(\d{1,2})\s+(?:years?|jahre?n?|ans)\s+(?:ago|her))")
        for mm in re.finditer(r"\b" + latest + r"\s+(?:\w+\s+){0,2}?(?:" + alt + r")\w*[^,;!?]{0,30}?" + when, t):
            if ill(mm, alt) or _not_a_dose(t, mm):
                continue
            full, mon, mon_y, year, ago1, ago2 = mm.group(1), mm.group(2), mm.group(3), mm.group(4), mm.group(5), mm.group(6)
            d = _date_from(full) if full and not (mon or year or ago1 or ago2) else None
            d = d or (_exact_day(t, mm) if not (ago1 or ago2) else None)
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
        for mm in re.finditer(r"(?:" + alt + r")[\w-]*[^.;?]{0,40}?\b" + latest + r"\s+"
                              r"(?:(?:one|dose|dosis|impfung|injection)\s+)?(?:(?:am|on|le|im|en|in)\s+)?" + when, t):
            if any(a <= mm.start() < b for a, b in taken) or ill(mm, alt) or _not_a_dose(t, mm):
                continue
            full, mon, mon_y, year = mm.group(1), mm.group(2), mm.group(3), mm.group(4)
            d = (_date_from(full) if full and not (mon or year) else None) or _exact_day(t, mm)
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
              r"(?:ago|her)\b|(?:\bmit|\bà|\bat(?: age)?|\bim alter von|\bâge de|\baged?)\s+(\d{1,2})\b(?!\s*(?:x|mal|fois|doses?|dosen|dosis|impfungen|injections?|spritzen|mg|semaines?|wochen?|weeks?|ssw|sa)\b|\s*\+\s*\d|\.\s*(?:woche|ssw)\b))")
        for mm in re.finditer(rx, t):
            if any(a <= mm.start() < b for a, b in taken) or ill(mm, alt):
                continue
            start, words = next((clause for clause in history_clauses
                                 if clause[0] <= mm.start() < clause[0] + len(clause[1])), (mm.start(), mm.group()))
            if _dose_mention_excluded(words, t[mm.start():min(mm.end(), start + len(words))]):
                continue
            if mm.group(1) or mm.group(2):
                lo, hi = _ago(int(mm.group(1) or mm.group(2)))
            elif patient.get("age_years") is not None and int(mm.group(3)) <= patient["age_years"]:
                lo, hi = _age_at(patient["age_years"], int(mm.group(3)))
            else:
                continue
            add(v, lo, hi, mm)
        if v not in ("tbe", "herpes_zoster"):
            continue
        cnt = r"\s*(?:x|mal|fois|doses?|dosen|impfungen|injections?)\b"
        count_pattern = re.compile(
            r"\b(\d)" + cnt + r"\s*(?:\w+\s+){0,2}?(?:" + alt + r")|(?:" + alt + r")\w*[^.;?]{0,40}?\b(\d)" + cnt +
            r"|\b(\d)\s+(?:(?:vaccins?|vaccinations?)\s+(?:contre\s+(?:l'|la\s+|le\s+)?)?)?(?:" + alt +
            r")(?:[\w-]*(?:impfungen|impfung|dosen)|\s+(?:shots?|doses?|dosen|injections?|vaccinations?|vaccins?|impfungen)\b|"
            r"(?<=\w)(?=\s*,))")
        for start, statement in history_clauses:
            # The trailing comma is significant for shorthand such as '3 FSME, letzte ...'.
            words = statement + ("," if t.startswith(",", start + len(statement)) else "")
            n = count_pattern.search(words)
            if not n or words.endswith("?") or re.search(NOT_A_DOSE, words) or _UNCONFIRMED_EVENT.search(words):
                continue
            cue = _ADMINISTERED.search(words, n.end())
            count = int(n[n.lastindex])
            if (count > 0 and not _fact_negated(words, n, *([cue] if cue else []))
                    and not _negated(words, n.start(n.lastindex), n.end(n.lastindex))
                    and not re.search(r"\b(?:braucht|need|next|prochain\w*)\b", words)):
                source = question if same else t
                series_counts[v] = (count, source[start + n.start():start + n.end()].strip(), bool(cue))
    # without "last": an exact date and a vaccine in the same clause count as a dose given on that day only when the
    # clause says it was given or recorded ('Boostrix am 17.04.2018 erhalten', 'laut Impfpass', 'a eu une dose de',
    # 'the clinic gave me', 'recalls a dose on') or lists it tersely ('Tetanus 12.03.2019'), and says nothing that
    # makes it no dose: a plan, a refusal, a cancellation, a birth or due date, an illness, a negation, 'since'
    exact = (r"(?P<num>\d{1,2}[./]\d{1,2}[./](?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2})|"
             r"(?P<d1>\d{1,2})\.?\s*(?:er\s+)?(?P<m1>" + MONTH_RX + r")\s+(?P<y1>(?:19|20)\d{2})|"
             r"(?P<m2>" + MONTH_RX + r")\s+(?P<d2>\d{1,2})(?:st|nd|rd|th)?,?\s+(?P<y2>(?:19|20)\d{2})")
    given = (r"\b(?:erhalten|bekommen|bekam|erhielt|verabreicht|geimpft|impfte|gespritzt|gegeben|gemacht|eingetragen|"
             r"dokumentiert|vermerkt|steht|laut|gem\.|dosis|dosen|doses|reçu\w*|eu|fait\w*|administr\w*|injecté\w*|vaccinée?s?|"
             r"indique|mentionne|inscrit\w*|noté\w*|figure|selon|dose|received|got|had|given|gave|administered|lists?|"
             r"listed|shows?|showed|recorded|documented|remembers?|remembered|recalls?|recalled|according|shot|jab|"
             r"vaccinated|injected|getting|hx|anamnese|anamnèse|history|antécédents|hatte|hat|habe|bestätigt|confirms?|confirmed|"
             r"confirme|gmacht|gimpft|übercho|becho|gäh)\b|" + RECORD_WORDS + r"|:")
    no_dose = (r"\b(?:geplant\w*|plan\w*|scheduled?|booked|gebucht|reserv\w*|prévu\w*|termin\w*|rendez-vous|rdv|"
               r"appointment|nächste\w*|next|prochain\w*|will|werde\w*|wird|soll\w*|vais|va|going|"
               + NEG + r"|refus\w*|declin\w*|abgelehnt|verweigert|lehnte|cancel\w*|annul\w*|abgesagt|"
               r"storniert|verpasst|missed|manqu\w*|empfohlen|recommended|recommandé\w*|discuss\w*|besprochen|"
               r"discuté\w*|parl\w*|seit|since|depuis|bis|until|jusqu\w*|ab|from(?=\s+(?:the\s+)?\d)|partir|geboren|geb|born|dob|d\.o\.b|née?|"
               r"birth|naissance|jahrgang|due|terme|accouchement|geburt\w*|entbindung\w*|recover\w*|genesen|guéri\w*|"
               r"erkrankt|krank\w*|malade|sick|ill|infect\w*|infiz\w*|positi\w*|test\w*|wanted|wollte|voulai\w*|"
               r"souhait\w*|möchte|would|could|könnte|pourrai\w*|maybe|vielleicht|peut-être|if|ob|si|offered|angeboten|"
               r"proposé\w*|wait\w*|warte\w*|attend\w*)\b|n'|" + NOT_A_DOSE)
    exact_rx = re.compile(exact)
    all_dates_rx = re.compile(exact + r"|(?<![\w./-])(?:(?P<partial_month>" + MONTH_RX +
                              r")\s+)?(?P<partial_year>(?:19|20)\d{2})\b(?![./-]\d)")
    seen = {(h["vaccine"], h["date"]) for h in hist}

    def vac_hits(lo, hi):
        out = []
        for v, rx in vac_rx.items():
            for x in rx.finditer(t, lo, hi):
                if ill(x, vac_alt[v]) or (x.group().split("-")[0] in ILLNESS_NAMES and not _vaccine_beside(t, x)):
                    continue
                if _illness_at(t, x.start(), x.end()) and not re.match(
                        r"[- ]?(?:\w*impf\w*|shot|jab|vacc\w*|dos[ei]s?|spritze|booster|rappel|piqûre|injection)", t[x.end():x.end() + 14]) \
                        and not re.search(r"impf|vacc|booster|rappel", x.group(), re.I):
                    continue  # 'a fait une coqueluche le 02.10.2026', 'had covid on 3 May': the illness, not a dose
                out.append((v, x))
        return out

    terse_gap = r"[\s:]*(?:#\s*\d+\s*|nr\.?\s*\d+\s*|(?:am|le|on|vom|du)\s*)?"
    dose_ordinal = (r"(?:[1-9]\.(?=\s)|[1-9](?:re|er|e|st|nd|rd|th)|erste\w*|zweite\w*|dritte\w*|"
                    r"premi[eè]re?|deuxième|troisième|first|second|third)\s+(?:dosis|dose|impfung|spritze)\b")
    dose_gap = (r"\s*(?:" + dose_ordinal + r"\s*)?(?:(?:doses?|dosen|dosis)\s+[1-9]\s*)?"
                r"(?:(?:[1-9]\s*(?:x|mal|fois|dosen|doses?))\s*)?"
                r"(?:(?:zuletzt|zletscht|im|in|en|am|on|le|vom|du|erhalten|bekommen|reçu\w*|received)\s+)*")
    bare_ordinal = (r"\s*(?:(?:und|and|et|puis|dann|then)\s+)?(?:die\s+|the\s+|la\s+|le\s+)?(?:zweite\w*|dritte\w*|vierte\w*|"
                    r"deuxième|seconde?|troisième|quatrième|second|third|fourth|[2-4]\.|[2-4](?:e|ème|nd|rd|th))\s+"
                    r"(?:(?:dosis|dose|shot|jab|injection|impfung|spritze)\s+)?(?:(?:am|le|on|im|en|in|vom|du)\b|\d)")
    same_day = re.compile(r"\b(?:am selben tag|am gleichen tag|le même jour|on the same day|that same day)\b")
    dose_sentence = re.compile(r"(?:[^.;!?]|(?<=\d)\.(?=\d|\s*(?:" + MONTH_RX +
                               r"|dosis\b|dose\b|impfung\b|spritze\b|teilimpfung\b)))+")
    named_in_question = set(v for v, _ in vac_hits(0, len(t)))
    for sent in dose_sentence.finditer(t):
        segs = [(sent.start() + g.start(), sent.start() + g.end()) for g in
                re.finditer(r"(?:(?!\b(?:aber|mais|but|however|jedoch|cependant|sondern)\b|\b(?:und|and|et|sowie|puis)\s+"
                            r"(?:(?:am|on|le|the|im|en|in)\s+)?\d)[^,]|,(?=\s*\d))+", sent.group())]
        info = [(lo, hi, list(exact_rx.finditer(t, lo, hi)), vac_hits(lo, hi)) for lo, hi in segs]
        sentence_vaccines = vac_hits(sent.start(), sent.end())
        named_vaccines = {v for v, _ in sentence_vaccines}
        windows, k = [], 0
        while k < len(info):
            lo, hi, ds, vs = info[k]
            if k + 1 < len(info) and (bool(ds) != bool(vs)) and (bool(info[k + 1][2]) != bool(info[k + 1][3])) \
                    and bool(ds) != bool(info[k + 1][2]):  # 'Le 27.10.2025, une dose de Comirnaty a été administrée'
                lo2, hi2, ds2, vs2 = info[k + 1]
                windows.append((lo, hi2, ds + ds2, vs + vs2))
                k += 2
                continue
            windows.append((lo, hi, ds, vs))
            k += 1
        # a list of dated entries with a cancelled or planned one among them ('16 Oct 2025 pneumococcal vaccine given,
        # 18 Nov 2026 RSV appointment cancelled'): each entry is judged on its own words
        split = []
        for lo, hi, ds, vs in windows:
            cuts = [lo + c.start() for c in re.finditer(r",\s*(?=(?:\d{1,2}\s*[./]\s*\d|\d{1,2}\.?\s+[a-zà-ÿ]{3}|\d{4}-\d))", t[lo:hi])]
            if len(ds) > 1 and len(vs) > 1 and cuts and re.search(no_dose, t[lo:hi]):
                for a, b in zip([lo] + [c + 1 for c in cuts], cuts + [hi]):
                    split.append((a, b, [d for d in ds if a <= d.start() < b], [vx for vx in vs if a <= vx[1].start() < b]))
            else:
                split.append((lo, hi, ds, vs))
        windows = split
        prev_vs, prev_ok = [], False
        preceding_days = set()
        for lo, hi, ds, vs in windows:
            inherited = False
            if ds and not vs and len(named_vaccines) == 1 and (re.search(dose_ordinal, t[lo:hi]) or (
                    re.match(bare_ordinal, t[lo:hi]) and re.search(dose_ordinal, sent.group()))):
                vs = [min(sentence_vaccines, key=lambda vx: abs(vx[1].start() - lo))]
            # 'Shingrix on 17 September 2024 and 19 November 2024': a date-only part after 'and' repeats the vaccine before
            # (the segment split stops at the conjunction's first letter, so the part starts inside 'and')
            if ds and not vs and prev_vs and lo > 0 and re.match(r"(?:und|and|et|sowie|puis)\s", t[lo - 1:lo + 7]):
                vs, inherited = [prev_vs[-1]], prev_ok
            if vs:
                prev_vs, prev_ok = vs, False
            ptxt = t[lo:hi]
            prior_days, preceding_days = preceding_days, set()
            if not vs or re.search(no_dose, ptxt) or re.search(RELATIVE, sent.group()):
                continue
            if not ds:
                # A coordinated dose can inherit the one explicit day in the preceding statement.
                referred = same_day.search(t, lo, hi)
                if (referred and len(prior_days) == 1 and len(vs) == 1 and t[sent.end():sent.end() + 1] != "?"
                        and (re.match(r"\s*(?:et|und|and|puis|sowie|then)\b", ptxt) or re.search(given, ptxt))
                        and not re.search(r"\b(?:krank\w*|malade\w*|ill|sick|fièvre|fever|fieber)\b", ptxt)):
                    when = next(iter(prior_days))
                    v, x = vs[0]
                    key = (history_kind(v, x.group()), when.isoformat())
                    if key not in seen:
                        add(v, when, when, date_pattern.match(t, min(x.start(), referred.start()),
                                                             max(x.end(), referred.end())), x)
                        seen.add(key)
                continue
            terse = any(0 <= d.start() - x.end() <= 12 and re.fullmatch(terse_gap, t[x.end():d.start()]) for d in ds for _, x in vs)
            sibling = next((p for p in re.split(r"\b(?:aber|mais|but|however|jedoch|cependant|sondern)\b", sent.group())
                            if t[lo:hi].strip()[:10] in p), "")
            if not (terse or inherited or re.search(given, ptxt) or re.search(given, sibling)):
                continue
            prev_ok = True
            for d in ds:
                if any(a <= d.start() < b for a, b in taken):
                    continue
                before = [vx for vx in vs if vx[1].end() <= d.start()]
                # date-then-vaccine lists ('09.09.2025 Pneumokokken, 03.10.2025 Grippe', '17 Oct 2025 RSV, 24 Oct 2025 flu'):
                # a vaccine written right after the date names it, unless the one before is written right before the date
                after = [vx for vx in vs if vx[1].start() >= d.end() and re.fullmatch(
                    r"\s*[(,:]?\s*(?:(?:vaccin|vaccine|impfung|dose\s+de|shot)\s+(?:contre\s+(?:la\s+|le\s+|les\s+|l')?|gegen\s+|against\s+)?)?",
                    t[d.end():vx[1].start()])]
                tight = [vx for vx in before if re.fullmatch(terse_gap, t[vx[1].end():d.start()])]
                if after and not tight:
                    before = []
                    vs_pick = after
                else:
                    vs_pick = vs
                v, x = (max(before, key=lambda vx: vx[1].end()) if before
                        else min(vs_pick, key=lambda vx: vx[1].start()))  # the vaccine named before the date, else the first after it
                if d.group("num"):
                    when = _date_from(d.group("num"))
                else:
                    try:
                        mon = _month(d.group("m1") or d.group("m2"))
                        when = date(int(d.group("y1") or d.group("y2")), mon, int(d.group("d1") or d.group("d2"))) if mon else None
                    except ValueError:
                        when = None
                vac = history_kind(v, x.group())
                if when and when > TODAY:
                    open_items.append({"field": "history", "item": "future_dose", "vaccine": v, "words": span(d)})
                elif when:
                    preceding_days.add(when)
                if not when or (vac, when.isoformat()) in seen:
                    continue
                mm = date_pattern.match(t, min(x.start(), d.start()), max(x.end(), d.end()))
                n = len(hist)
                add(v, when, when, mm, x)
                if len(hist) > n:
                    seen.add((vac, when.isoformat()))
        for lo, hi in segs:
            words = t[lo:hi]
            if re.search(no_dose, words) or re.search(RELATIVE, sent.group()):
                continue
            candidates = vac_hits(lo, hi)
            referred_dose = re.search(r"\b(?:" + latest + r"\s+(?:dosis|dose|impfung)\b|" + dose_ordinal + r")", words)
            if not candidates and referred_dose:
                referenced = sentence_vaccines or (vac_hits(0, len(t)) if len(named_in_question) == 1 else [])
                if len({v for v, _ in referenced}) == 1:
                    candidates = [min(referenced, key=lambda vx: abs(vx[1].start() - lo))]
            for d in all_dates_rx.finditer(t, lo, hi):
                if not d.group("partial_year") or any(a <= d.start() < b for a, b in taken):
                    continue
                preceding = [(v, x) for v, x in candidates if x.end() <= d.start() and (
                    re.fullmatch(dose_gap, t[x.end():d.start()]) or
                    (x.end() <= lo and not vac_hits(lo, hi)))]
                if not preceding and referred_dose and len({v for v, _ in candidates}) == 1:
                    preceding = candidates
                if not preceding:
                    continue
                v, x = max(preceding, key=lambda vx: vx[1].end())
                y = int(d.group("partial_year"))
                mo = _month(d.group("partial_month")) if d.group("partial_month") else None
                when = date(y, mo or 1, 1)
                last_day = add_months(when, 1) - timedelta(days=1) if mo else date(y, 12, 31)
                vac = history_kind(v, x.group())
                if (vac, when.isoformat()) not in seen:
                    add(v, when, last_day, date_pattern.match(t, min(x.start(), d.start()), max(x.end(), d.end())), x)
                    seen.add((vac, when.isoformat()))
    # a dose dated relative to today ('Gestern hier gegen Grippe geimpft', 'reçu le vaccin grippe hier', 'had her flu
    # shot two days ago'): one vaccine named in the sentence, a given-word, and nothing that makes it no dose
    nums = {"zwei": 2, "drei": 3, "vier": 4, "fünf": 5, "two": 2, "three": 3, "four": 4, "five": 5,
            "deux": 2, "trois": 3, "quatre": 4, "cinq": 5}
    rel_day = (r"\b(?:(?P<one>gestern|yesterday)|(?P<two>vorgestern|avant-hier|day\s+before\s+yesterday)|"
               r"vor\s+(?P<n1>\d|zwei|drei|vier|fünf)\s+tagen|(?P<n2>\d|two|three|four|five)\s+days\s+ago|"
               r"il\s+y\s+a\s+(?P<n3>\d|deux|trois|quatre|cinq)\s+jours" + (r"|(?P<hier>hier)" if _detect_lang(t) == "fr" else "") + r")\b")
    # a weekday of last week ('letzter Woche Donnerstag', 'am zischtig vo de letschte wuche', 'le jeudi de la semaine
    # dernière', 'on the friday of last week'): that day in the calendar week before this one
    wd_names = [r"montag|mäntig|monday|lundi", r"dienstag|zischtig|tuesday|mardi", r"mittwoch|mittwuch|wednesday|mercredi",
                r"donnerstag|donnschtig|thursday|jeudi", r"freitag|friitig|friday|vendredi", r"samstag|samschtig|saturday|samedi",
                r"sonntag|sunntig|sunday|dimanche"]
    wd = "|".join(wd_names)
    last_week = (r"(?:letzte[rn]?|letschte[n]?|vergangene[rn]?)\s+(?:woche|wuche)|(?:last|previous)\s+week|"
                 r"la\s+semaine\s+(?:dernière|passée|précédente)")
    wk_rx = (r"\b(?:(?:am\s+|on\s+(?:the\s+)?|le\s+)?(?P<w1>" + wd + r")\s+(?:(?:of|de|vo|von|der|in)\s+)?(?:the\s+|de\s+|der\s+)?(?:"
             + last_week + r")|(?:" + last_week + r")\s+(?:am\s+|on\s+(?:the\s+)?|le\s+)?(?P<w2>" + wd + r"))\b")

    def rel_days(text):
        out = []
        for r in re.finditer(rel_day, text):
            n = r.group("n1") or r.group("n2") or r.group("n3")
            out.append((r.start(), r.end(), 2 if r.group("two") else int(nums.get(n, n)) if n else 1))
        for r in re.finditer(wk_rx, text):
            day = next(i for i, names in enumerate(wd_names) if re.fullmatch(names, r.group("w1") or r.group("w2")))
            when = TODAY - timedelta(days=TODAY.weekday() + 7) + timedelta(days=day)
            out.append((r.start(), r.end(), (TODAY - when).days))
        # 'last Tuesday', 'letzten Dienstag', 'mardi dernier': the most recent such day before today
        for r in re.finditer(r"\b(?:(?:last|letzte[nr]?|vergangene[nr]?|letschte[n]?)\s+(?P<w3>" + wd + r")|(?P<w4>" + wd +
                             r")\s+(?:dernier|passé))\b", text):
            day = next(i for i, names in enumerate(wd_names) if re.fullmatch(names, r.group("w3") or r.group("w4")))
            out.append((r.start(), r.end(), (TODAY.weekday() - day - 1) % 7 + 1))
        return sorted(out)

    for sent in re.finditer(r"[^.;!?]+", t):
        if t[sent.end():sent.end() + 1] == "?" or re.search(RELATIVE, sent.group()) or not re.search(given, sent.group()):
            continue
        rels = rel_days(sent.group())
        if not rels:
            continue
        # each relative day with the vaccine of its own part of the sentence ('a flu shot two days ago and a COVID shot
        # yesterday', 'the flu vaccine as given yesterday and today's shingles appointment as cancelled'); with one
        # relative day and no vaccine in its part, the whole sentence is its part
        parts = [(sent.start() + x.start(), sent.start() + x.end()) for x in
                 re.finditer(r"(?:(?!\b(?:and|und|et|but|aber|mais|while|während)\b)[^,])+", sent.group())]
        for ra, rb, days in rels:
            lo, hi = next(((a_, b_) for a_, b_ in parts if a_ <= sent.start() + ra < b_), (sent.start(), sent.end()))
            vs = vac_hits(lo, hi)
            if not vs and len(rels) == 1:
                lo, hi = sent.start(), sent.end()
                vs = vac_hits(lo, hi)
            if len({v for v, _ in vs}) != 1 or re.search(no_dose, t[lo:hi]):
                continue
            when, (v, x) = TODAY - timedelta(days=days), vs[0]
            vac = v if v != "dtp_booster" else "dT"
            if (vac, when.isoformat()) in seen or days > 31 or days < 1:
                continue
            a, b = sent.start() + ra, sent.start() + rb
            add(v, when, when, re.compile(r".+", re.S).match(t, min(x.start(), a), max(x.end(), b)))
            seen.add((vac, when.isoformat()))
    # 'shingles shots given on 17 January and 21 March, both in 2025', 'am 3. März und 5. Mai, beide 2025': two days that
    # share the year written after them
    for mm in re.finditer(r"(?P<d1>\d{1,2})\.?\s*(?:er\s+)?(?P<m1>" + MONTH_RX + r")\s+(?:and|und|et)\s+(?:(?:am|on|le|the)\s+)?"
                          r"(?P<d2>\d{1,2})\.?\s*(?:er\s+)?(?P<m2>" + MONTH_RX + r"),?\s+(?:both\s+in|beide\s+(?:im\s+jahr\s+|in\s+)?|"
                          r"(?:tous|toutes)\s+(?:les\s+)?deux\s+en)\s*(?P<y>(?:19|20)\d{2})\b", t):
        a = max(t.rfind(c, 0, mm.start()) for c in ".;!?") + 1
        vs = vac_hits(a, mm.start())
        if len({v for v, _ in vs}) != 1 or re.search(no_dose, t[a:mm.end()]) or re.search(RELATIVE, t[a:mm.end()]) \
                or not re.search(given, t[a:mm.end()]):
            continue
        v, x = vs[-1]
        vac = v if v != "dtp_booster" else "dT"
        for dg, mg in (("d1", "m1"), ("d2", "m2")):
            try:
                when = date(int(mm.group("y")), _month(mm.group(mg)), int(mm.group(dg)))
            except (TypeError, ValueError):
                continue
            if (vac, when.isoformat()) not in seen and when <= TODAY:
                add(v, when, when, re.compile(r".+", re.S).match(t, x.start(), mm.end()))
                seen.add((vac, when.isoformat()))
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
    if len(named_in_question) == 1:
        v = next(iter(named_in_question))
        if v in ("tbe", "herpes_zoster") and v not in series_counts:
            # A bare count can refer back across a comma when only one vaccine is named.
            bare_count = re.compile(r"\s*([1-9])\s+(?:dosen|doses)(?:\s+(" + _ADMINISTERED.pattern + r"))?\s*[.!]?\s*")
            for start, statement in history_clauses:
                if count := bare_count.fullmatch(statement):
                    source = question if same else t
                    series_counts[v] = (int(count[1]), source[start:start + len(statement)].strip(), bool(count[2]))
                    break
    for v, (count, evidence, received) in series_counts.items():
        if any(h["vaccine"] == v for h in hist) or (v == "herpes_zoster" and count >= 2 and received):
            field = "tbe_dose_count" if v == "tbe" else "zoster_dose_count"
            patient[field] = count
            ev[field] = evidence
    tbe_dates = [h for h in hist if h["vaccine"] == "tbe"]
    # the dated TBE dose is the last one: 'letzte FSME 2016', or a last word just before its span ('letzte Dosis 2022, FSME')
    if len(tbe_dates) == 1 and any(
            vac_rx["tbe"].search(t[a:b]) and (re.search(latest, t[a:b])
                                              or re.search(latest + r"(?:\s+[\w.-]+){0,2}\s*$", t[max(0, a - 40):a]))
            for a, b in taken):
        patient["tbe_last_only"] = True

    # vaccines asked: a vaccine named only in a dose already given, refused, cancelled or planned is not one asked about,
    # when another vaccine is asked ('Boostrix am 17.04.2018. Grippe heute?'); a request naming 'both' keeps them all.
    # The list follows the order of the requests.
    if len(vaccines) > 1:
        request = (r"\?|\b(?:heute|today|aujourd'hui|jetzt|now|maintenant|möchte|wants?|would like|souhait\w*|veut|voudrait|"
                   r"demande\w*|asks?|asking|fragt|frage|q|possible|möglich|kann|can|could|peut|puis|darf|soll\w*|should|"
                   r"faut|braucht|needs?|due|fällig|ok|pls|please|bitte|svp|wish\w*|wünscht|geben|give|faire|impfen|vaccinate)\b")
        past = (r"\b(?:erhalten|bekommen|bekam|erhielt|verabreicht|geimpft|gespritzt|gegeben|gemacht|eingetragen|dokumentiert|"
                r"hatte|reçu\w*|eu|fait\w*|administr\w*|vaccinée?|received|got|had|given|gave|administered|lists?|listed|shows?|"
                r"recorded|documented|remembers?|recalls?|hx|anamnese|history|antécédents|refus\w*|declin\w*|abgelehnt|"
                r"verweigert|cancel\w*|annul\w*|abgesagt|storniert|geplant|planned|scheduled|booked|gebucht|prévu\w*|"
                r"termin\w*|rendez-vous|appointment|verpasst|missed|offered|angeboten|proposé\w*|recommended|empfohlen|"
                r"recommandé\w*|last|letzte\w*|derni\w*|zuletzt)\b")
        sentences = list(re.finditer(r"(?:[^.;!?]|(?<=\d)\.(?=\d))+[.;!?]?", t))

        def sentence_of(pos):
            return next((m.group() for m in sentences if m.start() <= pos < m.end()), "")

        def asked_at(v):
            pos = []
            for w in VACCINE_WORDS[v]:
                for mm in re.finditer(r"(?<![\w-])" + re.escape(w) + GERMAN_SUFFIX + r"(?![\w])", t):
                    if any(a <= mm.start() < b for a, b in taken + oos_spans) or _illness(t, mm) \
                            or (w in ILLNESS_NAMES and not _vaccine_beside(t, mm)):
                        continue
                    sent = sentence_of(mm.start())
                    if re.search(request, sent) or not re.search(past, sent):
                        pos.append(mm.start())
            return min(pos) if pos else None

        # 'beides verabreicht', 'lists both as given': 'both' about doses already given asks nothing
        both = next((b for b in re.finditer(r"\b(?:beide[ns]?|both|les deux|tous les deux|toutes les deux|alle(?:s)? (?:zwei|drei)|all three)\b", t)
                     if not re.match(r"\s+(?:in|im|en|from|von|de)\s+(?:(?:jahr|year|l'année)\s+)?(?:19|20)\d{2}\b", t[b.end():b.end() + 20])
                     and not re.search(r"(?:verabreicht|erhalten|bekommen|gegeben|gemacht|geimpft|eingetragen|given|received|administered|"
                                      r"recorded|documented|listed|lists?|reçu\w*|administré\w*|faits?|inscrit\w*)",
                                      t[max(0, b.start() - 25):b.end() + 25])), None)
        at = {v: asked_at(v) for v in vaccines}
        # 'Is the second dose due?': a follow-up dose asked without its name continues the vaccine of the dose read
        cont = (r"\b(?:second|zweite\w*|deuxième|2nd|2\.|next|nächste\w*|prochaine?|another|weitere\w*)\s+"
                r"(?:dose|dosis|shot|impfung|injection|spritze|jab)\b|\bdose\s*(?:2|two|zwei|deux)\b|#\s*2\b")
        any_word = r"(?<![\w-])(?:" + "|".join(re.escape(w) for ws in VACCINE_WORDS.values() for w in ws) + r")"
        for m in sentences:
            c = re.search(cont, m.group()) if re.search(request, m.group()) else None
            if c and not re.match(r"\s*(?:of|de|der|du|des|von|gegen|contre|against)?\s*(?:the\s+|la\s+|le\s+)?" + any_word,
                                  m.group()[c.end():c.end() + 30]):
                for h in hist:
                    v = "dtp_booster" if h["vaccine"] == "dT" else h["vaccine"]
                    if v in at and at[v] is None:
                        at[v] = m.start()
        # a wound today makes tetanus a question for today, whatever else is asked ('frische Wunde, letzte Tetanus 2014')
        wound = patient.get("injury") or any(o.get("field") == "injury" for o in open_items)
        if wound and "dtp_booster" in at and at["dtp_booster"] is None:
            at["dtp_booster"] = -1
        keep = [v for v in vaccines if at[v] is not None]
        # an open question ('Was ist jetzt fällig?', 'Which dose is due?') asks about every vaccine the text names
        open_q = re.search(r"\b(?:was\s+ist\s+(?:jetzt\s+|heute\s+|noch\s+)?(?:fällig|dran|nötig|empfohlen)|welche\w*\s+"
                           r"(?:dosis|dosen|impfung\w*|der\s+beiden|davon)|what\s+(?:is|'s)\s+(?:due|needed|recommended)|"
                           r"which\s+(?:vaccines?|doses?|shots?|ones?|of\s+the)|quel(?:le)?s?\s+(?:vaccins?|doses?)|"
                           r"qu['’]est-ce\s+qui\s+est\s+(?:dû|due|nécessaire|recommandé|à\s+faire)|que\s+faut-il\s+(?:faire|donner|vacciner)|"
                           r"what\s+(?:should|do)\s+(?:we|i)\s+(?:give|do))\b", t)
        if keep and (not both or len(keep) >= 2) and not open_q:
            keep.sort(key=lambda v: at[v])
            found = [f for f in found if f[1] in keep]
            vaccines = keep
            ev["vaccines"] = " + ".join(w for _, v, w in sorted(found, key=lambda f: at[f[1]]))
        # 'fragt nur nach der Gürtelroseimpfung', 'asks only about shingles': the vaccines after 'only' are the question
        only = re.search(r"\b(?:nur|only|seulement|uniquement|lediglich)\b[^.;!?]{0,30}", t)
        named = [v for v in vaccines if only and any(re.search(r"(?<![\w-])" + re.escape(w), only.group()) for w in VACCINE_WORDS[v])]
        if named and len(named) < len(vaccines) and not open_q:
            found = [f for f in found if f[1] in named]
            vaccines = named
            ev["vaccines"] = " + ".join(w for _, _, w in sorted(found))
    # 'Shingrix am 03.02.2025 und 14.04.2025 erhalten. Welche Impfungen sind jetzt fällig?': an open question about
    # vaccination in general, with every vaccine named only in a dose already given, asks about all of them ([] = all)
    if vaccines and (hist or re.search(r"\b(?:19|20)\d{2}\b", t)) and re.search(
            r"\b(?:welche\w*\s+impfung\w*|was\s+(?:ist|wäre)\s+(?:jetzt\s+|heute\s+|noch\s+)?fällig|"
            r"what\s+(?:vaccines?\s+|vaccinations?\s+|shots?\s+|jabs?\s+)?(?:is|are|'s)\s+(?:now\s+)?due|which\s+(?:vaccines?|vaccinations?|shots|jabs)|"
            r"quel(?:le)?s?\s+(?:vaccins?|vaccinations?)|qu['’]est-ce\s+qui\s+est\s+(?:dû|due|à\s+faire))\b", t):
        # a sentence that records doses by year or month ('It records a tetanus shot in 2017 and a shingles shot in
        # March 2025.') is past doses too
        past = [(x.start(), x.end()) for x in re.finditer(r"[^.;!?]+[.;!]", t)
                if re.search(given, x.group()) and re.search(r"\b(?:19|20)\d{2}\b", x.group()) and not re.search(no_dose, x.group())]

        def free(v):
            return any(not any(a <= mm.start() < b for a, b in taken + oos_spans + past)
                       for w in VACCINE_WORDS[v] for mm in re.finditer(r"(?<![\w-])" + re.escape(w) + GERMAN_SUFFIX + r"(?![\w])", t))
        if not any(free(v) for v in vaccines):
            vaccines, found = [], []
            ev.pop("vaccines", None)
    born = _earliest_birth(patient)
    if born and hist:
        ranges = {i: (lo, hi) for i, lo, hi in dates}
        words = ev.get("history", [])
        kept, kept_words, kept_dates = [], [], []
        for i, h in enumerate(hist):
            lo, hi = ranges.get(i, (date.fromisoformat(h["date"]),) * 2)
            said = words[i] if i < len(words) else h["date"]
            if hi < born:
                open_items.append({"field": "history", "item": "dose_before_birth", "vaccine": _vaccine_id(h["vaccine"]),
                                   "words": said})
                continue
            if lo < born:  # a year or month that starts before the birth: the dose is after the birth
                lo, h = born, {**h, "date": born.isoformat()}
            if lo != hi:
                kept_dates.append((len(kept), lo, hi))
            kept.append(h)
            kept_words.append(said)
        hist, dates = kept, kept_dates
        if kept_words:
            ev["history"] = kept_words
        else:
            ev.pop("history", None)
    if hist:
        patient["history"] = hist
    # a pertussis product dated after this pregnancy began ('24+3 ... Gestern Boostrix erhalten'): conception is taken two
    # weeks after the first day of the last period that the stated week implies (or 266 days before the due date), so a
    # dose shortly before the pregnancy never counts
    if patient.get("pregnant") and not patient.get("pertussis_this_pregnancy"):
        start = None
        if patient.get("pregnancy_week") is not None:
            start = TODAY - timedelta(days=7 * patient["pregnancy_week"] + (patient.get("pregnancy_day") or 0) - 14)
        elif patient.get("due_date"):
            start = date.fromisoformat(patient["due_date"]) - timedelta(days=266)
        dose = next((i for i, h in enumerate(hist) if start and h["vaccine"] == "dT" and h.get("product")
                     and date.fromisoformat(h["date"]) >= start), None)
        if dose is not None:
            patient["pertussis_this_pregnancy"] = True
            ev["pertussis_this_pregnancy"] = ev["history"][dose] if dose < len(ev.get("history", [])) else hist[dose]["product"]
    basic = r"(?:grundimmunisierung|grundserie|basic (?:series|immuni[sz]ation|vaccination)|primary series|primovaccination|vaccination de base|série de base)"
    full = r"(vollständig\w*|complete|complète|komplett\w*|full|entière)"
    # 'vaccination de base contre le tétanos complète': three words between
    m = re.search(basic + r"[\s:=-]*(?:\w+[\s:]+){0,3}?(un|in|not |nicht |pas )?" + full, t) or \
        re.search(r"(un|in|not |nicht |pas )?" + full + r"\s+(?:\w+\s+){0,1}?" + basic, t) or \
        re.search(r"(nicht |not |pas |un)?(?:vollständig\s+)?grundimmunisiert", t)
    other_vacc = "|".join(rx for rx, _ in OUT_OF_SCOPE.values()) + "|" + "|".join(
        re.escape(w) for v2, ws in VACCINE_WORDS.items() if v2 != "dtp_booster" for w in ws)
    if m and re.search(r"(?:" + other_vacc + r")[\w-]*[\s:-]*$", t[max(0, m.start() - 30):m.start()]):
        m = None  # the basic series of another vaccine
    if m and re.search(r"(?:" + other_vacc + r")", m.group()):
        m = None  # 'Grundimmunisierung FSME vollständig', 'vaccination de base FSME complète'
    if m:
        patient["dt_basic_complete"] = not (m.group(1) or "").strip()
        ev["dt_basic_complete"] = span(m)
    # a vaccination status the pharmacist states ('letzte dT vor 11 Jahren', 'nie gegen Gürtelrose geimpft', 'Grundserie
    # komplett') is a known status: the record question is asked only when nothing about past doses is said
    if "vaccination_record_available" not in patient:
        vw = "|".join(re.escape(w) for ws in VACCINE_WORDS.values() for w in ws)
        stated = re.search(r"\b(?:letzte\w*|last|derni\w*|zuletzt|seit\w*|since|depuis)\s+(?:[\w-]+\s+){0,2}?(?:dos\w*|impfung\w*|shot|jab|"
                           r"vaccin\w*|(?:" + vw + r"))(?![\w-])|"
                           r"\b(?:nie|niemals|never|jamais)\b[^.;!?]{0,30}?(?:geimpft|vaccinated|vacciné\w*|dos\w*|"
                           r"(?:" + vw + r")(?![\w-]))|"
                           # 'FSME-Grundimmunisierung vollständig', 'basic series complete'
                           r"\bgrundimmunisier\w*\s+(?:ist\s+)?(?:vollständig|komplett|abgeschlossen)|\bbasic\s+(?:series|immuni[sz]ation)\s+(?:is\s+)?complete|"
                           r"\bprimovaccination\s+(?:est\s+)?complète|\bsérie\s+de\s+base\s+(?:est\s+)?complète|"
                           # 'vaccinée contre la grippe en octobre 2025', 'vaccinated against flu last year'
                           r"(?<!not\s)(?<!pas\s)(?<!plus\s)\b(?:vaccinée?s?|vaccinated|immunisée?s?)\s+(?:contre|against)\s+(?:la\s+|le\s+|les\s+|l')?(?:" + vw +
                           r")(?![\w-])[^.;!?]{0,40}?(?:\b(?:19|20)\d{2}\b|\blast\s+year\b|\bl'an\s+dernier\b|\bl'année\s+dernière\b|\bago\b|\bil\s+y\s+a\b)|"
                           r"(?<!nicht\s)(?<!kein\s)\bgegen\s+(?:die\s+|den\s+)?(?:" + vw + r")\w*\s+geimpft\b(?!\s+(?:werden|lassen))[^.;!?]{0,30}|"
                           r"\b(?:(?:19|20)\d{2}|letztes\s+jahr|letzten\s+\w+)\s+(?:\w+\s+){0,2}?gegen\s+(?:die\s+|den\s+)?(?:" + vw + r")\w*\s+geimpft\b(?!\s+(?:werden|lassen))", t)
        if stated and (ill_w := re.search(r"(?:" + "|".join(ILLNESS_NAMES) + r")\w*$", stated.group())) \
                and not _vaccine_beside(t, re.compile(r".+", re.S).match(t, stated.start() + ill_w.start(), stated.end())):
            stated = None  # 'letztes Jahr Lungenentzündung': the illness, no vaccination status
        # 'says she had ...' is a memory; 'says she's pregnant' says nothing about doses, and 'the discharge note says'
        # is a document
        doc = r"(?:note|record|report|letter|card|booklet|certificate|bericht|ausweis|heft|büechli|carnet|rapport|lettre|attestation)"
        recalled = next((x for x in re.finditer(
            r"\b(?:laut\s+(?:patient\w*|kund\w*|ihr\w*|ihm|eigene\w*)|sagt|meint|erinnert|"
            r"selon\s+(?:le|la|lui|elle)|d['’]après\s+(?:le|la|lui|elle)|dit|se\s+souvient|"
            r"according\s+to\s+(?:the\s+)?(?:patient|client|customer|him|her)|says|recalls|remembers|"
            r"from\s+memory|aus\s+dem\s+gedächtnis|de\s+mémoire)\b", t)
            if not (re.fullmatch(r"sagt|meint|dit|says", x.group()) and (
                re.search(r"\b" + doc + r"\w*\s*$", t[max(0, x.start() - 25):x.start()])
                or not re.search(r"(?:had|got|received|was\s+(?:given|vaccinated)|hatte|habe|hat|bekommen|erhalten|geimpft|"
                                 r"reçu|eu|fait|vacciné\w*|dose|shot|jab|impfung|vaccin)",
                                 t[x.end():x.end() + 45])))), None)
        if (hist or stated or "dt_basic_complete" in patient or patient.get("pertussis_this_pregnancy")) and not recalled:
            patient["vaccination_record_available"] = True
            ev["vaccination_record_available"] = span(stated) if stated else (ev.get("history") or ev.get("dt_basic_complete") or "")
    # 'Her dad had his pneumococcal jab on 14 May 2025. She's asking for the same jab for herself': 'the same' names the
    # vaccine of the other dose, which is then the one asked
    if not vaccines and (same := re.search(r"\b(?:same|gleiche\w*|selbe\w*|même)\s+(?:jab|shot|vaccine|vaccination|impfung|"
                                           r"spritze|vaccin|piqûre|injection)\b|\b(?:get|have|receive|give\s+(?:her|him))\s+(?:hers|his|theirs|one\s+too|"
                                           r"one\s+as\s+well)\b", t_all)):
        named = sorted((mm.start(), v) for v, ws in VACCINE_WORDS.items() for w in ws
                       for mm in re.finditer(r"(?<![\w-])" + re.escape(w) + GERMAN_SUFFIX + r"(?![\w])", t_all[:same.start()])
                       if not (_illness(t_all, mm) and not _vaccine_beside(t_all, mm))
                       and not (w in ILLNESS_NAMES and not _vaccine_beside(t_all, mm)))
        if len({v for _, v in named}) == 1:
            vaccines = [named[0][1]]
            ev["vaccines"] = span(same)
    # 'no vaccine and no fact read' is reported as such, unless the question asks about vaccination in general
    general = re.search(GENERAL_VACCINE, t)
    recognised = bool(vaccines or oos or patient or general or not t.strip())
    # a question about something else than the eight vaccines: a medicine, or what to do after a vaccination
    off_topic = None
    cares = list(re.finditer(AFTERCARE, t_all))
    if vaccines or general:
        cares += list(re.finditer(AFTERCARE_THEN, t_all))
    symptoms = list(re.finditer(AFTER_SYMPTOM, t_all))
    cares += symptoms
    care = next((c for c in sorted(cares, key=lambda c: c.start())
                 if not (_SIDE_EFFECT.match(c.group()) and (_negated(t_all, c.start(), c.end())
                                                            or re.match(_NONE_AFTER, t_all[c.end():c.end() + 30])))), None)
    other = (re.search(OTHER_TOPIC, t_all) or re.search(MEDICINE_QUESTION, t_all) or re.search(CONTRACEPTION, t_all)
             or (re.search(DO_QUESTION, t_all) and re.search(SYMPTOM, t_all)))
    if care:
        # the after-care answer alone only when nothing outside the after-care words asks about a vaccine: a vaccine
        # named elsewhere keeps its verdict and gets the after-care line beside it
        end = care.end()
        if re.search(r"(?:impfung|spritze|shot|jab|vaccin\w*|vaccination)$", care.group()):
            # 'après le vaccin grippe', 'after the shot against flu': the vaccine named right after the shot is its name
            end += len(re.match(r"(?:\s+(?:contre|gegen|against|for)?\s*(?:la\s+|le\s+|l'|die\s+|the\s+)?[\w-]+)?",
                                t_all[end:]).group())
        rest = _mask(t_all, [(care.start(), end)])
        asks_vaccine = re.search(ELIGIBILITY, rest) or re.search(GENERAL_VACCINE, rest) or any(
            re.search(r"(?<![\w-])" + re.escape(w) + GERMAN_SUFFIX + r"(?![\w])", rest)
            for ws in VACCINE_WORDS.values() for w in ws)
        off_topic = {"kind": "aftercare", "words": span(care), "only": not asks_vaccine and care not in symptoms}
    elif other and not oos and not general and not hist and (not vaccines or _medicine_for_illness(t_all, other)):
        off_topic = {"kind": "not_vaccination", "words": span(other), "only": True}
    permission = re.search(PERMISSION_QUESTION, t_all)
    if permission and (re.search(MALE, t_all) or re.search(FEMALE, t_all) or re.search(FIRST_PERSON, t_all)):
        permission = None  # a question about a person, not about what pharmacies may do
    outside = None
    if "canton" not in patient:
        li = re.search(LIECHTENSTEIN, t_all) or re.search(r"(?<![\w-])FL(?![\w-])", question)
        if li:
            outside = span(li)
    return {"language": _detect_lang(t_read), "vaccines": vaccines, "out_of_scope": oos, "patient": patient, "evidence": ev,
            "open": open_items, "dates": [(i, lo.isoformat(), hi.isoformat()) for i, lo, hi in dates],
            "birth_year": birth_year,
            "undated_covid_infection": any(v == "" for v, _, _ in infs),
            "recognised": recognised, "off_topic": off_topic, "outside_switzerland": outside,
            "home_canton": home_canton, "permission_question": span(permission) if permission else None,
            "italian": italian}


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


def _refuse_dose_before_birth(patient: dict, x: dict, given: dict) -> None:
    """A dose read with its exact day before an exact birth date cannot be right: refused like /api/decide refuses a
    confirmed dose before birth. A dose read only to its year or month (x["dates"]) is left to the engine's rule."""
    birth = patient.get("birth_date")
    if not birth or "history" in given:
        return
    approx = {i for i, lo, hi in x["dates"] if lo != hi}
    for i, h in enumerate(patient.get("history") or []):
        if i not in approx and isinstance(h.get("date"), str) and h["date"] < birth:
            raise InputError(f"The dose on {h['date']} is dated before birth (birth_date: {birth}). Check the date.",
                             f"patient.history[{i}].date")


def ask(req: dict, table=None) -> dict:
    """req: {"question": str, "language"?: de|fr|en, "patient"?: facts from earlier turns, "vaccines"?: [...]}.
    Facts in req["patient"] (the pharmacist's answers and confirmations) win over facts read from the text.
    An Italian question gets its answer in the request's language (else the language the reader detects) with a first
    line, in that language and in Italian, saying the tool answers in German, French or English only."""
    out = _ask(req, table)
    if out["read"].get("italian"):
        out["answer"] = "\n".join(s for s in (text("ask_italian", out["language"]), out["answer"]) if s)
        if "notes" in out:
            out["notes"] = [text("ask_italian", out["language"])] + out["notes"]
    return out


def _ask(req: dict, table=None) -> dict:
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
    # contradictory statements the text makes: evaluated both ways below, never one reading's guess
    conflicts = {o["field"]: o for o in x["open"] if o.get("item") == "conflict" and o["field"] not in given}
    if "age_years" in given:
        conflicts.pop("birth_date", None)
    if "birth_date" in conflicts and not patient.get("birth_date") and patient.get("age_years") is None:
        patient = {**patient, "birth_date": conflicts["birth_date"]["options"][0]}
    # a dose dated before the birth (also a birth date the pharmacist gives later) is not used
    born = _earliest_birth(patient)
    if born and "history" not in given and patient.get("history"):
        patient = {**patient, "history": [h for h in patient["history"] if h["date"] >= born.isoformat()]}
    before_birth = [o for o in x["open"] if o.get("item") == "dose_before_birth"]
    oos_line = _oos_answer(x["out_of_scope"], lang) or None
    off = x.get("off_topic")
    if not x["recognised"] and not req.get("vaccines"):
        return {"language": lang, "read": x, "recognised": False, "missing": [], "decision": None,
                "answer": text("ask_nothing", lang)}
    if off and off["only"] and not req.get("vaccines"):
        key = "ask_aftercare" if off["kind"] == "aftercare" else "ask_not_vaccination"
        return {"language": lang, "read": x, "recognised": True, "missing": [], "decision": None,
                "answer": "\n".join(s for s in (text(key, lang), oos_line) if s)}
    if x["out_of_scope"] and not x["vaccines"] and not req.get("vaccines"):
        return {"language": lang, "read": x, "recognised": True, "missing": [], "decision": None, "answer": oos_line}
    if x.get("outside_switzerland") and not patient.get("canton"):
        # no 'missing': the counter shows a canton request in place of the answer, and the answer already says to give
        # the pharmacy's Swiss canton
        return {"language": lang, "read": x, "recognised": True, "missing": [], "decision": None,
                "answer": "\n".join(s for s in (text("ask_liechtenstein", lang), oos_line) if s)}
    if off and off["kind"] == "aftercare":
        oos_line = "\n".join(s for s in (oos_line, text("ask_aftercare", lang)) if s)
    if x.get("permission_question") and not patient.get("birth_date") and patient.get("age_years") is None:
        if not patient.get("canton"):
            return {"language": lang, "read": x, "recognised": True, "missing": ["canton"], "decision": None,
                    "answer": text("ask_missing", lang, {"fields": ("Kanton", "canton", "canton")[li]})}
        perm, lines = _permission_answer(patient["canton"], req.get("vaccines") or x["vaccines"] or VACCINES, table, lang)
        return {"language": lang, "read": x, "recognised": True, "missing": [], "decision": None, "permission": perm,
                "answer": "\n".join(s for s in lines + [oos_line] if s)}
    home = x.get("home_canton")
    if home and "canton" not in given:
        line = text("ask_pharmacy_canton", lang, {"home": home["canton"], "pharmacy": patient["canton"]})
        if home["canton"] == "TI" and "tbe" in (req.get("vaccines") or x["vaccines"] or VACCINES):
            line += "\n" + text("ask_home_ticino", lang)
        oos_line = "\n".join(s for s in (line, oos_line) if s)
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
    # When a pharmacist corrects one side of a timing conflict, use the corrected fact.
    if "pregnancy_week" in given and "due_date" not in given:
        patient = {k: v for k, v in patient.items() if k != "due_date"}
        if "pregnancy_day" not in given:
            patient.pop("pregnancy_day", None)
        base["patient"] = patient
    if "due_date" in given and "pregnancy_week" not in given:
        patient = {k: v for k, v in patient.items() if k not in ("pregnancy_week", "pregnancy_day")}
        base["patient"] = patient
    if any(o.get("field") == "injury" for o in x["open"]) and "injury" not in given:
        patient = {**patient, "injury": "clean_minor"}
        base = {**base, "patient": patient}
    _refuse_dose_before_birth(patient, x, given)
    out = decide(base, table)
    sig = _sig(out)
    asks = []  # (question, cells it changes); every changed cell is shown open, one question is asked

    def clarify(field, reason, vaccine_ids, question_key, options=None):
        changed = [key for key, value in sig.items() if key.split(".")[0] in vaccine_ids
                   and not key.endswith(".pharmacy") and value not in ("not_covered", "not_recommended")]
        if changed:
            asks.append(({"field": field, "text": text(question_key, lang),
                          "options": options or [], "changes": changed}, reason))

    week, due_date = patient.get("pregnancy_week"), patient.get("due_date")
    if (patient.get("pregnant") and week is None and not due_date and not patient.get("pertussis_this_pregnancy")):
        clarify("pregnancy_week", "need_pregnancy_week", ["dtp_booster"], "ask_pregnancy_week")
    if patient.get("pregnant") and week is not None and due_date:
        due_age = 280 - (date.fromisoformat(due_date) - TODAY).days
        day = patient.get("pregnancy_day")
        low, high = (week * 7, week * 7 + 6) if day is None else (week * 7 + day,) * 2
        if not low <= due_age <= high:
            # Keep decisions that do not depend on gestational timing.
            alt_patient = dict(patient, due_date=(TODAY + timedelta(days=280 - low)).isoformat())
            alt = {**base, "patient": alt_patient}
            alt_sig = _sig(decide(alt, table))
            changed = [k for k in _diff(sig, alt_sig) if k.split(".")[0] in ("rsv", "dtp_booster", "covid19")]
            rsv = next((v for v in out["vaccines"] if v["vaccine"] == "rsv"), None)
            if rsv and rsv["recommended"]["rule_id"] in ("rsv.rec.maternal", "rsv.rec.maternal_window",
                                                          "rsv.rec.maternal_season"):
                uncertain = {key for key, value in sig.items() if key.startswith("rsv.")
                             and not key.endswith(".pharmacy") and value != "not_covered"}
                changed = sorted(set(changed) | uncertain)
            if changed:
                asks.append(({"field": "due_date", "text": text("ask_gestation_conflict", lang),
                              "options": [], "changes": changed}, "need_gestation_conflict"))
    if ("covid19_infection" not in given and x.get("undated_covid_infection")
            and not patient.get("covid19_infection")):
        clarify("covid19_infection", "need_infection_date", ["covid19"], "ask_infection_date")
    if "history" not in given:
        invalid_dates = {item["vaccine"] for item in x["open"] if item.get("item") in ("future_dose", "dose_before_birth")}
        clarify("history", "need_history_date", invalid_dates, "ask_history_date")
    notes = [text("ask_dose_before_birth", lang, {"words": o["words"]}) for o in before_birth]
    for field, item in conflicts.items():
        if field == "birth_date":
            variants = [{**patient, "birth_date": v} for v in item["options"]]
            opts = [{"value": v, "label": fmt_date(date.fromisoformat(v), lang)} for v in item["options"]]
            key = "ask_birth_conflict"
        else:
            variants = [{**patient, "pregnant": True, **item.get("if_true", {})}, {**patient, "pregnant": False}]
            opts = [{"value": v, "label": QUESTIONS["pregnant"][1][v][li]} for v in (True, False)]
            key = "ask_pregnant_male" if item.get("kind") == "male" else "ask_pregnant_conflict"
        sigs = [_sig(decide({**base, "patient": p}, table)) for p in variants]
        changed = sorted({k for s in sigs for k in _diff(sig, s)} | {k for s in sigs[1:] for k in _diff(sigs[0], s)})
        words = " / ".join(item["words"])
        # a birth-date conflict is always asked: the read facts carry no birth date for the counter to send on
        if changed or field == "birth_date":
            asks.append(({"field": field, "text": text(key, lang, {"words": words}), "options": opts, "changes": changed},
                         "ask_fact_conflict_reason"))
        else:
            notes.append(text("ask_conflict_same", lang, {"words": words}))

    # a dose date known only to its year or month: evaluate the period's first and last day
    if "history" not in given:
        for i, lo, hi in x["dates"]:
            if i < len(patient.get("history", [])) and patient["history"][i]["date"] == lo:
                alt = {**base, "patient": {**patient, "history": [dict(h) for h in patient["history"]]}}
                alt["patient"]["history"][i]["date"] = hi
                alternate = decide(alt, table)
                changed = _diff(sig, _sig(alternate))
                for current, other in zip(out["vaccines"], alternate["vaccines"]):
                    a, b = current["status"], other["status"]
                    periodic_booster = (current["vaccine"] == "dtp_booster"
                                        and current["recommended"]["rule_id"] == other["recommended"]["rule_id"]
                                        and current["recommended"]["rule_id"].startswith("dtp.rec.")
                                        and "wound" not in current["recommended"]["rule_id"])
                    date_changes_window = (a == b == "due_later" and lo[:7] == hi[:7] and not periodic_booster
                                           and current["next_due"] != other["next_due"])
                    if (a != b and {a, b} & {"due_later", "up_to_date"}) or date_changes_window:
                        changed = sorted(set(changed) | {f"{current['vaccine']}.recommended"})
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
        # an unresolved condition comes first: the counter answers later questions through /decide with the read facts,
        # which carry the known conditions as a complete list, so a detail asked later would be lost
        # a birth-date conflict comes first: the read facts carry no birth date, so /decide could not run without it;
        # a pregnancy conflict comes after the conditions (the read facts leave pregnancy open, so the engine asks it)
        top = max(asks, key=lambda a: (a[0]["field"] == "birth_date" and a[1] == "ask_fact_conflict_reason",
                                       a[0]["field"] == "conditions", a[1] == "ask_fact_conflict_reason",
                                       len(a[0]["changes"])))[0]
        out["question"] = top
    answer = "\n".join(s for s in [compose(out, lang)] + notes + [oos_line] if s)
    # the lines of the answer that are not the verdicts (after-care, travel, a vaccine outside the eight, the home
    # canton, a conflict that changes nothing, a dose before birth): the counter shows them beside the verdicts
    lines = [ln for s in notes + [oos_line] if s for ln in s.split("\n") if ln.strip()]
    return {"language": lang, "read": x, "recognised": True, "missing": [], "decision": out, "answer": answer,
            "notes": lines}


def _permission_answer(canton: str, vaccines: list, table, lang: str) -> tuple[list, list]:
    """What pharmacies in the canton may do for each vaccine, from the cantonal table (T01): allowed from the row's
    minimum age (16 where the row gives none, as in rules.pharmacy), follow-up doses only, or not on the list. The
    person's own verdicts need the person's age, which the question does not give."""
    li = LANG_IX.get(lang, 0)
    perm, lines = [], []
    for v in vaccines:
        rule = table.rule(canton, v) if table else None
        gen = table.general.get(canton) if table else None
        name = LABELS[v][li]
        if rule is None:
            value, key, min_age = "needs_info", "ask_permission_unknown", None
        elif rule.permission == "doctor_needed":
            value, key, min_age = "doctor_needed", "ask_permission_doctor", None
        else:
            min_age = rule.min_age or 16
            value, key = (("followup_doses_only", "ask_permission_followup") if rule.permission == "followup_doses_only"
                          else ("allowed", "ask_permission_allowed"))
        cites = [c.to_json() for c in cantonal_cite(rule, gen)] + [S.D03_CANTON.to_json()]
        perm.append({"vaccine": v, "canton": canton, "value": value, "min_age": min_age, "citations": cites})
        lines.append(text(key, lang, {"vaccine": name, "canton": canton, "min_age": str(min_age)}))
    gen = table.general.get(canton) if table else None
    if gen:
        conds = [text(k, lang) for flag, k in ((gen.healthy_only, "ask_permission_cond_healthy"),
                                               (gen.excludes_pregnancy, "ask_permission_cond_pregnancy"),
                                               (gen.excludes_immunodeficiency, "ask_permission_cond_immuno"),
                                               (gen.excludes_autoimmune, "ask_permission_cond_autoimmune")) if flag]
        if conds:
            lines.append(text("ask_permission_conditions", lang, {"canton": canton, "conditions": ", ".join(conds)}))
        if gen.assumed:
            lines.append(text("ask_permission_assumed", lang, {"canton": canton}))
    lines.append(text("ask_permission_person", lang))
    return perm, lines


def _oos_answer(items: list, lang: str) -> str:
    """Each item outside the eight is named with where to check it: its plan chapter and page, a travel-medicine
    consultation, or a doctor."""
    li = LANG_IX.get(lang, 0)

    def name(o):
        return OUT_OF_SCOPE[o["vaccine"]][1][li] if o["vaccine"] in OUT_OF_SCOPE else o["words"]

    def where(cites):
        return "; ".join(text("ask_oos_where", lang, {"section": c["section"], "page": str(c["page"])}) for c in cites)

    lines = []
    named = [o for o in items if o["vaccine"] in OUT_OF_SCOPE]
    if named:
        lines.append(text("ask_out_of_scope", lang, {"names": ", ".join(name(o) for o in named)}))
    for o in items:
        if o["pointer"]["kind"] == "plan":
            lines.append(text("ask_oos_plan", lang, {"names": name(o), "where": where(o["pointer"]["citations"])}))
    travel = [o for o in items if o["pointer"]["kind"] == "travel"]
    if travel:
        lines.append(text("ask_oos_travel", lang, {"names": ", ".join(name(o) for o in travel),
                                                   "where": where(travel[0]["pointer"]["citations"][:1])}))
    doctor = [o for o in items if o["pointer"]["kind"] == "doctor"]
    if doctor:
        lines.append(text("ask_oos_doctor", lang, {"names": ", ".join(name(o) for o in doctor)}))
    return "\n".join(lines)


def _sig(o: dict) -> dict:
    return {f"{v['vaccine']}.{k}": p["value"] for v in o["vaccines"]
            for k, p in (("recommended", v["recommended"]), ("pharmacy", v["pharmacy"]),
                         ("coverage.today", v["coverage"]["today"]), ("coverage.from_2027_01_01", v["coverage"]["from_2027_01_01"]))}


def _diff(a: dict, b: dict) -> list:
    return sorted(k for k in a if a[k] != b[k])


# a cell the reader leaves open carries an unknown.* rule id, like the engine's own open cells
BLANK_RULE = {"need_exact_date": "unknown.history_date", "need_condition_detail": "unknown.condition_grade",
              "need_injury_kind": "unknown.injury_kind", "need_birth_date": "unknown.birth_date",
              "need_gestation_conflict": "unknown.gestation_conflict", "need_infection_date": "unknown.infection_date",
              "need_history_date": "unknown.history_date", "need_pregnancy_week": "unknown.pregnancy_week",
              "ask_fact_conflict_reason": "unknown.fact_conflict"}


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
                v["next_due"] = None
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
