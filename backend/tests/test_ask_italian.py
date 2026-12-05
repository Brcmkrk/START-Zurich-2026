"""Italian questions. The tool's texts exist in German, French and English only, so an Italian question is read as well
as the reader can (age, sex, pregnancy and week, the eight vaccines, health, dates) and the answer, in the request's
language or else the detected one, starts with a line in that language and in Italian saying so."""
import pytest

from navigator.ask import ask, extract
from navigator.i18n import T


@pytest.mark.parametrize("q,vaccine,facts", [
    ("Donna di 70 anni di Lugano, vaccino antinfluenzale?", "influenza", {"age_years": 70, "canton": "TI"}),
    ("Uomo di 65 anni, Bellinzona, sano, vaccino contro il fuoco di Sant'Antonio?", "herpes_zoster",
     {"age_years": 65, "canton": "TI", "conditions": []}),
    ("Signora di 30 anni, incinta di 28 settimane, Locarno, vaccino contro la pertosse?", "dtp_booster",
     {"age_years": 30, "pregnant": True, "pregnancy_week": 28}),
    ("Donna 68 anni, Mendrisio, vaccino pneumococco?", "pneumococcal", {"age_years": 68}),
    ("Uomo di 40 anni di Lugano, vaccino contro le zecche?", "tbe", {"age_years": 40}),
    ("Uomo di 50 anni, Lugano, richiamo del tetano, ultima dose nel 2010", "dtp_booster", {"age_years": 50}),
])
def test_italian_question_is_read(q, vaccine, facts):
    x = extract(q)
    assert x["italian"] is True and x["vaccines"] == [vaccine]
    assert {k: x["patient"].get(k) for k in facts} == facts


@pytest.mark.parametrize("lang,ix", [(None, 1), ("de", 0), ("en", 2)])
def test_italian_answer_says_so_in_italian(synth_table, lang, ix):
    req = {"question": "Donna di 70 anni di Lugano, vaccino antinfluenzale?"}
    if lang:
        req["language"] = lang
    r = ask(req, synth_table)
    assert r["decision"] is not None and r["answer"].startswith(T["ask_italian"][ix])
    assert "Domanda letta in italiano" in r["answer"]


@pytest.mark.parametrize("q", ["Frau 70, Basel, Grippeimpfung?", "Femme de 70 ans, Genève, vaccin contre la grippe ?",
                               "Woman, 70, Bern, flu shot?", "Mann 50, Lugano, FSME? Er ist sano und gesund."])
def test_german_french_and_english_are_not_read_as_italian(q):
    assert extract(q)["italian"] is False
