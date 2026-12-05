"""A dose dated before birth is refused with the field that holds it."""
import json

import pytest

from navigator import server
from navigator.engine import InputError, decide


def _req(patient):
    return {"patient": {"canton": "ZH", "dt_basic_complete": True, **patient}, "vaccines": ["dtp_booster"]}


def test_dose_before_birth_date_is_refused(pack_table):
    with pytest.raises(InputError) as e:
        decide(_req({"birth_date": "1990-01-01",
                     "history": [{"vaccine": "dTpa", "date": "1985-06-01", "confirmed": True}]}), pack_table)
    assert e.value.field == "patient.history[0].date"
    assert "before birth" in str(e.value)


def test_dose_before_the_earliest_birth_date_an_age_allows_is_refused(pack_table):
    # 30 on 5 Dec 2026: born 6 Dec 1995 at the earliest
    with pytest.raises(InputError) as e:
        decide(_req({"age_years": 30, "history": [{"vaccine": "dT", "date": "2020-01-01", "confirmed": True},
                                                  {"vaccine": "dT", "date": "1995-12-05", "confirmed": True}]}),
               pack_table)
    assert e.value.field == "patient.history[1].date"


@pytest.mark.parametrize("patient", [
    {"birth_date": "1990-01-01", "history": [{"vaccine": "dT", "date": "1990-01-01", "confirmed": True}]},
    {"age_years": 30, "history": [{"vaccine": "dT", "date": "1995-12-06", "confirmed": True}]},
])
def test_a_dose_on_the_birth_date_stays_valid(patient, pack_table):
    decide(_req(patient), pack_table)


def test_unconfirmed_reading_before_birth_goes_through_its_confirm_question(pack_table):
    d = decide(_req({"birth_date": "1990-01-01", "pregnant": False,
                     "history": [{"vaccine": "dT", "date": "1985-06-01", "confirmed": False}]}), pack_table)
    assert d["question"]["field"] == "history[0].confirmed"


@pytest.mark.parametrize("question", [
    "Frau, geboren 15.06.1990, Zürich, nicht schwanger, Tetanus 1990, Tetanus-Auffrischung?",
    "Femme née le 15.06.1990, Genève, pas enceinte, tétanos en 1990, rappel tétanos ?",
    "Frau, geboren 15.06.1990, Zürich, Tetanus im Juni 1990, Auffrischung?",
])
def test_a_reported_year_or_month_of_the_birth_year_is_not_refused(question, pack_table, monkeypatch):
    # the reader stores "1990" as 1990-01-01 and "Juni 1990" as 1990-06-01: the period still holds dates after birth
    monkeypatch.delenv("DECISION_LOG", raising=False)
    status, _ = server.handle("POST", "/api/ask", json.dumps({"question": question}).encode())
    assert status == 200


def test_a_reported_dose_in_an_earlier_year_is_refused(pack_table):
    with pytest.raises(InputError):
        decide(_req({"birth_date": "1990-06-15",
                     "history": [{"vaccine": "dT", "date": "1989-01-01", "source": "patient", "confirmed": True}]}),
               pack_table)


@pytest.mark.parametrize("path,body", [
    ("/api/decide", {"patient": {"birth_date": "1990-01-01", "canton": "ZH",
                                 "history": [{"vaccine": "dTpa", "date": "1985-06-01", "confirmed": True}]}}),
    ("/api/ask", {"question": "Frau, geboren am 01.01.1990, Zürich, Tetanus am 01.06.1985, Tetanus-Auffrischung?"}),
])
def test_the_api_answers_422_with_the_field(path, body, pack_table, monkeypatch):
    monkeypatch.delenv("DECISION_LOG", raising=False)
    status, result = server.handle("POST", path, json.dumps(body).encode())
    if path == "/api/ask" and status == 200:
        # with the question reader that asks about it (task/ask-reading), the dose is left out and asked instead of
        # refused: it is still never counted
        assert not any(h["date"] < "1990-01-01" for h in result["read"]["patient"].get("history", []))
        assert any(o.get("item") == "dose_before_birth" for o in result["read"]["open"])
        return
    assert status == 422
    assert result["error"]["field"] == "patient.history[0].date"
