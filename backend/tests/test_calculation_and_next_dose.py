"""Show calculation (audit rank 8) and the next dose if the due dose is given today (contract I2)."""
import pytest

from navigator.ask import ask
from navigator.engine import decide, render_calc


def _v(decision, name):
    return next(v for v in decision["vaccines"] if v["vaccine"] == name)


def _decide(patient, vaccines, table, lang="de"):
    base = {"canton": "BS", "pregnant": False, "immunodeficiency": "none", "conditions": [],
            "vaccination_record_available": True, "nursing_home_resident": False}
    return decide({"patient": {**base, **patient}, "vaccines": vaccines, "language": lang}, table)


def _steps(v):
    return {s["step"]: s for s in v["calculation"]}


# ---------------------------------------------------------------- rank 8
def test_shingles_dose_two_shows_the_anchor_and_the_interval(pack_table):
    r = ask({"question": "67-jährige Frau aus Aarau, keine Immunschwäche, erste Shingrix-Dosis am 15.09.2026. "
                         "Wann die zweite?"}, pack_table)
    hz = _v(r["decision"], "herpes_zoster")
    step = next(s for s in hz["calculation"] if s["rule_id"] == "hz.schedule")
    assert step["value"] == "Dosen: 1; 1. Dosis: 15.09.2026; Abstand (Monate): 2; nächste: 15.11.2026"
    assert "ja" not in step["value"].split("; ")[0]
    assert step["citations"][0]["page"] == 15 and "0 und 2 Monate" in step["citations"][0]["quote"]


@pytest.mark.parametrize("n,dates,interval,expected_next", [
    (1, ["2026-10-01"], 1, "01.11.2026"),
    (2, ["2026-06-01", "2026-07-01"], 6, "01.12.2026"),
])
def test_tbe_shows_the_first_dose_and_the_scheme(n, dates, interval, expected_next, pack_table):
    hist = [{"vaccine": "tbe", "date": d, "confirmed": True} for d in dates]
    d = _decide({"age_years": 40, "history": hist, "tbe_dose_count": n}, ["tbe"], pack_table)
    step = next(s for s in _v(d, "tbe")["calculation"] if s["rule_id"] == "tbe.schedule")
    assert step["value"] == (f"Dosen: {n}; 1. Dosis: {dates[0][8:]}.{dates[0][5:7]}.{dates[0][:4]}; "
                             f"Abstand (Monate): {interval}; nächste: {expected_next}")
    assert step["citations"][0]["quote"] == "3 Dosen zu den Zeitpunkten 0, 1 und 6 – 12 Monate"


def test_tbe_booster_shows_ten_years(pack_table):
    hist = [{"vaccine": "tbe", "date": d, "confirmed": True} for d in ("2010-03-01", "2010-04-01", "2010-10-01")]
    d = _decide({"age_years": 40, "history": hist}, ["tbe"], pack_table)
    step = next(s for s in _v(d, "tbe")["calculation"] if s["rule_id"] == "tbe.schedule")
    assert "Intervall (Jahre): 10" in step["value"] and "letzte Dosis: 01.10.2010" in step["value"]


def test_no_raw_internal_key_in_any_step(pack_table):
    r = ask({"question": "45-jähriger Mann aus Lausanne mit HIV möchte die Grippeimpfung."}, pack_table)
    flu = _v(r["decision"], "influenza")
    assert all(not s["step"].startswith("unknown_") for s in flu["calculation"])
    assert any("Immunschwäche offen" in s["step"] for s in flu["calculation"])


@pytest.mark.parametrize("lang", ["de", "fr", "en"])
def test_every_open_fact_step_has_a_label(lang):
    for field in ("pregnant", "dt_basic_complete", "immunodeficiency", "history_confirmed", "anything_else"):
        [step] = render_calc([(f"unknown_{field}", {}, f"unknown.{field}")], lang)
        assert not step["step"].startswith("unknown_"), (field, lang)


def test_counts_print_as_numbers_and_empty_steps_are_dropped():
    steps = render_calc([("hz_doses", {"n": 1, "next": None}, "hz.schedule"),
                         ("hz_rule", {"t65": None, "imm": None}, "hz.rec.age65"),
                         ("flu_season", {"done": True}, "flu.season")], "de")
    assert steps[0]["value"] == "Dosen: 1"
    assert len(steps) == 2  # the step with only unknown facts is left out
    assert steps[1]["value"] == "erledigt: ja"


# ---------------------------------------------------------------- I2: next dose if given today
def test_shingles_dose_one_today_gives_dose_two_in_two_months(pack_table):
    d = _decide({"age_years": 70, "history": []}, ["herpes_zoster"], pack_table)
    hz = _v(d, "herpes_zoster")
    assert hz["status"] == "due_now"
    assert hz["next_if_given_today"] == "2027-02-05"
    step = _steps(hz)["Falls heute geimpft: nächste Dosis"]
    assert step["value"] == "1. Dosis: 05.12.2026; Abstand (Monate): 2; nächste: 05.02.2027"
    assert step["citations"][0]["page"] == 15


def test_shingles_dose_two_today_ends_the_series(pack_table):
    hist = [{"vaccine": "herpes_zoster", "date": "2026-09-15", "confirmed": True}]
    hz = _v(_decide({"age_years": 70, "history": hist}, ["herpes_zoster"], pack_table), "herpes_zoster")
    assert hz["status"] == "catch_up" and hz["next_if_given_today"] is None


def test_tbe_first_dose_today_gives_dose_two_in_one_month(pack_table):
    tbe = _v(_decide({"age_years": 40, "history": []}, ["tbe"], pack_table), "tbe")
    assert tbe["next_if_given_today"] == "2027-01-05"
    assert _steps(tbe)["Falls heute geimpft: nächste Dosis"]["citations"][0]["page"] == 22


def test_tbe_third_dose_today_gives_the_ten_year_booster(pack_table):
    hist = [{"vaccine": "tbe", "date": d, "confirmed": True} for d in ("2026-01-10", "2026-02-10")]
    tbe = _v(_decide({"age_years": 40, "history": hist, "tbe_dose_count": 2}, ["tbe"], pack_table), "tbe")
    assert tbe["status"] == "catch_up"
    assert tbe["next_if_given_today"] == "2036-12-05"


@pytest.mark.parametrize("patient,expected,rule", [
    ({"age_years": 70, "history": [{"vaccine": "dT", "date": "2004-01-01", "confirmed": True}],
      "dt_basic_complete": True}, "2036-12-05", "dtp.rec.65plus"),
    ({"age_years": 45, "history": [{"vaccine": "dT", "date": "1999-01-01", "confirmed": True}],
      "dt_basic_complete": True}, "2046-12-05", "dtp.rec.25_64"),
    ({"age_years": 45, "immunodeficiency": "moderate", "conditions": ["hiv"],
      "history": [{"vaccine": "dT", "date": "2010-01-01", "confirmed": True}], "dt_basic_complete": True},
     None, None),  # the doctor gives it; the pharmacy sheet has no dose today
])
def test_dt_by_the_age_rule(patient, expected, rule, pack_table):
    v = _v(_decide(patient, ["dtp_booster"], pack_table), "dtp_booster")
    assert v["next_if_given_today"] == expected
    if rule:
        assert _steps(v)["Falls heute geimpft: nächste Dosis"]["rule_id"] == rule


def test_dt_with_open_immune_status_or_open_series_has_no_single_date(pack_table):
    hist = [{"vaccine": "dT", "date": "1999-01-01", "confirmed": True}]
    v = _v(_decide({"age_years": 45, "history": hist, "dt_basic_complete": True, "immunodeficiency": None,
                    "conditions": None}, ["dtp_booster"], pack_table), "dtp_booster")
    assert v["next_if_given_today"] is None
    v = _v(_decide({"age_years": 78, "history": [{"vaccine": "dT", "date": "2014-04-14", "confirmed": True}]},
                   ["dtp_booster"], pack_table), "dtp_booster")
    assert v["status"] == "due_now" and v["next_if_given_today"] is None


@pytest.mark.parametrize("vaccine", ["pneumococcal", "rsv"])
def test_single_dose_vaccines_have_no_next_date(vaccine, pack_table):
    v = _v(_decide({"age_years": 80, "history": []}, [vaccine], pack_table), vaccine)
    assert v["status"] == "due_now" and v["next_if_given_today"] is None


def test_not_due_has_no_next_if_today(pack_table):
    hist = [{"vaccine": "influenza", "date": "2026-10-20", "confirmed": True}]
    flu = _v(_decide({"age_years": 70, "history": hist}, ["influenza"], pack_table), "influenza")
    assert flu["status"] == "up_to_date" and flu["next_if_given_today"] is None
