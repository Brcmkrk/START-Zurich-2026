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


# 2. D01 p29, D02 p17: heart failure counts for COVID-19 only with NT-proBNP > 125 pg/ml or a cardiomyopathy.
@pytest.mark.parametrize("codes,expected", [
    (["heart_failure"], "not_recommended"),
    (["heart_failure_severe"], "not_recommended"),
    (["heart_failure", "heart_failure_covid"], "recommended"),
    (["mi_last_12_months"], "recommended"),
    (["post_mi"], "not_recommended"),
    (["stroke"], "recommended"),
    (["ischemic_heart_symptomatic"], "recommended"),
])
def test_covid_cardiac_criteria(synth_table, codes, expected):
    out, v = one(synth_table, "covid19", canton="BS", birth_date="1976-11-18", **{**H, "conditions": codes})
    assert v["recommended"]["value"] == expected
    if codes == ["heart_failure"]:
        assert v["recommended"]["rule_id"] == "covid.rec.heart_failure"
        assert vals(v)[2:] == ("not_covered", "not_covered")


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
                pats.append(dict(birth_date=bd, immunodeficiency=imm, conditions=conds,
                                 history=[{"vaccine": "dT", "date": "2007-03-01"}]))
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
