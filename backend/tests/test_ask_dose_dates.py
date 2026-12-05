"""Typed dose dates. Two dates in one sentence are two doses, so the next TBE dose follows the schedule '3 Dosen zu den
Zeitpunkten 0, 1 und 6 – 12 Monate' (D01 p22, 3.1 a): doses on 1 Oct and 1 Nov 2026 put the third from 1 Apr 2027.
A French 'et' between two dates is 'and', never the German ET (due date), and a due date is read only for a pregnant
person. A month-precise dT booster date asks nothing when both ends of the month give the same status, because the
10- or 20-year booster is a periodic recommendation (D01 p14); a minimum interval such as PCV after PPV23
('vor ≥ 12 Monaten', D01 p16) still asks for the day."""
import pytest

from navigator.ask import ask, extract


@pytest.mark.parametrize("q", [
    "Frau, 42, wohnt in Martigny. FSME-Impfung: erste Dosis am 1. Oktober 2026, zweite Dosis am 1. November 2026. Wann ist die dritte fällig?",
    "Frau 42 aus Martigny, FSME geimpft am 01.10.2026 und am 01.11.2026, wann folgt die dritte Dosis?",
    "Femme, 42 ans, Martigny, pas enceinte. Vaccin FSME : injections le 01.10.2026 et le 01.11.2026. Date de la troisième ?",
    "Femme de 42 ans à Martigny, FSME : 1re dose le 1er octobre 2026, 2e dose le 1er novembre 2026. Et la troisième ?",
    "Woman aged 42 in Martigny, TBE: first dose on 1 October 2026, second dose on 1 November 2026. When is the third due?",
    "Woman 42, Martigny, TBE doses on 01.10.2026 and 01.11.2026. When is dose three?",
])
def test_two_dates_are_two_doses_and_the_third_follows_the_schedule(synth_table, q):
    r = ask({"question": q, "patient": {"immunodeficiency": "none"}}, synth_table)
    hist = r["read"]["patient"]["history"]
    assert [(h["vaccine"], h["date"]) for h in hist] == [("tbe", "2026-10-01"), ("tbe", "2026-11-01")]
    assert "due_date" not in r["read"]["patient"]
    v = r["decision"]["vaccines"][0]
    assert v["status"] == "due_later" and v["next_due"] == "2027-04-01"


def test_french_et_between_dates_is_no_due_date_even_when_pregnant():
    x = extract("Femme de 30 ans, Genève, enceinte de 20 semaines. Grippe : doses le 01.10.2025 et le 01.10.2026.")
    assert "due_date" not in x["patient"]
    assert extract("Frau 30, Basel, schwanger, ET 12.03.2027, Keuchhusten?")["patient"]["due_date"] == "2027-03-12"


def test_no_due_date_for_a_person_who_is_not_pregnant():
    x = extract("Frau 30, Basel, nicht schwanger, Termin am 12.03.2027, Grippe?")
    assert "due_date" not in x["patient"]


@pytest.mark.parametrize("q", [
    "40-jähriger Mann aus Winterthur, Grundimmunisierung Tetanus vollständig, keine Immunschwäche, letzte Tetanusimpfung im Juni 2016. Auffrischung?",
    "Homme de 40 ans de Winterthour, primovaccination tétanos complète, pas d'immunodéficience, dernier rappel tétanos en juin 2016. Rappel ?",
])
def test_month_precise_booster_asks_nothing_when_both_ends_agree(pack_table, q):
    r = ask({"question": q}, pack_table)
    assert r["read"]["dates"] == [(0, "2016-06-01", "2016-06-30")]
    v = r["decision"]["vaccines"][0]
    assert v["status"] == "due_later" and v["next_due"].startswith("2036-06")
    assert (r["decision"].get("question") or {}).get("field") != "history[0].date"


def test_month_precise_minimum_interval_still_asks_the_day(pack_table):
    r = ask({"question": "Herr 69 TI, PPV23 im Februar 2026, PCV20 heute?", "patient": {"immunodeficiency": "none"}},
            pack_table)
    assert r["decision"]["question"]["field"] == "history[0].date"
