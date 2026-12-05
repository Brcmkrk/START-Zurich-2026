"""A confirmed SARS-CoV-2 infection moves the next COVID-19 dose like a dose does (D01 p16, citation D01_COVID_6M;
D01 p30 for risk persons from 16, citation D01_COVID_RISK_6M). The infection is never a dose, never a record and never
a question. Case date 2026-12-05."""
import json

import pytest

import navigator.server as server
from navigator import sources as S
from navigator.ask import ask, extract
from navigator.engine import decide, parse_patient, InputError
from navigator.server import handle

# a 71-year-old in ZH with every risk and record fact known
H = dict(canton="ZH", birth_date="1955-03-01", conditions=[], immunodeficiency="none", vaccination_record_available=True,
         nursing_home_resident=False, pregnant=False, contact_with_risk_persons=False)


def covid(table, lang="en", **patient):
    out = decide({"patient": {**H, **patient}, "vaccines": ["covid19"], "language": lang}, table)
    return out, out["vaccines"][0]


def row(v):
    return (v["status"], v["next_due"], v["coverage"]["today"]["value"], v["coverage"]["from_2027_01_01"]["value"])


def texts(v):
    parts = [v["recommended"], v["pharmacy"], v["coverage"]["today"], v["coverage"]["from_2027_01_01"]]
    return [p["reason"] for p in parts] + [c["step"] + " " + c["value"] for c in v["calculation"]]


# ---------------------------------------------------------------- C: the five boundary rows, both paths ------------
C_ROWS = [
    ("2026-06-05", ("due_now", None, "covered_with_medical_order", "covered_pharmacy")),
    ("2026-06-06", ("due_later", "2026-12-06", "not_covered", "covered_pharmacy")),
    ("2026-07-01", ("due_later", "2027-01-01", "not_covered", "covered_pharmacy")),
    ("2026-07-02", ("due_later", "2027-01-02", "not_covered", "not_covered")),
    ("2026-10-31", ("due_later", "2027-10-15", "not_covered", "not_covered")),
]


@pytest.mark.parametrize("age", [{}, {"birth_date": None, "age_years": 71}], ids=["birth_date", "age_only"])
@pytest.mark.parametrize("day,expected", C_ROWS)
def test_infection_boundary_rows_match_the_dose_path(pack_table, day, expected, age):
    _, by_inf = covid(pack_table, covid19_infection=day, **age)
    _, by_dose = covid(pack_table, history=[{"vaccine": "covid19", "date": day}], **age)
    assert row(by_inf) == expected
    assert row(by_dose) == expected
    assert by_inf["recommended"]["value"] == by_dose["recommended"]["value"] == "recommended"
    assert by_inf["pharmacy"]["value"] == by_dose["pharmacy"]["value"]


# ---------------------------------------------------------------- B: which event sets the interval ----------------
def test_dose_later_than_infection_sets_the_interval(synth_table):
    _, v = covid(synth_table, covid19_infection="2026-05-01", history=[{"vaccine": "covid19", "date": "2026-07-02"}])
    assert row(v)[:2] == ("due_later", "2027-01-02")
    assert "infection" not in v["recommended"]["reason"].lower()
    assert v["coverage"]["today"]["rule_id"] == "okp.not_due"


# English dates read as on the counter ("2 Jul 2026", like its "5 Dec 2026" header), no longer as ISO dates
def test_infection_later_than_dose_sets_the_interval(synth_table):
    _, v = covid(synth_table, covid19_infection="2026-07-02", history=[{"vaccine": "covid19", "date": "2025-11-01"}])
    assert row(v)[:2] == ("due_later", "2027-01-02")
    assert "infection (2 Jul 2026) sets" in v["recommended"]["reason"]
    step = next(c for c in v["calculation"] if c["rule_id"] == "covid.interval6m")
    assert "last dose: 1 Nov 2025" in step["value"] and "confirmed infection: 2 Jul 2026" in step["value"]
    assert "end of the 6 months: 2 Jan 2027" in step["value"] and "next: 2 Jan 2027" in step["value"]


def test_equal_dates_keep_the_dose_reading(synth_table):
    _, both = covid(synth_table, covid19_infection="2026-07-02", history=[{"vaccine": "covid19", "date": "2026-07-02"}])
    _, dose = covid(synth_table, history=[{"vaccine": "covid19", "date": "2026-07-02"}])
    assert row(both) == row(dose)
    assert both["recommended"]["reason"] == dose["recommended"]["reason"]
    assert both["coverage"]["today"]["reason"] == dose["coverage"]["today"]["reason"]


@pytest.mark.parametrize("month,first,last,next_due,day_unknown", [
    # first day 2026-06-01 is due today, the last day 2026-06-30 is not: the last day is used and the reason says so
    ("2026-06", "2026-06-01", "2026-06-30", "2026-12-30", True),
    # 1 Jul is due on 1 Jan 2027, 31 Jul is not
    ("2026-07", "2026-07-01", "2026-07-31", "2027-01-31", True),
    # both ends point to 15 Oct 2027: the same outcome, no clause
    ("2026-10", "2026-10-01", "2026-10-31", "2027-10-15", False),
])
def test_month_only_infection(synth_table, month, first, last, next_due, day_unknown):
    _, v = covid(synth_table, covid19_infection=month)
    _, at_last = covid(synth_table, covid19_infection=last)
    assert row(v) == row(at_last)
    assert v["next_due"] == next_due
    assert ("Day of the infection unknown" in v["recommended"]["reason"]) is day_unknown
    _, de = covid(synth_table, lang="de", covid19_infection=month)
    assert month[5:] + "." + month[:4] in de["recommended"]["reason"]  # 2026-10 reads 10.2026


def test_month_only_infection_never_calls_an_early_dose_due(synth_table):
    _, first = covid(synth_table, covid19_infection="2026-06-01")
    _, month = covid(synth_table, covid19_infection="2026-06")
    assert first["status"] == "due_now"
    assert month["status"] == "due_later" and month["coverage"]["today"]["value"] == "not_covered"


def test_infection_in_the_current_month_counts_to_the_case_date(synth_table):
    _, v = covid(synth_table, covid19_infection="2026-12")
    assert row(v)[:2] == ("due_later", "2027-10-15")


def test_unknown_omitted_and_none_recent_give_the_same_verdicts(synth_table):
    _, omitted = covid(synth_table)
    _, null = covid(synth_table, covid19_infection=None)
    _, none = covid(synth_table, covid19_infection="none_recent")
    assert row(omitted) == row(null) == row(none) == ("due_now", None, "covered_with_medical_order", "covered_pharmacy")
    assert omitted["recommended"] == null["recommended"]
    # unknown: one clause so the pharmacist can catch a recent infection; answered: no clause
    assert "6 months after a confirmed COVID-19 infection" in omitted["recommended"]["reason"]
    assert "infection" not in none["recommended"]["reason"].lower()


# ---------------------------------------------------------------- D: reasons, steps and citations -----------------
@pytest.mark.parametrize("lang,words", [("de", "bestätigte Covid-19-Infektion (02.07.2026)"),
                                        ("fr", "infection Covid-19 confirmée (02.07.2026)"),
                                        ("en", "confirmed COVID-19 infection (2 Jul 2026)")])
def test_reason_names_the_infection_in_each_language(synth_table, lang, words):
    _, v = covid(synth_table, lang=lang, covid19_infection="2026-07-02")
    assert words in v["recommended"]["reason"]
    assert v["coverage"]["today"]["value"] == "not_covered"
    assert {"de": "Infektion", "fr": "infection", "en": "infection"}[lang] in v["coverage"]["today"]["reason"]


@pytest.mark.parametrize("lang,words", [("de", "Frühestens 6 Monate nach einer bestätigten Covid-19-Infektion"),
                                        ("fr", "Au plus tôt 6 mois après une infection Covid-19 confirmée"),
                                        ("en", "At the earliest 6 months after a confirmed COVID-19 infection")])
def test_unknown_infection_clause_in_each_language(synth_table, lang, words):
    _, v = covid(synth_table, lang=lang)
    assert words in v["recommended"]["reason"]


def test_no_unknown_clause_when_the_dose_is_not_due(synth_table):
    _, v = covid(synth_table, history=[{"vaccine": "covid19", "date": "2026-10-31"}])
    assert v["status"] == "due_later" and "infection" not in v["recommended"]["reason"].lower()


def test_calc_step_without_a_dose_names_the_infection(synth_table):
    _, v = covid(synth_table, lang="de", covid19_infection="2026-10-31")
    step = next(c for c in v["calculation"] if c["rule_id"] == "covid.interval6m")
    assert "letzte Dosis" not in step["value"]
    assert "bestätigte Infektion: 31.10.2026" in step["value"]
    assert "Ende der 6 Monate: 30.04.2027" in step["value"] and "nächste: 15.10.2027" in step["value"]


def cite_quotes(part):
    return {c["quote"] for c in part["citations"]}


def test_age65_path_cites_page_16(synth_table):
    _, v = covid(synth_table, covid19_infection="2026-07-02")
    assert S.D01_COVID_6M.quote in cite_quotes(v["recommended"])
    assert S.D01_COVID_6M.quote in cite_quotes(v["coverage"]["today"])
    assert S.D01_COVID_RISK_6M.quote not in cite_quotes(v["recommended"])


def test_risk_path_cites_page_30(synth_table):
    _, v = covid(synth_table, birth_date="1976-03-01", conditions=["copd"], covid19_infection="2026-07-02")
    assert v["recommended"]["rule_id"] == "covid.rec.risk"
    assert S.D01_COVID_RISK_6M.quote in cite_quotes(v["recommended"])
    assert S.D01_COVID_RISK_6M.quote in cite_quotes(v["coverage"]["today"])
    page30 = next(c for c in v["recommended"]["citations"] if c["quote"] == S.D01_COVID_RISK_6M.quote)
    assert page30["page"] == 30 and page30["doc_id"] == "D01"
    _, unknown = covid(synth_table, birth_date="1976-03-01", conditions=["copd"])
    assert S.D01_COVID_RISK_6M.quote in cite_quotes(unknown["recommended"])


@pytest.mark.parametrize("lang", ["de", "fr", "en"])
@pytest.mark.parametrize("inf", [None, "none_recent", "2026-06", "2026-07-02", "2026-10"])
def test_rendered_text_is_clean(synth_table, lang, inf):
    out, v = covid(synth_table, lang=lang, covid19_infection=inf, history=[{"vaccine": "covid19", "date": "2025-10-20"}])
    for t in texts(v):
        assert "None" not in t and "{" not in t and "_" not in t and "—" not in t, t


# ---------------------------------------------------------------- A: input validation ------------------------------
@pytest.mark.parametrize("value", ["2026-13", "2026-02-30", "2026-00", "26-10", "2026/10/01", "20261005", "2026-W40",
                                   "2026-10-1", "", "yes", "none", 2026, True, ["2026-10"], {"date": "2026-10"},
                                   "2026-12-06", "2027-01", "2027-01-01"])
def test_invalid_infection_is_422_on_its_field(synth_table, monkeypatch, value):
    monkeypatch.setattr(server, "TABLE", synth_table)
    code, body = handle("POST", "/api/decide", json.dumps({"patient": {**H, "covid19_infection": value}}).encode())
    assert code == 422 and body["error"]["field"] == "patient.covid19_infection", body
    assert set(body["error"]) == {"code", "message", "field"} and body["error"]["code"] == "invalid_input"


def test_infection_before_birth_is_422(synth_table):
    for value in ("1955-02-28", "1955-02"):
        with pytest.raises(InputError) as e:
            decide({"patient": {**H, "covid19_infection": value}}, synth_table)
        assert e.value.field == "patient.covid19_infection"
    # the month of the birth itself has days after it, so it is accepted
    decide({"patient": {**H, "covid19_infection": "1955-03"}}, synth_table)


@pytest.mark.parametrize("value", [None, "none_recent", "2026-12", "2026-12-05", "2020-02-29"])
def test_valid_infection_values_are_accepted(synth_table, value):
    out = decide({"patient": {**H, "covid19_infection": value}, "vaccines": ["covid19"]}, synth_table)
    assert out["vaccines"][0]["vaccine"] == "covid19"


def test_infection_is_not_a_dose_or_a_record(synth_table):
    p = parse_patient({"canton": "ZH", "age_years": 71, "covid19_infection": "2026-10-31"})
    assert p.history == () and p.doses("covid19") == [] and p.record() is None
    # the record stays unknown, so its question is unchanged by the infection
    base = {k: v for k, v in H.items() if k != "vaccination_record_available"}
    without = decide({"patient": base, "vaccines": ["covid19", "dtp_booster"]}, synth_table)
    with_inf = decide({"patient": {**base, "covid19_infection": "2026-10-31"}, "vaccines": ["covid19", "dtp_booster"]},
                      synth_table)
    assert without["question"]["field"] == with_inf["question"]["field"] == "vaccination_record_available"
    dtp = lambda o: o["vaccines"][1]
    assert row(dtp(without)) == row(dtp(with_inf))


# ---------------------------------------------------------------- E: no question, invariant holds -----------------
def _grid():
    for bd in ("1955-03-01", "1961-12-20", "1962-01-02", "1976-12-20", "1994-06-15"):
        for imm in (None, "none"):
            for conds in (None, [], ["copd"]):
                for rec in (None, True):
                    for preg in (None, False, True):
                        yield dict(canton="ZH", birth_date=bd, immunodeficiency=imm, conditions=conds,
                                   vaccination_record_available=rec, pregnant=preg)


@pytest.mark.parametrize("inf", [None, "none_recent", "2026-06", "2026-06-06", "2026-07", "2026-10-31"])
def test_never_asked_and_question_invariant_holds(synth_table, inf):
    for p in _grid():
        for vs in (["covid19"], None):
            o = decide({"patient": {**p, "covid19_infection": inf}, **({"vaccines": vs} if vs else {})}, synth_table)
            if not o["question"]:
                continue
            assert o["question"]["field"] != "covid19_infection"
            cur = {f"{v['vaccine']}.{k}": part["value"] for v in o["vaccines"] for k, part in
                   (("recommended", v["recommended"]), ("pharmacy", v["pharmacy"]),
                    ("coverage.today", v["coverage"]["today"]), ("coverage.from_2027_01_01", v["coverage"]["from_2027_01_01"]))}
            for k in o["question"]["changes"]:
                if k == "influenza.recommended" and cur[k] in ("optional_on_request", "due_later"):
                    continue
                assert cur[k] == "needs_info", (p, inf, o["question"]["field"], k, cur[k])


# ---------------------------------------------------------------- F: the free-text reader -------------------------
@pytest.mark.parametrize("q,value", [
    ("ZH, 71, hatte im Oktober Covid. Covid-Impfung heute?", "2026-10"),
    ("ZH, 71, letzter bestätigter Covid-Infekt im Oktober 2026. Was gilt?", "2026-10"),
    ("ZH, 71, positiver Covid-Test am 3.11. Was gilt?", "2026-11-03"),
    ("Zurich, 71 ans, j'ai eu le covid en octobre. Quels vaccins ?", "2026-10"),
    ("Zurich, 71 ans, test covid positif le 3 novembre. Quels vaccins ?", "2026-11-03"),
    ("Zurich, 71 years, had covid in October. Which vaccines?", "2026-10"),
    ("Zurich, 71 years, tested positive for COVID on 3 November. Which vaccines?", "2026-11-03"),
    # an omitted year is the most recent past occurrence
    ("ZH, 71, hatte im Dezember Covid", "2026-12"),
    ("ZH, 71, positiver Covid-Test am 20.12.", "2025-12-20"),
])
def test_reader_reads_the_infection(q, value):
    x = extract(q)
    assert x["patient"]["covid19_infection"] == value
    assert x["evidence"]["covid19_infection"]
    # never a dose and never a record
    assert "history" not in x["patient"] and "vaccination_record_available" not in x["patient"]


@pytest.mark.parametrize("q", [
    "ZH, 71, positiver Test am 3.11.",                 # no pathogen
    "ZH, 71, negativer Covid-Test am 3.11.",           # negative test
    "ZH, 71, Covid-Test negativ am 3.11.",
    "Zurich, 71 years, tested negative for covid on 3 November",
    "ZH, 71, vielleicht Covid",                        # suspected
    "ZH, 71, hatte im Oktober vielleicht Covid",
    "ZH, 71, mein Mann hatte Covid",                   # someone else's infection
    "ZH, 71, mein Mann hatte im Oktober Covid",
    "Zurich, 71 ans, ma femme a eu le covid en octobre",
    "Zurich, 71 years, my husband had covid in October",
    "ZH, 71, hatte im Oktober kein Covid",             # negated
    "ZH, 71, hatte im Oktober die Covid-Impfung",      # a dose, not an illness
    "Zurich, 71 ans, j'ai eu le vaccin covid en octobre",
    "ZH, 71, hatte im Oktober 2027 Covid",             # a future date is not read
])
def test_reader_negative_phrases(q):
    assert "covid19_infection" not in extract(q)["patient"]


def test_infection_words_are_not_a_covid_dose_or_request():
    x = extract("ZH, 71, letzter bestätigter Covid-Infekt im Oktober 2026. Grippe?")
    assert x["vaccines"] == ["influenza"] and "history" not in x["patient"]
    x = extract("ZH, 71, hatte im Oktober Covid. Grippe?")
    assert x["vaccines"] == ["influenza"]
    # a dated infection right after another dose is not read as that dose's date
    x = extract("ZH, 71, letzte Grippeimpfung, hatte im Oktober 2026 Covid")
    assert "history" not in x["patient"] and x["patient"]["covid19_infection"] == "2026-10"


def test_booster_request_in_the_same_sentence_still_selects_covid():
    x = extract("ZH, 71, hatte im Oktober Covid, brauche ich die Covid-Impfung?")
    assert x["vaccines"] == ["covid19"] and x["patient"]["covid19_infection"] == "2026-10"


def test_dose_and_infection_read_side_by_side():
    x = extract("ZH, 71, letzte Covid-Impfung am 1.3.2026, hatte im Oktober Covid. Covid-Impfung?")
    assert x["patient"]["history"] == [{"vaccine": "covid19", "date": "2026-03-01", "source": "patient"}]
    assert x["patient"]["covid19_infection"] == "2026-10"


def test_pregnant_infection_month_is_not_the_due_date():
    x = extract("Zurich, femme enceinte 30 semaines, 32 ans, et a eu le covid en octobre")
    assert x["patient"]["covid19_infection"] == "2026-10" and "due_date" not in x["patient"]


def test_ask_path_shows_the_fact_and_applies_it(synth_table):
    r = ask({"question": "Zurich, 71 years, tested positive for COVID on 3 November. Covid booster?"}, synth_table)
    assert r["read"]["patient"]["covid19_infection"] == "2026-11-03"
    assert "history" not in r["read"]["patient"] and "vaccination_record_available" not in r["read"]["patient"]
    v = r["decision"]["vaccines"][0]
    assert v["vaccine"] == "covid19" and v["next_due"] == "2027-10-15"
    assert r["decision"]["question"] is None or r["decision"]["question"]["field"] != "covid19_infection"


def test_ask_path_infection_alone_leaves_the_record_question(synth_table):
    base = "Zurich, 71 years, man, healthy, no immunosuppression, not in a nursing home. Covid booster?"
    plain = ask({"question": base}, synth_table)
    # May: the six months have passed, so the dose is due and the record answer still decides the 2027 coverage
    inf = ask({"question": base.replace("Covid booster?", "Had covid in May. Covid booster?")}, synth_table)
    assert inf["read"]["patient"]["covid19_infection"] == "2026-05"
    assert {k: v for k, v in inf["read"]["patient"].items() if k != "covid19_infection"} == plain["read"]["patient"]
    assert plain["decision"]["question"]["field"] == inf["decision"]["question"]["field"] == "vaccination_record_available"
    assert inf["decision"]["vaccines"][0]["status"] == plain["decision"]["vaccines"][0]["status"]


def test_pharmacist_answer_wins_over_the_text(synth_table):
    r = ask({"question": "Zurich, 71 years, had covid in October. Covid booster?",
             "patient": {"covid19_infection": "none_recent"}}, synth_table)
    assert r["decision"]["vaccines"][0]["status"] != "due_later"


# ---------------------------------------------------------------- F: verifier regressions ---------------------------
@pytest.mark.parametrize("q", [
    "letzte Covid-Infektion 2025, 71 J ZH", "letzte Covid-Erkrankung 2026", "dernière infection covid en 2025",
    "last covid infection 2025", "last had covid in 2025", "letztes Mal Covid gehabt 2025",
    "letzte positive Covid-Testung 2026", "letzte Covid-Infektion vor 2 Jahren", "letzte Grippe-Erkrankung 2025",
    "Grippe-Erkrankung vor 2 Jahren",
    # the year of a blanked illness is not taken by another vaccine's 'letzte'
    "letzte Grippeimpfung, letzte Covid-Infektion 2025",
])
def test_illness_with_an_unreadable_date_is_never_a_dose(q):
    p = extract(q)["patient"]
    assert "history" not in p and "vaccination_record_available" not in p


def test_illness_year_does_not_decide_the_verdict(synth_table):
    r = ask({"question": "Frau 71, ZH, keine Immunschwäche, letzte Covid-Infektion 2025. Covid-Impfung?"}, synth_table)
    p = r["read"]["patient"]
    assert "history" not in p and "vaccination_record_available" not in p and "covid19_infection" not in p
    v = r["decision"]["vaccines"][0]
    assert v["vaccine"] == "covid19" and v["coverage"]["from_2027_01_01"]["value"] != "covered_pharmacy"
    assert "Covid-19-Infektion" in v["recommended"]["reason"]  # the unknown-infection clause


@pytest.mark.parametrize("q,value", [
    ("letzte Covid-Erkrankung 10/2026", "2026-10"),
    ("letzte Covid-Infektion: Oktober 2025", "2025-10"),
    ("letzter Covid-Infekt: 10.2026", "2026-10"),
    ("Hatte am 1.7. Covid, 71 J ZH", "2026-07-01"),
    ("Patient hatte am 10.12. Covid", "2025-12-10"),
    ("Ich hatte Covid am 5. Juni 2026 und bin 71", "2026-06-05"),
    ("hatte Covid am 5. Juni", "2026-06-05"),
    ("Hatte anfangs Oktober Covid, 71 J.", "2026-10"),
    ("COVID positiv getestet am 2.7.2026, 71 J.", "2026-07-02"),
    ("positiv auf Covid getestet am 2.7.2026", "2026-07-02"),
    ("positiver Coronatest am 3.11.", "2026-11-03"),
    ("positiver Covidtest am 3.11.", "2026-11-03"),
    ("covid infection in early October", "2026-10"),
    ("covid infection mid-October", "2026-10"),
    ("Patient had COVID on November 3rd", "2026-11-03"),
    # a sentence end before the mention still separates it
    ("Er ist 71. Hatte im Oktober Covid", "2026-10"),
    ("Nie geimpft. Hatte im Oktober Covid", "2026-10"),
    # 'Frau', 'Mann', 'femme' describe the patient
    ("Die Frau, 71, hatte im Oktober Covid", "2026-10"),
    ("la femme de 71 ans a eu le covid en octobre", "2026-10"),
])
def test_reader_reads_more_infection_phrasings(q, value):
    x = extract(q)
    assert x["patient"]["covid19_infection"] == value
    assert "history" not in x["patient"] and "covid19" not in x["vaccines"]


@pytest.mark.parametrize("q", [
    "Die Kollegin hatte Covid im Oktober", "wife tested positive for covid on 3 November",
    "Ehemann positiv auf Covid getestet am 3.11.", "Meine Tochter wurde am 3.11. positiv auf Covid getestet",
    "Covid negativ getestet am 3.11.",
])
def test_reader_rejects_other_people_and_negative_tests(q):
    assert "covid19_infection" not in extract(q)["patient"]


@pytest.mark.parametrize("q", [
    "kein Covid gehabt, 71 J", "Verdacht auf Covid im Oktober", "j'ai peut-être eu le covid en octobre",
    "Meine Tochter wurde am 3.11. positiv auf Covid getestet", "Ehemann positiv auf Covid getestet am 3.11.",
    "suspected covid in October", "hatte letzte Woche Covid", "hatte vor 2 Monaten Covid", "hatte im Herbst Covid",
    "j'ai eu le covid il y a 2 mois",
])
def test_rejected_illness_mention_is_not_a_vaccine_request(q):
    x = extract(q)
    assert "covid19" not in x["vaccines"] and "history" not in x["patient"]


@pytest.mark.parametrize("q,hist", [
    ("hatte die Tetanusimpfung vor 12 Jahren", [("dT", "2013-12-05")]),
    ("had a tetanus shot 12 years ago", [("dT", "2013-12-05")]),
    ("hatte Boostrix mit 25, 40 J", [("dT", "2010-12-05")]),
    ("letzte bestätigte Tetanusimpfung 2016", [("dT", "2016-01-01")]),
    ("last had tetanus in 2016", [("dT", "2016-01-01")]),
    ("nach einer FSME-Impfung vor 3 Jahren", [("tbe", "2022-12-05")]),
])
def test_illness_guard_keeps_real_doses(q, hist):
    assert [(h["vaccine"], h["date"]) for h in extract(q)["patient"]["history"]] == hist


@pytest.mark.parametrize("q,vaccines,conditions", [
    ("Frau 71 ZH hatte Herzinfarkt 2025 Covid?", ["covid19"], ["post_mi"]),
    ("Ich habe Diabetes Typ 2 Covid heute?", ["covid19"], []),
    ("Habe ich Anspruch auf Covid und Grippe?", ["covid19", "influenza"], None),
    ("Ich hatte gestern Grippeimpfung darf ich heute Covid?", ["covid19"], None),
])
def test_undated_illness_trigger_does_not_swallow_a_request(q, vaccines, conditions):
    x = extract(q)
    assert x["vaccines"] == vaccines and x["patient"].get("conditions") == conditions


@pytest.mark.parametrize("q", [
    "Mein Mann wurde geimpft am 3.11. Ich hatte im Oktober Covid",
    "Keine Grippeimpfung am 3.11. Hatte im Oktober Covid",
])
def test_a_date_dot_still_ends_the_previous_sentence(q):
    assert extract(q)["patient"]["covid19_infection"] == "2026-10"


# Someone else's infection or a contact is never the patient's own (reader round 2): leaving it unread keeps the
# engine's unknown-infection clause; reading it would move a due dose to the next autumn.
@pytest.mark.parametrize("text", [
    "Kontakt mit Covid-Positivem am 3.11.",
    "contact with someone who tested positive for covid on 3 November",
    "contact avec un cas covid positif le 3 novembre",
    "Sohn hatte Covid im Oktober",
    "Kind hatte Covid im Oktober",
    "Partner had covid in October",
    "Enkel positiv auf Covid getestet am 3.11.",
    "Arbeitskollege positiv auf Covid getestet am 3.11.",
    "Mutter (die Patientin begleitet) hatte Covid im Oktober",
])
def test_other_persons_infection_is_not_the_patients(text):
    from navigator.ask import extract
    p = extract(text)["patient"]
    assert p.get("covid19_infection") is None
    assert not any(h.get("vaccine") == "covid19" for h in p.get("history") or [])


@pytest.mark.parametrize("text,value", [
    ("Frau 71, ZH, hatte Covid im Oktober", "2026-10"),
    ("Frau 71, ZH, positiv auf Covid getestet am 3.11.", "2026-11-03"),
    ("j'ai eu le covid en octobre", "2026-10"),
])
def test_own_infection_still_read(text, value):
    from navigator.ask import extract
    assert extract(text)["patient"].get("covid19_infection") == value


# Reader round 3: a contact or someone else's infection keeps the due verdict on the ask path in every language.
@pytest.mark.parametrize("q", [
    "Frau 71, ZH, Kontakt mit Covid-Positivem am 3.11. Covid-Impfung?",
    "Woman 71, ZH, contact with someone who tested positive for covid on 3 November. Covid vaccine?",
    "Femme 71 ans, ZH, contact avec un cas covid positif le 3 novembre. Vaccin covid?",
    "Frau 71, ZH, Sohn hatte Covid im Oktober. Covid-Impfung?",
    "Woman 71, ZH, Partner had covid in October. Covid vaccine?",
])
def test_ask_contact_or_relative_keeps_the_due_verdict(pack_table, q):
    r = ask({"question": q, "patient": H}, pack_table)
    assert "covid19_infection" not in r["read"]["patient"]
    v = next(x for x in r["decision"]["vaccines"] if x["vaccine"] == "covid19")
    assert row(v) == ("due_now", None, "covered_with_medical_order", "covered_pharmacy")
    assert any(w in v["recommended"]["reason"] for w in ("Covid-19-Infektion", "COVID-19 infection", "infection Covid-19"))


# the patient described as a person, or a word that only contains a relative's stem, is still the patient
@pytest.mark.parametrize("q", [
    "71-jährige Person hatte im Oktober Covid", "Diese Saison hatte ich im Oktober Covid",
    "cette saison j'ai eu le covid en octobre", "71-year-old person had covid in October",
    "Mamie de 80 ans a eu le covid en octobre",
])
def test_patient_words_are_not_another_person(q):
    assert extract(q)["patient"].get("covid19_infection") == "2026-10"


@pytest.mark.parametrize("q", ["Schwiegermutter hatte Covid im Oktober", "grandma had covid in October"])
def test_compound_relatives_are_another_person(q):
    assert extract(q)["patient"].get("covid19_infection") is None


@pytest.mark.parametrize("q,value", [
    ("hatte am 3.11.26 Covid", "2026-11-03"),
    ("Covid am 3.11.26 gehabt", "2026-11-03"),
    ("Covid-positiv seit 28.11.", "2026-11-28"),
    ("Hatte Covid (positiver Test) am 3.11.", "2026-11-03"),
    ("j'ai attrapé le covid en septembre", "2026-09"),
    ("covid confirmé par PCR le 12/10/2026", "2026-10-12"),
    ("caught covid in September", "2026-09"),
    ("Hatte im Okt. Covid", "2026-10"),
    # two dates of the same illness: the later one sets the interval, never the earlier
    ("hatte im März und im Oktober Covid", "2026-10"),
    ("hatte Covid im März und im Oktober", "2026-10"),
    ("hatte im Oktober und im März Covid", "2026-10"),
])
def test_reader_reads_round3_phrasings(q, value):
    x = extract(q)
    assert x["patient"]["covid19_infection"] == value
    assert "history" not in x["patient"] and "covid19" not in x["vaccines"]


@pytest.mark.parametrize("q", [
    "Covid-Verdacht im Oktober, nicht getestet", "covid suspected on 3 November, not tested",
    "close contact with a covid case on 3 November", "Covid-Exposition im Oktober", "Covid-Kontakt am 3.11.",
    "exposed to covid on 3 November", "Long Covid seit Oktober 2025", "falls ich im Januar Covid bekomme",
])
def test_contact_suspicion_and_long_covid_are_no_infection_and_no_request(q):
    x = extract(q)
    assert x["vaccines"] == [] and "covid19_infection" not in x["patient"] and "history" not in x["patient"]


@pytest.mark.parametrize("q,vaccines", [
    ("Kontakt mit Covid-Positivem am 3.11. Covid-Impfung?", ["covid19"]),
    ("hat Kontakt mit Risikopersonen Covid und Grippe?", ["covid19", "influenza"]),
    ("kann ich heute Covid bekommen?", ["covid19"]),
])
def test_contact_words_keep_a_real_request(q, vaccines):
    assert extract(q)["vaccines"] == vaccines


@pytest.mark.parametrize("q", [
    "si j'attrape le covid en janvier", "if i get covid in January", "falls ich im Januar Covid bekomme",
])
def test_conditional_illness_is_never_an_infection(q):
    x = extract(q)
    assert "covid19_infection" not in x["patient"] and "history" not in x["patient"]


def test_conditional_word_without_a_subject_keeps_the_request():
    assert extract("wenn möglich Covid bekommen")["vaccines"] == ["covid19"]


@pytest.mark.parametrize("q", [
    "Großeltern hatten Covid im Oktober", "Schwiegereltern hatten Covid im Oktober", "Patenkind hatte Covid im Oktober",
    "granddad had covid in October", "eine Person im Haushalt hatte Covid im Oktober",
    "another person in the household tested positive for covid on 3 November",
])
def test_more_other_people_are_not_the_patient(q):
    assert extract(q)["patient"].get("covid19_infection") is None


@pytest.mark.parametrize("q,vaccines", [
    ("Frau 71 ZH Covid Kontakt mit Risikopersonen", ["covid19"]),
    ("kein Kontakt Covid?", ["covid19"]),
    ("wenn ich heute Covid bekomme, zahlt die Kasse?", ["covid19"]),
])
def test_new_non_infection_rules_keep_a_request(q, vaccines):
    x = extract(q)
    assert x["vaccines"] == vaccines and "covid19_infection" not in x["patient"]


def test_contact_fact_survives_a_covid_request():
    x = extract("Frau 71 ZH Covid Kontakt mit Säugling")
    assert x["vaccines"] == ["covid19"] and x["patient"].get("contact_with_risk_persons") is True


def test_a_date_followed_by_another_vaccine_is_not_the_infection():
    x = extract("hatte Covid im Mai und am 3.11.2026 Grippeimpfung")
    assert x["patient"]["covid19_infection"] == "2026-05"


# Reader round 4. A repeated infection ('und nochmals', 'and again', 'puis') is read at its latest date: the earlier
# date would call a dose due before the six-month minimum (D01 p16, p30).
@pytest.mark.parametrize("q,value", [
    ("positiver Covid-Test am 5.6.2026 und nochmals am 2.7.2026", "2026-07-02"),
    ("had covid on 5 June 2026 and again on 2 July 2026", "2026-07-02"),
    ("covid positif le 5 juin 2026 puis le 2 juillet 2026", "2026-07-02"),
    ("hatte im Juni Covid und am 2.7. nochmals", "2026-07-02"),
    ("Covid positiv am 3.11.2026 und nochmals am 28.11.2026", "2026-11-28"),
    ("positiver Covid-Test am 5.6.2026 und am 2.7.2026", "2026-07-02"),
    ("hatte 2022 Covid und im Oktober wieder", "2026-10"),
])
def test_repeated_infection_reads_the_latest_date(q, value):
    x = extract(q)
    assert x["patient"]["covid19_infection"] == value
    assert "history" not in x["patient"] and x["vaccines"] == []


@pytest.mark.parametrize("q", ["hatte Covid im Juni und nochmals kurz vor Weihnachten", "had covid in June and again later",
                               "hatte Covid im Juni und nochmals vor Weihnachten positiv"])
def test_repeat_without_a_readable_date_is_not_the_earlier_date(q):
    assert extract(q)["patient"].get("covid19_infection") is None


def test_repeat_word_about_a_dose_keeps_the_infection():
    assert extract("hatte Covid am 3.11., will wieder geimpft werden")["patient"]["covid19_infection"] == "2026-11-03"


@pytest.mark.parametrize("q", [
    "Frau 71, ZH, positiver Covid-Test am 5.6.2026 und nochmals am 2.7.2026. Covid-Impfung?",
    "Woman 71, ZH, had covid on 5 June 2026 and again on 2 July 2026. Covid vaccine?",
    "Femme 71 ans, ZH, covid positif le 5 juin 2026 puis le 2 juillet 2026. Vaccin covid?",
    "Frau 71, ZH, hatte im Juni Covid und am 2.7. nochmals. Covid-Impfung?",
])
def test_ask_repeated_infection_is_not_due_early(pack_table, q):
    r = ask({"question": q, "patient": H}, pack_table)
    v = next(x for x in r["decision"]["vaccines"] if x["vaccine"] == "covid19")
    assert row(v) == ("due_later", "2027-01-02", "not_covered", "not_covered")


# whoever sits in the subject slot decides, not a list of relatives: nouns that appear in no list are someone else
@pytest.mark.parametrize("q", [
    "Mitbewohner hatte Covid im Oktober", "Chef hatte Covid im Oktober", "Pflegerin positiv auf Covid getestet am 3.11.",
    "my roommate tested positive for covid on 3 November", "flatmate tested positive for covid on 3 November",
    "my coworker had covid in October", "le colocataire a eu le covid en octobre", "Der Vermieter hatte Covid im Oktober",
    "the landlord had covid in October", "le patron a eu le covid en octobre", "Im Oktober hatte der Mitbewohner Covid",
])
def test_subject_slot_other_person_is_not_the_patient(q):
    x = extract(q)
    assert "covid19_infection" not in x["patient"] and "history" not in x["patient"]


@pytest.mark.parametrize("q,value", [
    ("Herr Müller hatte Covid im Oktober", "2026-10"), ("Ich bin 71 und hatte im Oktober Covid", "2026-10"),
    ("Frau 71 ZH positiv auf Covid getestet am 3.11.", "2026-11-03"), ("Im Oktober hatte ich Covid", "2026-10"),
    ("Covid positiv am 3.11., am 20.11. wieder negativ", "2026-11-03"),
])
def test_subject_slot_keeps_the_patient(q, value):
    assert extract(q)["patient"]["covid19_infection"] == value


# a hedge anywhere in the sentence, or a retraction after the result, is no confirmed infection
@pytest.mark.parametrize("q", [
    "je pense avoir eu le covid en octobre", "je crois que j'ai eu le covid en octobre", "glaube ich hatte Covid im Oktober",
    "hatte wohl Covid im Oktober", "I think I had covid in October", "Ich glaube, ich hatte im Oktober Covid",
    "positiver Covid-Test am 3.11., war falsch positiv", "false positive covid test on 3 November",
    "positiver Covid-Schnelltest am 3.11., PCR negativ", "test covid positif le 3 novembre, puis PCR négative",
    "Covid-Test positiv am 3.11.? Nein, negativ.", "hatte Covid im Oktober? nein",
])
def test_hedged_or_retracted_infection_is_not_read(q):
    x = extract(q)
    assert "covid19_infection" not in x["patient"] and "history" not in x["patient"]


@pytest.mark.parametrize("q", [
    "Frau 71, ZH, Chef hatte Covid im Oktober. Covid-Impfung?",
    "Woman 71, ZH, my roommate tested positive for covid on 3 November. Covid vaccine?",
    "Femme 71 ans, ZH, le colocataire a eu le covid en octobre. Vaccin covid?",
    "Woman 71, ZH, I think I had covid in October. Covid vaccine?",
    "Frau 71, ZH, positiver Covid-Schnelltest am 3.11., PCR negativ. Covid-Impfung?",
    "Woman 71, ZH, false positive covid test on 3 November. Covid vaccine?",
])
def test_ask_other_hedged_or_retracted_keeps_the_due_verdict(pack_table, q):
    r = ask({"question": q, "patient": H}, pack_table)
    assert "covid19_infection" not in r["read"]["patient"]
    v = next(x for x in r["decision"]["vaccines"] if x["vaccine"] == "covid19")
    assert row(v) == ("due_now", None, "covered_with_medical_order", "covered_pharmacy")
    assert any(w in v["recommended"]["reason"] for w in ("Covid-19-Infektion", "COVID-19 infection", "infection Covid-19"))


@pytest.mark.parametrize("q,value", [
    ("positiver Covid-Selbsttest am 3. Nov.", "2026-11-03"), ("had covid in Dec", "2026-12"),
    ("positive covid PCR on 2 July 2026", "2026-07-02"), ("covid en octobre (test positif)", "2026-10"),
    ("hatte im Juni und am 3.11. Covid", "2026-11-03"),
])
def test_reader_reads_round4_phrasings(q, value):
    x = extract(q)
    assert x["patient"]["covid19_infection"] == value
    assert "history" not in x["patient"] and x["vaccines"] == []


@pytest.mark.parametrize("q", [
    "Covid ausgeschlossen im Oktober", "Covid in der Familie im Oktober", "arbeitet auf der Covid-Station seit Oktober",
    "Covid-Zertifikat vom 3.11.2021", "Kontaktperson eines Covid-Falls am 3.11.", "covid probable en octobre",
    "hatte im Oktober evtl. Covid",
])
def test_round4_non_infection_mentions_are_no_request(q):
    x = extract(q)
    assert x["vaccines"] == [] and "covid19_infection" not in x["patient"] and "history" not in x["patient"]


@pytest.mark.parametrize("q,vaccines", [
    ("hatte im Oktober Covid, brauche ich die Covid-Impfung?", ["covid19"]),
    ("Grippe und Covid falls möglich", ["influenza", "covid19"]),
])
def test_round4_rules_keep_a_real_request(q, vaccines):
    assert extract(q)["vaccines"] == vaccines


# the round-4 filters never drop the patient's own infection: adverbs, adjectives, fronted phrases, a test noun before
# the pathogen, a doctor confirming it, an unrelated 'denke an' all keep the reading
@pytest.mark.parametrize("q,value", [
    ("hatte leider im Oktober Covid", "2026-10"), ("hatte eine leichte Covid-Infektion im Oktober", "2026-10"),
    ("had a mild covid infection in October", "2026-10"), ("Nach den Ferien hatte ich im Oktober Covid", "2026-10"),
    ("Laut Hausarzt hatte ich im Oktober Covid", "2026-10"), ("Schnelltest Covid positiv am 3.11.", "2026-11-03"),
    ("PCR Covid positiv am 3.11.", "2026-11-03"), ("Ich denke an die Covid-Impfung, hatte im Oktober Covid", "2026-10"),
    ("j'ai malheureusement eu le covid en octobre", "2026-10"), ("Frau 71 aus Zürich hatte im Oktober Covid", "2026-10"),
    ("Hausarzt bestätigte Covid am 3.11.", "2026-11-03"), ("PCR-bestätigte Covid-Infektion am 3.11.", "2026-11-03"),
    ("j'ai eu moi-même le covid en octobre", "2026-10"), ("Bewohnerin hatte im Oktober Covid", "2026-10"),
    ("hatte im Oktober ebenfalls Covid", "2026-10"), ("positiver Covid-Test am 3.11., danach wieder negativ", "2026-11-03"),
])
def test_round4_filters_keep_the_patients_own_infection(q, value):
    assert extract(q)["patient"]["covid19_infection"] == value


# a sequence word before the test ('dann', 'then', 'puis') still leaves the infection the patient's own; a possible,
# untested or look-alike illness is no confirmed infection, and symptoms beside a positive test do not undo it
@pytest.mark.parametrize("text, want", [
    ("Booster am 2.9.2026, danach Covid positiv am 4.11.2026", "2026-11-04"),
    ("anschliessend positiver Covid-Test am 4.11.", "2026-11-04"),
    ("later tested positive for covid on 4 November 2026", "2026-11-04"),
    ("puis test covid positif le 4 novembre 2026", "2026-11-04"),
    ("then had covid in September", "2026-09"),
    ("Positiv auf Covid getestet am 4.11., keine Symptome", "2026-11-04"),
    ("hatte Covid am 4.11., mit Symptomen", "2026-11-04"),
    ("könnte im September Covid gehabt haben", None),
    ("could have had covid in September", None),
    ("hatte im September Covid-Symptome, kein Test", None),
    ("hatte im September einen Covid-ähnlichen Infekt", None),
    ("covid-like illness in September", None),
    ("hatte im September Covid (nicht getestet)", None),
    ("Mein Mann hatte danach Covid am 4.11.", None),
])
def test_sequence_words_and_unconfirmed_illness(text, want):
    assert extract(text)["patient"].get("covid19_infection") == want
