"""The status line (VaccineDecision.status): due or not, and doctor needed, at a glance (audit rank 10)."""
import pytest

from navigator.ask import ask
from navigator.engine import decide
from navigator.rules import V, _status, _merge_status


def _v(decision, name):
    return next(v for v in decision["vaccines"] if v["vaccine"] == name)


AFTER_SCAN = {"age_years": 78, "canton": "ZH", "vaccination_record_available": True,
              "history": [{"vaccine": "dT", "date": "2014-04-14", "confirmed": True},
                          {"vaccine": "influenza", "date": "2025-10-10", "confirmed": True}]}


def test_after_a_booklet_scan_the_due_doses_show_before_the_follow_ups(pack_table):
    d = decide({"patient": AFTER_SCAN}, pack_table)
    flu, dt, rsv = _v(d, "influenza"), _v(d, "dtp_booster"), _v(d, "rsv")
    # the immune status is still open, so the pharmacy cell waits; the dose status does not
    assert flu["pharmacy"]["value"] == "needs_info"
    assert flu["status"] == "due_now"
    assert rsv["status"] == "due_now"
    # dT 2014 at 66: overdue since 2024 whether the basic series was complete (booster) or not (catch-up dose)
    assert dt["status"] == "due_now"
    assert "Grippe (saisonal): jetzt fällig" in d["headline"]
    # a vaccine whose recommendation itself waits for a fact still says so
    assert _v(d, "meningococcal_acwy")["status"] == "info_missing"


def test_complete_series_shows_the_booster(pack_table):
    d = decide({"patient": {**AFTER_SCAN, "dt_basic_complete": True}, "vaccines": ["dtp_booster"]}, pack_table)
    assert _v(d, "dtp_booster")["status"] == "booster_due"


def test_canton_doctor_case_shows_doctor_while_the_dose_waits(pack_table):
    r = ask({"question": "Mädchen 14 Jahre, Luzern, FSME-Impfung?"}, pack_table)
    tbe = _v(r["decision"], "tbe")
    assert tbe["pharmacy"]["value"] == "doctor_needed"
    assert tbe["status"] == "doctor_needed"


@pytest.mark.parametrize("rec,pharm,due,expected", [
    ("recommended", "needs_info", "due", "due_now"),
    ("recommended", "needs_info", "booster", "booster_due"),
    ("recommended", "needs_info", "catch_up", "catch_up"),
    ("optional_on_request", "needs_info", "due", "on_request"),
    ("recommended", "doctor_needed", "needs_info", "doctor_needed"),
    ("recommended", "followup_doses_only", "needs_info", "doctor_needed"),
    ("recommended", "allowed", "needs_info", "info_missing"),
    ("needs_info", "doctor_needed", "due", "info_missing"),
    ("needs_info", "allowed", "due", "info_missing"),
    ("recommended", "needs_info", "up_to_date", "up_to_date"),
    ("not_recommended", "doctor_needed", "due", "not_recommended"),
    ("due_later", "needs_info", "due", "due_later"),
])
def test_status_order(rec, pharm, due, expected):
    assert _status(V(rec, "r", "k"), V(pharm, "p", "k"), due) == expected


@pytest.mark.parametrize("a,b,expected", [
    ("booster_due", "catch_up", "due_now"),
    ("due_now", "booster_due", "due_now"),
    ("booster_due", "booster_due", "booster_due"),
    ("booster_due", "up_to_date", "info_missing"),
    ("doctor_needed", "due_now", "info_missing"),
])
def test_two_readings(a, b, expected):
    assert _merge_status(a, b) == expected
