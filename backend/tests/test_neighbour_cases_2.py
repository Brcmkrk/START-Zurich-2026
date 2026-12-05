"""Regressions reproduced over HTTP at 697f871, gated on the real canton table."""

import json

import pytest

from navigator import server
from test_neighbour_cases import BASE, dose


pytestmark = pytest.mark.usefixtures("pack_table")


@pytest.fixture
def api(pack_table, monkeypatch):
    monkeypatch.setattr(server, "TABLE", pack_table)

    def post(path, body):
        return server.handle("POST", path, json.dumps(body).encode())

    return post


def request(vaccines, **patient):
    return {
        "today": "2026-12-05",
        "language": "de",
        "vaccines": vaccines,
        "patient": dict(BASE, **patient),
    }


def test_nyha_ii_rsv_due_on_known_65th_birthday(api):
    # D05 pp. 6–7, Table 3; D02 p. 21 for coverage.
    body = request(
        ["covid19", "rsv"],
        birth_date="1961-12-20",
        conditions=["heart_failure"],
        heart_failure_covid_criterion=None,
    )
    code, out = api("/api/decide", body)
    assert code == 200
    covid, rsv = out["vaccines"]
    assert covid["recommended"]["value"] == "needs_info"
    assert covid["coverage"]["from_2027_01_01"]["value"] == "covered_pharmacy"
    assert out["question"]["field"] == "heart_failure_covid_criterion"
    assert rsv["coverage"]["from_2027_01_01"]["value"] == "not_covered"
    assert (rsv["recommended"]["value"], rsv["status"], rsv["next_due"]) == (
        "due_later", "due_later", "2026-12-20"
    )


def test_dt_age24_last_dose_alone_does_not_resolve_infant_series_count(api):
    # D01 p. 21, Table 4. Both histories satisfy the supplied facts.
    dates = ("2002-12-05", "2003-02-05", "2003-04-05", "2004-01-05", "2016-12-05")
    five = [dose("dT", stamp) for stamp in dates]
    six = five[:-1] + [dose("dT", "2008-05-05"), five[-1]]
    for history, expected in ((five, "recommended"), (six, "due_later")):
        code, out = api("/api/decide", request(["dtp_booster"], age_years=24, history=history))
        assert code == 200
        assert out["vaccines"][0]["recommended"]["value"] == expected

    code, out = api("/api/decide", request(["dtp_booster"], age_years=24, history=five[-1:]))
    assert code == 200
    (decision,) = out["vaccines"]
    assert (decision["recommended"]["value"], decision["status"]) == ("needs_info", "info_missing")


def test_menacwy_asks_when_age_at_dose_straddles_eleven(api):
    # D01 pp. 6, 14 and 19; D02 p. 12.
    history = [dose("meningococcal_acwy", "2020-12-06")]
    vaccine = ["meningococcal_acwy"]
    for birth, expected in (("2010-06-10", "covered_pharmacy"), ("2009-12-06", "not_covered")):
        code, out = api("/api/decide", request(vaccine, birth_date=birth, history=history))
        assert code == 200
        assert out["vaccines"][0]["coverage"]["from_2027_01_01"]["value"] == expected

    code, out = api("/api/decide", request(vaccine, age_years=16, history=history))
    assert code == 200
    (decision,) = out["vaccines"]
    assert out["question"]["field"] == "birth_date"
    assert decision["coverage"]["from_2027_01_01"]["value"] == "needs_info"
    assert (decision["recommended"]["value"], "meningococcal_acwy.recommended" in out["question"]["changes"]) == (
        "needs_info", True
    )


@pytest.mark.parametrize(("description", "recommendation", "question"), [
    pytest.param("NT-proBNP 100 pg/ml, keine Kardiomyopathie", "not_recommended", None, id="below-threshold"),
    pytest.param("NT-proBNP unbekannt", "needs_info", "heart_failure_covid_criterion", id="unknown"),
])
def test_ask_does_not_infer_covid_criterion_from_bnp_name(api, description, recommendation, question):
    body = {
        "question": f"55 Jahre, Genf, Herzinsuffizienz NYHA III, {description}, COVID-Impfung?",
        "patient": {"immunodeficiency": "none", "pregnant": False, "vaccination_record_available": True},
    }
    code, out = api("/api/ask", body)
    assert code == 200
    decision = out["decision"]
    asked = decision["question"]
    assert (decision["vaccines"][0]["recommended"]["value"], asked and asked["field"]) == (
        recommendation, question
    )


@pytest.mark.parametrize(("location", "key", "value", "field"), [
    pytest.param("patient", "unknown_field", ["unexpected"], "patient.unknown_field", id="unknown-patient-field"),
    pytest.param("top", "unknown_field", {"unexpected": True}, "unknown_field", id="unknown-top-field"),
    pytest.param("dose", "unknown_field", {}, "patient.history[0].unknown_field", id="unknown-history-field"),
    pytest.param("top", "language", {"de": True}, "language", id="language-object"),
    pytest.param("top", "vaccines", {}, "vaccines", id="vaccines-empty-object"),
    pytest.param("top", "product_has_ipv", "false", "product_has_ipv", id="ipv-string"),
    pytest.param("top", "product_has_ipv", [False], "product_has_ipv", id="ipv-list"),
])
def test_malformed_input_names_the_field(api, location, key, value, field):
    body = request(["covid19"], age_years=55)
    if location == "patient":
        body["patient"][key] = value
    elif location == "dose":
        body["patient"]["history"] = [dict(dose("covid19", "2025-11-01"), **{key: value})]
    else:
        body[key] = value
    code, out = api("/api/decide", body)
    decision = out.get("vaccines", [None])[0]
    actual = out.get("error")
    if decision is not None:
        actual = (decision["vaccine"], decision["recommended"]["rule_id"], out["question"])
    assert code == 422, (code, actual)
    assert out["error"]["code"] == "invalid_input"
    assert out["error"]["field"] == field
