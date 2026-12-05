"""Seams between the packages merged in task/rubric-all: what each package did alone, checked together."""
import os

import pytest

from navigator import engine, i18n, quotes, sources as S
from navigator.ask import ask, extract
from navigator.i18n import T

needs_pack = pytest.mark.skipif(quotes.datapack_dir() is None, reason="DATAPACK_DIR not set")

# invented patient, as in test_status_text.py
PREGNANT_GE = {"age_years": 30, "canton": "GE", "pregnant": True, "pregnancy_week": 28, "immunodeficiency": "none",
               "conditions": [], "vaccination_record_available": True, "history": []}


# ---------------------------------------------------------------- a fever named only as what a medicine is for
@pytest.mark.parametrize("question", [
    "Femme 70 ans, Genève, sous méthotrexate, vaccin grippe ? Que prendre contre la fièvre ?",
    "Frau 70, Genf, Methotrexat, Grippe? Was soll sie gegen Fieber nehmen?",
    "Woman 70, Geneva, methotrexate, flu? What should she take for fever?",
    "Mann 50, Bern, Grippeimpfung? Welches Medikament gegen Fieber?",
])
def test_a_medicine_asked_for_a_fever_states_no_fever(question):
    assert "acute_illness" not in extract(question)["patient"]


@pytest.mark.parametrize("question", [
    "Femme 30 ans, Genève, a de la fièvre, que prendre ?",
    "Frau 30, Zürich, hat Fieber, was soll sie nehmen?",
    "Frau 30, Zürich, Grippeimpfung? Was soll sie gegen ihr Fieber nehmen?",
    "Woman 30 in Basel has a fever today, what should she take?",
    "Femme 70 ans, Genève, vaccin grippe, a de la fièvre aujourd'hui",
])
def test_a_fever_the_person_has_is_still_read(question):
    assert extract(question)["patient"].get("acute_illness") is True


# ---------------------------------------------------------------- a held verdict carries no stale status line
def _pack_without(tmp_path, doc):
    src, drop = quotes.datapack_dir(), "01_Official_documents/" + S.SOURCES[doc]["file"]
    for rel in quotes.pack_files(src):
        if rel != drop:
            dst = tmp_path / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            os.symlink(os.path.join(src, rel), dst)
    return str(tmp_path)


def _v(d, name):
    return next(v for v in d["vaccines"] if v["vaccine"] == name)


@needs_pack
@pytest.mark.parametrize("lang", ["de", "fr", "en"])
def test_a_held_verdict_drops_its_order_clause(tmp_path, monkeypatch, pack_table, lang):
    req = {"patient": PREGNANT_GE, "vaccines": ["influenza"], "language": lang}
    clause = i18n.STATUS_NOTE["order_pregnancy"][i18n.LANG_IX[lang]]
    before = _v(engine.decide(req, pack_table), "influenza")
    assert before["status_note"] == "order_pregnancy" and clause in before["status_text"]
    monkeypatch.setenv("DATAPACK_DIR", _pack_without(tmp_path, "D01"))
    d = engine.decide(req, pack_table)
    flu = _v(d, "influenza")
    assert flu["recommended"]["rule_id"] == "source.changed" and flu["status"] == "info_missing"
    open_word = i18n.STATUS["info_missing"][i18n.LANG_IX[lang]]
    assert flu["status_note"] is None and flu["status_text"].lower() == open_word.lower()
    assert clause not in d["headline"] and open_word in d["headline"]


@needs_pack
def test_a_vaccine_that_is_not_held_keeps_its_clause_in_the_headline(tmp_path, monkeypatch, pack_table):
    req = {"patient": PREGNANT_GE, "vaccines": ["rsv", "influenza"], "language": "de"}
    monkeypatch.setenv("DATAPACK_DIR", _pack_without(tmp_path, "D05"))
    d = engine.decide(req, pack_table)
    assert _v(d, "rsv")["status"] == "info_missing" and _v(d, "rsv")["status_note"] is None
    flu = _v(d, "influenza")
    assert flu["recommended"]["rule_id"] != "source.changed" and flu["status_note"] == "order_pregnancy"
    assert i18n.STATUS_NOTE["order_pregnancy"][0] in d["headline"]


# ---------------------------------------------------------------- answer lines beside a verdict reach the counter
@pytest.mark.parametrize("question,lang,key", [
    ("Mann 70, Zürich, Grippeimpfung fällig? Und darf er danach Sport machen?", "de", "ask_aftercare"),
    ("Homme 70 ans, Genève, vaccin grippe, peut-il boire de l'alcool ensuite ?", "fr", "ask_aftercare"),
    ("Man 70 in Zurich, flu shot due? Can he do sport afterwards?", "en", "ask_aftercare"),
])
def test_an_after_care_line_beside_a_verdict_is_a_note(synth_table, question, lang, key):
    r = ask({"question": question, "language": lang}, synth_table)
    assert r["decision"] is not None
    assert T[key][("de", "fr", "en").index(lang)] in r["notes"]
    assert all(n in r["answer"] for n in r["notes"])


def test_a_verdict_without_side_lines_has_no_notes(synth_table):
    r = ask({"question": "Frau 70, Zürich, keine Vorerkrankungen, Grippeimpfung?", "language": "de"}, synth_table)
    assert r["decision"] is not None and r["notes"] == []


def test_a_vaccine_outside_the_eight_beside_a_verdict_is_a_note(synth_table):
    r = ask({"question": "Frau 30, Zürich, Grippe und HPV?", "language": "de"}, synth_table)
    assert r["decision"] is not None and any("HPV" in n for n in r["notes"])


@pytest.mark.parametrize(
    "q, lang",
    [
        ("Homme 70 ans, Zurich, vaccin contre la grippe ? Et peut-il faire du sport après ?", "fr"),
        ("Femme 68 ans, Berne, grippe aujourd'hui. Boire de l'alcool après ?", "fr"),
    ],
)
def test_bare_closing_apres_is_after_care(q, lang, synth_table):
    out = ask({"question": q, "language": lang}, synth_table)
    assert out["decision"] is not None
    assert any("après la vaccination" in n for n in out["notes"])


# ---------------------------------------------------------------- the home canton decides the TBE risk area
def _tbe(patient):
    d = engine.decide({"patient": {"age_years": 50, "immunodeficiency": "none", **patient}, "vaccines": ["tbe"]})
    return d, d["vaccines"][0]["recommended"]


@pytest.mark.parametrize("stays, value", [(None, "needs_info"), (True, "recommended"), (False, "not_recommended")])
def test_a_ticino_home_at_a_pharmacy_elsewhere_follows_the_ticino_rule(stays, value):
    d, rec = _tbe({"canton": "VD", "home_canton": "TI", "stays_in_tbe_area": stays})
    assert rec["value"] == value
    if stays is None:
        assert d["question"]["field"] == "stays_in_tbe_area"


def test_a_home_in_a_risk_area_at_a_ticino_pharmacy_is_recommended():
    d, rec = _tbe({"canton": "TI", "home_canton": "BE"})
    assert rec["value"] == "recommended" and rec["rule_id"] == "tbe.rec.resident"
    assert "BE" in rec["reason"]


def test_without_a_home_canton_the_pharmacy_canton_decides():
    assert _tbe({"canton": "VD"})[1]["value"] == "recommended"
    assert _tbe({"canton": "TI"})[1]["value"] == "needs_info"


def test_an_unknown_home_canton_is_refused():
    with pytest.raises(engine.InputError) as e:
        engine.decide({"patient": {"canton": "VD", "age_years": 50, "home_canton": "XX"}, "vaccines": ["tbe"]})
    assert e.value.field == "patient.home_canton"


@pytest.mark.parametrize("q, lang", [
    ("Homme de 50 ans domicilié à Lugano, en pharmacie à Lausanne, vaccin FSME ?", "fr"),
    ("Mann 50, wohnt in Lugano, Apotheke in Lausanne, FSME-Impfung?", "de"),
])
def test_a_ticino_resident_elsewhere_is_asked_about_stays(synth_table, q, lang):
    r = ask({"question": q, "language": lang, "patient": {"immunodeficiency": "none"}}, synth_table)
    assert r["read"]["patient"]["canton"] == "VD" and r["read"]["patient"]["home_canton"] == "TI"
    assert r["decision"]["vaccines"][0]["recommended"]["value"] == "needs_info"
    assert r["decision"]["question"]["field"] == "stays_in_tbe_area"
