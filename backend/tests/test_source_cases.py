"""Thirty-three cases whose expected values were derived from D01-D05 and T01 alone, without reading the engine, in
the clean-checkout reproduction of 4 Dec 2026. They run through the HTTP handler on the real cantonal table, so they
need DATAPACK_DIR. None marks a cell outside that independent derivation; a None question is still compared."""
import json

import pytest

import navigator.server as server
from navigator.server import handle

RE = "recommended"
NO = "not_recommended"
OPT = "optional_on_request"
LATER = "due_later"
A = "allowed"
DR = "doctor_needed"
FOLLOW = "followup_doses_only"
M = "covered_with_medical_order"
P = "covered_pharmacy"
N = "not_covered"
I = "needs_info"

BASE = dict(canton="ZH", pregnant=False, immunodeficiency="none", conditions=[],
            nursing_home_resident=False, vaccination_record_available=True,
            contact_with_risk_persons=False, stays_in_tbe_area=True, injury="none",
            dt_basic_complete=True, history=[])
AXES = ("recommended", "pharmacy", "today", "2027", "status", "question")


def dose(vaccine, date):
    return dict(vaccine=vaccine, date=date, source="patient", confirmed=True)


def case(name, vaccine, birth_date, expected, **patient):
    return (name, vaccine, dict(BASE, birth_date=birth_date, **patient), expected)


CASES = [
    # D05 pp. 6-7, 11; D02 p. 21; T01 Rules ZH and TG for RSV.
    case("01-rsv-74-until-dec20", "rsv", "1951-12-20", (LATER, A, N, N, None, None)),
    case("02-rsv-75-today", "rsv", "1951-12-05", (RE, A, N, N, None, None)),
    case("03-rsv-70-nyha-ii", "rsv", "1956-11-18", (RE, DR, N, N, None, None),
         canton="TG", conditions=["heart_failure"]),
    case("04-rsv-50-nyha-ii", "rsv", "1976-11-18", (NO, DR, N, N, None, None),
         canton="TG", conditions=["heart_failure"]),
    case("05-rsv-50-nyha-iii", "rsv", "1976-11-18", (RE, DR, N, N, None, None),
         canton="TG", conditions=["heart_failure_severe"]),
    # D01 p. 24; D02 p. 19; D03 p. 3; T01 VD first dose with doctor.
    case("06-zoster-50-moderate-vd", "herpes_zoster", "1976-12-05", (RE, None, M, M, None, None),
         canton="VD", immunodeficiency="moderate"),
    # D01 pp. 29-30, D02 p. 17, D03 pp. 3-4; T01 ZH.
    case("07-covid-22w-zh", "covid19", "1994-06-15", (RE, DR, M, M, None, None),
         pregnant=True, pregnancy_week=22, due_date="2027-04-10"),
    # D01 pp. 14-15; D02 pp. 4-5 for covered intervals in 2027.
    case("08-dt-25-last-dt-22", "dtp_booster", "2001-12-05", (RE, A, M, P, "booster_due", None),
         history=[dose("dT", "2023-12-05")]),
    case("09-dt-66-last-dt-60", "dtp_booster", "1960-11-18", (LATER, A, N, N, "due_later", None),
         history=[dose("dT", "2020-12-05")]),
    # D01 p. 22 and D02 p. 14. Two documented doses, third due.
    case("10-tbe-2-doses-third-due", "tbe", "1987-06-29", (RE, A, M, P, "catch_up", None),
         history=[dose("tbe", "2025-12-05"), dose("tbe", "2026-01-05")]),
    # D01 p. 16; D02 p. 10 for age 65+ and the narrower 2027 PCV13/15 window.
    case("11-pcv13-2024-age66", "pneumococcal", "1960-05-04", (RE, A, None, P, None, None),
         history=[dose("PCV13", "2024-06-02")]),
    case("12-pcv13-2022-age66", "pneumococcal", "1960-05-04", (RE, A, None, N, None, None),
         history=[dose("PCV13", "2022-12-31")]),
    case("13-pcv13-2026-age66", "pneumococcal", "1960-05-04", (LATER, A, None, N, None, None),
         history=[dose("PCV13", "2026-01-01")]),
    # D01 p. 16; D02 p. 12; use ZH for routine pharmacy permission.
    case("14-menacwy-unvaccinated-17", "meningococcal_acwy", "2009-11-29",
         (RE, A, M, P, "catch_up", None)),
    # D01 p. 42 and D02 pp. 2, 4; no wound dose indicated at 8 years.
    case("15-clean-wound-70-last-dt-8y", "dtp_booster", "1956-11-18",
         (LATER, A, N, N, "due_later", None), injury="clean_minor",
         history=[dose("dT", "2018-12-05")]),
    # D01 pp. 15, 24-25, D02 pp. 6-7, D03 p. 3; T01 TI payment note predates reform.
    case("16-flu-healthy-30-ti", "influenza", "1996-11-18", (OPT, A, N, N, None, None),
         canton="TI", stays_in_tbe_area=False),
    case("17-flu-healthy-40-record-unavailable", "influenza", "1986-11-18",
         (OPT, A, N, N, None, None), vaccination_record_available=False),
    case("18-flu-healthy-40-record-unspecified", "influenza", "1986-11-18",
         (OPT, A, N, N, None, None), vaccination_record_available=None),
    case("19-flu-68-record-unavailable", "influenza", "1958-11-18",
         (RE, A, M, M, None, None), vaccination_record_available=False),
    case("20-flu-68-record-unspecified", "influenza", "1958-11-18",
         (RE, A, M, I, None, "vaccination_record_available"), vaccination_record_available=None),
    case("21-flu-64-until-dec20", "influenza", "1961-12-20",
         (LATER, A, N, P, None, None)),
    case("22-flu-64-birthday-unspecified", "influenza", None,
         (OPT, A, N, I, None, "birth_date"), age_years=64),
    # D01 p. 22; D02 p. 14; D03 p. 3 for minimum age for pharmacy billing.
    case("23-tbe-unvaccinated-15", "tbe", "2011-06-29",
         (RE, DR, M, M, None, None)),
    # D01 p. 14: interval is from age at last dose, 10 years for age 16-24.
    # D02 p. 4 has an age-banded benefit interval. Do not equate it with the clinical rule.
    case("24-dt-34-last-dt-23", "dtp_booster", "1992-11-18",
         (RE, A, None, None, "booster_due", None), history=[dose("dT", "2015-12-05")]),
    # D01 p. 29 and D02 p. 17: NYHA II alone fails the specific cardiac criterion.
    # The case states a normal NT-proBNP; the API takes that as heart_failure_covid_criterion=false (unknown is asked).
    case("25-covid-50-nyha-ii-normal-bnp", "covid19", "1976-11-18",
         (NO, A, None, N, "not_recommended", None), canton="TG", conditions=["heart_failure"],
         heart_failure_covid_criterion=False),
    # D05 p. 4 and D02 p. 21: 36+0 inclusive; with term Jan 1, today is 36+1.
    case("26-rsv-pregnancy-36-plus-1", "rsv", "1994-06-15",
         (NO, A, N, N, "not_recommended", None), canton="BS", pregnant=True,
         pregnancy_week=36, due_date="2027-01-01"),
    case("27-rsv-pregnancy-36-plus-0", "rsv", "1994-06-15",
         (RE, A, M, N, None, None), canton="BS", pregnant=True,
         pregnancy_week=36, due_date="2027-01-02"),
    # D01 p. 25, D02 p. 6: one adult dose per season. Coverage here is for another dose.
    case("28-flu-68-dose-this-season", "influenza", "1958-11-18",
         (RE, A, None, N, "up_to_date", None), history=[dose("influenza", "2026-10-25")]),
    # D01 p. 15, D02 p. 6, D03 p. 3: note the 2024 TI payment note in T01.
    case("29-flu-68-ti", "influenza", "1958-11-18", (RE, A, M, P, None, None),
         canton="TI", stays_in_tbe_area=False),
    # T01 VD follow-up-only for zoster, D01 p. 15/D02 p. 19 for two months.
    case("30-zoster-65-first-dose-vd", "herpes_zoster", "1961-11-18",
         (RE, FOLLOW, M, M, None, None), canton="VD"),
    case("31-zoster-65-second-dose-vd", "herpes_zoster", "1961-11-18",
         (RE, A, M, P, None, None), canton="VD", history=[dose("herpes_zoster", "2026-10-01")]),
    # Explicit answer for the otherwise identical record-null case.
    case("32-flu-68-record-available", "influenza", "1958-11-18",
         (RE, A, M, P, None, None)),
    # Same reported completed week as cases 26/27. Their two due dates are
    # enough to resolve today's gestational day. Jan 1 is outside either window.
    case("33-rsv-pregnancy-36-missing-due-date", "rsv", "1994-06-15",
         (I, A, I, N, None, "due_date"), canton="BS", pregnant=True,
         pregnancy_week=36),
]


@pytest.mark.parametrize("name,vaccine,patient,expected", CASES, ids=[c[0] for c in CASES])
def test_source_case(pack_table, monkeypatch, name, vaccine, patient, expected):
    monkeypatch.setattr(server, "TABLE", pack_table)
    request = dict(today="2026-12-05", language="de", vaccines=[vaccine], patient=patient)
    status, out = handle("POST", "/api/decide", json.dumps(request).encode())
    assert status == 200 and out["today"] == "2026-12-05"
    (d,) = out["vaccines"]
    q = out["question"]
    actual = (d["recommended"]["value"], d["pharmacy"]["value"], d["coverage"]["today"]["value"],
              d["coverage"]["from_2027_01_01"]["value"], d["status"], q["field"] if q else None)
    diff = {ax: (got, want) for ax, got, want in zip(AXES, actual, expected) if (want is not None or ax == "question") and got != want}
    assert not diff, diff
    cur = {f"{vaccine}.recommended": actual[0], f"{vaccine}.pharmacy": actual[1], f"{vaccine}.coverage.today": actual[2],
           f"{vaccine}.coverage.from_2027_01_01": actual[3]}
    for k in (q["changes"] if q else []):  # the question only touches verdicts that are open now
        assert cur[k] == "needs_info" or (k == "influenza.recommended" and cur[k] in ("optional_on_request", "due_later")), k
