"""Regression tests from the pharmacist consumer run on the counter screen (design session, engine b3f683d), each
reproduced on b042f94 before its fix: a lost booklet read as a record, a TBE series with the vaccine named before
"die letzte" dropped, a dT calculation listing one reading's basic series as fact, an English table note inside a German
or French reason, and a cantonal citation whose quote was built by the engine instead of taken from the table."""
import pytest

from navigator.ask import ask, extract
from navigator.engine import decide
from navigator.rules import cantonal_cite


@pytest.mark.parametrize("q", ["Je suis à Neuchâtel, 50 ans, je ne sais pas quels vaccins j'ai eus. Je ne trouve plus mon carnet.",
                               "Neuchâtel, 50 ans, j'ai perdu mon carnet de vaccination.",
                               "Ich bin 50, wohne in Bern und finde meinen Impfausweis nicht mehr.",
                               "50, Bern, Impfausweis verloren.",
                               "I'm 50, live in Bern and lost my vaccination record.",
                               "I'm 50, live in Bern, I can't find my booklet."])
def test_a_lost_record_is_no_record(q):
    x = extract(q)
    assert x["patient"].get("vaccination_record_available") is False, x["patient"]


def test_unknown_status_sends_the_dt_booster_to_a_doctor(synth_table):
    r = ask({"question": "Je suis à Neuchâtel, 50 ans, je ne sais pas quels vaccins j'ai eus. Je ne trouve plus mon carnet."},
            synth_table)
    dt = next(v for v in r["decision"]["vaccines"] if v["vaccine"] == "dtp_booster")
    assert dt["pharmacy"]["value"] != "allowed", dt["pharmacy"]
    assert "0 doses" not in dt["recommended"]["reason"]


@pytest.mark.parametrize("q", ["Ich bin 45, wohne in Luzern. 3 FSME-Impfungen, die letzte am 12.04.2015. Brauche ich eine Auffrischung?",
                               "45 ans, Lucerne, 3 vaccins FSME, le dernier le 12.04.2015.",
                               "45, Lucerne, 3 TBE shots, the last one on 12.04.2015."])
def test_a_tbe_series_named_before_its_last_date_is_read(q):
    patient = extract(q)["patient"]
    h = [d for d in patient.get("history", []) if d["vaccine"] == "tbe"]
    assert patient["tbe_dose_count"] == 3
    assert [dose["date"] for dose in h] == ["2015-04-12"]


def test_merged_calculation_states_only_what_both_readings_share(synth_table):
    r = ask({"question": "Ich bin 45, wohne in Luzern, meine letzte Tetanusimpfung war im März 2004. Brauche ich eine Auffrischung?"},
            synth_table)
    dt = next(v for v in r["decision"]["vaccines"] if v["vaccine"] == "dtp_booster")
    steps = {c["rule_id"]: c["value"] for c in dt["calculation"]}
    assert "unknown.dt_basic_complete" in steps
    assert not any("vollständig: ja" in (c["value"] or "") for c in dt["calculation"]), dt["calculation"]


@pytest.mark.parametrize("lang", ["de", "fr"])
def test_min_age_reason_is_in_the_request_language(pack_table, lang):
    o = decide({"language": lang, "patient": {"canton": "NE", "age_years": 50, "immunodeficiency": "none", "conditions": [],
                                              "vaccination_record_available": True, "dt_basic_complete": True}}, pack_table)
    for v in o["vaccines"]:
        rule = pack_table.rule("NE", v["vaccine"])
        if rule and rule.note and v["pharmacy"]["rule_id"].endswith(".min_age"):
            assert rule.note not in v["pharmacy"]["reason"], v["pharmacy"]["reason"]


def test_cantonal_quote_is_the_table_row_as_written(pack_table):
    rule = pack_table.rule("ZH", "influenza")
    q = cantonal_cite(rule)[0].quote
    assert "ZH|influenza" not in q and "(min. age" not in q, q
    assert rule.permission_raw in q and rule.source in cantonal_cite(rule)[0].section


def test_week_without_day_is_written_as_completed_weeks_plus_x(synth_table):
    # "30. SSW" is pregnancy_week 29 (completed weeks); the reason must not read as the 29th week
    out = decide({"patient": {"canton": "ZH", "age_years": 30, "pregnant": True, "pregnancy_week": 29},
                  "vaccines": ["rsv"], "language": "de", "today": "2026-12-05"}, synth_table)
    rec = next(v for v in out["vaccines"] if v["vaccine"] == "rsv")["recommended"]
    assert "29+x" in rec["reason"], rec
    assert "Woche 29:" not in rec["reason"] and "Woche 29 " not in rec["reason"], rec
