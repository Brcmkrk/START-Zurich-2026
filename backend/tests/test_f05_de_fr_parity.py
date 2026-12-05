"""Finding 5 (consumer run, design/consumer/j10_fresh_pairs.py): the same case asked fresh in German and in French
must be read into the same facts and must get the same verdicts. That parity is an API design choice with no clinical
source. The direction of the COVID-19 cells in the pregnancy pair rests on D01 p29 (3.1 k), which recommends the
vaccination for "Schwangeren Frauen (2. oder 3. Trimester)".

The facts tests call the reader directly: /api/ask returns extract(question) unchanged as "read" (ask.py), so they run
without the data pack. The verdict tests go through the HTTP handler on the real cantonal table (DATAPACK_DIR)."""
import json

import pytest

import navigator.server as server
from navigator.ask import extract
from navigator.canton import default_table

PREG_DE = ("Grüezi, ich wohne in Lugano und bin in der 28. Schwangerschaftswoche. Kann ich heute hier die Grippeimpfung "
           "und eine Covid-Auffrischimpfung bekommen? Zahlt das die Krankenkasse?")
PREG_FR = ("Bonjour, je vis à Lugano et je suis enceinte de 28 semaines. Est-ce que je peux faire le vaccin contre la "
           "grippe et un rappel Covid ici aujourd'hui ? Est-ce que l'assurance paie ?")
DIAB_DE = ("Grüezi, mein Vater ist 58 Jahre alt, hat Diabetes Typ 2 und wohnt in St. Gallen. Er möchte sich gegen "
           "Pneumokokken und Grippe impfen lassen. Geht das bei Ihnen, und zahlt das die Krankenkasse?")
DIAB_FR = ("Bonjour, mon père a 58 ans, il a un diabète de type 2 et vit à Saint-Gall. Il voudrait se faire vacciner "
           "contre les pneumocoques et la grippe. C'est possible chez vous et la caisse paie ?")

# Neither pregnancy question states the age, so /api/ask stops at "missing: age". The consumer run typed 31 as the
# answer; the same answer goes into both languages, so only the reader can make them differ.
PAIRS = {
    "pregnancy": (PREG_DE, PREG_FR, {"age_years": 31}),
    "diabetes": (DIAB_DE, DIAB_FR, None),
    # Pairs written for the reading audit (the auditor's own question files were not available): each pair states the
    # same facts in common pharmacy phrasings of both languages.
    "no_history_zoster": ("Patientin, 63, wohnhaft in Uster, ohne Vorerkrankungen, fragt nach der Impfung gegen Gürtelrose.",
                          "Patiente de 63 ans, domiciliée à Uster, sans antécédents, demande le vaccin contre le zona.", None),
    "no_chronic_disease_flu": ("Mann, 72 Jahre, aus Lausanne, keine chronische Krankheit, Grippeimpfung?",
                               "Homme de 72 ans de Lausanne, sans maladie chronique, vaccin contre la grippe ?", None),
    "winterthur_flu": ("Herr, 74, wohnt in Winterthur, gesund, Grippeimpfung?",
                       "Monsieur, 74 ans, habite à Winterthour, en bonne santé, vaccin grippe ?", None),
    "tbe_series_is_not_tetanus": (
        "Herr, 38, aus Biel, Grundimmunisierung FSME vollständig, keine Vorerkrankungen, Tetanus zuletzt am "
        "15.03.2017. Tetanus fällig?",
        "Monsieur de 38 ans, Bienne, vaccination de base FSME complète, sans antécédents, tétanos la dernière fois le "
        "15.03.2017. Rappel tétanos ?", None),
    "tetanus_month": ("Mann, 40 Jahre, aus Winterthur, Grundimmunisierung Tetanus vollständig, keine Immunschwäche, "
                      "letzte Tetanusimpfung im Juni 2016. Auffrischung?",
                      "Homme de 40 ans de Winterthour, primovaccination tétanos complète, pas d'immunodéficience, "
                      "dernier rappel tétanos en juin 2016. Rappel ?", None),
    "tofacitinib_flu": ("Patientin, 61, Baar, Therapie mit Tofacitinib, Grippeimpfung?",
                        "Patiente de 61 ans, Baar, sous traitement par tofacitinib, vaccin grippe ?", None),
    "adalimumab_zoster": ("Herr, 57, Kriens, spritzt Adalimumab, Impfung gegen Gürtelrose?",
                          "Monsieur de 57 ans, Kriens, s'injecte de l'adalimumab, vaccin contre le zona ?", None),
    "rituximab_flu": ("Mann, 49, aus Carouge, bekommt Rituximab-Infusionen, Grippeimpfung?",
                      "Homme de 49 ans, Carouge, sous perfusions de rituximab, vaccin contre la grippe ?", None),
    "mycophenolate_zoster": ("Frau, 50 Jahre, aus Basel, nimmt Mycophenolat, Gürtelrose-Impfung?",
                             "Femme de 50 ans de Bâle, sous mycophénolate, vaccin contre le zona ?", None),
    "tbe_two_doses": ("Frau, 42, aus Martigny, gesund, nicht schwanger, FSME geimpft am 01.10.2026 und am 01.11.2026. "
                      "Dritte Dosis wann?",
                      "Femme de 42 ans, Martigny, en bonne santé, pas enceinte, FSME : injections le 01.10.2026 et le "
                      "01.11.2026. Troisième dose quand ?", None),
}


@pytest.fixture
def real_table(monkeypatch):
    t = default_table()
    if t is None:
        pytest.skip("DATAPACK_DIR not set: the verdict comparison needs the real cantonal table")
    monkeypatch.setattr(server, "TABLE", t)
    return t


def _norm_week(de: dict, fr: dict) -> tuple[dict, dict]:
    """"in der 28. Schwangerschaftswoche" is an ordinal (27+0 to 27+6) and "enceinte de 28 semaines" a duration, so
    the German reading may be 27 or 28. A missing week is not accepted."""
    de, fr = dict(de), dict(fr)
    if de.get("pregnancy_week") in (27, 28) and fr.get("pregnancy_week") == 28:
        de["pregnancy_week"] = 28
    return de, fr


def _verdicts(decision: dict) -> dict:
    return {f"{v['vaccine']}.{k}": p["value"] for v in decision["vaccines"]
            for k, p in (("recommended", v["recommended"]), ("pharmacy", v["pharmacy"]),
                         ("coverage.today", v["coverage"]["today"]),
                         ("coverage.from_2027_01_01", v["coverage"]["from_2027_01_01"]))}


def _ask(question: str, patient: dict | None) -> dict:
    body = {"question": question}
    if patient:
        body["patient"] = patient
    code, out = server.handle("POST", "/api/ask", json.dumps(body).encode())
    assert code == 200, out
    return out


@pytest.mark.parametrize("pair", PAIRS)
def test_de_and_fr_read_the_same_facts(pair):
    de_q, fr_q, _ = PAIRS[pair]
    de, fr = extract(de_q), extract(fr_q)
    assert de["vaccines"] == fr["vaccines"]
    de_p, fr_p = _norm_week(de["patient"], fr["patient"])
    assert de_p == fr_p


@pytest.mark.parametrize("pair", PAIRS)
def test_de_and_fr_get_the_same_verdicts(real_table, pair):
    de_q, fr_q, answer = PAIRS[pair]
    de, fr = _ask(de_q, answer), _ask(fr_q, answer)
    assert de["decision"] is not None and fr["decision"] is not None, (de["missing"], fr["missing"])
    assert _verdicts(de["decision"]) == _verdicts(fr["decision"])


# Control: with the same facts set in both languages the verdicts already agree, so the readers differ, not the rules.
@pytest.mark.parametrize("pair,facts", [("pregnancy", {"age_years": 31, "pregnancy_week": 28}),
                                        ("diabetes", {"conditions": ["diabetes_organ"]})])
def test_same_facts_give_same_verdicts_in_both_languages(real_table, pair, facts):
    de_q, fr_q, _ = PAIRS[pair]
    assert _verdicts(_ask(de_q, facts)["decision"]) == _verdicts(_ask(fr_q, facts)["decision"])
