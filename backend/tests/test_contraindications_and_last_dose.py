"""Contraindications (D01 p43, 5 c) and the missing last-dose question (contract I1)."""
import pytest

from navigator.ask import ask
from navigator.engine import decide


def _v(decision, name):
    return next(v for v in decision["vaccines"] if v["vaccine"] == name)


def _decide(patient, vaccines, table, lang="de"):
    base = {"canton": "ZH", "age_years": 50, "pregnant": False, "immunodeficiency": "none", "conditions": [],
            "vaccination_record_available": True, "nursing_home_resident": False}
    return decide({"patient": {**base, **patient}, "vaccines": vaccines, "language": lang}, table)


# ---------------------------------------------------------------- anaphylaxis
@pytest.mark.parametrize("question", [
    "Mann 50, Zürich, hatte nach der letzten Grippeimpfung einen anaphylaktischen Schock, Grippe?",
    "Homme 50 ans, Genève, choc anaphylactique après le dernier vaccin contre la grippe, grippe ?",
    "Man 50, Zurich, had anaphylaxis after his last flu shot, flu vaccine?",
])
def test_anaphylaxis_after_a_vaccine_sends_to_the_doctor(question, pack_table):
    r = ask({"question": question, "patient": {"immunodeficiency": "none"}}, pack_table)
    assert r["read"]["patient"]["severe_vaccine_reaction"] is True
    flu = _v(r["decision"], "influenza")
    assert flu["pharmacy"]["value"] == "doctor_needed"
    assert flu["pharmacy"]["rule_id"] == "contra.anaphylaxis"
    assert flu["status"] == "doctor_needed"
    assert any(c["page"] == 43 and c["quote"].startswith("Kontraindikationen für alle Impfungen")
               for c in flu["pharmacy"]["citations"])


def test_anaphylaxis_covers_every_vaccine_and_names_the_doctor_for_okp(pack_table):
    d = _decide({"severe_vaccine_reaction": True, "age_years": 70}, None, pack_table)
    for v in d["vaccines"]:
        assert v["pharmacy"]["rule_id"] == "contra.anaphylaxis", v["vaccine"]
        assert v["status"] in ("doctor_needed", "not_recommended", "up_to_date", "due_later"), v["vaccine"]
        assert v["coverage"]["from_2027_01_01"]["value"] != "covered_pharmacy", v["vaccine"]
    flu = _v(d, "influenza")
    assert flu["coverage"]["from_2027_01_01"]["rule_id"] == "okp.contraindication"


def test_rule_that_sets_its_own_doctor_verdict_still_names_the_contraindication(pack_table):
    # unknown status: dT goes to the doctor for serology (Table 4 note 3); anaphylaxis is still the reason shown
    d = _decide({"severe_vaccine_reaction": True, "vaccination_record_available": False, "history": []},
                ["dtp_booster"], pack_table)
    v = _v(d, "dtp_booster")
    assert v["pharmacy"]["rule_id"] == "contra.anaphylaxis" and v["status"] == "doctor_needed"


@pytest.mark.parametrize("question", [
    "Mann 50, Zürich, keine Anaphylaxie bekannt, Grippe?",
    "Mann 50, Zürich, Anaphylaxie auf Bienenstich, Grippeimpfung?",
    "Frau 40, Bern, anaphylaktische Reaktion auf Erdnüsse, Tetanus?",
    "Homme 50 ans, Genève, pas d'anaphylaxie, grippe ?",
])
def test_no_or_non_vaccine_anaphylaxis_is_not_a_contraindication(question, pack_table):
    r = ask({"question": question}, pack_table)
    assert r["read"]["patient"].get("severe_vaccine_reaction") in (None, False)
    for v in r["decision"]["vaccines"]:
        assert v["pharmacy"]["rule_id"] != "contra.anaphylaxis"


def test_unknown_reaction_changes_nothing(pack_table):
    a = _decide({}, None, pack_table)
    b = _decide({"severe_vaccine_reaction": None, "acute_illness": None, "egg_allergy": None}, None, pack_table)
    assert [(v["status"], v["pharmacy"]["rule_id"]) for v in a["vaccines"]] == \
           [(v["status"], v["pharmacy"]["rule_id"]) for v in b["vaccines"]]
    assert a["question"] == b["question"]


# ---------------------------------------------------------------- severe acute illness
@pytest.mark.parametrize("question", [
    "Mann 30, Zürich, keine Immunschwäche, hat heute 39 Grad Fieber, FSME-Impfung?",
    "Homme 30 ans, Zurich, pas d'immunodéficience, a de la fièvre à 39 aujourd'hui, vaccin FSME ?",
    "Man 30, Zurich, no immunodeficiency, has a fever of 39 today, TBE vaccine?",
])
def test_fever_today_postpones(question, pack_table):
    r = ask({"question": question, "patient": {"vaccination_record_available": True, "conditions": []}}, pack_table)
    assert r["read"]["patient"]["acute_illness"] is True
    tbe = _v(r["decision"], "tbe")
    assert tbe["recommended"]["rule_id"] == "contra.acute_illness"
    assert tbe["recommended"]["value"] == "due_later"
    assert tbe["status"] == "due_later"
    assert any("verschieben" in c["quote"] for c in tbe["recommended"]["citations"])


@pytest.mark.parametrize("question", [
    "Mann 30, Zürich, kein Fieber, FSME-Impfung?",
    "Mann 30, Zürich, fieberfrei, FSME?",
    "Mann 30, Zürich, hatte letzte Woche Fieber, jetzt gesund, FSME-Impfung?",
    "Mann 30, Zürich, hatte nach der letzten Impfung Fieber, FSME?",
    "Frau 35, Zürich, ihr Sohn hat Fieber, sie möchte die FSME-Impfung.",
    "Homme 30 ans, Lausanne, pas de fièvre, vaccin FSME ?",
    "Man 30, Zurich, had a fever last month, TBE vaccine?",
])
def test_no_past_or_other_persons_fever_does_not_postpone(question, pack_table):
    r = ask({"question": question}, pack_table)
    assert r["read"]["patient"].get("acute_illness") in (None, False)
    assert _v(r["decision"], "tbe")["recommended"]["rule_id"] != "contra.acute_illness"


@pytest.mark.parametrize("question", [
    "Man 40, Zurich, yellow fever and flu shot?",
    "Homme 40 ans, Genève, fièvre jaune et grippe ?",
    "Homme 40 ans, Genève, vaccin fièvre typhoïde et grippe ?",
    "Man 40, Zurich, hay fever, flu shot?",
    "Man 40, Zurich, dengue fever vaccine and flu?",
    "Mann 40, Zürich, Dengue-Fieber in der Vorgeschichte, Grippe?",
    "Frau 40, Zürich, hat eine Fieberblase, Grippe?",
])
def test_a_disease_named_with_fever_is_not_a_fever_today(question, pack_table):
    assert ask({"question": question}, pack_table)["read"]["patient"].get("acute_illness") is None


@pytest.mark.parametrize("question", [
    "Man 40, Zurich, has had a fever since yesterday, flu shot?",
    "Mann 40, Zürich, hat seit letzter Nacht Fieber, Grippe?",
    "Homme 40 ans, Genève, a de la fièvre depuis la nuit dernière, grippe ?",
])
def test_a_fever_that_still_goes_on_is_acute(question, pack_table):
    assert ask({"question": question}, pack_table)["read"]["patient"]["acute_illness"] is True


def test_the_reported_fever_sentence_says_not_today_while_facts_are_open(pack_table):
    # the sentence as the pharmacist typed it: the record is unknown, so whether a TBE dose is due is still open
    r = ask({"question": "Mann 30, Zürich, keine Immunschwäche, hat heute 39 Grad Fieber, FSME-Impfung?"}, pack_table)
    d = r["decision"]
    tbe = _v(d, "tbe")
    # not today, at first glance: the pharmacy cell answers 'later' and its reason keeps the canton's permission
    # (this test said 'allowed' before; the counter then showed a green 'Ja' for a patient with 39 degrees fever)
    assert tbe["pharmacy"]["value"] == "due_later" and tbe["pharmacy"]["rule_id"] == "contra.acute_illness"
    assert "ZH erlaubt" in tbe["pharmacy"]["reason"] and "Heute nicht impfen" in tbe["pharmacy"]["reason"]
    assert "schwere akute Erkrankung: heute nicht impfen" in d["headline"]
    assert tbe["status_text"].endswith("schwere akute Erkrankung: heute nicht impfen")
    step = next(s for s in tbe["calculation"] if s["rule_id"] == "contra.acute_illness")
    assert step["citations"][0]["page"] == 43 and "verschieben" in step["citations"][0]["quote"]


def test_acute_illness_says_later_here_and_keeps_the_cantonal_reason(pack_table):
    d = _decide({"acute_illness": True, "age_years": 70}, ["influenza"], pack_table)
    flu = _v(d, "influenza")
    assert flu["pharmacy"]["value"] == "due_later" and flu["pharmacy"]["rule_id"] == "contra.acute_illness"
    assert "ZH erlaubt" in flu["pharmacy"]["reason"] and "Heute nicht impfen" in flu["pharmacy"]["reason"]
    assert any(c["doc_id"] == "T01" for c in flu["pharmacy"]["citations"])
    assert flu["status"] == "due_later" and flu["next_due"] is None


# ---------------------------------------------------------------- egg allergy
@pytest.mark.parametrize("question,lang", [
    ("Frau 70, Zürich, Eiallergie, Grippeimpfung?", "de"),
    ("Femme 70 ans, Genève, allergie aux œufs, vaccin grippe ?", "fr"),
    ("Woman 70, Zurich, egg allergy, flu shot?", "en"),
])
def test_egg_allergy_adds_the_plan_sentence_only(question, lang, pack_table):
    r = ask({"question": question}, pack_table)
    assert r["read"]["patient"]["egg_allergy"] is True
    assert r["read"]["patient"].get("severe_vaccine_reaction") is None
    flu = _v(r["decision"], "influenza")
    assert flu["pharmacy"]["rule_id"] != "contra.anaphylaxis"
    assert any(c["page"] == 43 for c in flu["pharmacy"]["citations"])
    word = {"de": "Eiallergie", "fr": "Allergie aux œufs", "en": "Egg allergy"}[lang]
    assert word in flu["pharmacy"]["reason"]


def test_anaphylaxis_to_egg_is_read_as_a_possible_component_reaction(pack_table):
    r = ask({"question": "Frau 70, Zürich, anaphylaktische Reaktion auf Hühnerei, Grippeimpfung?"}, pack_table)
    assert r["read"]["patient"]["severe_vaccine_reaction"] is True and r["read"]["patient"]["egg_allergy"] is True
    assert _v(r["decision"], "influenza")["pharmacy"]["rule_id"] == "contra.anaphylaxis"


@pytest.mark.parametrize("field", ["severe_vaccine_reaction", "acute_illness", "egg_allergy"])
def test_new_facts_are_booleans(field, pack_table):
    from navigator.engine import InputError
    with pytest.raises(InputError):
        _decide({field: "yes"}, ["influenza"], pack_table)


# ---------------------------------------------------------------- I1: the last tetanus dose
BOOKLET_NO_DT = {"age_years": 40, "canton": "BE", "dt_basic_complete": True, "history": []}


@pytest.mark.parametrize("lang", ["de", "fr", "en"])
def test_record_without_tetanus_date_asks_for_the_date(lang, pack_table):
    d = _decide(BOOKLET_NO_DT, ["dtp_booster"], pack_table, lang)
    q = d["question"]
    assert q["field"] == "last_dose.dtp_booster"
    assert q["input"] == "date"
    assert [o["value"] for o in q["options"]] == ["unknown"]
    assert "dtp_booster.recommended" in q["changes"]
    assert q["text"] and q["options"][0]["label"]


def test_answered_date_gives_a_booster_verdict_with_the_interval(pack_table):
    hist = [{"vaccine": "dtp_booster", "date": "2012-05-01", "source": "patient", "confirmed": True}]
    d = _decide({**BOOKLET_NO_DT, "history": hist}, ["dtp_booster"], pack_table)
    v = _v(d, "dtp_booster")
    assert v["recommended"]["rule_id"] == "dtp.rec.25_64"
    assert v["next_due"] == "2032-05-01"
    assert any("Intervall (Jahre): 20" in s["value"] for s in v["calculation"])
    assert d["question"] is None or not d["question"]["field"].startswith("last_dose.")


def test_unknown_date_means_unknown_status(pack_table):
    d = _decide({**BOOKLET_NO_DT, "vaccination_record_available": False}, ["dtp_booster"], pack_table)
    v = _v(d, "dtp_booster")
    assert v["recommended"]["rule_id"] == "dtp.rec.unknown_status"
    assert v["status"] == "doctor_needed"


def test_no_date_question_without_a_record_or_with_a_dose(pack_table):
    assert (_decide({**BOOKLET_NO_DT, "vaccination_record_available": None}, ["dtp_booster"], pack_table)["question"]
            or {}).get("field") != "last_dose.dtp_booster"
    hist = [{"vaccine": "dT", "date": "2020-01-01", "confirmed": True}]
    assert (_decide({**BOOKLET_NO_DT, "history": hist}, ["dtp_booster"], pack_table)["question"]
            or {}).get("field") != "last_dose.dtp_booster"


def test_ask_carries_the_date_question(pack_table):
    r = ask({"question": "Mann 40, Bern, Impfausweis liegt vor, Grundimmunisierung vollständig, keine Immunschwäche, "
                         "Tetanus?"}, pack_table)
    assert r["decision"]["question"]["field"] == "last_dose.dtp_booster"
    assert "Tetanusimpfung" in r["answer"]
