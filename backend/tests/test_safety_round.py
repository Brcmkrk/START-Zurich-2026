"""Regressions from the pharmacist run and the blind answer key."""
import json

import pytest

from navigator import server
from navigator.ask import ask, extract
from navigator.engine import decide


def _vaccine(decision, name):
    return next(v for v in decision["vaccines"] if v["vaccine"] == name)


def _dtp(patient, table):
    return _vaccine(decide({"patient": {"canton": "BS", "age_years": 30, **patient},
                           "vaccines": ["dtp_booster"]}, table), "dtp_booster")


def test_immunosuppressive_therapy_routes_basel_to_doctor(pack_table, monkeypatch):
    # T01 National_2027!B5, D03 p3 §2.1, and the GSK case brief's doctor cases.
    monkeypatch.delenv("DECISION_LOG", raising=False)
    status, result = server.handle("POST", "/api/ask", json.dumps({
        "question": "Hi, I'm 52, I live in Basel and I take methotrexate for rheumatoid arthritis. "
                    "My last tetanus jab was in 2013. Can I get the flu shot and the shingles vaccine "
                    "today, both in one go?"}).encode())
    assert status == 200
    for name in ("influenza", "herpes_zoster"):
        pharmacy = _vaccine(result["decision"], name)["pharmacy"]
        assert pharmacy["value"] == "doctor_needed"
        assert any(c["doc_id"] == "T01" and "National_2027" in c["section"] for c in pharmacy["citations"])
        assert any(c["doc_id"] == "D03" and c["page"] == 3 for c in pharmacy["citations"])


def test_open_immunodeficiency_holds_pharmacy_verdict(synth_table):
    patient = {"canton": "BS", "age_years": 70, "conditions": [], "pregnant": False,
               "vaccination_record_available": True, "nursing_home_resident": False}
    req = {"patient": patient, "vaccines": ["influenza"]}
    decision = decide(req, synth_table)
    assert _vaccine(decision, "influenza")["pharmacy"]["value"] == "needs_info"
    assert decision["question"]["field"] == "immunodeficiency"
    assert "influenza.pharmacy" in decision["question"]["changes"]
    for immune, verdict in [("none", "allowed"), ("moderate", "doctor_needed"), ("severe", "doctor_needed")]:
        answered = decide({**req, "patient": {**patient, "immunodeficiency": immune}}, synth_table)
        assert _vaccine(answered, "influenza")["pharmacy"]["value"] == verdict


@pytest.mark.parametrize("word", ["immunocompromised", "immunosupprimé", "immungeschwächt", "Immunschwäche",
                                 "methotrexate", "Methotrexat", "méthotrexate", "chemotherapy",
                                 "rheumatoid arthritis"])
def test_reader_routes_stated_immunosuppression_to_doctor(word, synth_table):
    result = ask({"question": f"Basel, 70 years old, {word}. Flu shot?",
                  "patient": {"vaccination_record_available": True, "nursing_home_resident": False}}, synth_table)
    assert _vaccine(result["decision"], "influenza")["pharmacy"]["value"] == "doctor_needed"
    question = result["decision"]["question"]
    assert not question or question["field"] != "immunodeficiency"


@pytest.mark.parametrize("timing,next_date", [({"pregnancy_week": 10}, "2026-12-26"),
                                            ({"pregnancy_week": 10, "pregnancy_day": 3}, "2026-12-23"),
                                            ({"due_date": "2027-07-01"}, "2026-12-24")])
def test_first_trimester_dtpa_is_due_at_13_weeks(timing, next_date, synth_table):
    # D01 p26 §3.1g: second-trimester start, preferred through week 26.
    v = _dtp({"pregnant": True, **timing}, synth_table)
    assert v["recommended"]["value"] == v["status"] == "due_later"
    assert v["next_due"] == next_date
    assert any(c["doc_id"] == "D01" and c["page"] == 26 for c in v["recommended"]["citations"])


@pytest.mark.parametrize("timing", [{"due_date": "2027-01-30"}, {"pregnancy_week": 32}])
def test_dtpa_dated_in_current_pregnancy_is_up_to_date(timing, synth_table):
    # D01 p26 §3.1g and D02 p5 §4.2: one dose per pregnancy.
    patient = {"pregnant": True, **timing}
    for vaccine, dose_date, status in [("Boostrix", "2026-09-26", "up_to_date"),
                                       ("dT", "2026-09-26", "doctor_needed"),
                                       ("Boostrix", "2025-09-26", "doctor_needed")]:
        v = _dtp({**patient, "immunodeficiency": "none", "canton": "TI",
                  "history": [{"vaccine": vaccine, "date": dose_date}]}, synth_table)
        assert v["status"] == status


@pytest.mark.parametrize("phrase", ["Im Heft steht Boostrix in der 24. Woche dieser Schwangerschaft.",
                                    "J'ai reçu Boostrix pendant cette grossesse.",
                                    "I already received Boostrix this pregnancy."])
def test_reader_counts_dtpa_from_this_pregnancy(phrase, synth_table):
    # D01 p26 §3.1g and D02 p5 §4.2.
    result = ask({"question": "Impfapotheke Tessin. Erste Schwangerschaft, 30 Jahre, sonst gesund, "
                              f"heute 32+0, Termin 30. Januar. Ist dTpa fällig? {phrase}"}, synth_table)
    v = _vaccine(result["decision"], "dtp_booster")
    assert v["status"] == "up_to_date"
    assert v["coverage"]["today"]["value"] == "not_covered"


def test_reader_dated_boostrix_retains_pertussis_component(synth_table):
    # D01 p26 §3.1g: the recorded dose needs to contain pertussis.
    result = ask({"question": "Basel, 30 Jahre, schwanger, Termin 30. Januar. "
                              "Letzte Boostrix-Impfung am 26.09.2026. Ist dTpa fällig?"}, synth_table)
    assert _vaccine(result["decision"], "dtp_booster")["status"] == "up_to_date"


@pytest.mark.parametrize("phrase", ["I have not had Boostrix this pregnancy.",
                                    "Did I receive Boostrix this pregnancy?",
                                    "I received Boostrix before this pregnancy.",
                                    "I will get Boostrix this pregnancy."])
def test_reader_does_not_count_unconfirmed_this_pregnancy_dose(phrase):
    assert not extract(phrase)["patient"].get("pertussis_this_pregnancy")


def test_record_presence_does_not_establish_missing_tetanus_doses(pack_table):
    # D01 p21 Table 4 distinguishes incomplete primary vaccination from an unknown history.
    question = ("Bonjour, mon père a 78 ans et habite à Genève. Il n'a jamais été vacciné contre le zona. "
                "Peut-il recevoir aujourd'hui le vaccin contre le zona et son rappel contre le tétanos en même temps ? "
                "Il ne se souvient plus de la date de son dernier rappel.")
    patient = {"vaccination_record_available": True}
    result = ask({"question": question, "patient": patient, "language": "fr"}, pack_table)
    dt = _vaccine(result["decision"], "dtp_booster")
    assert dt["recommended"]["value"] == "needs_info"
    assert dt["pharmacy"]["value"] != "allowed"
    assert result["decision"]["question"]["field"] == "dt_basic_complete"
    complete = ask({"question": question, "patient": {**patient, "dt_basic_complete": True}, "language": "fr"}, pack_table)
    dt = _vaccine(complete["decision"], "dtp_booster")
    assert dt["recommended"]["value"] == "needs_info"
    assert "incomplète" not in dt["recommended"]["reason"]
    assert "dernier" in dt["recommended"]["reason"]


@pytest.mark.parametrize("phrase,age,month", [("seit Juni 64", 64, 6), ("seit Mai 25", 25, 5),
                                              ("Kunde seit Juni 65", 65, 6)])
def test_reader_age_since_birthday_month(phrase, age, month):
    patient = extract(f"Basel, {phrase}. Grippe?")["patient"]
    assert patient["age_years"] == age
    assert patient["birth_month"] == month


def test_reader_date_first_future_birthday():
    patient = extract("Am 1. Januar wird er 16. Basel, Grippe?")["patient"]
    assert patient["birth_date"] == "2011-01-01"


@pytest.mark.parametrize("town,canton", [("Herisau", "AR"), ("Coire", "GR"), ("Chur", "GR"),
                                         ("Bellinzone", "TI"), ("Bellinzona", "TI"), ("Lugano", "TI")])
def test_reader_canton_from_town(town, canton):
    assert extract(f"{town}, 70 Jahre. Grippe?")["patient"]["canton"] == canton


@pytest.mark.parametrize("phrase", ["wandert regelmässig im Urner Wald",
                                    "randonne en forêt dans le canton d'Uri"])
def test_reader_ticino_hiker_has_tbe_exposure(phrase, synth_table):
    # D01 p22 §3.1a includes people who spend time in a risk area.
    result = ask({"question": f"Lugano, 70 Jahre, {phrase}. FSME?"}, synth_table)
    assert result["read"]["patient"]["canton"] == "TI"
    assert result["read"]["patient"]["stays_in_tbe_area"] is True
    assert _vaccine(result["decision"], "tbe")["recommended"]["value"] == "recommended"


def test_reader_resolves_autumn_dose_from_covid_history(synth_table):
    # D01 p16 §1.5e describes the annual autumn/winter dose and the minimum interval.
    result = ask({"question": "Basel, 70 Jahre. Letzte Covid-Impfung im Oktober 2025. "
                              "Wird ihm die Herbstimpfung empfohlen?"}, synth_table)
    assert result["read"]["vaccines"] == ["covid19"]
    assert result["read"]["patient"]["history"] == [
        {"vaccine": "covid19", "date": "2025-10-01", "source": "patient"}]
    assert _vaccine(result["decision"], "covid19")["recommended"]["value"] == "recommended"


@pytest.mark.parametrize("phrase", ["dT-Booster", "rappel dT"])
def test_reader_dt_booster_request(phrase):
    assert extract(f"Genève, 70 ans. {phrase} aujourd'hui ?")["vaccines"] == ["dtp_booster"]


@pytest.mark.parametrize("question", [
    "Pharmacie au Tessin. Première grossesse, 30 ans, 32+0 aujourd'hui, terme le 30 janvier. "
    "Le carnet mentionne Boostrix à 24 semaines de cette grossesse. Faut-il un dTpa ?",
    "Pharmacy in Ticino. First pregnancy, 30 years old, 32+0 today, due 30 January. "
    "The booklet shows Boostrix at 22 weeks of this pregnancy. Is dTpa due?",
])
def test_reader_counts_dtpa_by_pregnancy_week_in_french_and_english(question, synth_table):
    # D01 p26 §3.1g: one dTpa per pregnancy. "à 22 semaines" is a pregnancy week, not a dose at age 22.
    result = ask({"question": question}, synth_table)
    assert result["read"]["patient"].get("pertussis_this_pregnancy") is True
    assert not result["read"]["patient"].get("history")
    assert _vaccine(result["decision"], "dtp_booster")["status"] == "up_to_date"


def test_dose_at_an_age_is_still_read_beside_the_week_guard():
    # the week guard must not stop "Tetanus à 22 ans" from being a dose at age 22
    hist = extract("J'ai 30 ans, Genève. Dernier rappel tétanos à 22 ans.")["patient"].get("history") or []
    assert [h["vaccine"] for h in hist] == ["dT"]


def test_age_in_the_current_pregnancy_is_the_age_now():
    p = extract("Lausanne, deuxième grossesse à 31 ans, 30+2 aujourd'hui.")["patient"]
    assert p.get("age_years") == 31


def test_age_at_a_previous_pregnancy_is_not_the_age_now():
    p = extract("Lausanne, enceinte, grossesse précédente à 27 ans.")["patient"]
    assert p.get("age_years") is None


@pytest.mark.parametrize("text, age, month", [
    ("Delémont, cliente de 58 ans depuis mars, en bonne santé.", 58, 3),
    ("Bern, Kunde seit März 58, gesund.", 58, 3),
])
def test_age_since_a_month_gives_the_birth_month_in_french_and_german(text, age, month):
    p = extract(text)["patient"]
    assert (p.get("age_years"), p.get("birth_month")) == (age, month)


def test_grundserie_komplett_is_a_complete_basic_series():
    assert extract("Mann, 40, Grundserie komplett, letzte Auffrischung mit 20.")["patient"].get("dt_basic_complete") is True


def test_impfheft_means_a_record_is_present():
    assert extract("Schüler, 15, im Impfheft keine FSME-Dosis.")["patient"].get("vaccination_record_available") is True


@pytest.mark.parametrize("text", ["I got Adacel prior to this pregnancy.",
                                  "She had Boostrix earlier than this pregnancy."])
def test_dose_before_this_pregnancy_does_not_count_for_it(text):
    assert not extract("Pregnant, 30. " + text)["patient"].get("pertussis_this_pregnancy")


@pytest.mark.parametrize("text, present", [
    ("Er hat kein Impfheft mehr.", False),
    ("Kein Impfbuch dabei.", False),
    ("Sie hat ihr Impfheft verloren.", False),
    ("Laut Impfheft dT 2016.", True),
    ("Le livret mentionne un rappel dT en 2016.", True),
])
def test_record_words_mean_the_same_in_the_present_lost_and_no_record_checks(text, present):
    assert extract(text)["patient"].get("vaccination_record_available") is present


@pytest.mark.parametrize("text, present", [
    ("Sie hat das Impfbuch beim Umzug verlegt.", False),
    ("J'ai égaré mon carnet de vaccination l'an passé.", False),
    ("You asked for a vaccination record, but he has none.", False),
])
def test_misplaced_or_absent_record_is_no_record(text, present):
    assert extract(text)["patient"].get("vaccination_record_available") is present


@pytest.mark.parametrize("text, counts", [
    ("Pregnant, 29. The clinic note says Boostrix is to be given after this pregnancy.", False),
    ("Schwanger, 29. Boostrix nach der 21. Woche dieser Schwangerschaft erhalten.", True),
    ("Pregnant, due 2 February, got Adacel during this pregnancy.", True),
])
def test_this_pregnancy_dose_timing(text, counts):
    assert bool(extract(text)["patient"].get("pertussis_this_pregnancy")) is counts


@pytest.mark.parametrize("text, field, want", [
    ("Enceinte, 28 SA; première grossesse à 22 ans il y a longtemps.", "age_years", None),
    ("Actuellement enceinte à 35 ans, 25+1 aujourd'hui.", "age_years", 35),
    ("Primary series: incomplete. No record with her.", "dt_basic_complete", False),
    ("Grundserie: komplett.", "dt_basic_complete", True),
    ("La patiente a egare son carnet de vaccination.", "vaccination_record_available", False),
    ("Pregnant now; she had Tdap before the start of this pregnancy.", "pertussis_this_pregnancy", None),
    ("Enceinte; Boostrix reçu avant le début de cette grossesse.", "pertussis_this_pregnancy", None),
])
def test_reader_probe_round_three(text, field, want):
    assert extract(text)["patient"].get(field) == want


@pytest.mark.parametrize("text, field, want", [
    ("Das Heft mit dem Wochenplan liegt vorne. Gibt es hier die Grippeimpfung?", "vaccination_record_available", None),
    ("Mon carnet d'adresses est dans la voiture. Vous faites le vaccin grippe ?", "vaccination_record_available", None),
    ("Mein Ausweis ist verloren. Geht die Grippeimpfung trotzdem?", "vaccination_record_available", None),
    ("No record of my reservation. Can I get a flu shot?", "vaccination_record_available", None),
    ("Die Wartezeit ist 40 Minuten. Grippeimpfung noch möglich?", "age_years", None),
    ("Ticket 41 since April. Flu shot possible?", "age_years", None),
    ("Hepatitis A primary series: complete. Do I need a tetanus booster?", "dt_basic_complete", None),
    ("His record shows no TBE doses yet.", "vaccination_record_available", True),
])
def test_reader_probe_round_four(text, field, want):
    assert extract(text)["patient"].get(field) == want


def test_tdap_is_the_dtpa_booster_and_english_is_detected():
    r = extract("Primary series complete. Am I due for Tdap?")
    assert r["vaccines"] == ["dtp_booster"] and r["language"] == "en"


@pytest.mark.parametrize("text, vaccine, when", [
    ("Laut Ausweis Revaxis am 03.05.2019. Grippe heute möglich?", "dT", "2019-05-03"),
    ("Elle a eu une dose de Repevax le 02/10/2026. Faut-il un rappel ?", "dT", "2026-10-02"),
    ("He remembers a Shingrix dose on 2026-08-30. Is dose two due?", "herpes_zoster", "2026-08-30"),
    ("She got a flu shot on 2026-10-05. Can she get a pneumococcal vaccine?", "influenza", "2026-10-05"),
    ("Pregnant, 30 weeks. She received Tdap this pregnancy on 2026-10-01. Flu shot today?", "dT", "2026-10-01"),
])
def test_reader_probe_round_five_dated_dose_without_last(text, vaccine, when):
    hist = extract(text)["patient"].get("history") or []
    assert [(h["vaccine"], h["date"]) for h in hist] == [(vaccine, when)]


@pytest.mark.parametrize("text", [
    "Boostrix geplant am 20.12.2026. Darf ich heute Grippe impfen?",
    "Keine Grippeimpfung seit dem 01.10.2020. Grippeimpfung heute?",
    "Pas de Shingrix depuis le 01/01/2020. Shingrix possible ?",
    "Geboren am 03.02.1986, Grippeimpfung heute?",
])
def test_reader_probe_round_five_no_dose_from_plans_or_birth_dates(text):
    assert not extract(text)["patient"].get("history")


def test_reader_probe_round_five_past_dose_is_not_a_vaccine_asked():
    r = extract("Laut Impfheft Revaxis am 03.05.2019. Sie hat Asthma. Grippeimpfung heute?")
    assert r["vaccines"] == ["influenza"]


def test_reader_probe_round_five_german_am_and_french_possessive():
    assert extract("Kundin, schwanger in der 30. SSW, letzte Boostrix-Dosis am 01.11.2025. Soll sie heute Boostrix bekommen?")["language"] == "de"
    r = extract("Patient de 61 ans avec son carnet. Il a une BPCO. Grippe aujourd'hui ?")
    assert r["evidence"].get("pregnant") != "son"
