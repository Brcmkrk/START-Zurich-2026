"""Regression tests for the counter-question reader and the overlays behind it (synthetic table, runs in CI).

Each test pins one behaviour a consumer run found wrong: a guessed immunodeficiency level, negated words read as facts,
nonsense answered as if it were a question, a graded condition that never closes, ages read from dose events, and dose
dates or counts that were dropped."""
import itertools

import pytest

from navigator.ask import ask, extract
from navigator.engine import decide

MODERATE = ["dialysis", "hiv", "immunosuppressive_therapy", "autoimmune_immunosuppressed"]


def _cells(o):
    cur = {}
    for v in o["vaccines"]:
        for name, part in (("recommended", v["recommended"]), ("pharmacy", v["pharmacy"]),
                           ("coverage.today", (v["coverage"] or {}).get("today")),
                           ("coverage.from_2027_01_01", (v["coverage"] or {}).get("from_2027_01_01"))):
            cur[f"{v['vaccine']}.{name}"] = part and part["value"]
    return cur


def _breaches(o):
    if not o["question"]:
        return []
    cur = _cells(o)
    return [k for k in o["question"]["changes"]
            if cur.get(k) != "needs_info"
            and not (k == "influenza.recommended" and cur.get(k) in ("optional_on_request", "due_later"))]


@pytest.mark.parametrize("cond,age,canton", list(itertools.product(MODERATE, [45, 55, 70], ["ZH", "BS", "VS"])))
def test_implied_moderate_level_is_not_a_guess(synth_table, cond, age, canton):
    """A condition that implies at least moderate immunodeficiency leaves the level open (D01 p24: low-dose
    methotrexate is moderate, strong immunosuppression is severe). Every verdict the question claims to change is
    needs_info, and herpes zoster at 45 is never answered as if the level were known."""
    p = {"canton": canton, "age_years": age, "conditions": [cond], "pregnant": False, "history": []}
    o = decide({"patient": p}, synth_table)
    assert _breaches(o) == []
    if age == 45:
        z = {v["vaccine"]: v for v in o["vaccines"]}["herpes_zoster"]
        assert z["recommended"]["value"] == "needs_info"
        p["immunodeficiency"] = "severe"
        z = {v["vaccine"]: v for v in decide({"patient": p}, synth_table)["vaccines"]}["herpes_zoster"]
        assert z["recommended"]["value"] == "recommended"


@pytest.mark.parametrize("q", [
    "70 Jahre, Basel, kein Diabetes, keine Herzkrankheit, Grippe?",
    "70 ans, Bâle, pas de diabète, pas de BPCO, grippe ?",
    "70 years, Basel, no diabetes and no COPD, flu?",
])
def test_negated_conditions_are_not_read(q):
    x = extract(q)
    assert not x["patient"].get("conditions")
    assert not x["open"]


def test_negated_contact_and_pregnancy():
    x = extract("Frau 30, Bern, nicht schwanger, kein Kontakt zu Säuglingen, Keuchhusten?")
    assert x["patient"]["pregnant"] is False
    assert "contact_with_risk_persons" not in x["patient"]


def test_nonsense_is_reported_not_answered(synth_table):
    r = ask({"question": "asdf qwer zxcv"}, synth_table)
    assert r["recognised"] is False and r["decision"] is None and r["missing"] == []


def test_empty_question_asks_for_canton_and_age(synth_table):
    r = ask({"question": ""}, synth_table)
    assert r["decision"] is None and set(r["missing"]) == {"canton", "age"}


@pytest.mark.parametrize("q", ["Welche Impfungen braucht ein 67-jähriger Mann aus Basel?",
                               "Quelles vaccinations pour une femme de 67 ans à Bâle ?"])
def test_general_question_reviews_all_eight(synth_table, q):
    r = ask({"question": q}, synth_table)
    assert r["recognised"] is True and r["read"]["vaccines"] == []
    assert len(r["decision"]["vaccines"]) == 8


def test_out_of_scope_vaccine_is_named(synth_table):
    r = ask({"question": "45 Jahre, Bern, Gelbfieber?"}, synth_table)
    assert r["decision"] is None and r["read"]["out_of_scope"][0]["vaccine"] == "yellow_fever"
    r = ask({"question": "45 Jahre, Bern, Gelbfieber und Grippe?"}, synth_table)
    assert r["read"]["vaccines"] == ["influenza"]
    assert "Gelbfieber" in r["answer"]


def test_graded_condition_converges(synth_table):
    """'Diabetes' alone is open between its graded codes; the overlay blanks what the grade changes and asks for it.
    Once the pharmacist answers, the item closes and the question moves on."""
    q = "55 Jahre, Basel, Diabetes, Grippe?"
    r = ask({"question": q}, synth_table)
    assert [o["item"] for o in r["read"]["open"]] == ["diabetes"]
    dec = r["decision"]
    assert dec["question"]["field"] == "conditions"
    # only the grades that change an asked verdict are offered (for influenza, organ involvement), plus "none"
    assert [o["value"] for o in dec["question"]["options"]] == ["diabetes_organ", "none"]
    assert _breaches(dec) == []
    r = ask({"question": q, "patient": {"conditions": ["diabetes_organ"]}}, synth_table)
    assert r["decision"]["question"] is None or r["decision"]["question"]["field"] != "conditions"
    assert {v["vaccine"]: v for v in r["decision"]["vaccines"]}["influenza"]["recommended"]["value"] == "recommended"


@pytest.mark.parametrize("q,week", [
    ("Schwanger in der 32. SSW, 30 Jahre, Bern", 31),   # the 32nd week of pregnancy is 31+0 to 31+6
    ("Enceinte de 32 semaines, 30 ans, Berne", 32),
    ("Schwanger 29+0, 30 Jahre, Bern", 29),
])
def test_pregnancy_week_notation(q, week):
    assert extract(q)["patient"]["pregnancy_week"] == week


@pytest.mark.parametrize("q", [
    "60 ans, Genève, tétanos il y a 12 ans, rappel ?",
    "60 ans, Genève, dernier rappel tétanos à 25 ans ?",
    "60 Jahre, Bern, letzte Tetanusimpfung mit 39, Auffrischung?",
    "60 years, Bern, tetanus 12 years ago, booster?",
])
def test_age_at_a_dose_is_not_the_age(q):
    x = extract(q)
    assert x["patient"]["age_years"] == 60
    assert x["patient"]["history"][0]["vaccine"] == "dT"
    assert x["dates"], "a spoken dose date is a range, never one guessed day"


def test_years_ago_is_a_range_and_asks_only_at_the_threshold(synth_table):
    r = ask({"question": "60 ans, Bâle, tétanos il y a 12 ans, rappel ?"}, synth_table)
    assert r["read"]["dates"] == [(0, "2013-12-05", "2015-12-05")]
    r = ask({"question": "60 ans, Bâle, tétanos il y a 20 ans, rappel ?"}, synth_table)
    assert r["decision"]["question"]["field"] == "history[0].date"


def test_dose_count_is_not_an_age_and_reaches_across_a_comma():
    x = extract("Zeckenimpfung mit 3 Dosen, 45 Jahre, Bern")
    assert x["patient"]["age_years"] == 45 and "history" not in x["patient"]
    x = extract("Mann 45, Bern, FSME vor 3 Jahren, 3 Dosen, Auffrischung?")
    assert x["patient"]["tbe_dose_count"] == 3
    assert [h["vaccine"] for h in x["patient"]["history"]] == ["tbe"]


def test_men_teen_dose_done_says_done(synth_table):
    """A 19-year-old with MenACWY at 11 has the one adolescent dose (D01 p14); the verdict names that, not 'without
    risk not recommended', which reads as if she was never in the target group."""
    p = {"canton": "BS", "birth_date": "2007-09-30", "conditions": [], "immunodeficiency": "none", "pregnant": False,
         "history": [{"vaccine": "Menveo", "date": "2019-06-04"}]}
    v = decide({"patient": p, "vaccines": ["meningococcal_acwy"]}, synth_table)["vaccines"][0]
    assert v["recommended"]["value"] == "not_recommended" and v["recommended"]["rule_id"] == "men.rec.teen_done"
    p["history"] = []
    v = decide({"patient": p, "vaccines": ["meningococcal_acwy"]}, synth_table)["vaccines"][0]
    assert v["recommended"]["rule_id"] == "men.rec.teen_catchup"


@pytest.mark.parametrize("q,age", [("GE, 35, sonst gesund, nicht schwanger.", 35), ("GE, 35, otherwise healthy, 29+0 today", 35),
                                   ("Termin am 12, 45 Jahre, Bern, Grippe?", 45), ("I am 40, Bern, flu?", 40)])
def test_age_as_its_own_comma_field(q, age):
    assert extract(q)["patient"]["age_years"] == age


def test_wound_without_its_kind_is_asked(synth_table):
    """'frische Wunde' says nothing about clean or dirty; D01 Table 10 decides the tetanus booster on exactly that,
    so the reader leaves it open and the answer asks instead of assuming a clean minor wound."""
    q = "BS, Mann, 43, sonst gesund, frische Wunde. Grundimmunisierung vollständig, letzte Tetanus 2014. Auffrischen?"
    r = ask({"question": q}, synth_table)
    assert "injury" not in r["read"]["patient"]
    dec = r["decision"]
    assert dec["question"]["field"] == "injury"
    assert [o["value"] for o in dec["question"]["options"]] == ["clean_minor", "other_wound"]
    assert dec["vaccines"][0]["recommended"]["value"] == "needs_info" and _breaches(dec) == []
    r = ask({"question": q, "patient": {"injury": "other_wound"}}, synth_table)
    assert r["decision"]["vaccines"][0]["recommended"]["value"] == "recommended"
    assert extract("BS, 43, tiefe verschmutzte Wunde")["patient"]["injury"] == "other_wound"
    assert extract("BS, 43, kleine saubere Schnittwunde")["patient"]["injury"] == "clean_minor"


# --- reader gaps found by the second held-out set (sentences reworded here; the set itself stays outside the repo)

@pytest.mark.parametrize("q,canton", [("Zürcher Apotheke, Frau 40, Grippe?", "ZH"), ("Genfer Kunde, 58, Covid?", "GE"),
                                      ("Pharmacie vaudoise, femme de 67 ans, zona ?", "VD"),
                                      ("Waadtländer Impfapotheke, 70 Jahre, Grippe?", "VD"),
                                      ("Pharmacie à Schwytz, 60 ans, grippe ?", "SZ")])
def test_canton_adjectives(q, canton):
    assert extract(q)["patient"]["canton"] == canton


@pytest.mark.parametrize("q,pregnant", [
    ("Luzern, er ist 45, Tetanus?", False),
    ("Lucerne, 45 ans, il demande un rappel. L'AOS paie-t-elle ?", False),  # "-t-elle" is the insurer, not the patient
    ("Lucerne, 45, his last tetanus 2010", False),
    ("Lucerne, 30 ans, il y a un doute sur le carnet, rappel ?", None),       # impersonal "il y a"
])
def test_pronouns_set_sex(q, pregnant):
    assert extract(q)["patient"].get("pregnant") is pregnant


@pytest.mark.parametrize("q,bd", [("Schwyz, Kundin wird am Neujahrstag 65, Pneumokokken?", "1962-01-01"),
                                  ("Schwyz, she turns 65 next month, on New Year's Day, pneumococcal?", "1962-01-01"),
                                  ("Schwytz, cliente née le 1er janvier 1962, pneumocoque ?", "1962-01-01")])
def test_birthday_phrases_give_the_birth_date(q, bd):
    assert extract(q)["patient"]["birth_date"] == bd


def test_illness_is_not_a_vaccine_request(synth_table):
    x = extract("Basel, 78, Mann, gesund, kein bestätigtes Covid im letzten Jahr. Welche Impfungen sind empfohlen?")
    assert x["vaccines"] == []
    x = extract("Bâle, 78 ans, pas de Covid confirmé depuis un an. Quels vaccins ?")
    assert x["vaccines"] == []
    x = extract("Genf, 58, bestätigter Covid-Infekt im März. Covid-Auffrischung heute?")
    assert x["vaccines"] == ["covid19"]


def test_negations_with_curly_apostrophe_and_longer_phrases():
    x = extract("Fribourg, 58 ans, diabète, pas d’immunosuppression, pneumocoque ?")
    assert "immunosuppressive_therapy" not in x["patient"].get("conditions", [])
    x = extract("Lucerne, homme de 45 ans, pas de contact avec un nourrisson, rappel ?")
    assert "contact_with_risk_persons" not in x["patient"]
    x = extract("Bern, 78, keine Reise, keine Verletzung, Grippe?")
    assert "injury" not in x["patient"]


def test_cortisone_course_with_stated_no_immunosuppression():
    x = extract("Genf, er ist 58, COPD GOLD 3. Einmal kurz Kortisontabletten, laut Arzt keine Immunsuppression. PCV?")
    assert "immunosuppressive_therapy" not in x["patient"]["conditions"]
    assert x["patient"]["immunodeficiency"] == "none"


def test_diabetes_grade_stated_at_a_later_mention():
    x = extract("Freiburg, 58, Diabetes Typ 2. Im Bericht steht, dass der Diabetes seine Nierenfunktion beeinträchtigt. PCV?")
    assert "diabetes_organ" in x["patient"]["conditions"] and not x["open"]
    x = extract("Freiburg, 58, Diabetes Typ 2. Zu den Organen steht nichts im Bericht. PCV?")
    assert [o["item"] for o in x["open"]] == ["diabetes"]


def test_ticino_resident_who_stays_needs_no_tbe_question():
    x = extract("Tessin, 78, Mann, wohne hier und bleibe hier, keine Reise. Welche Impfungen?")
    assert x["patient"]["stays_in_tbe_area"] is False


def test_booster_after_basic_immunisation_is_a_dt_dose():
    x = extract("Tessin, 78, Mann, Grundimmunisierung vollständig, letzte Auffrischung mit 15, danach keine Impfungen.")
    assert x["patient"]["history"][0]["vaccine"] == "dT" and x["patient"]["dt_basic_complete"] is True
    x = extract("Bern, 45 Jahre, Grundimmunisierung komplett, letzte Auffrischung FSME 2016")
    assert [h["vaccine"] for h in x["patient"]["history"]] == ["tbe"]
    assert extract("Lucerne, man 45, record confirms the full primary series")["patient"]["dt_basic_complete"] is True
    assert extract("Lucerne, homme de 45 ans, série de base complète")["patient"]["dt_basic_complete"] is True


def test_year_only_legible_dose_date_is_a_range(synth_table):
    q = "Basel, Frau, 67, gesund. Im Heft eine Shingrix-Dosis vom Hausarzt, beim Datum ist nur 2026 lesbar. Zweite Dosis heute?"
    r = ask({"question": q}, synth_table)
    assert r["read"]["patient"]["history"][0]["vaccine"] == "herpes_zoster"
    assert r["read"]["dates"] == [(0, "2026-01-01", "2026-12-05")]
    assert r["decision"]["question"]["field"] == "history[0].date"


@pytest.mark.parametrize("q", ["Frau, 32, Basel, 30. Schwangerschaftswoche. Keine Immunschwäche, keine chronischen Krankheiten.",
                               "Femme de 32 ans, Bâle, pas de maladie chronique, grippe ?", "40, Basel, no chronic illness, flu?"])
def test_no_chronic_illness_reads_as_no_conditions(q):
    p = extract(q)["patient"]
    assert p["conditions"] == [] and p["immunodeficiency"] == "none"


def test_confirm_question_names_the_vaccine_not_its_id(synth_table):
    H = {"conditions": [], "immunodeficiency": "none", "pregnant": False, "nursing_home_resident": False,
         "contact_with_risk_persons": False}
    o = decide({"language": "de", "vaccines": ["herpes_zoster"],
                "patient": {"canton": "BS", "age_years": 67, **H,
                            "history": [{"vaccine": "herpes_zoster", "date": "2026-10-01", "confirmed": False}]}}, synth_table)
    assert o["question"]["field"] == "history[0].confirmed"
    assert "herpes_zoster" not in o["question"]["text"] and "Gürtelrose" in o["question"]["text"]


@pytest.mark.parametrize("lang", ["de", "fr", "en"])
def test_answer_does_not_repeat_the_date_label(synth_table, lang):
    r = ask({"question": "67, Basel, Grippe?", "language": lang}, synth_table)
    for doubled in ("Ab 1.1.2027: Ab", "Dès le 1.1.2027 : Dès", "From 1 Jan 2027: From"):
        assert doubled not in r["answer"]


def test_answer_lists_the_options_of_its_question(synth_table):
    r = ask({"question": "Patientin, 55, Basel, Diabetes, Grippe?", "language": "de"}, synth_table)
    last = r["answer"].splitlines()[-1]
    assert all(o["label"] in last for o in r["decision"]["question"]["options"])


def test_open_cells_from_the_reader_carry_an_unknown_rule_id(synth_table):
    for q, rule in (("Patientin, 55, Basel, Diabetes, Grippe?", "unknown.condition_grade"),
                    ("BS, Mann, 43, frische Wunde, letzte Tetanus 2014, Grundimmunisierung vollständig. Auffrischen?",
                     "unknown.injury_kind"),
                    ("60 ans, Bâle, tétanos il y a 20 ans, rappel ?", "unknown.history_date")):
        dec = ask({"question": q}, synth_table)["decision"]
        cells = [(v["vaccine"], part) for v in dec["vaccines"] for part in
                 (v["recommended"], v["pharmacy"], v["coverage"]["today"], v["coverage"]["from_2027_01_01"])]
        open_rules = {part["rule_id"] for _, part in cells if part["value"] == "needs_info"}
        assert rule in open_rules, (q, open_rules)


# a birth year alone ("Jahrgang 1961") is a period: both ends of the year are evaluated, and verdicts that differ stay
# open with the birth date as the question; a year that decides nothing leaves no question
@pytest.mark.parametrize("q", ["Basel, Jahrgang 1961, gesund, Pneumokokken?",
                               "Bâle, née en 1961, en bonne santé, pneumocoque ?",
                               "Basel, born in 1961, healthy, pneumococcal?"])
def test_birth_year_alone_is_read_and_asked_when_it_matters(synth_table, q):
    x = extract(q)
    assert x["birth_year"] == ["1961-01-01", "1961-12-31"], x.get("birth_year")
    r = ask({"question": q}, synth_table)
    assert r["missing"] == [], r["missing"]
    o = r["decision"]
    assert o["question"] and o["question"]["field"] == "birth_date", o["question"]
    assert "pneumococcal.recommended" in o["question"]["changes"]
    assert not _breaches(o)
    pn = next(v for v in o["vaccines"] if v["vaccine"] == "pneumococcal")
    assert pn["recommended"]["value"] == "needs_info" and pn["recommended"]["rule_id"] == "unknown.birth_date"


def test_birth_year_that_decides_nothing_asks_nothing(synth_table):
    r = ask({"question": "Basel, Jahrgang 1950, gesund, Pneumokokken?"}, synth_table)
    o = r["decision"]
    pn = next(v for v in o["vaccines"] if v["vaccine"] == "pneumococcal")
    assert pn["recommended"]["value"] != "needs_info"
    assert not (o["question"] and o["question"]["field"] == "birth_date")


def test_stated_age_wins_over_birth_year(synth_table):
    x = extract("Waadt, Frau, 67, Jahrgang 1959, gesund, Gürtelrose?")
    assert x["patient"].get("age_years") == 67
    assert x["birth_year"] is None
