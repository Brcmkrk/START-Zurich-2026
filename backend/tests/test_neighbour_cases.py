"""Source-derived neighbours for the 5 December 2026 pharmacy decision API.

D01 is the Swiss plan, D02 the January KLV reference, D03 the reform
commentary, D05 the RSV bulletin, and T01 the cantonal workbook. A None
verdict leaves that cell open. The dates and histories describe fictional
patients. No data pack is copied into these fixtures.
"""

import json
from dataclasses import dataclass

import pytest

import navigator.server as server

RE = "recommended"
NO = "not_recommended"
OPT = "optional_on_request"
LATER = "due_later"
A = "allowed"
M = "covered_with_medical_order"
P = "covered_pharmacy"
N = "not_covered"
I = "needs_info"

AXES = ("recommended", "pharmacy", "coverage.today", "coverage.from_2027_01_01")
BASE = dict(canton="GE", pregnant=False, immunodeficiency="none", conditions=[],
            nursing_home_resident=False, vaccination_record_available=True,
            contact_with_risk_persons=False, stays_in_tbe_area=True, injury="none",
            dt_basic_complete=True, history=[])
GE = "T01 Cantons!C9"
GE_FLU = f"{GE}, Rules!E58:G58"
GE_COVID = f"{GE}, Rules!E59:G59"
GE_TBE = f"{GE}, Rules!E60:G60"
GE_ZOSTER = f"{GE}, Rules!E61:G61"
GE_DT = f"{GE}, Rules!E62:G62"
GE_RSV = f"{GE}, Rules!E65:G65"
REC_DT = "D01 pp. 7, 14–15, 21"
COVID_SCHEDULE = "D01 pp. 16, 29–30"
MI_COVID = "D01 pp. 16, 29–30"
MI_RSV = "D05 pp. 6–7"
RSV_TODAY = "D03 p. 4 §2.3 (maternal target unchanged since July 2026)"
RSV_2027 = "D02 p. 21 §4.20"
DECEMBER_OPEN = "D03 pp. 3–4 dates reform; supplied D02 is the Jan 2027 edition"


@dataclass(frozen=True)
class Expected:
    values: tuple[str | None, str | None, str | None, str | None]
    sources: tuple[str, str, str, str]


@dataclass(frozen=True)
class Case:
    name: str
    request: dict
    expected: dict[str, Expected]
    question: str | None = None
    status: tuple[str, str, str] | None = None
    next_due: tuple[str, str | None, str] | None = None
    next_due_window: tuple[str, str, str, str] | None = None


def dose(vaccine, date):
    return dict(vaccine=vaccine, date=date, source="booklet", confirmed=True)


def case(name, age, expected, *, question=None, status=None, next_due=None,
         next_due_window=None, **facts):
    patient = dict(BASE, **facts)
    if "birth_date" not in patient:
        patient["age_years"] = age
    request = dict(today="2026-12-05", language="de", vaccines=list(expected), patient=patient)
    return Case(name, request, expected, question, status, next_due, next_due_window)


def ge_covid(recommendation, jan, source):
    return Expected((recommendation, A, None, jan),
                    (source, GE_COVID, DECEMBER_OPEN, "D02 p. 17 §4.16; D03 p. 3; T01 Cantons!C9"))


def ge_rsv(recommendation, source):
    return Expected((recommendation, A, N, N), (source, GE_RSV, RSV_TODAY, RSV_2027))


def ge_dt(recommendation, jan, source=REC_DT):
    return Expected((recommendation, A, None, jan),
                    (source, GE_DT, DECEMBER_OPEN, "D02 pp. 4–5; D03 p. 3; T01 Cantons!C9"))


CASES = [
    case("zoster-complete", 70, {
        "herpes_zoster": Expected((RE, A, None, N),
                                  ("D01 p. 15 §1.5b", GE_ZOSTER, DECEMBER_OPEN, "D02 p. 19 §4.17")),
    }, history=[dose("Shingrix", "2025-03-01"), dose("Shingrix", "2025-05-01")],
         status=("herpes_zoster", "up_to_date", "D01 p. 15 §1.5b"),
         next_due=("herpes_zoster", None, "D01 p. 15 §1.5b")),
    case("tbe-complete-booster-not-due", 40, {
        "tbe": Expected((RE, A, None, N), ("D01 p. 22 §3.1a", GE_TBE, DECEMBER_OPEN, "D02 p. 14 §4.11")),
    }, history=[dose("tbe", "2021-05-01"), dose("tbe", "2021-06-01"), dose("tbe", "2022-05-01")],
         status=("tbe", "up_to_date", "D01 p. 22 §3.1a"),
         next_due=("tbe", "2032-05-01", "D01 p. 22 §3.1a")),
    case("covid-70-dose-this-season", 70, {
        "covid19": ge_covid(RE, N, COVID_SCHEDULE),
    }, history=[dose("covid19", "2026-10-25")],
         # D01 gives an annual autumn/winter schedule and preferred timing.
         # The bounds below are deliberately wider than the preferred interval.
         next_due_window=("covid19", "2027-09-01", "2028-03-31", COVID_SCHEDULE)),
    case("nyha-iii-bnp-unknown", 60, {
        "covid19": ge_covid(I, I, "D01 p. 29 §3.1k"),
        "rsv": ge_rsv(RE, "D05 pp. 6–7, Table 3"),
    }, conditions=["heart_failure_severe"], question="covid19.recommended"),
    case("nyha-iii-bnp-above-threshold", 60, {
        "covid19": ge_covid(RE, P, "D01 pp. 29–30 §3.1k"),
        "rsv": ge_rsv(RE, "D05 pp. 6–7, Table 3"),
    }, conditions=["heart_failure_severe", "heart_failure_covid"]),
]

for age in (60, 70):
    for recent in (False, True):
        # Both patients have stable, documented chronic coronary disease,
        # without symptomatic ischemia despite treatment.
        covid_indicated = recent or age >= 65
        CASES.append(case(f"mi-{'recent' if recent else 'remote'}-{age}", age, {
            "covid19": ge_covid(RE if covid_indicated else NO, P if covid_indicated else N, MI_COVID),
            "rsv": ge_rsv(RE if age >= 65 else NO, MI_RSV),
            "influenza": Expected((RE, A, None, P), (
                "D01 pp. 15, 24–25", GE_FLU, DECEMBER_OPEN, "D02 pp. 6–7 §4.6; D03 p. 3",
            )),
        }, conditions=["mi_last_12_months" if recent else "post_mi", "chronic_heart_disease"]))

for canton, general_row, rule_row in (
    ("AI", 3, 10), ("JU", 12, 82), ("NW", 15, 106),
    ("OW", 16, 114), ("SH", 18, 130), ("VD", 24, 178),
):
    permission = f"T01 Cantons!C{general_row},G{general_row}, Rules!E{rule_row}:J{rule_row}"
    CASES.extend([
        case(f"{canton.lower()}-healthy", 40, {
            "influenza": Expected((OPT, A, None, N), (
                "D01 p. 25", permission, DECEMBER_OPEN, "D02 pp. 6–8 §4.6",
            )),
        }, canton=canton),
        case(f"{canton.lower()}-pregnant", 40, {
            "influenza": Expected((RE, None, None, M), (
                "D01 p. 25", permission, DECEMBER_OPEN, "D02 p. 7 §4.6; D03 pp. 3–4 §2.1",
            )),
        }, canton=canton, pregnant=True, due_date="2027-04-10"),
        case(f"{canton.lower()}-immunocompromised", 40, {
            "influenza": Expected((RE, None, None, M), (
                "D01 p. 25", permission, DECEMBER_OPEN, "D02 p. 8 §4.6; D03 p. 3 §2.1",
            )),
        }, canton=canton, immunodeficiency="moderate", conditions=["hiv"]),
    ])

for age, last, expected, jan, question in (
    (25, "2024-12-05", RE, I, "birth_date"),  # The Jan 1 age can be 25 or 26.
    (26, "2024-12-05", LATER, None, None),  # 24 at dose; do not make up the missed booster.
    (36, "2014-12-05", RE, None, None),  # Exactly 24 at dose; D02 age-band/catch-up wording.
    (36, "2014-12-06", I, None, "birth_date"),  # 24 or 25 at dose.
    (37, "2014-12-05", LATER, N, None),  # Exactly 25 at dose.
    (64, "2014-12-05", LATER, None, None),  # Exactly 52 at dose.
    (65, "2014-12-05", LATER, None, None),  # Exactly 53 at dose.
    (66, "2014-12-05", LATER, None, None),  # Exactly 54 at dose.
    (76, "2014-12-05", LATER, None, None),  # Exactly 64 at dose.
    (76, "2014-12-06", I, None, "birth_date"),  # 64 or 65 at dose.
    (77, "2014-12-05", RE, P, None),  # Exactly 65 at dose; every possible January age still qualifies.
):
    CASES.append(case(f"dt-age-only-{age}-last-{last}", age, {
        "dtp_booster": ge_dt(expected, jan),
    }, question=question, history=[dose("dT", last)]))

# On the same month/day 24 years earlier, the first dose was before age one
# for every possible birth date. Table 4's six-dose row therefore applies.
CASES.append(case("dt-age-only-24-six-infant-start-doses", 24, {
    "dtp_booster": ge_dt(LATER, I, "D01 p. 21 Table 4, infant-start six-dose row"),
}, question="birth_date", history=[
    dose("dT", date) for date in (
        "2002-12-05", "2003-02-05", "2003-04-05", "2004-01-05", "2008-05-05", "2016-12-05",
    )
]))

for age, birth, expected, jan in (
    (36, "1990-06-01", RE, None),
    (36, "1989-12-06", LATER, N),
    (76, "1950-06-01", LATER, None),
    (76, "1949-12-06", RE, P),
):
    CASES.append(case(f"dt-known-birthday-{birth}", age, {
        "dtp_booster": ge_dt(expected, jan),
    }, birth_date=birth, history=[dose("dT", "2014-12-06")]))

# For a dose on the assessment's month/day, age at the previous dose is
# fixed. In each pair, the December birthday raises age by January and
# the June birthday does not. The same schedule applies to both patients.
for age, june_birth, december_birth, expected, jan in (
    (36, "1990-06-01", "1989-12-31", RE, None),
    (37, "1989-06-01", "1988-12-31", LATER, N),
    (76, "1950-06-01", "1949-12-31", LATER, None),
    (77, "1949-06-01", "1948-12-31", RE, P),
):
    for birth in (june_birth, december_birth):
        CASES.append(case(f"dt-same-anniversary-birthday-{birth}", age, {
            "dtp_booster": ge_dt(expected, jan),
        }, birth_date=birth, history=[dose("dT", "2014-12-05")]))


def observed(response):
    return {
        item["vaccine"]: {
            "recommended": item["recommended"],
            "pharmacy": item["pharmacy"],
            "coverage.today": item["coverage"]["today"],
            "coverage.from_2027_01_01": item["coverage"]["from_2027_01_01"],
        }
        for item in response["vaccines"]
    }


def compare(case, status, response):
    if status != 200:
        return {"http": {"actual": status, "expected": 200, "body": response}}, 1
    diffs = {}
    actual = observed(response)
    checked = 2
    if response["today"] != case.request["today"]:
        diffs["today"] = {"actual": response["today"], "expected": case.request["today"]}
    if list(actual) != list(case.expected) or len(response["vaccines"]) != len(case.expected):
        diffs["vaccines"] = {"actual": [item["vaccine"] for item in response["vaccines"]],
                             "expected": list(case.expected)}
    for vaccine, expected in case.expected.items():
        for axis, want, source in zip(AXES, expected.values, expected.sources, strict=True):
            if want is None:
                continue
            checked += 1
            got = actual.get(vaccine, {}).get(axis, {}).get("value")
            if got != want:
                diffs[f"{vaccine}.{axis}"] = {"actual": got, "expected": want, "source": source}

    q = response["question"]
    checked += 1
    if case.question and "." in case.question:
        if not q or case.question not in q["changes"]:
            diffs["question"] = {"actual": q, "expected_change": case.question, "source": "D01 p. 29; D02 p. 17"}
    elif (q["field"] if q else None) != case.question:
        diffs["question"] = {"actual": q, "expected_field": case.question,
                             "source": "D01 pp. 7, 14–15, 21; D02 pp. 4–5" if "dtp_booster" in case.expected else None}

    current = {f"{vaccine}.{axis}": value["value"]
               for vaccine, axes in actual.items() for axis, value in axes.items()}
    for key in q["changes"] if q else ():
        checked += 1
        value = current.get(key)
        if value == I or (key == "influenza.recommended" and value in (OPT, LATER)):
            continue
        diffs[f"question.changes.{key}"] = {"actual": value, "expected": I}

    items = {item["vaccine"]: item for item in response["vaccines"]}
    for field, expectation in (("status", case.status), ("next_due", case.next_due)):
        if expectation:
            vaccine, want, source = expectation
            checked += 1
            got = items.get(vaccine, {}).get(field)
            if got != want:
                diffs[f"{vaccine}.{field}"] = {"actual": got, "expected": want, "source": source}
    if case.next_due_window:
        vaccine, earliest, latest, source = case.next_due_window
        checked += 1
        date = items.get(vaccine, {}).get("next_due")
        if date is not None and not earliest <= date <= latest:
            diffs[f"{vaccine}.next_due"] = {
                "actual": date, "expected": f"None or between {earliest} and {latest}", "source": source,
            }
    return diffs, checked


@pytest.mark.parametrize("neighbour", CASES, ids=[case.name for case in CASES])
def test_neighbour_case(pack_table, monkeypatch, neighbour):
    monkeypatch.setattr(server, "TABLE", pack_table)
    status, response = server.handle("POST", "/api/decide", json.dumps(neighbour.request).encode())
    diffs, _ = compare(neighbour, status, response)
    assert not diffs, diffs
