"""Two cantons in one question, and a question about what pharmacies in a canton may do.

A pharmacy follows the rules of the canton it is in (the cantonal table T01 lists each canton's own rules), so when the
text names the pharmacy's place and a different home, the pharmacy's canton decides the pharmacy verdict and the home
canton is reported beside it. The whole of Switzerland except Ticino is a TBE risk area and the vaccination is
recommended for people 'die in einem Risikogebiet wohnen oder sich dort zeitweise aufhalten' (D01 p22, 3.1 a): a person
living outside Ticino at a Ticino pharmacy lives in a risk area; a Ticino resident elsewhere gets a line to check it.

A question with no person in it ('Ab welchem Alter darf eine Apotheke im Kanton Thurgau gegen Gürtelrose impfen?') is
answered from the cantonal table row (minimum age, follow-up doses only, or not on the list) without asking an age."""
import re

import pytest

from navigator.ask import ask, extract
from navigator.i18n import T


@pytest.mark.parametrize("q,home,pharmacy", [
    ("Frau 70, wohnt in Frauenfeld, ist heute in einer Apotheke in Zürich. Grippeimpfung?", "TG", "ZH"),
    ("Femme de 70 ans domiciliée à Fribourg, dans une pharmacie genevoise, vaccin grippe ?", "FR", "GE"),
    ("Woman, 70, lives in Basel, at a pharmacy in Bern today. Flu shot?", "BS", "BE"),
    ("Mann 70 BE, Apotheke in ZH, Grippeimpfung?", "BE", "ZH"),
])
def test_pharmacy_canton_decides_and_home_is_kept(pack_table, q, home, pharmacy):
    r = ask({"question": q}, pack_table)
    assert r["read"]["patient"]["canton"] == pharmacy
    assert r["read"]["home_canton"]["canton"] == home
    v = r["decision"]["vaccines"][0]
    rows = [c for c in v["pharmacy"]["citations"] if c["section"].startswith(("Rules ", "Cantons "))]
    assert rows and all(c["section"].split(" ")[1] == pharmacy for c in rows)
    li = {"de": 0, "fr": 1, "en": 2}[r["language"]]
    assert T["ask_pharmacy_canton"][li].format(home=home, pharmacy=pharmacy) in r["answer"]


def test_pharmacy_in_the_home_canton_is_one_canton(pack_table):
    r = ask({"question": "Frau 70, wohnt in Zürich, Apotheke in Winterthur, Grippeimpfung?"}, pack_table)
    assert r["read"]["patient"]["canton"] == "ZH" and r["read"]["home_canton"] is None


@pytest.mark.parametrize("q", ["Mann 50, wohnt in Bern, Apotheke in Lugano, FSME?",
                               "Homme de 50 ans domicilié à Berne, pharmacie à Lugano, vaccin FSME ?"])
def test_living_outside_ticino_at_a_ticino_pharmacy_is_living_in_a_risk_area(pack_table, q):
    r = ask({"question": q, "patient": {"immunodeficiency": "none"}}, pack_table)
    assert r["read"]["patient"]["canton"] == "TI" and r["read"]["patient"]["stays_in_tbe_area"] is True
    assert r["decision"]["vaccines"][0]["recommended"]["value"] == "recommended"


def test_a_ticino_resident_elsewhere_gets_the_risk_area_line(pack_table):
    r = ask({"question": "Homme de 50 ans domicilié à Lugano, en pharmacie à Lausanne, vaccin FSME ?"}, pack_table)
    assert r["read"]["patient"]["canton"] == "VD" and r["read"]["home_canton"]["canton"] == "TI"
    assert T["ask_home_ticino"][1] in r["answer"]


@pytest.mark.parametrize("q,lang,canton,vaccine", [
    ("Ab welchem Alter darf eine Apotheke im Kanton Thurgau gegen Gürtelrose impfen?", "de", "TG", "herpes_zoster"),
    ("Ab welchem Alter kann man sich in einer Apotheke im Kanton Thurgau gegen Gürtelrose impfen lassen?", "de", "TG",
     "herpes_zoster"),
    ("Dès quel âge une pharmacie du canton de Thurgovie peut-elle vacciner contre le zona ?", "fr", "TG", "herpes_zoster"),
    ("From what age may a pharmacy in canton Thurgau give the shingles vaccine?", "en", "TG", "herpes_zoster"),
    ("À partir de quel âge une pharmacie à Genève peut-elle vacciner contre la grippe ?", "fr", "GE", "influenza"),
])
def test_permission_question_is_answered_from_the_table_without_an_age(pack_table, q, lang, canton, vaccine):
    r = ask({"question": q}, pack_table)
    assert r["missing"] == [] and r["decision"] is None
    (p,) = r["permission"]
    rule = pack_table.rule(canton, vaccine)
    assert (p["vaccine"], p["canton"]) == (vaccine, canton)
    assert p["value"] == "allowed" and p["min_age"] == (rule.min_age or 16)
    assert any(c["doc_id"] == "T01" and canton in c["section"] for c in p["citations"])
    assert re.search(rf"\b{p['min_age']}\b", r["answer"])
    assert r["answer"].endswith(T["ask_permission_person"][{"de": 0, "fr": 1, "en": 2}[lang]])


def test_permission_question_names_follow_up_only_and_not_listed(pack_table):
    rows = [(c, v, pack_table.rule(c, v).permission) for c in pack_table.general for v in
            ("influenza", "covid19", "tbe", "herpes_zoster", "dtp_booster", "pneumococcal", "meningococcal_acwy", "rsv")
            if pack_table.rule(c, v)]
    for want, key in (("followup_doses_only", "ask_permission_followup"), ("doctor_needed", "ask_permission_doctor")):
        canton, vaccine, _ = next(r for r in rows if r[2] == want)
        r = ask({"question": f"Ab welchem Alter darf eine Apotheke im Kanton {canton} impfen?", "vaccines": [vaccine]},
                pack_table)
        assert r["permission"][0]["value"] == want
        assert T[key][0].split("{canton}")[0].split(": ")[1] in r["answer"]


def test_a_question_about_a_person_still_asks_the_age(pack_table):
    r = ask({"question": "Darf die Apotheke eine Frau im Kanton Thurgau gegen Gürtelrose impfen?"}, pack_table)
    assert "permission" not in r and r["missing"] == ["age"]
    assert extract("Kann die Apotheke mich gegen Grippe impfen? Ich wohne in Basel.")["permission_question"] is None


def test_permission_question_without_canton_asks_only_the_canton(pack_table):
    r = ask({"question": "Ab welchem Alter darf eine Apotheke gegen Grippe impfen?"}, pack_table)
    assert r["missing"] == ["canton"]


def test_new_texts_have_three_languages_and_no_em_dash():
    for key in ("ask_pharmacy_canton", "ask_home_ticino", "ask_permission_allowed", "ask_permission_followup",
                "ask_permission_doctor", "ask_permission_unknown", "ask_permission_conditions", "ask_permission_person",
                "ask_permission_assumed", "ask_permission_cond_healthy", "ask_permission_cond_pregnancy",
                "ask_permission_cond_immuno", "ask_permission_cond_autoimmune"):
        assert len(T[key]) == 3 and all(s and "—" not in s for s in T[key])
