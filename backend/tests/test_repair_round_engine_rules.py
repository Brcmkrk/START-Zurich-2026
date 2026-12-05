"""Repair round for the contraindications, the status line and the last-dose question: each test is a case an
independent check found wrong (reader parity DE/FR/EN, negation, a sting, an answer after the question, a fever while
facts are open, the status clause the counter shows, the date a dose fell due, a counter that sends the question's
field back as a patient fact, and doses dated after today or before birth)."""
import pytest

from navigator.ask import ask
from navigator.engine import decide, InputError


def _v(decision, name):
    return next(v for v in decision["vaccines"] if v["vaccine"] == name)


def _decide(patient, vaccines, table, lang="de"):
    base = {"canton": "ZH", "age_years": 50, "pregnant": False, "immunodeficiency": "none", "conditions": [],
            "vaccination_record_available": True, "nursing_home_resident": False}
    return decide({"patient": {**base, **patient}, "vaccines": vaccines, "language": lang}, table)


def _read(question, table):
    return ask({"question": question}, table)


# ---------------------------------------------------------------- a severe acute illness, in DE, FR and EN
@pytest.mark.parametrize("question", [
    "Mann 30, Zürich, ist heute schwer krank, Grippeimpfung?",
    "Homme 30 ans, Genève, gravement malade aujourd'hui, vaccin FSME ?",
    "Femme 70 ans, Genève, très malade aujourd’hui, vaccin grippe ?",
    "Femme 70 ans, Genève, elle est sévèrement malade, vaccin grippe ?",
    "Woman 70 in Basel, seriously ill today, flu shot?",
    "Man 70 in Basel, he is very sick, flu shot?",
    "Man 70 in Basel, severely ill with pneumonia, flu shot?",
])
def test_severe_illness_is_read_in_every_language(question, pack_table):
    r = _read(question, pack_table)
    assert r["read"]["patient"].get("acute_illness") is True
    for v in r["decision"]["vaccines"]:
        assert v["pharmacy"]["value"] != "allowed", v["vaccine"]


@pytest.mark.parametrize("question", [
    "Frau 70, Basel, war letzten Monat schwer krank, jetzt gesund, Grippeimpfung?",
    "Femme 70 ans, Genève, était gravement malade le mois dernier, vaccin grippe ?",
    "Woman 70 in Basel, was seriously ill last month, flu shot?",
    "Woman 70 in Basel, not seriously ill, flu shot?",
    "Frau 70, Basel, Fieber heute? Nein. Grippeimpfung?",
    "Femme 70 ans, Genève, de la fièvre aujourd'hui ? Non. Vaccin grippe ?",
])
def test_past_negated_or_answered_illness_is_not_acute(question, pack_table):
    assert _read(question, pack_table)["read"]["patient"].get("acute_illness") is not True


# ---------------------------------------------------------------- anaphylaxis: negation, sting, answer after the question
@pytest.mark.parametrize("question", [
    "Homme 70 ans, Genève, n'a jamais eu de choc anaphylactique, vaccin grippe ?",
    "Homme 70 ans, Genève, n’a jamais fait de réaction anaphylactique, vaccin grippe ?",
    "Homme 70 ans, Genève, pas de choc anaphylactique, vaccin grippe ?",
    "Homme 70 ans, Genève, jamais de réaction allergique grave à un vaccin, vaccin grippe ?",
    "Man 70 in Geneva, never had anaphylaxis, flu shot?",
    "Man 70 in Geneva, has never had an anaphylactic reaction to a vaccine, flu shot?",
    "Mann 70, Genf, hatte noch nie einen anaphylaktischen Schock, Grippeimpfung?",
    "Mann 70, Basel, Anaphylaxie nach der letzten Impfung? Nein. Grippeimpfung?",
    "Homme 70 ans, Genève, anaphylaxie après un vaccin ? Non. Vaccin grippe ?",
    "Man 70 in Basel, anaphylaxis after a vaccine? No. Flu shot?",
])
def test_negated_or_denied_anaphylaxis_is_not_a_contraindication(question, pack_table):
    r = _read(question, pack_table)
    assert r["read"]["patient"].get("severe_vaccine_reaction") is not True
    assert _v(r["decision"], "influenza")["pharmacy"]["rule_id"] != "contra.anaphylaxis"


@pytest.mark.parametrize("question", [
    "Homme 70 ans, Genève, anaphylaxie à une piqûre de guêpe, vaccin grippe ?",
    "Homme 70 ans, Genève, choc anaphylactique après une piqûre d'abeille, vaccin grippe ?",
    "Mann 70, Basel, Anaphylaxie auf Bienenstich, Grippeimpfung?",
    "Man 70 in Basel, anaphylaxis to a wasp sting, flu shot?",
])
def test_an_insect_sting_is_not_a_vaccine_reaction(question, pack_table):
    r = _read(question, pack_table)
    assert r["read"]["patient"].get("severe_vaccine_reaction") is not True


@pytest.mark.parametrize("question", [
    # the unsafe direction: a negation elsewhere in the sentence must not cancel a reported anaphylaxis
    "Mann 50, Zürich, ohne Impfausweis, Anaphylaxie nach der letzten Impfung, Grippe?",
    "Mann 50, Zürich, keine Immunschwäche aber Anaphylaxie nach der Grippeimpfung, Grippe?",
    "Mann 50, Zürich, kein Fieber und anaphylaktischer Schock nach der letzten Impfung, Grippe?",
    "Homme 50 ans, Genève, choc anaphylactique après la piqûre contre la grippe, vaccin grippe ?",
    "Mann 50, Zürich, Anaphylaxie nach der letzten Impfung? Ja. Grippe?",
    "Mann 50, Zürich, Anaphylaxie nach der letzten Impfung?",
])
def test_reported_anaphylaxis_stays_read(question, pack_table):
    r = _read(question, pack_table)
    assert r["read"]["patient"].get("severe_vaccine_reaction") is True
    assert _v(r["decision"], "influenza")["pharmacy"]["rule_id"] == "contra.anaphylaxis"


# ---------------------------------------------------------------- a fever postpones any dose, whatever fact is open
def test_the_audit_fever_sentence_reads_not_today_at_first_glance(pack_table):
    r = _read("Mann 30, Zürich, keine Immunschwäche, hat heute 39 Grad Fieber, FSME-Impfung?", pack_table)
    tbe = _v(r["decision"], "tbe")
    assert tbe["status"] == "due_later"
    assert tbe["recommended"]["value"] == "due_later" and tbe["recommended"]["rule_id"] == "contra.acute_illness"
    assert tbe["pharmacy"]["value"] == "due_later" and tbe["pharmacy"]["rule_id"] == "contra.acute_illness"
    assert "Kanton" in tbe["pharmacy"]["reason"] or "ZH" in tbe["pharmacy"]["reason"]
    assert tbe["status_note"] == "contra_acute"


def test_acute_illness_with_an_open_recommendation_keeps_it_open_and_still_asks(pack_table):
    # shingles at 40: the recommendation waits for the immune status; still no dose today
    d = _decide({"acute_illness": True, "age_years": 40, "immunodeficiency": None}, ["herpes_zoster"], pack_table)
    hz = _v(d, "herpes_zoster")
    assert hz["recommended"]["value"] == "needs_info"
    assert hz["pharmacy"]["value"] != "allowed" and "Heute nicht impfen" in hz["pharmacy"]["reason"]
    assert hz["status_note"] == "contra_acute"
    assert d["question"] is not None


def test_acute_illness_never_turns_a_doctor_verdict_into_later(pack_table):
    d = _decide({"acute_illness": True, "age_years": 14, "canton": "LU"}, ["tbe"], pack_table)
    assert _v(d, "tbe")["pharmacy"]["value"] == "doctor_needed"


# ---------------------------------------------------------------- the status clause the counter shows
@pytest.mark.parametrize("patient,vaccine,note", [
    ({"age_years": 30, "canton": "GE", "pregnant": True, "pregnancy_week": 28}, "influenza", "order_pregnancy"),
    ({"age_years": 70, "vaccination_record_available": False}, "herpes_zoster", "order_unknown_status"),
    ({"severe_vaccine_reaction": True, "age_years": 70}, "influenza", "contra_anaphylaxis"),
    ({"age_years": 70}, "influenza", None),
])
def test_status_note_names_the_clause(patient, vaccine, note, pack_table):
    v = _v(_decide(patient, [vaccine], pack_table), vaccine)
    assert v["status_note"] == note


@pytest.mark.parametrize("lang,line", [
    ("de", "Nachholen, fällig seit 15.11.2026"),
    ("fr", "Rattrapage, dû depuis le 15.11.2026"),
    ("en", "Catch-up, due since 15 Nov 2026"),
])
def test_a_catch_up_says_since_when(lang, line, pack_table):
    hist = [{"vaccine": "herpes_zoster", "date": "2026-09-15", "source": "patient", "confirmed": True}]
    v = _v(_decide({"age_years": 67, "history": hist}, ["herpes_zoster"], pack_table, lang), "herpes_zoster")
    assert v["status"] == "catch_up" and v["next_due"] == "2026-11-15"
    assert v["status_text"] == line


def test_an_overdue_booster_says_since_when(pack_table):
    hist = [{"vaccine": "dtp_booster", "date": "2004-04-14", "source": "booklet", "confirmed": True}]
    v = _v(_decide({"age_years": 50, "dt_basic_complete": True, "history": hist}, ["dtp_booster"], pack_table),
           "dtp_booster")
    assert v["status"] == "booster_due"
    assert v["status_text"] == f"Auffrischung fällig seit {'.'.join(reversed(v['next_due'].split('-')))}"


# ---------------------------------------------------------------- I1 answered as a patient fact (a generic counter)
def test_last_dose_unknown_as_a_patient_fact_means_unknown_status(pack_table):
    d = _decide({"age_years": 40, "canton": "BE", "dt_basic_complete": True, "history": [],
                 "last_dose.dtp_booster": "unknown"}, ["dtp_booster"], pack_table)
    v = _v(d, "dtp_booster")
    assert v["recommended"]["rule_id"] == "dtp.rec.unknown_status" and v["status"] == "doctor_needed"


def test_last_dose_date_as_a_patient_fact_is_a_dose_the_patient_states(pack_table):
    d = _decide({"age_years": 40, "canton": "BE", "dt_basic_complete": True, "history": [],
                 "last_dose.dtp_booster": "2012-05-01"}, ["dtp_booster"], pack_table)
    v = _v(d, "dtp_booster")
    assert v["next_due"] == "2032-05-01" and v["recommended"]["rule_id"] == "dtp.rec.25_64"


@pytest.mark.parametrize("key,value", [("last_dose.flu", "2012-05-01"), ("last_dose.dtp_booster", "maybe"),
                                       ("last_dose.dtp_booster", "2027-01-01")])
def test_last_dose_fact_is_checked(key, value, pack_table):
    with pytest.raises(InputError):
        _decide({key: value}, ["dtp_booster"], pack_table)


# ---------------------------------------------------------------- dates that cannot be right
def test_a_confirmed_dose_after_today_is_refused(pack_table):
    hist = [{"vaccine": "dtp_booster", "date": "2027-01-01", "source": "patient", "confirmed": True}]
    with pytest.raises(InputError) as e:
        _decide({"history": hist}, ["dtp_booster"], pack_table)
    assert e.value.field == "patient.history[0].date"


def test_an_exact_dose_date_before_an_exact_birth_date_is_never_counted_in_ask(pack_table):
    # refused like /api/decide refuses it, or (with the reader that asks about it) left out and asked
    q = "Frau geboren am 15.06.1990, Zürich, Tetanus am 14.06.1990 laut Impfausweis, Auffrischung?"
    try:
        r = ask({"question": q}, pack_table)
    except InputError as e:
        assert e.field == "patient.history[0].date"
    else:
        assert not any(h["date"] < "1990-06-15" for h in r["read"]["patient"].get("history", []))
        assert any(o.get("item") == "dose_before_birth" for o in r["read"]["open"])
    # the birth date itself and a year-only dose in the birth year stay accepted
    ask({"question": "Frau geboren am 15.06.1990, Zürich, Tetanus am 15.06.1990 laut Impfausweis, Auffrischung?"},
        pack_table)
    ask({"question": "Frau geboren am 15.06.1990, Zürich, Tetanus 1990, Auffrischung?"}, pack_table)


# ---------------------------------------------------------------- a past word or the next sentence does not cancel a fact
@pytest.mark.parametrize("question", [
    "Woman 70 in Basel, was fine yesterday and has a fever of 39, flu shot?",
    "Frau 70, Basel, war gestern noch gesund und hat 39 Grad Fieber, Grippeimpfung?",
    "Femme 70 ans, Genève, était en forme hier et a 39 de fièvre, vaccin grippe ?",
    "Frau 70, Basel, Fieber? Nie gemessen. Grippeimpfung?",
])
def test_a_fever_now_stays_read_next_to_a_past_word(question, pack_table):
    assert _read(question, pack_table)["read"]["patient"].get("acute_illness") is True


@pytest.mark.parametrize("question", [
    "Mann 70, Basel, Anaphylaxie nach der letzten Impfung? Kein Impfausweis. Grippe?",
    "Mann 70, Basel, Anaphylaxie nach der letzten Impfung? Keine Immunschwäche. Grippe?",
    "Man 70 in Basel, anaphylaxis after a vaccine? No record. Flu shot?",
    "Homme 70 ans, Genève, anaphylaxie après un vaccin ? Non vacciné cette année. Vaccin grippe ?",
])
def test_the_next_sentence_is_no_answer_to_the_question(question, pack_table):
    assert _read(question, pack_table)["read"]["patient"].get("severe_vaccine_reaction") is True
