"""Doctor cases named in the brief read as such at first glance (audit rank 9): the pharmacy verdict stays as the
canton states it; the headline and VaccineDecision.status_text name the doctor's order OKP needs."""
import pytest

from navigator.engine import decide


def _v(decision, name):
    return next(v for v in decision["vaccines"] if v["vaccine"] == name)


PREGNANT_GE = {"age_years": 30, "canton": "GE", "pregnant": True, "pregnancy_week": 28, "immunodeficiency": "none",
               "conditions": [], "vaccination_record_available": True, "history": []}
NO_RECORD_ZH = {"age_years": 70, "canton": "ZH", "immunodeficiency": "none", "conditions": [],
                "vaccination_record_available": False, "history": []}


@pytest.mark.parametrize("lang,status,note", [
    ("de", "Jetzt fällig", "ärztliche Anordnung nötig für die OKP (Schwangerschaft)"),
    ("fr", "À faire maintenant", "ordre médical nécessaire pour l'AOS (grossesse)"),
    ("en", "Due now", "doctor's order needed for OKP (pregnancy)"),
])
def test_pregnancy_names_the_order_and_keeps_the_canton(lang, status, note, pack_table):
    d = decide({"patient": PREGNANT_GE, "vaccines": ["influenza", "dtp_booster"], "language": lang}, pack_table)
    flu = _v(d, "influenza")
    assert flu["status"] == "due_now"  # no new status value
    assert flu["pharmacy"]["value"] == "allowed" and flu["pharmacy"]["rule_id"] == "canton.GE.influenza"
    assert flu["status_text"] == f"{status}, {note}"
    assert note in d["headline"]
    assert note in _v(d, "dtp_booster")["status_text"]


def test_unknown_status_names_the_order(pack_table):
    d = decide({"patient": NO_RECORD_ZH, "vaccines": ["herpes_zoster", "influenza"]}, pack_table)
    for v in d["vaccines"]:
        assert v["status"] == "due_now"
        assert v["pharmacy"]["value"] == "allowed"
        assert v["status_text"].endswith("ärztliche Anordnung nötig für die OKP (kein Impfausweis, Status unbekannt)")


def test_no_note_without_a_doctor_case(pack_table):
    d = decide({"patient": {**PREGNANT_GE, "pregnant": False, "pregnancy_week": None},
                "vaccines": ["influenza", "herpes_zoster"]}, pack_table)
    assert _v(d, "influenza")["status_text"] == "Auf Wunsch"
    assert _v(d, "herpes_zoster")["status_text"] == "Nicht empfohlen"
    assert "Anordnung" not in d["headline"]


def test_contraindication_notes(pack_table):
    d = decide({"patient": {**NO_RECORD_ZH, "vaccination_record_available": True, "severe_vaccine_reaction": True},
                "vaccines": ["influenza"]}, pack_table)
    assert _v(d, "influenza")["status_text"] == "Über den Arzt, Kontraindikation (Anaphylaxie)"
    d = decide({"patient": {**NO_RECORD_ZH, "vaccination_record_available": True, "acute_illness": True},
                "vaccines": ["influenza"], "language": "fr"}, pack_table)
    assert _v(d, "influenza")["status_text"] == "Plus tard, maladie aiguë sévère : ne pas vacciner aujourd'hui"
