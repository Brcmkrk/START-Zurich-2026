"""Contradictory or impossible statements in one question. The reader never picks one of two statements: both readings
are evaluated, the verdicts that differ are shown as open, and the one question that settles them names both
statements. A fact the counter forwards to /api/decide (read.patient) never carries a contradicted or impossible value,
so a dose dated before the birth is dropped there and its date is asked."""
import pytest

from navigator.ask import ask, extract
from navigator.engine import decide


def _q(r):
    return (r["decision"] or {}).get("question") or {}


@pytest.mark.parametrize("q,lang", [
    ("Patientin 27, Olten, zuerst nicht schwanger. Dann: sie ist doch schwanger, in der 18. Woche. Grippeimpfung?", "de"),
    ("Patiente de 27 ans, Neuchâtel, pas enceinte selon la fiche, mais enceinte de 18 semaines selon elle, vaccin grippe ?", "fr"),
])
def test_pregnant_and_not_pregnant_is_asked_never_chosen(synth_table, q, lang):
    r = ask({"question": q, "language": lang}, synth_table)
    assert "pregnant" not in r["read"]["patient"] and "pregnancy_week" not in r["read"]["patient"]
    item = next(o for o in r["read"]["open"] if o.get("item") == "conflict")
    assert item["field"] == "pregnant" and len(item["words"]) == 2
    question = _q(r)
    assert question["field"] == "pregnant"
    assert [o["value"] for o in question["options"]] == [True, False]
    assert all(w in question["text"] for w in item["words"])
    assert r["decision"]["vaccines"][0]["recommended"]["value"] == "needs_info"


def test_the_pharmacists_answer_closes_the_pregnancy_conflict(synth_table):
    q = "Patientin 27, Olten, zuerst nicht schwanger. Dann: sie ist doch schwanger, in der 18. Woche. Grippeimpfung?"
    r = ask({"question": q, "patient": {"pregnant": True, "pregnancy_week": 18}}, synth_table)
    assert _q(r).get("field") != "pregnant"
    assert r["decision"]["vaccines"][0]["recommended"]["value"] == "recommended"


@pytest.mark.parametrize("q,lang", [("Herr 52 aus Aarau, schwanger laut Formular, Impfung gegen Keuchhusten?", "de"),
                                    ("Monsieur de 52 ans, Aarau, enceinte selon le formulaire, vaccin coqueluche ?", "fr")])
def test_pregnancy_stated_for_a_man_is_asked(synth_table, q, lang):
    r = ask({"question": q, "language": lang}, synth_table)
    assert "pregnant" not in r["read"]["patient"]
    assert _q(r)["field"] == "pregnant"


def test_a_conflict_that_changes_nothing_is_still_said(pack_table):
    r = ask({"question": "Patientin 71 aus Neuenburg, laut Fiche nicht schwanger, im Gespräch: doch schwanger. Pneumokokken?"}, pack_table)
    assert _q(r).get("field") != "pregnant"
    assert "Der Text widerspricht sich (laut Fiche nicht schwanger / doch schwanger)" in r["answer"]


@pytest.mark.parametrize("q,lang", [("Frau aus Chur, geb. 12.03.1980; im Formular steht geboren am 04.05.1990. Grippeimpfung?", "de"),
                                    ("Femme de Coire, née le 12.03.1980 ; le formulaire indique née le 04.05.1990. Vaccin grippe ?", "fr")])
def test_two_birth_dates_ask_which_one(synth_table, q, lang):
    r = ask({"question": q, "language": lang}, synth_table)
    assert "birth_date" not in r["read"]["patient"]
    question = _q(r)
    assert question["field"] == "birth_date"
    assert [o["value"] for o in question["options"]] == ["1980-03-12", "1990-05-04"]
    # the answer settles it
    r = ask({"question": q, "language": lang, "patient": {"birth_date": "1980-03-12"}}, synth_table)
    assert _q(r).get("field") != "birth_date"


def test_a_stated_age_picks_one_of_two_birth_dates():
    x = extract("Frau, 46 Jahre, aus Chur, geb. 12.03.1980; im Formular steht geboren am 04.05.1990. Grippeimpfung?")
    assert x["patient"]["birth_date"] == "1980-03-12"
    assert not [o for o in x["open"] if o.get("item") == "conflict"]


@pytest.mark.parametrize("q", [
    "Frau, geboren 01.01.1990, Basel, Tetanus am 01.06.1985 erhalten, Grundimmunisierung vollständig. Auffrischung?",
    "Femme née le 01.01.1990, Bâle, rappel tétanos le 01.06.1985, primovaccination complète. Rappel ?",
    "Mann 30, Basel, letzte Tetanusimpfung 1980, Grundimmunisierung vollständig",
])
def test_dose_before_birth_is_not_used_and_its_date_is_asked(synth_table, q):
    r = ask({"question": q}, synth_table)
    assert "history" not in r["read"]["patient"]
    item = next(o for o in r["read"]["open"] if o.get("item") == "dose_before_birth")
    assert item["vaccine"] == "dtp_booster" and item["words"]
    assert _q(r)["field"] == "history"
    assert item["words"] in r["answer"]
    # what the counter forwards to /api/decide is a valid patient
    decide({"patient": r["read"]["patient"], "vaccines": ["dtp_booster"]}, synth_table)


def test_a_year_that_starts_before_the_birth_is_counted_from_the_birth():
    x = extract("Frau, geboren 01.06.1990, Basel, letzte Tetanusimpfung 1990, Grundimmunisierung vollständig")
    assert x["patient"]["history"][0]["date"] == "1990-06-01"
    assert x["dates"] == [(0, "1990-06-01", "1990-12-31")]


@pytest.mark.parametrize("q,lang", [
    ("Frau 30, Zürich, möchte schwanger werden, nicht schwanger, Grippe?", "de"),
    ("Frau 30, Zürich, schwanger? nein. Grippe?", "de"),
    ("Femme 30 ans, Genève, souhaite tomber enceinte, pas enceinte actuellement, grippe ?", "fr"),
    ("Femme 30 ans, Genève, enceinte ? non. Grippe ?", "fr"),
    ("Woman 30, Zurich, wants to get pregnant, not pregnant now, flu?", "en"),
])
def test_a_wish_or_answered_question_is_not_a_pregnancy(synth_table, q, lang):
    r = ask({"question": q, "language": lang}, synth_table)
    assert r["read"]["patient"].get("pregnant") is False


@pytest.mark.parametrize("q,lang", [
    ("Frau 30, Zürich, möchte schwanger werden. Grippe?", "de"),
    ("Femme 30 ans, Genève, souhaite tomber enceinte. Grippe ?", "fr"),
])
def test_a_wish_alone_leaves_pregnancy_unread(synth_table, q, lang):
    r = ask({"question": q, "language": lang}, synth_table)
    assert "pregnant" not in r["read"]["patient"]


@pytest.mark.parametrize("q,lang", [
    ("Frau 30, Zürich, schwanger? ja, 20. Woche. Grippe?", "de"),
    ("Frau 30, Zürich, 24. SSW, Grippe?", "de"),
    ("Femme 30 ans, Genève, enceinte de 20 semaines, grippe ?", "fr"),
])
def test_a_stated_pregnancy_is_still_read(synth_table, q, lang):
    r = ask({"question": q, "language": lang}, synth_table)
    assert r["read"]["patient"].get("pregnant") is True


@pytest.mark.parametrize("q,lang", [("Frau 30, Zürich, Keuchhusten-Impfung, schwanger?", "de"),
                                    ("Femme 30 ans, Genève, vaccin coqueluche, enceinte ?", "fr")])
def test_an_open_pregnancy_question_is_asked_not_assumed(synth_table, q, lang):
    # main read a bare 'schwanger?' as pregnant; it is a question, so the engine asks it where it changes a verdict
    r = ask({"question": q, "language": lang}, synth_table)
    assert "pregnant" not in r["read"]["patient"]
    assert _q(r)["field"] == "pregnant"
