"""Regressions for the clean-checkout reproduction of 4 Dec 2026: one test per finding, each on the invented table so
CI runs them without the data pack. The comment on each names the source page the expected value rests on."""
import json

import pytest

from navigator.engine import decide, InputError
from navigator.server import handle
import navigator.server as server

H = dict(conditions=[], immunodeficiency="none", vaccination_record_available=True, nursing_home_resident=False,
         pregnant=False, contact_with_risk_persons=False)


def one(table, vaccine, **patient):
    out = decide({"patient": patient, "vaccines": [vaccine]}, table)
    return out, out["vaccines"][0]


def vals(v):
    return (v["recommended"]["value"], v["pharmacy"]["value"], v["coverage"]["today"]["value"],
            v["coverage"]["from_2027_01_01"]["value"])


def q(out):
    return out["question"] and out["question"]["field"]


# 1. D01 p14: the age at a booster sets the next interval; a dose at 16-24 is followed 10 years later.
def test_dt_interval_follows_age_at_last_dose(synth_table):
    out, v = one(synth_table, "dtp_booster", canton="BS", birth_date="1992-11-18", dt_basic_complete=True,
                 history=[{"vaccine": "dT", "date": "2015-12-05"}], **H)
    assert v["recommended"]["value"] == "recommended" and v["status"] == "booster_due"
    assert v["recommended"]["rule_id"] == "dtp.rec.dose_before_25"
    assert v["next_due"] == "2025-12-05"
    assert any(c["precedence_rule"] == "lex_specialis" for c in v["conflicts"])
    # the same person with the dose at 25 keeps the 20-year interval (D02 p4, 25-64)
    out, v = one(synth_table, "dtp_booster", canton="BS", birth_date="1990-11-18", dt_basic_complete=True,
                 history=[{"vaccine": "dT", "date": "2015-12-05"}], **H)
    assert v["recommended"]["value"] == "due_later" and v["next_due"] == "2035-12-05"


def test_dt_age_only_asks_birth_date_when_age_at_dose_decides(synth_table):
    """44 by age only, last dose March 2007: 24 or 25 at that dose, so 10 or 20 years: the birth date decides."""
    base = dict(canton="BS", dt_basic_complete=True, history=[{"vaccine": "dT", "date": "2007-03-01"}], **H)
    out, v = one(synth_table, "dtp_booster", age_years=44, **base)
    assert v["recommended"]["value"] == "needs_info" and q(out) == "birth_date"
    assert "dtp_booster.recommended" in out["question"]["changes"]
    _, v24 = one(synth_table, "dtp_booster", birth_date="1982-06-01", **base)
    _, v25 = one(synth_table, "dtp_booster", birth_date="1982-02-01", **base)
    assert v24["recommended"]["value"] == "recommended" and v25["recommended"]["value"] == "due_later"
    # when both possible ages give the same verdict, no question
    out, v = one(synth_table, "dtp_booster", age_years=60, **{**base, "history": [{"vaccine": "dT", "date": "2000-03-01"}]})
    assert v["recommended"]["value"] == "recommended" and q(out) != "birth_date"


# 2. D01 p29, D02 p17: heart failure counts for COVID-19 only with NT-proBNP > 125 pg/ml or a cardiomyopathy. That
# criterion is its own fact: unknown, the engine asks it instead of ruling COVID out (clean-checkout rerun, 4 Dec).
@pytest.mark.parametrize("codes,crit,expected", [
    (["heart_failure"], False, "not_recommended"),
    (["heart_failure_severe"], False, "not_recommended"),
    (["heart_failure_severe"], None, "needs_info"),
    (["heart_failure_severe"], True, "recommended"),
    (["heart_failure", "heart_failure_covid"], None, "recommended"),
    (["mi_last_12_months"], None, "recommended"),
    (["post_mi"], None, "not_recommended"),
    (["stroke"], None, "recommended"),
    (["ischemic_heart_symptomatic"], None, "recommended"),
])
def test_covid_cardiac_criteria(synth_table, codes, crit, expected):
    out, v = one(synth_table, "covid19", canton="BS", birth_date="1976-11-18",
                 **{**H, "conditions": codes, "heart_failure_covid_criterion": crit})
    assert v["recommended"]["value"] == expected
    if codes == ["heart_failure"]:
        assert v["recommended"]["rule_id"] == "covid.rec.heart_failure"
        assert vals(v)[2:] == ("not_covered", "not_covered")
    if expected == "needs_info":
        assert q(out) == "heart_failure_covid_criterion"
        assert "covid19.recommended" in out["question"]["changes"]


# 2b. D01 p16: the COVID dose is annual in autumn/winter (ideally from mid-October) and at least 6 months after the last
# one, so a dose given this season points to autumn 2027, not to April.
@pytest.mark.parametrize("last,next_due,value", [("2026-10-25", "2027-10-15", "recommended"),
                                                  ("2026-07-01", "2027-01-01", "recommended"),
                                                  ("2026-01-10", "2026-10-15", "recommended")])
def test_covid_next_dose_in_next_season(synth_table, last, next_due, value):
    _, v = one(synth_table, "covid19", canton="ZH", birth_date="1956-01-01",
               **{**H, "history": [{"vaccine": "covid19", "date": last}]})
    assert v["recommended"]["value"] == value
    if next_due <= "2026-12-05":
        assert v["status"] == "due_now" and v["coverage"]["today"]["value"] != "not_covered"
    else:
        assert v["next_due"] == next_due and v["status"] == "due_later"


# 2c. D01 p14 and Table 4: a stated age holds on 5 Dec 2026, so a dose given on the same calendar day fixes the age at
# that dose, also for 1 Jan 2027; no birth-date question (clean-checkout rerun, 4 Dec).
@pytest.mark.parametrize("age", [36, 37, 76, 77])
def test_dt_age_only_same_day_dose_needs_no_birth_date(synth_table, age):
    out, v = one(synth_table, "dtp_booster", canton="ZH", age_years=age,
                 **{**H, "dt_basic_complete": True, "history": [{"vaccine": "dT", "date": "2014-12-05"}]})
    assert q(out) is None and "needs_info" not in vals(v), (vals(v), out["question"])


def test_dt_age_only_infant_series_at_24(synth_table):
    hist = [{"vaccine": "dT", "date": d} for d in ("2002-12-05", "2003-02-05", "2003-04-05", "2004-02-05", "2008-12-05", "2016-12-05")]
    out, v = one(synth_table, "dtp_booster", canton="ZH", age_years=24, **{**H, "history": hist})
    assert v["recommended"]["value"] == "due_later"  # Table 4: >= 6 doses from infancy, next dTpa at 25


# 3. D05 p4, D02 p21: 32+0 to 36+0 inclusive; the due date fixes the day; a week alone asks for the due date.
def test_rsv_maternal_window_by_day(synth_table):
    preg = dict(canton="BS", birth_date="1994-06-15", **{**H, "pregnant": True, "pregnancy_week": 36})
    _, v = one(synth_table, "rsv", due_date="2027-01-01", **preg)  # 36+1 today
    assert v["recommended"]["value"] == "not_recommended"
    _, v = one(synth_table, "rsv", due_date="2027-01-02", **preg)  # 36+0 today
    assert vals(v) == ("recommended", "allowed", "covered_with_medical_order", "not_covered")
    out, v = one(synth_table, "rsv", **preg)  # week 36, no due date
    assert v["recommended"]["value"] == "needs_info" and q(out) == "due_date"
    assert v["coverage"]["today"]["value"] == "needs_info"
    assert v["coverage"]["from_2027_01_01"]["value"] == "not_covered"  # past 36+0 on every day by 1 Jan


def test_covid_first_trimester_is_due_later(synth_table):
    _, v = one(synth_table, "covid19", canton="BS", birth_date="1994-06-15",
               **{**H, "pregnant": True, "pregnancy_week": 8, "due_date": "2027-07-10"})
    assert v["recommended"]["value"] == "due_later"


# 4. D03 p3: without a vaccination record OKP pays only on a doctor's order, so an unanswered record leaves 2027 open.
def test_record_unknown_keeps_2027_open(synth_table):
    p = dict(canton="BS", birth_date="1958-11-18", **{**H, "vaccination_record_available": None})
    out, v = one(synth_table, "influenza", **p)
    assert vals(v) == ("recommended", "allowed", "covered_with_medical_order", "needs_info")
    assert q(out) == "vaccination_record_available"
    _, v = one(synth_table, "influenza", **{**p, "history": [{"vaccine": "dT", "date": "2015-01-01"}]})
    assert v["coverage"]["from_2027_01_01"]["value"] == "covered_pharmacy"  # documented doses are a record


# 5. D01 p25, D02 p3: 64 by age only is on request and self-paid today; only 1 Jan 2027 depends on the birthday.
def test_flu_64_age_only(synth_table):
    out, v = one(synth_table, "influenza", canton="BS", age_years=64, **H)
    assert vals(v) == ("optional_on_request", "allowed", "not_covered", "needs_info")
    assert q(out) == "birth_date"


# 6. D02 p6: one dose per flu season; a second dose this season is not a covered dose.
def test_flu_dose_this_season_not_covered_again(synth_table):
    _, v = one(synth_table, "influenza", canton="BS", birth_date="1958-11-18",
               **{**H, "history": [{"vaccine": "influenza", "date": "2026-10-25"}]})
    assert v["status"] == "up_to_date"
    assert vals(v)[2:] == ("not_covered", "not_covered")


def test_completed_or_not_yet_due_series_is_not_a_covered_dose(synth_table):
    _, v = one(synth_table, "herpes_zoster", canton="BS", birth_date="1955-01-01",
               **{**H, "history": [{"vaccine": "shingrix", "date": "2025-01-01"}, {"vaccine": "shingrix", "date": "2025-03-01"}]})
    assert v["status"] == "up_to_date" and vals(v)[2:] == ("not_covered", "not_covered")
    _, v = one(synth_table, "tbe", canton="BS", birth_date="1980-01-01",
               **{**H, "history": [{"vaccine": "fsme", "date": "2026-11-20"}]})
    assert v["status"] == "due_later" and v["coverage"]["today"]["value"] == "not_covered"
    assert v["coverage"]["from_2027_01_01"]["value"] == "covered_pharmacy"  # dose 2 due 20 Dec, before 1 Jan


# 7. D01 p22, D02 p14, D03 p3: TBE from age 3; under 16 the doctor vaccinates and OKP pays on that route.
def test_tbe_at_15(synth_table):
    _, v = one(synth_table, "tbe", canton="ZH", birth_date="2011-06-29", **H)
    assert vals(v) == ("recommended", "doctor_needed", "covered_with_medical_order", "covered_with_medical_order")
    _, v = one(synth_table, "herpes_zoster", canton="ZH", birth_date="2011-06-29", **H)
    assert v["recommended"]["rule_id"] == "scope.under16"  # adult-coded rules stay out of scope under 16


# 8. D01 p14 (11-15 regular), p16 (catch-up until the 20th birthday).
def test_menacwy_teen_and_catch_up(synth_table):
    _, v = one(synth_table, "meningococcal_acwy", canton="ZH", birth_date="2009-11-29", **H)
    assert v["status"] == "catch_up" and v["recommended"]["rule_id"] == "men.rec.teen_catchup"
    _, v = one(synth_table, "meningococcal_acwy", canton="ZH", birth_date="2013-01-01", **H)
    assert v["recommended"]["value"] == "recommended" and v["recommended"]["rule_id"] == "men.rec.teen"
    _, v = one(synth_table, "meningococcal_acwy", canton="ZH", birth_date="2009-11-29",
               **{**H, "history": [{"vaccine": "menacwy", "date": "2011-06-01"}]})  # toddler dose does not count
    assert v["status"] == "catch_up"


# 9. Assumed cantonal conditions: same safe reading, but the rule says it is an assumption.
def test_assumed_canton_says_so(synth_table):
    _, v = one(synth_table, "influenza", canton="SH", age_years=60, **{**H, "conditions": ["copd"]})
    assert v["pharmacy"]["value"] == "doctor_needed" and v["pharmacy"]["rule_id"] == "canton.SH.assumed"
    _, v = one(synth_table, "herpes_zoster", canton="SH", age_years=70, **H)
    assert v["pharmacy"]["value"] == "followup_doses_only"  # the first-dose limit is the certain reason


# 10. The cantonal "patient pays" note predates the federal change of 1 Jan 2027 (D03 p4): shown as a conflict.
def test_canton_payer_note_is_dated_against_2027(synth_table):
    _, v = one(synth_table, "influenza", canton="TI", birth_date="1958-11-18", **H)
    assert v["coverage"]["from_2027_01_01"]["value"] == "covered_pharmacy"
    assert [c["precedence_rule"] for c in v["conflicts"]] == ["lex_superior"]
    assert "01.01.2026" in v["coverage"]["from_2027_01_01"]["reason"]


# 11. Italian is not served: the API refuses it instead of answering in German under language "it".
def test_italian_is_refused(synth_table, monkeypatch):
    with pytest.raises(InputError):
        decide({"patient": {"canton": "TI", "age_years": 40}, "language": "it"}, synth_table)
    monkeypatch.setattr(server, "TABLE", synth_table)
    code, body = handle("POST", "/api/decide", json.dumps({"patient": {"canton": "TI", "age_years": 40}, "language": "it"}).encode())
    assert code == 422 and body["error"]["field"] == "language"


# 12. D03 p4 (2.1): pregnancy changes coverage, D01 p26/p29 and D05 p4 change flu, COVID and RSV. An unanswered
# pregnancy at 16-49 is evaluated both ways; what it changes stays open and the engine asks it. A 49-year-old turning
# 50 before 1 Jan 2027 is still asked (the age-50 cut-off is read on 5 Dec 2026).
@pytest.mark.parametrize("who", [dict(age_years=30), dict(birth_date="1976-12-20")])
def test_unknown_pregnancy_is_asked_not_guessed(synth_table, who):
    out = decide({"patient": {**H, "canton": "ZH", "pregnant": None, **who}}, synth_table)
    assert q(out) == "pregnant"
    v = {x["vaccine"]: x for x in out["vaccines"]}
    for name in ("influenza", "covid19", "rsv"):
        assert v[name]["recommended"]["value"] == "needs_info" and v[name]["recommended"]["rule_id"] == "unknown.pregnant"
    assert v["tbe"]["coverage"]["from_2027_01_01"]["value"] == "needs_info"
    assert v["herpes_zoster"]["recommended"]["value"] == "not_recommended"


# 13. D01 p29: the first-trimester wait applies to a pregnant person once the risk is known; with conditions unknown
# the COVID recommendation stays open instead of 'due later'.
def test_covid_first_trimester_waits_for_risk_answer(synth_table):
    out, v = one(synth_table, "covid19", **{**H, "canton": "ZH", "age_years": 31, "pregnant": True,
                                            "pregnancy_week": 8, "due_date": "2027-07-10", "conditions": None})
    assert v["recommended"]["value"] == "needs_info" and q(out) == "conditions"


# 14. D02 p4 (4.1): from 25 to 64 an immunodeficiency shortens the dT interval to 10 years. With the immune status
# unknown and a dose 19 years ago at age 25, the answer decides due vs not due, so the engine asks it.
def test_dt_unknown_immune_status_is_asked(synth_table):
    base = {**H, "canton": "ZH", "birth_date": "1982-02-01", "dt_basic_complete": True,
            "history": [{"vaccine": "dT", "date": "2007-03-01"}]}
    out, v = one(synth_table, "dtp_booster", **{**base, "immunodeficiency": None})
    assert v["recommended"]["value"] == "needs_info" and q(out) == "immunodeficiency"
    assert v["recommended"]["rule_id"] == "dtp.rec.immuno_unknown"
    assert one(synth_table, "dtp_booster", **{**base, "immunodeficiency": "none"})[1]["recommended"]["value"] == "due_later"
    assert one(synth_table, "dtp_booster", **{**base, "immunodeficiency": "moderate"})[1]["recommended"]["value"] == "recommended"


# 15. D01 p42 Table 10: after a dirty wound the booster threshold is 5 years with immunodeficiency, 10 without; a dose
# 6.5 years ago at 40 therefore depends on the immune status.
def test_dt_wound_threshold_asks_immune_status(synth_table):
    out, v = one(synth_table, "dtp_booster", **{**H, "canton": "ZH", "age_years": 40, "immunodeficiency": None,
                                                "injury": "other_wound", "dt_basic_complete": True,
                                                "history": [{"vaccine": "dT", "date": "2018-06-01"}]})
    assert v["recommended"]["value"] == "needs_info" and q(out) == "immunodeficiency"


# 16. D01 p42: a wound without a complete basic series goes to the doctor (immunoglobulin), in pregnancy too.
def test_dt_wound_incomplete_in_pregnancy_goes_to_doctor(synth_table):
    _, v = one(synth_table, "dtp_booster", **{**H, "canton": "ZH", "age_years": 31, "pregnant": True, "pregnancy_week": 30,
                                              "injury": "other_wound", "dt_basic_complete": False,
                                              "history": [{"vaccine": "dT", "date": "2018-06-01"}]})
    assert v["recommended"]["value"] == "recommended"
    assert v["pharmacy"]["value"] == "doctor_needed" and v["pharmacy"]["rule_id"] == "dtp.wound.incomplete"


# The question invariant over a grid of boundary patients on every invented canton: pregnancies by week and due date,
# birth dates around the 25/50/65 thresholds and the 2027 reform, each immune status and condition answer, wounds.
GRID_VACCINES = [None, ["covid19"], ["rsv"], ["dtp_booster"], ["tbe"], ["influenza"]]


def _grid():
    pats = []
    for wk, dd in [(20, None), (34, None), (36, None), (33, "2027-01-20"), (36, "2027-01-01"), (None, "2027-01-02"),
                   (None, None), (8, "2027-07-10")]:
        for rec in (None, True):
            pats.append(dict(age_years=31, pregnant=True, pregnancy_week=wk, due_date=dd, vaccination_record_available=rec))
    for bd in ["1961-12-20", "1962-01-02", "1951-12-20", "1976-12-20", "2001-12-05", "2009-11-29", "1982-02-01"]:
        for imm in (None, "none", "moderate", "severe"):
            for conds in (None, [], ["heart_failure"]):
                # a dose cannot predate birth (the engine refuses it): the 2009 birth date gets a dose at 11
                pats.append(dict(birth_date=bd, immunodeficiency=imm, conditions=conds,
                                 history=[{"vaccine": "dT", "date": "2007-03-01" if bd < "2007-03-01" else "2020-12-01"}]))
    for inj in ("clean_minor", "other_wound"):
        for comp in (None, True, False):
            for imm in (None, "none"):
                pats.append(dict(age_years=40, injury=inj, dt_basic_complete=comp, immunodeficiency=imm,
                                 history=[{"vaccine": "dT", "date": "2018-06-01"}]))
    return pats


@pytest.mark.parametrize("canton", ["ZH", "GR", "TI", "SH"])
def test_question_invariant_on_boundary_grid(synth_table, canton):
    bad = []
    for p in _grid():
        for vs in GRID_VACCINES:
            o = decide({"patient": {**p, "canton": canton}, **({"vaccines": vs} if vs else {})}, synth_table)
            if not o["question"]:
                continue
            cur = {f"{v['vaccine']}.{k}": part["value"] for v in o["vaccines"] for k, part in
                   (("recommended", v["recommended"]), ("pharmacy", v["pharmacy"]),
                    ("coverage.today", v["coverage"]["today"]), ("coverage.from_2027_01_01", v["coverage"]["from_2027_01_01"]))}
            for k in o["question"]["changes"]:
                if k == "influenza.recommended" and cur[k] in ("optional_on_request", "due_later"):
                    continue
                if cur[k] != "needs_info":
                    bad.append((p, vs, o["question"]["field"], k, cur[k]))
    assert not bad, bad[:3]


# Reports from the UI prototype session, 4 Dec. The counter reader must not invent a fact from an ordinary word, and
# must not drop a vaccine the pharmacist named in a German compound.
from navigator.ask import extract  # noqa: E402


@pytest.mark.parametrize("text", [
    "J'habite à Genève, 70 ans, grippe?",
    "Ich bin ein bisschen unsicher, 70 Jahre, Zürich, Grippe?",
    "Im Durchschnitt werde ich jedes Jahr geimpft, 70 Jahre, Zürich, Grippe?",
    "Elle revient d'Angleterre, salle d'attente pleine, 70 ans, Vaud, grippe?",
    "Schmerzen im Oberschenkel, 70 Jahre, Bern, Grippe?",
    "En complément, 70 ans, Vaud, vaccin contre la grippe?",
])
def test_ordinary_words_are_not_facts(text):
    x = extract(text)
    assert "injury" not in x["patient"], x["evidence"]
    assert "contact_with_risk_persons" not in x["patient"], x["evidence"]
    assert "conditions" not in x["patient"], x["evidence"]
    assert x["patient"]["age_years"] == 70


@pytest.mark.parametrize("text,injury", [
    ("Hundebiss gestern, 40 Jahre, Zürich, Tetanus?", "other_wound"),
    ("Ich habe mich geschnitten, saubere kleine Wunde, 40 Jahre, Zürich", "clean_minor"),
    ("Schürfwunde mit Erde, 40 Jahre, Zürich", "other_wound"),
    ("Morsure de chien, 40 ans, Vaud, tétanos?", "other_wound"),
    ("Plaie profonde, 40 ans, Genève", "other_wound"),
    ("Dog bite yesterday, 40 years old, Zurich", "other_wound"),
    ("Small clean cut on the finger, 40 years old, Zurich", "clean_minor"),
])
def test_real_wounds_are_still_read(text, injury):
    assert extract(text)["patient"]["injury"] == injury


@pytest.mark.parametrize("text,vaccines", [
    ("Kann ich die Grippe- und die Gürtelroseimpfung machen? 67, Zürich", ["influenza", "herpes_zoster"]),
    ("Grippeimpfung und Zeckenimpfung, 67 Jahre, Zürich", ["influenza", "tbe"]),
    ("Pneumokokkenimpfung und Tetanusauffrischung, 67 Jahre, Bern", ["pneumococcal", "dtp_booster"]),
    ("Keuchhustenimpfung in der Schwangerschaft, 30 Jahre, Basel", ["dtp_booster"]),
    ("Meningokokkenimpfung, 17 Jahre, Zürich", ["meningococcal_acwy"]),
    ("COVID19 und vaccin antigrippal, 70 ans, Vaud", ["covid19", "influenza"]),
])
def test_compound_vaccine_names_are_read(text, vaccines):
    x = extract(text)
    assert x["vaccines"] == vaccines
    for word in x["evidence"]["vaccines"].split(" + "):  # the words that were read, for underlining in the question
        assert word in text  # as typed, so the frontend can underline it in place


# /api/decide and /api/ask answer every malformed body with the 422 error shape, never a dropped connection.
@pytest.mark.parametrize("body", [
    {"vaccines": ["influenza"], "patient": {"canton": "ZH", "age_years": -3}},
    {"vaccines": ["influenza"], "patient": {"canton": "ZH", "age_years": "abc"}},
    {"vaccines": ["influenza"], "patient": {"canton": "ZH", "age_years": 130}},
    {"vaccines": ["influenza"], "patient": {"canton": "ZH", "age_years": True}},
    {"vaccines": ["influenza"], "patient": {"canton": "ZH", "age_years": 40.5}},
    {"patient": {"canton": "ZH", "age_years": 30, "pregnant": True, "pregnancy_week": 50}},
    {"patient": {"canton": "ZH", "age_years": 30, "pregnant": True, "pregnancy_week": "x"}},
    {"patient": {"canton": "ZH", "age_years": 30, "pregnant": "yes"}},
    {"patient": {"canton": "ZH", "age_years": 30, "conditions": "copd"}},
    {"patient": {"canton": "ZH", "age_years": 30, "history": [{"date": "2020-01-01"}]}},
    {"patient": {"canton": "ZH", "age_years": 30, "history": [{"vaccine": "dT", "date": "2020-01-01", "source": "x"}]}},
    {"patient": {"canton": "ZH", "age_years": 30, "history": "dT 2020"}},
    {"patient": {"canton": 5, "age_years": 30}},
    {"patient": "ZH, 30"},
    {"vaccines": 3, "patient": {"canton": "ZH", "age_years": 30}},
    {"vaccines": "influenza", "patient": {"canton": "ZH", "age_years": 30}},
    [1, 2],
])
def test_bad_decide_body_is_422(synth_table, monkeypatch, body):
    monkeypatch.setattr(server, "TABLE", synth_table)
    code, out = handle("POST", "/api/decide", json.dumps(body).encode())
    assert code == 422 and set(out["error"]) == {"code", "message", "field"}, (code, out)


@pytest.mark.parametrize("body", [{"question": "70 Jahre, Zürich, Grippe", "patient": "x"}, {"question": 5}, ["x"],
                                  {"question": "70 Jahre, Zürich", "vaccines": "influenza"}])
def test_bad_ask_body_is_422(synth_table, monkeypatch, body):
    monkeypatch.setattr(server, "TABLE", synth_table)
    code, out = handle("POST", "/api/ask", json.dumps(body).encode())
    assert code == 422 and set(out["error"]) == {"code", "message", "field"}, (code, out)


def test_unexpected_error_is_500_in_the_error_shape(synth_table, monkeypatch):
    monkeypatch.setattr(server, "TABLE", synth_table)
    monkeypatch.setattr(server, "decide", lambda *a, **k: 1 / 0)
    code, out = handle("POST", "/api/decide", json.dumps({"patient": {"canton": "ZH", "age_years": 40}}).encode())
    assert code == 500 and out["error"]["code"] == "internal_error"


# 17. D01 p21, Table 4 (first dose before age 1, 6 or more doses): no dose at 16-24, next booster dTpa at 25.
def test_six_infant_doses_wait_for_the_dose_at_25(synth_table):
    hist = [{"vaccine": v, "date": d} for v, d in (("Infanrix hexa", "2007-11-30"), ("Infanrix hexa", "2008-01-31"),
            ("Infanrix hexa", "2008-03-28"), ("Infanrix hexa", "2008-10-15"), ("DTPa-IPV", "2011-10-12"),
            ("Boostrix", "2019-06-04"))]
    out, v = one(synth_table, "dtp_booster", canton="BS", birth_date="2007-09-30", history=hist, **H)
    assert (v["recommended"]["value"], v["next_due"]) == ("due_later", "2032-09-30")
    assert v["recommended"]["rule_id"] == "dtp.table4.16_24_six_doses"


# 18. Booklet product names count for their vaccine; a name the engine cannot place is refused, never dropped.
@pytest.mark.parametrize("name,vaccine", [
    ("Boostrix", "dtp_booster"), ("Boostrix® Polio", "dtp_booster"), ("Revaxis", "dtp_booster"), ("Td-pur", "dtp_booster"),
    ("DiTePer + Polio", "dtp_booster"), ("Infanrix hexa", "dtp_booster"), ("rappel Tétanos", "dtp_booster"),
    ("FSME-Immun 0,5 ml", "tbe"), ("Encepur N", "tbe"), ("Vaxigrip Tetra", "influenza"), ("Efluelda", "influenza"),
    ("Comirnaty LP.8.1", "covid19"), ("Spikevax", "covid19"), ("Shingrix", "herpes_zoster"), ("Menveo", "meningococcal_acwy"),
    ("Pneumovax 23", "ppv23"), ("Prevenar 20", "pneumococcal"), ("Arexvy", "rsv"),
    ("Priorix", "other"), ("Engerix-B 20", "other"), ("Twinrix 720/20", "other"), ("Gardasil 9", "other"), ("Bexsero", "other"),
    ("Mencevax ACWY", "menacwy_ps"),
])
def test_product_names_count_for_their_vaccine(name, vaccine):
    from navigator.facts import Dose
    from datetime import date
    assert Dose(name, date(2020, 1, 1)).counts_for == vaccine


@pytest.mark.parametrize("name", ["Xyz", "Herpes zoster", "Meningokokken B", "Pneumokokken"])
def test_unknown_or_ambiguous_dose_name_is_422(synth_table, name):
    with pytest.raises(InputError) as e:
        decide({"patient": {"canton": "BS", "age_years": 70, "history": [{"vaccine": name, "date": "2020-01-01"}]}},
               synth_table)
    assert e.value.field == "patient.history[0].vaccine"


# 19. D01 p45: the documented record is the proof of protection. An entry the booklet reader read but nobody
# confirmed is evaluated with and without it; where that changes a verdict the engine asks about that entry.
def test_unconfirmed_entry_is_asked_not_ignored(synth_table):
    hist = [{"vaccine": "dT", "date": "1995-06-01"},
            {"vaccine": "Boostrix", "date": "2016-06-01", "source": "booklet", "confirmed": False}]
    pat = dict(canton="BS", birth_date="1986-06-01", dt_basic_complete=True, history=hist, **H)
    out, v = one(synth_table, "dtp_booster", **pat)
    assert v["recommended"]["value"] == "needs_info" and v["recommended"]["rule_id"] == "unknown.history_confirmed"
    assert q(out) == "history[1].confirmed"
    assert [o["value"] for o in out["question"]["options"]] == [True, False]
    assert "dtp_booster.recommended" in out["question"]["changes"]
    hist[1]["confirmed"] = True
    assert one(synth_table, "dtp_booster", **pat)[1]["recommended"]["value"] == "due_later"
    pat["history"] = hist[:1]
    assert one(synth_table, "dtp_booster", **pat)[1]["recommended"]["value"] == "recommended"


def test_unconfirmed_entry_that_changes_nothing_is_not_asked(synth_table):
    hist = [{"vaccine": "dT", "date": "2016-06-01"}, {"vaccine": "MMR", "date": "1990-01-01", "confirmed": False}]
    out, v = one(synth_table, "dtp_booster", canton="BS", birth_date="1986-06-01", dt_basic_complete=True,
                 history=hist, **H)
    assert v["recommended"]["value"] == "due_later" and q(out) is None
