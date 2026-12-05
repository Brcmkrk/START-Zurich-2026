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


# Round six: a date beside a vaccine is a dose only when its clause says the dose was given or recorded, or lists it
# tersely, and says nothing that makes it no dose (a plan, a refusal, a birth or due date, an illness, 'since').
@pytest.mark.parametrize("text", [
    "I had planned to get Shingrix on 2026-08-24, but the appointment was cancelled. Shingrix today?",
    "For the RSV vaccine, DOB 1952-03-14, I live in Chur. RSV here?",
    "Toujours enceinte. Pour le vaccin VRS, 2026-12-02 était la date prévue de l'accouchement. VRS possible ?",
    "I declined the Shingrix dose on 2025-09-18. Can I get Shingrix today?",
    "Elle a refusé Shingrix le 08/09/2026. Shingrix aujourd'hui ?",
    "I recovered from pneumonia on 2025-02-11. RSV vaccine here?",
])
def test_reader_probe_round_six_no_dose(text):
    assert not extract(text)["patient"].get("history")


@pytest.mark.parametrize("text, vaccine, when", [
    ("Am 14.09.2024 wurde mir Shingrix verabreicht. Grippeimpfung heute?", "herpes_zoster", "2024-09-14"),
    ("The clinic gave me a pneumococcal vaccine on 6 May 2023. Shingrix here?", "pneumococcal", "2023-05-06"),
    ("71j, ZH, Tetanus 11.03.2019, Grippe?", "dT", "2019-03-11"),
    ("Mein Impfausweis ist verloren, aber die Grippeimpfung bekam ich am 20.10.2025. Pneumokokken?", "influenza", "2025-10-20"),
])
def test_reader_probe_round_six_dose_in_any_order(text, vaccine, when):
    hist = extract(text)["patient"].get("history") or []
    assert [(h["vaccine"], h["date"]) for h in hist] == [(vaccine, when)]


@pytest.mark.parametrize("text, field, want", [
    ("Ich bin am 12.03.1994 geboren und wohne in Chur. RSV?", "birth_date", "1994-03-12"),
    ("Ich habe keine Milz mehr. Meningokokken ACWY?", "conditions", ["asplenia"]),
    ("Mein Impfausweis ist unauffindbar. Grippe?", "vaccination_record_available", False),
    ("My vaccination record is at home. Shingrix here?", "vaccination_record_available", False),
    ("Enceinte de 29 semaines et 3 jours. VRS ?", "pregnancy_day", 3),
])
def test_reader_probe_round_six_facts(text, field, want):
    assert extract(text)["patient"].get(field) == want


def test_reader_probe_round_six_pneumonia_is_the_illness_and_booster_stays_german():
    assert "pneumococcal" not in extract("I recovered from pneumonia last year. RSV vaccine here?")["vaccines"]
    assert extract("Luzern, 74, Tetanusimpfung am 12.02.2020 bekommen. RSV-Booster möglich?")["language"] == "de"


# Round seven (blind probe set, dev half): doses in written-out dates and in either order, the vaccine named before a
# date wins it, a vaccine named only in a past or refused dose is not one asked about, and ages and sexes in short notes.
@pytest.mark.parametrize("text, doses", [
    ("Die letzte FSME-Dosis war am 9. Mai 2017. FSME heute?", [("tbe", "2017-05-09")]),
    ("Her last pertussis shot was Boostrix on 21 February 2023. Flu jab OK?", [("dT", "2023-02-21")]),
    ("Le 11.09.2025, une dose de Spikevax a été administrée. Grippe possible ?", [("covid19", "2025-09-11")]),
    ("She had TBE vaccines on 02.06.2022 and Shingrix on 3 March 2024. Anything for ticks?",
     [("tbe", "2022-06-02"), ("herpes_zoster", "2024-03-03")]),
    ("Hx: Shingrix #1 14.05.2026, flu 28 Sep 2025. Q: Shingrix #2 today?",
     [("herpes_zoster", "2026-05-14"), ("influenza", "2025-09-28")]),
    ("Grippe faite le 17 octobre 2025, rappel diTePer le 4 mai 2016. Zona ?", [("influenza", "2025-10-17"), ("dT", "2016-05-04")]),
    ("Covid-Impfung hatte sie am 11.01.2022. RSV heute?", [("covid19", "2022-01-11")]),
])
def test_reader_round_seven_doses(text, doses):
    hist = extract(text)["patient"].get("history") or []
    assert sorted((h["vaccine"], h["date"]) for h in hist) == sorted(doses)


@pytest.mark.parametrize("text, vaccines", [
    ("Er hat Prevenar am 09.11.2025 abgelehnt. Grippe und Covid heute?", ["influenza", "covid19"]),
    ("Flu jab is booked for 12 December 2026. Is Prevenar 20 fine today?", ["pneumococcal"]),
    ("Vacciné covid le 03.10.2025. Can he get Arexvy and a covid booster today?", ["rsv", "covid19"]),
    ("Möchte heute Grippe. Shingrix-Termin abgesagt. Kann ich heute beides geben?", ["influenza", "herpes_zoster"]),
    ("She already received her Boostrix in this pregnancy. Can I give the flu vaccine today?", ["influenza"]),
])
def test_reader_round_seven_vaccines_asked(text, vaccines):
    assert extract(text)["vaccines"] == vaccines


@pytest.mark.parametrize("text, field, want", [
    ("Herr Brunner (63) aus Olten. Grippe?", "age_years", 63),
    ("old lady 91 from Riehen, flu today?", "age_years", 91),
    ("Pat. 70 J., m, Baden. Grippe?", "pregnant", False),
    ("Mr 69ans Bienne, grippe ?", "pregnant", False),
    ("Résident d'un EMS, 90 ans. La grippe pour lui ?", "pregnant", False),
    ("Kundin aus Bulle, 50. Grippe?", "canton", "FR"),
    ("A woman from Altdorf, 42. Flu?", "canton", "UR"),
    ("Retired, no spleen problems, flu?", "conditions", None),
    ("She had her spleen removed in 2019. MenACWY?", "conditions", ["asplenia"]),
    ("Her vaccination booklet can't be found. Flu?", "vaccination_record_available", False),
    ("Elle n'a pas son carnet sur elle. Grippe ?", "vaccination_record_available", False),
    ("Grippe am 14.10.2025 laut Patient. Pneumokokken heute?", "vaccination_record_available", None),
    ("Hatte eine Lungenentzündung und ist wieder gesund. Grippe?", "conditions", None),
])
def test_reader_round_seven_facts(text, field, want):
    assert extract(text)["patient"].get(field) == want


def test_reader_round_seven_pertussis_this_pregnancy_with_a_but():
    assert extract("Pregnant, 30 weeks. She received Boostrix earlier in this pregnancy, but the date was not noted. "
                   "Flu today?")["patient"].get("pertussis_this_pregnancy") is True
    assert extract("Schwanger, 30. SSW. Sie hat aber Boostrix in dieser Schwangerschaft nicht bekommen. Grippe?")[
        "patient"].get("pertussis_this_pregnancy") is None


# Round 8: a fact the text does not state is never read as one (a relative's dose, a refused or planned shot,
# an illness, a titer, a birth date) and a coordinated second date keeps its vaccine.
@pytest.mark.parametrize("text, doses", [
    ("Ich bekam am 03.04.2018 Boostrix und am 21.10.2025 die Grippeimpfung. Tetanus heute?",
     [("dT", "2018-04-03"), ("influenza", "2025-10-21")]),
    ("On 2 November 2024 I had the flu jab and on 14 June 2020 Boostrix. Shingles today?",
     [("influenza", "2024-11-02"), ("dT", "2020-06-14")]),
    ("He got Shingrix on 5 August 2025 and 9 October 2025. Flu today?",
     [("herpes_zoster", "2025-08-05"), ("herpes_zoster", "2025-10-09")]),
    ("Shingrix am 02.02.2025 und am 30.04.2025 erhalten. Grippe?",
     [("herpes_zoster", "2025-02-02"), ("herpes_zoster", "2025-04-30")]),
    ("Received Shingrix dose 1 on 2026-08-15. Second dose due? Flu too?", [("herpes_zoster", "2026-08-15")]),
    ("Mein Bruder hat am 11.05.2024 Shingrix bekommen. Ich bin 66, Gürtelrose heute?", []),
    ("Mon frère, 70 ans, a reçu Shingrix le 07/03/2024. J'ai 63 ans, le zona pour moi ?", []),
    ("Die FSME-Impfung am 04.09.2025 habe ich abgelehnt. Grippe heute?", []),
    ("I declined the covid booster on 01/10/2025. Flu today?", []),
    ("Last tetanus titer on 12/03/2025. Tetanus booster possible?", []),
    ("Dernière sérologie tétanos le 15/01/2025. Rappel possible ?", []),
    ("I caught the flu on 3 January 2025. Can I get a tetanus booster?", []),
    ("Been putting off my second shingles shot since 01/09/2025. Flu today?", []),
    ("My daughter was born on 04/04/2004. I'm 60. Flu shot?", []),
])
def test_reader_round_eight_doses(text, doses):
    hist = extract(text)["patient"].get("history") or []
    assert sorted((h["vaccine"], h["date"]) for h in hist) == sorted(doses)


@pytest.mark.parametrize("text, field, want", [
    ("Meine Identitätskarte ist im Auto, geht die Grippeimpfung trotzdem? Asthma habe ich keins.", "conditions", None),
    ("Meine Identitätskarte ist im Auto, geht die Grippeimpfung trotzdem?", "vaccination_record_available", None),
    ("J'ai mon carnet de rendez-vous pour la grippe. Possible aujourd'hui ?", "vaccination_record_available", None),
    ("My son was born on 01/02/2003. I am 61. Flu?", "age_years", 61),
])
def test_reader_round_eight_facts(text, field, want):
    assert extract(text)["patient"].get(field) == want


def test_reader_round_eight_relatives_dose_is_not_the_patients_age():
    p = extract("I am 59 and want the shingles vaccine. My brother, 71, got Shingrix on 02/02/2024.")["patient"]
    assert p.get("age_years") == 59
    assert not p.get("history")


# Round 8b: a stated history counts as a known vaccination status unless the patient only recalls it; an ordinal
# pregnancy week is the week in progress (completed weeks one less) in every language
@pytest.mark.parametrize("text, want", [
    ("Uri, Mann, 50, letzte dT vor 12 Jahren. Booster?", True),
    ("Jura, Kundin 66, nie gegen Gürtelrose geimpft. Shingrix?", True),
    ("Grippe am 10.10.2025 laut Kundin. Pneumokokken heute?", None),
    ("Flu shot in October 2025, she says. Pneumococcal today?", None),
    ("Monsieur 70 ans, grippe ?", None),
])
def test_reader_round_eight_stated_status(text, want):
    assert extract(text)["patient"].get("vaccination_record_available") is want


@pytest.mark.parametrize("text, week", [
    ("Enceinte, 31e semaine. Grippe ?", 30),
    ("pregnant, 31st week, flu?", 30),
    ("31. SSW, Grippe?", 30),
    ("31 weeks pregnant, flu?", 31),
])
def test_reader_round_eight_ordinal_pregnancy_week(text, week):
    p = extract(text)["patient"]
    assert p.get("pregnant") is True and p.get("pregnancy_week") == week


@pytest.mark.parametrize("text, vaccines", [
    ("40 Jahre, Bern, frische Schnittwunde, letzte Tetanus 2013, Grippe?", ["dtp_booster", "influenza"]),
    ("cut on the hand today, last tetanus shot 2011, flu as well?", ["dtp_booster", "influenza"]),
    ("40 Jahre, Bern, letzte Tetanus 2013, Grippe?", ["influenza"]),
])
def test_reader_round_eight_wound_keeps_tetanus(text, vaccines):
    assert extract(text)["vaccines"] == vaccines


# Round 9: a relative's pregnancy is not the patient's; a lost or forgotten booklet in more wordings; an illness beside a
# date is no dose; pregnancy written only as 'SA', 'N+D' or a due date; terse ages
@pytest.mark.parametrize("text, field, want", [
    ("Man, 72, Chur, COPD. Arexvy? His partner is 29 weeks pregnant.", "pregnant", False),
    ("Herr 66, Grippe? Seine Tochter ist schwanger.", "pregnant", False),
    ("Frau Keller 40, den Impfausweis findet sie nicht mehr. Grippe?", "vaccination_record_available", False),
    ("70j, m, het s Impfbüechli dihei vergässe. Grippe?", "vaccination_record_available", False),
    ("Mme Favre, 26 SA, Sion. Grippe ?", "pregnant", True),
    ("Woman, 35, 25+3, flu today?", "pregnancy_week", 25),
    ("Mme 29 ans, terme prévu le 10.03.2027. Coqueluche ?", "due_date", "2027-03-10"),
    ("pt 61 m Bern, flu?", "age_years", 61),
    ("Pat w 52 Chur, Grippe?", "age_years", 52),
    ("44F Zug, flu?", "age_years", 44),
])
def test_reader_round_nine_facts(text, field, want):
    assert extract(text)["patient"].get(field) == want


@pytest.mark.parametrize("text", [
    "Elle a fait une coqueluche le 05.09.2026, confirmée par PCR. Abrysvo ?",
    "Mann 71, Lungenentzündung am 4. März 2026 und Covid am 9. Juli 2026. Pneumokokken?",
])
def test_reader_round_nine_illness_is_no_dose(text):
    assert not extract(text)["patient"].get("history")


# Round 10: date-then-vaccine lists, a relative's or partner's facts, lay words for conditions the engine knows, a dated
# recent infarct, 'only about X', due dates written month first
@pytest.mark.parametrize("text, want", [
    ("Laut Impfausweis: 02.09.2024 Pneumokokken, 11.10.2024 Grippe. Covid?",
     [("influenza", "2024-10-11"), ("pneumococcal", "2024-09-02")]),
    ("Card shows 5 Oct 2025 flu, 19 Oct 2025 RSV. Covid?", [("influenza", "2025-10-05"), ("rsv", "2025-10-19")]),
    ("Tetanus 12.03.2019, Grippe 01.10.2025 laut Impfausweis. Covid?", [("dT", "2019-03-12"), ("influenza", "2025-10-01")]),
])
def test_reader_round_ten_date_first_lists(text, want):
    got = sorted((h["vaccine"], h["date"]) for h in extract(text)["patient"].get("history") or [])
    assert got == want


@pytest.mark.parametrize("text, field, want", [
    ("pt 61 m Thun, Frau schwanger 28+1. Keuchhusten für ihn?", "pregnant", False),
    ("Mi Mueter wohnt im Altersheim. I bi 45. Grippe?", "nursing_home_resident", None),
    ("I work at a nursing home in Basel, 39. Flu?", "nursing_home_resident", None),
    ("My wife has asthma. I am 50, flu?", "conditions", None),
    ("Mon fils a 17 ans, enceinte? non. Pour moi le rappel coqueluche, j'ai 44 ans.", "age_years", 44),
    ("Pregnant, due March 3, 2027. Pertussis?", "due_date", "2027-03-03"),
    ("Kundin schwanger, Termin 12. Mai 2027. Keuchhusten?", "due_date", "2027-05-12"),
    ("Ich muss zur Blutwäsche, 3x pro Woche. RSV?", "conditions", ["dialysis"]),
    ("J'ai reçu un rein il y a 4 ans. Zona ?", "conditions", ["transplant"]),
    ("On m'a enlevé la rate en 2001. Pneumocoque ?", "conditions", ["asplenia"]),
    ("Spleen was taken out after a crash. MenACWY?", "conditions", ["asplenia"]),
    ("Patient aged 47, coeliac disease. Flu?", "conditions", ["celiac"]),
    ("Sie hat ein Cochleaimplantat. Pneumokokken?", "conditions", ["cochlear_implant"]),
    ("HIV, CD4 150. Shingles?", "conditions", ["hiv_cd4_low"]),
    ("Herzinfarkt am 03.03.2026. Covid?", "conditions", ["mi_last_12_months"]),
    ("Herzinfarkt am 03.03.2019. Covid?", "conditions", ["post_mi"]),
    ("Patient aged 39, flu?", "age_years", 39),
    ("I bi 70 und wott d Grippeimpfig.", "age_years", 70),
    ("Impfstatus unbekannt, 50 Jahre. Grippe?", "vaccination_record_available", False),
    ("Carnet introuvable. Rappel tétanos ?", "vaccination_record_available", False),
])
def test_reader_round_ten_facts(text, field, want):
    assert extract(text)["patient"].get(field) == want


@pytest.mark.parametrize("text, vaccines", [
    ("Im Impfheft: 01.09.2025 Pneumokokken, 02.10.2025 Grippe, beides verabreicht. Grippe diesen Winter fällig?", ["influenza"]),
    ("FSME-Grundimmunisierung vollständig. Die Kundin fragt nur nach der Gürtelroseimpfung.", ["herpes_zoster"]),
])
def test_reader_round_ten_vaccines_asked(text, vaccines):
    assert extract(text)["vaccines"] == vaccines


def test_reader_round_ten_pertussis_in_plain_words():
    p = extract("Enceinte, terme 2027-03-01. Vaccin coqueluche reçu pendant cette grossesse. RSV ?")["patient"]
    assert p.get("pertussis_this_pregnancy") is True


# Round 11: more lay words, a dated infarct written before the word, '+ N j' is days, 'from the record', male self
# descriptions beside a pregnant partner, a relative's age when the patient is someone else, 'both' over two asked
@pytest.mark.parametrize("text, field, want", [
    ("Am 2.11.2026 hatte ich einen Herzinfarkt. Covid?", "conditions", ["mi_last_12_months"]),
    ("On m'a greffé un foie. Zona ?", "conditions", ["transplant"]),
    ("Depuis mon attaque cérébrale je marche mal. Grippe ?", "conditions", ["stroke"]),
    ("Grossesse 22 SA + 4 j, 30 ans. Coqueluche ?", "age_years", 30),
    ("Customer aged 61, flu?", "age_years", 61),
    ("My partner is pregnant. I'm her husband. Pertussis for me?", "pregnant", False),
    ("Mini Frou isch schwanger, i bi 38 als werdende Vater. Keuchhuste?", "pregnant", False),
    ("Ma cliente vit seule. Son frère, 80 ans, l'accompagne. Grippe ?", "age_years", None),
    ("No idea what jabs I've had. TBE?", "vaccination_record_available", False),
    ("Schwanger, Keuchhusten in dieser Schwangerschaft am 10.11.2026 geimpft. Grippe?", "pertussis_this_pregnancy", True),
])
def test_reader_round_eleven_facts(text, field, want):
    assert extract(text)["patient"].get(field) == want


def test_reader_round_eleven_from_the_record():
    got = extract("From the vaccination entries: 15 Sep 2021, pneumococcal shot. Shingles today?")
    assert [(h["vaccine"], h["date"]) for h in got["patient"]["history"]] == [("pneumococcal", "2021-09-15")]
    assert got["vaccines"] == ["herpes_zoster"]


def test_reader_round_eleven_both_of_two_asked():
    got = extract("Impfausweis: 12.02.2016 Revaxis. Er fragt zuerst nach FSME, dann nach Grippe. Beides hier machbar?")
    assert got["vaccines"] == ["tbe", "influenza"]


# Round 11: any Swiss municipality after a place word sets the canton; ordinary words, shared names and a relative's
# place do not
@pytest.mark.parametrize("text, want", [
    ("Wohnt in Frutigen, 50 Jahre. Grippe?", "BE"),
    ("I bi 41, wohne z Frutige. Grippe?", "BE"),
    ("J'habite au Landeron. Zona ?", "NE"),
    ("Customer from Walenstadt, 70. RSV?", "SG"),
    ("Patiente domiciliée à Moutier. Grippe ?", "JU"),
    ("Habite à Corgémont, 60 ans. Grippe ?", "BE"),
    ("Vaccin à court terme possible ? 40 ans.", None),
    ("Wohnt in Buchs, 50 Jahre. Grippe?", None),
    ("I'm 52. Dad lives in Muri bei Bern. Shingles for me?", None),
])
def test_reader_round_eleven_place(text, want):
    assert extract(text)["patient"].get("canton") == want


def test_places_table_is_complete():
    from navigator.places import MUNICIPALITIES, AMBIGUOUS
    assert len(set(MUNICIPALITIES.values())) == 26
    assert MUNICIPALITIES["moutier"] == "JU" and "court" not in MUNICIPALITIES and "buchs" in AMBIGUOUS


# Round 12: a relative's facts stay off the patient; the home town decides the canton; doses dated relative to today
@pytest.mark.parametrize("text, absent", [
    ("Ich wohne in Thun. Mein Vater, 84, lebt im Altersheim. Kann ich mich gegen Grippe impfen lassen?",
     ["age_years", "nursing_home_resident"]),
    ("Ma fille habite à Sion. Elle a 9 ans et du diabète. Pour moi, le vaccin grippe est possible ?",
     ["age_years", "conditions", "canton"]),
    ("Woman from Aarau. Her baby was born on 3 March 2025. Is a tetanus booster due for her?", ["birth_date"]),
    ("J'habite à Nyon. Est-ce qu'il me faut le vaccin contre le zona ?", ["pregnant"]),
])
def test_reader_round_twelve_relative_facts(text, absent):
    patient = extract(text)["patient"]
    assert not any(patient.get(f) for f in absent), patient


@pytest.mark.parametrize("text, want", [
    ("I live in Fideris. The hospital in Zurich removed my spleen. ACWY?", "GR"),
    ("Monsieur habite à Cevio. Il passe Noël à Leysin. Grippe ?", "TI"),
    ("Hallau ist mein Wohnort. Grippe?", "SH"),
    ("Giswil resident, 69. Pneumococcal?", "OW"),
    ("Patiente de 72 ans, domiciliée en EMS à Lausanne. VRS ?", "VD"),
])
def test_reader_round_twelve_home_town(text, want):
    assert extract(text)["patient"].get("canton") == want


@pytest.mark.parametrize("text, want", [
    ("Gestern hier gegen Grippe geimpft. Heute Covid?", [("influenza", "2026-12-04")]),
    ("Elle a reçu le vaccin grippe hier. Covid aujourd'hui ?", [("influenza", "2026-12-04")]),
    ("I had my flu shot two days ago. Covid today?", [("influenza", "2026-12-03")]),
    ("Ma soeur a reçu le vaccin grippe hier. Et pour moi ?", []),
    ("Ich war gestern hier. Grippe?", []),
    ("On her record: 16 Oct 2025 pneumococcal vaccine given, 18 Nov 2026 RSV appointment cancelled. RSV today?",
     [("pneumococcal", "2025-10-16")]),
])
def test_reader_round_twelve_dose_dates(text, want):
    got = extract(text)["patient"].get("history", [])
    assert [(h["vaccine"], h["date"]) for h in got] == want


@pytest.mark.parametrize("text, want", [
    ("Mis Impfbüechli findi nüme. Zecke?", False),
    ("She left her vaccination card on the kitchen table. Shingles?", False),
    ("Don't know her vaccination status. Flu?", False),
    ("Client says she's pregnant. Record in hand: 14 Nov 2024 flu given. RSV?", True),
    ("The discharge note says she had Boostrix on 18 October 2023. Tetanus due?", True),
    ("Cliente vaccinée contre la grippe en octobre 2025. Grippe cet hiver ?", True),
    ("Sie ist nicht gegen Grippe geimpft. Grippe heute?", None),
    ("She says she had a flu shot on 3 October 2025. Covid?", None),
])
def test_reader_round_twelve_record(text, want):
    assert extract(text)["patient"].get("vaccination_record_available") == want


@pytest.mark.parametrize("text, want", [
    ("Pat. 24+3 schwanger. Gestern Boostrix erhalten. RSV?", True),
    ("Enceinte, terme le 15.03.2027, Boostrix reçu le 02.12.2026. VRS ?", True),
    ("Schwanger 30. SSW. Boostrix am 07.06.2022 in der letzten Schwangerschaft. Keuchhusten?", None),
    ("33F 29 weeks pregnant, Td on 18 November 2026. Whooping cough?", None),
])
def test_reader_round_twelve_pertussis_by_date(text, want):
    assert extract(text)["patient"].get("pertussis_this_pregnancy") == want


def test_reader_round_twelve_vaccines_asked():
    assert extract("Impfausweis: Shingrix am 03.02.2025 und 14.04.2025 erhalten. Welche Impfungen sind jetzt fällig?")["vaccines"] == []
    assert extract("Her dad had his pneumococcal jab on 14 May 2025. She wants the same jab. OK?")["vaccines"] == ["pneumococcal"]
    assert extract("Son diabète lui a abîmé les reins. Pneumocoque ?")["patient"]["conditions"] == ["diabetes_organ"]
    assert extract("Date of birth 5 Dec 1961. Shingles?")["patient"]["birth_date"] == "1961-12-05"


# round thirteen: a partner's pregnancy week, a relative's entry list, kidney values, weekday doses, home towns
def test_reader_round_thirteen_male_partner_week_is_not_his():
    p = extract("Er wohnt in Aarau und wird Vater. Seine Partnerin ist in der 30. SSW. Keuchhusten für ihn?")["patient"]
    assert p.get("pregnant") is False and "pregnancy_week" not in p


def test_reader_round_thirteen_relative_entry_list():
    p = extract("Kundin aus Chur. Im Heft steht «Sohn, geb. 03.03.2018, Boostrix 01.09.2024». Ihr eigener Ausweis ist nicht da. Tetanus?")["patient"]
    assert "birth_date" not in p and "history" not in p


@pytest.mark.parametrize("text, want", [
    ("Letter says eGFR 22. Pneumococcal?", ["ckd_stage4"]),
    ("Le DFG reste à 41 depuis un an. Covid ?", ["ckd"]),
    ("eGFR seit Jahren bei 27. Grippe?", ["ckd_stage4"]),
    ("GFR unter 30. Grippe?", ["ckd_stage4"]),
    ("eGFR 30. Grippe?", ["ckd"]),
    ("Chronic kidney disease, stage four. RSV?", ["ckd_stage4"]),
    ("Crise cardiaque en octobre 2026. Covid ?", ["mi_last_12_months"]),
])
def test_reader_round_thirteen_conditions(text, want):
    assert extract(text)["patient"].get("conditions") == want


def test_reader_round_thirteen_normal_gfr_is_no_condition():
    assert not extract("eGFR 85, sonst gesund. Grippe?")["patient"].get("conditions")


@pytest.mark.parametrize("text, want", [
    ("Wir haben ihr am Mittwoch letzter Woche die Grippeimpfung gegeben. Covid?", [("influenza", "2026-11-25")]),
    ("Covid-Impfung letzte Woche Montag erhalten. Grippe?", [("covid19", "2026-11-23")]),
    ("Vaccin grippe fait le mardi de la semaine dernière. Covid ?", [("influenza", "2026-11-24")]),
    ("We gave him a flu shot on the thursday of last week. RSV?", [("influenza", "2026-11-26")]),
    ("Had Boostrix last Wednesday. Flu?", [("dT", "2026-12-02")]),
    ("We gave a COVID shot three days ago and a flu shot yesterday. Shingles?", [("covid19", "2026-12-02"), ("influenza", "2026-12-04")]),
    ("Chart lists the flu vaccine as given yesterday and the RSV appointment as cancelled. RSV?", [("influenza", "2026-12-04")]),
    ("Grippe am 03.11.2026 erhalten, Covid letzte Woche geplant. Covid?", [("influenza", "2026-11-03")]),
    ("Zoster shots given on 10 February and 14 April, both in 2025. Pneumococcal?", [("herpes_zoster", "2025-02-10"), ("herpes_zoster", "2025-04-14")]),
    ("Her file lists TBE on 2024-03-02 and 2024-04-06. Next TBE?", [("tbe", "2024-03-02"), ("tbe", "2024-04-06")]),
    ("Carnet : 02.10.2025 vaccin Covid, 02.10.2025 vaccin grippe. Covid ?", [("covid19", "2025-10-02"), ("influenza", "2025-10-02")]),
    ("Vorletztes Jahr Lungenentzündung, am 03.03.2025 entlassen. Pneumokokken?", []),
])
def test_reader_round_thirteen_dose_dates(text, want):
    got = extract(text)["patient"].get("history", [])
    assert [(h["vaccine"], h["date"]) for h in got] == want


@pytest.mark.parametrize("text, want", [
    ("Keuchhustenimpfung laut Dossier 2022. Grippe?", True),
    ("J'ai son carnet devant moi, sans vaccin grippe. Grippe ?", True),
    ("From her chart: pneumococcal jab in 2024. RSV?", True),
    ("The file says he was never vaccinated against TBE. TBE?", True),
    ("Der Hausarzt bestätigt die Grippeimpfung vom Oktober. Covid?", True),
    ("de impfuuswiis liit dihei. grippe?", False),
    ("Sa sœur lui prête son carnet. La patiente a oublié le sien. Zona ?", False),
    ("homme 50 ans plus de carnet. grippe ?", False),
    ("Elle ne sait pas si elle a été vaccinée contre le tétanos. Rappel ?", False),
    ("Left her yellow vaccination book at home. Shingles?", False),
    ("Er findet seinen eigenen Ausweis nicht. Tetanus?", False),
    ("s impfbüechli isch verlore. zecke?", False),
])
def test_reader_round_thirteen_record(text, want):
    assert extract(text)["patient"].get("vaccination_record_available") == want


@pytest.mark.parametrize("text, want", [
    ("min vater wohnt z wil ich wohne z teufe. grippe?", "AR"),
    ("Cliente, habite à Saxon. Grippe ?", "VS"),
    ("Pour une cliente des Genevez : grippe ?", "JU"),
    ("Cliente de Monthey, séjour prévu à Davos en février. Tiques ?", "VS"),
    ("She moved from Zug to Lugano and lives there now. Flu?", "TI"),
    ("Kundin aus Heiden. Grippe?", "AR"),
])
def test_reader_round_thirteen_home_town(text, want):
    assert extract(text)["patient"].get("canton") == want


@pytest.mark.parametrize("text, field, want", [
    ("e maa vo Sursee, 64i. grippe?", "age_years", 64),
    ("70F, born 05 Dec 1956. Shingles?", "age_years", 70),
    ("Enceinte de trente-deux semaines révolues. Coqueluche ?", "pregnancy_week", 32),
    ("27 completed weeks pregnant. Flu?", "pregnancy_week", 27),
])
def test_reader_round_thirteen_numbers(text, field, want):
    assert extract(text)["patient"].get(field) == want


def test_reader_round_thirteen_vaccines_and_relatives():
    assert extract("His brother had a whooping cough jab on 3 May 2026. When should my patient get his?")["vaccines"] == ["dtp_booster"]
    assert extract("It records a tetanus shot in 2016 and a flu shot in October 2025. What is due?")["vaccines"] == []
    p = extract("Her dad, who is 80, has COPD. My patient lives in Sion and has asthma. Flu?")["patient"]
    assert p.get("conditions") == ["asthma"]
    assert extract("Cliente de Sion. Elle a reçu un rein de sa sœur. Pneumocoques ?")["patient"].get("conditions") == ["transplant"]


# --- round 14: pharmacist shorthand at the counter ---------------------------------------------------------------
from navigator.ask import extract as _x14


def test_shorthand_leading_age_before_canton():
    assert _x14("55 ZH Grippe + Gürtelrose bezahlt?")["patient"]["age_years"] == 55
    assert _x14("F 32 VD, 24 SA, coqueluche + VRS ?")["patient"]["age_years"] == 32
    assert _x14("Herzinfarkt vor 3 Jahren, 60 ZH Covid")["patient"]["age_years"] == 60


def test_shorthand_pregnancy_week_is_not_an_age():
    p = _x14("Frau, 30, BS, 34. SSW, RSV, bezahlt?")["patient"]
    assert p["age_years"] == 30 and p["pregnancy_week"] == 33


def test_shorthand_birth_date_is_not_a_dose():
    p = _x14("geb. 01.06.1982 BS Starrkrampf-Auffrischung Td 01.03.2007 bezahlt?")["patient"]
    assert p["birth_date"] == "1982-06-01"
    assert [h["date"] for h in p["history"]] == ["2007-03-01"]


def test_shorthand_symptomatic_khk():
    assert "ischemic_heart_symptomatic" in _x14("Mann 50 BS, Covid? sympt. KHK")["patient"]["conditions"]
    assert "ischemic_heart_symptomatic" in _x14("50 BS Covid symptomatische KHK")["patient"]["conditions"]
    assert "ischemic_heart_symptomatic" not in _x14("KHK, 70 BE Grippe")["patient"].get("conditions", [])


def test_recent_infarct_in_relative_time():
    assert _x14("geb. 18.11.1976 BS Covid Herzinfarkt vor 4 Monaten")["patient"]["conditions"] == ["mi_last_12_months"]
    assert _x14("Herzinfarkt vor 3 Jahren, 60 ZH Covid")["patient"]["conditions"] == ["post_mi"]


def test_bnp_short_and_long_forms():
    assert _x14("50 BS Covid Herzinsuffizienz NYHA II, BNP erhöht")["patient"]["heart_failure_covid_criterion"] is True
    assert _x14("50 BS Covid Herzinsuffizienz NYHA II, NT-proBNP 300")["patient"]["heart_failure_covid_criterion"] is True


def test_named_pneumococcal_conjugate_keeps_its_product():
    h = _x14("70 ZH Pneumokokken, Prevenar 13 02.06.2024")["patient"]["history"]
    assert h == [{"vaccine": "PCV13", "date": "2024-06-02", "source": "patient"}]
    assert _x14("70 ZH Pneumokokken Prevenar 02.06.2024")["patient"]["history"][0]["vaccine"] == "pneumococcal"


def test_round14_shorthand_language():
    """Pharmacist shorthand has no function words; the answer still comes back in the language it was typed in."""
    from navigator.ask import ask
    cases = {"34 weeks pregnant, Bern, BE, whooping cough + RSV, here?": "en",
             "Woman, 67, ZH, flu + shingles, covered?": "en",
             "Frau, 67, ZH, Grippe + Gürtelrose, bezahlt?": "de",
             "Mann, 70, BE, Grippe, Covid": "de",
             "Femme, 67, VD, grippe + zona, remboursé ?": "fr",
             "Homme, 70, GE, grippe, covid": "fr"}
    for q, lang in cases.items():
        assert ask({"question": q})["language"] == lang, q


# Confirmed reader findings from the pharmacist replay.
def _counter_result(question, vaccine, table, patient=None):
    result = ask({"question": question, "vaccines": [vaccine], "patient": patient or {}}, table)
    return result, _vaccine(result["decision"], vaccine)


def _assert_no_dose_now(result, status):
    assert result["status"] == status
    assert result["coverage"]["today"]["value"] == "not_covered"


@pytest.mark.parametrize("question", [
    "Patientin 31, 32+0 SSW, ET 28.01.2027, in der letzten Schwangerschaft 2025 Abrysvo bekommen, ZH",
    "Femme 30 ans, enceinte 34 SA, terme 15.01.2027, a reçu Abrysvo lors de sa précédente grossesse, Genève",
    "Pregnant 34 weeks, had Abrysvo in her first pregnancy in 2024, due Feb 2 2027, wants RSV, 30 yo, Bern",
])
def test_r14_00_prior_maternal_rsv(question, pack_table):
    _, v = _counter_result(question, "rsv", pack_table)
    assert v["recommended"]["rule_id"] == "rsv.rec.maternal_once"
    _assert_no_dose_now(v, "not_recommended")
    _, v = _counter_result("Frau 31, SSW 34, ET 16.01.2027, Abrysvo? ZH", "rsv", pack_table)
    assert v["recommended"]["value"] == "recommended"
    old_pregnancy = extract("Frau 31, Abrysvo in der letzten Schwangerschaft bekommen, Grippe? ZH")
    assert old_pregnancy["patient"].get("pregnant") is not True


@pytest.mark.parametrize("question", [
    "Frau 31, SSW 35, ET Mitte Januar, Boostrix schon in SSW 22 bekommen, Abrysvo? ZH",
    "Mme 31 ans, 26e semaine, coqueluche déjà faite à 20 SA, grippe ? Valais",
    "Frau 31, SSW 35, Boostrix am 3.9.2026, Abrysvo? ZH",
])
def test_r14_01_pertussis_already_given_this_pregnancy(question, pack_table):
    r, v = _counter_result(question, "dtp_booster", pack_table)
    assert r["read"]["patient"]["pertussis_this_pregnancy"] is True
    _assert_no_dose_now(v, "up_to_date")


def test_r14_02_pertussis_needs_gestational_week(pack_table):
    for q in ("Frau 31, im 2. Monat schwanger, Keuchhusten-Impfung, BE",
              "Frau 30, schwanger, Boostrix? ZH"):
        r, v = _counter_result(q, "dtp_booster", pack_table)
        assert r["decision"]["question"]["field"] == "pregnancy_week"
        assert v["recommended"]["value"] == v["coverage"]["today"]["value"] == "needs_info"
    _, v = _counter_result("Frau 30, SSW 8, Boostrix? ZH", "dtp_booster", pack_table)
    _assert_no_dose_now(v, "due_later")
    _, v = _counter_result("Frau 30, SSW 20, Boostrix? ZH", "dtp_booster", pack_table)
    assert v["recommended"]["value"] == "recommended"


def test_r14_03_postpartum_is_not_current_pregnancy(pack_table):
    base = "Frau 29, gestern Kaiserschnitt, Grippe und Keuchhusten? ZH"
    for q in (base + ", in der Schwangerschaft nicht geimpft", base):
        r = ask({"question": q}, pack_table)
        assert r["read"]["patient"]["pregnant"] is False
        assert _vaccine(r["decision"], "influenza")["recommended"]["rule_id"] == "flu.rec.postpartum"
        assert _vaccine(r["decision"], "dtp_booster")["recommended"]["value"] == "needs_info"


def test_r14_04_daughters_gestation_is_not_the_askers(pack_table):
    q = "Meine Tochter ist 26 und in der 33. SSW, ich bin 58, kann ich mich gegen Grippe und Keuchhusten impfen lassen? ZH"
    for text in (q, q.replace("SSW, ich", "SSW. Ich"), q.replace("in der 33. SSW", "schwanger")):
        r = ask({"question": text}, pack_table)
        assert r["read"]["patient"]["age_years"] == 58
        assert r["read"]["patient"].get("pregnant") is not True
        assert _vaccine(r["decision"], "influenza")["recommended"]["rule_id"] != "flu.rec.pregnant"
        assert _vaccine(r["decision"], "dtp_booster")["recommended"]["value"] == "needs_info"
    _, v = _counter_result("Ich bin 26, in der 33. SSW, Grippeimpfung? ZH", "influenza", pack_table)
    assert v["recommended"]["rule_id"] == "flu.rec.pregnant"


def test_r14_05_planned_infant_antibody_blocks_maternal_rsv(pack_table):
    q = "Frau 31, SSW 33, ET 1.2.2027, Neugeborenes soll Beyfortus bekommen, Abrysvo trotzdem? ZH"
    r, v = _counter_result(q, "rsv", pack_table)
    assert r["read"]["patient"]["infant_rsv_antibody"] is True
    assert v["recommended"]["rule_id"] == "rsv.rec.infant_antibody"
    _assert_no_dose_now(v, "not_recommended")
    control = "Frau 31, SSW 33, ET 22.1.2027, Neugeborenes soll kein Beyfortus bekommen, Abrysvo? ZH"
    r, v = _counter_result(control, "rsv", pack_table)
    assert not r["read"]["patient"].get("infant_rsv_antibody")
    assert v["recommended"]["value"] == "recommended"


@pytest.mark.parametrize("intro,history,plan,prompt", [
    ("Frau 30, TI, heute SSW 32+0, Termin 30. Januar.",
     "Noch nie Abrysvo", "kein RSV-Antikörper fürs Baby geplant", "RSV jetzt?"),
    ("Femme 30 ans, au Tessin, enceinte à 32+0, terme le 30 janvier.",
     "Jamais reçu Abrysvo", "pas d’anticorps anti-VRS prévu pour le bébé", "Vaccin VRS ?"),
    ("Woman 30, Ticino, 32+0 weeks pregnant, due 30 January.",
     "Never had Abrysvo", "no antibody planned for the baby", "RSV shot today?"),
    ("Frau 30, TI, heute 32+0 SSW, Termin 30. Januar.",
     "Abrysvo habe ich noch nie bekommen", "Beyfortus ist nicht fürs Kind geplant", "RSV jetzt?"),
    ("Femme 30 ans, au Tessin, enceinte à 32+0, terme le 30 janvier.",
     "Je n’ai jamais reçu Abrysvo", "le Beyfortus n’est pas prévu pour le bébé", "Vaccin VRS ?"),
    ("Woman 30, Ticino, 32+0 weeks pregnant, due 30 January.",
     "I haven't received Abrysvo", "Beyfortus for the baby isn't planned", "RSV shot today?"),
])
def test_denied_rsv_history_and_infant_plan(intro, history, plan, prompt, pack_table):
    r, v = _counter_result(f"{intro} {history}, {plan}. {prompt}", "rsv", pack_table)
    assert r["read"]["patient"]["rsv_previous_dose"] is False
    assert r["read"]["patient"]["infant_rsv_antibody"] is False
    assert v["recommended"]["rule_id"] == "rsv.rec.maternal"
    assert r["decision"]["question"] is None


@pytest.mark.parametrize("intro,record,week_text,prompt", [
    ("Frau 30, TI, schwanger, heute 32+0, Termin 30. Januar.",
     "Boostrix steht für die 22. Woche dieser Schwangerschaft im Heft.", "22. Woche", "RSV und dTpa heute?"),
    ("Femme 30 ans, au Tessin, enceinte à 32+0, terme le 30 janvier.",
     "Le carnet indique Boostrix à la 22e semaine de cette grossesse.", "22e semaine", "VRS et coqueluche ?"),
    ("Woman 30, Ticino, 32+0 weeks pregnant, due 30 January.",
     "The booklet shows Boostrix at the 22nd week of this pregnancy.", "22nd week", "RSV and Tdap today?"),
])
def test_documented_pertussis_week_is_dose_timing(intro, record, week_text, prompt, pack_table):
    r = ask({"question": f"{intro} {record} {prompt}"}, pack_table)
    read = r["read"]
    assert (read["patient"]["pregnancy_week"], read["patient"]["pregnancy_day"]) == (32, 0)
    assert read["patient"]["pertussis_this_pregnancy"] is True
    assert week_text in read["evidence"]["pertussis_this_pregnancy"]
    _assert_no_dose_now(_vaccine(r["decision"], "dtp_booster"), "up_to_date")
    assert _vaccine(r["decision"], "rsv")["recommended"]["rule_id"] == "rsv.rec.maternal"
    assert r["decision"]["question"] is None


@pytest.mark.parametrize("question", [
    "Frau 71 ZH, Shingrix am 01.11.2026 erhalten. Shingrix 2 Dosen nicht erhalten. Gürtelrose nochmal?",
    "Femme 71 ans GE, Shingrix reçu le 1er novembre 2026. Shingrix 2 doses jamais reçues. Zona ?",
    "Woman 71 Zurich, received Shingrix on 1 November 2026. Shingrix 2 doses not received. Shingles booster?",
])
def test_denied_series_count_does_not_complete_series(question, pack_table):
    r, v = _counter_result(question, "herpes_zoster", pack_table)
    assert "zoster_dose_count" not in r["read"]["patient"]
    _assert_no_dose_now(v, "due_later")


@pytest.mark.parametrize("intro,conjunction,second,negative", [
    ("Frau 64 BE, Spikevax am 14.10.2025 erhalten", "und", "die Grippeimpfung am selben Tag",
     "die Grippeimpfung am selben Tag nicht erhalten"),
    ("Femme 64 ans à Berne, a reçu Spikevax le 14 octobre 2025", "et", "le vaccin contre la grippe le même jour",
     "pas de vaccin contre la grippe le même jour"),
    ("Woman 64 Bern, received Spikevax on 14 October 2025", "and", "the flu shot on the same day",
     "no flu shot on the same day"),
])
def test_second_vaccine_inherits_explicit_same_day(intro, conjunction, second, negative, pack_table):
    for words, expected in ((second, ["covid19", "influenza"]), (negative, ["covid19"])):
        result = ask({"question": f"{intro}, {conjunction} {words}. RSV?"}, pack_table)
        history = result["read"]["patient"]["history"]
        assert [(d["vaccine"], d["date"]) for d in history] == [(v, "2025-10-14") for v in expected]


@pytest.mark.parametrize("intro,dose,denial,prompt", [
    ("Mann, seit Mai 25, Bern, Grundserie komplett", "letzte dTpa mit 14, seither nichts",
     "nie dTpa mit 14 bekommen", "dTpa heute?"),
    ("Homme de 25 ans depuis mai à Berne, primovaccination complète", "dernier dTpa à 14 ans, aucune dose depuis",
     "jamais reçu le dTpa à 14 ans", "Rappel dTpa ?"),
    ("Man, 25 years old since May, Bern, primary series complete", "last Tdap at 14, none since",
     "never received Tdap at 14", "Tdap now?"),
])
def test_dose_at_age_has_its_own_clause(intro, dose, denial, prompt, pack_table):
    for words, expected in ((dose, [("dT", "2014-12-05")]), (denial, [])):
        r = ask({"question": f"{intro}, {words}. {prompt}"}, pack_table)
        history = r["read"]["patient"].get("history", [])
        assert [(d["vaccine"], d["date"]) for d in history] == expected


@pytest.mark.parametrize("question", [
    "Frau 27, vor 2 Wochen entbunden, stillt, Grippeimpfung, LU, bezahlt?",
    "Frau 29, hat vor 3 Wochen geboren, stillt, Grippeimpfung? ZH",
    "Femme 32 ans, a accouché il y a 10 jours, allaite, vaccin grippe, Vaud",
])
def test_r14_06_recent_delivery_languages(question, pack_table):
    r, v = _counter_result(question, "influenza", pack_table)
    assert r["read"]["patient"]["pregnant"] is False
    assert v["recommended"]["rule_id"] == "flu.rec.postpartum"


def test_r14_07_named_relative_can_be_patient(pack_table):
    r, v = _counter_result("Ma fille de 30 ans est enceinte de 33 semaines, terme fin janvier, peut-elle avoir le vaccin RSV ? Genève",
                           "rsv", pack_table)
    assert r["read"]["patient"]["pregnant"] is True
    assert r["read"]["patient"]["pregnancy_week"] == 33
    assert v["recommended"]["rule_id"].startswith(("rsv.rec.maternal", "unknown.gestation_conflict"))


def test_r14_08_spouses_pregnancy_is_not_the_patients(pack_table):
    q = "Herr 38, ZH, seine Frau ist in der 30. SSW, er möchte Keuchhusten-Impfung, letzte Tetanus 2012"
    r, v = _counter_result(q, "dtp_booster", pack_table)
    assert r["read"]["patient"]["pregnant"] is False
    assert "pregnancy_week" not in r["read"]["patient"]
    assert not v["recommended"]["rule_id"].startswith("dtp.rec.pregnancy")


def test_r14_09_dialect_age_and_gestational_week(pack_table):
    q = "Si isch schwanger, 33. Wuche, ET im Februar, chas RSV gä? ZH, 30 Jahr alt"
    r, v = _counter_result(q, "rsv", pack_table)
    assert r["read"]["patient"]["age_years"] == 30
    assert r["read"]["patient"]["pregnancy_week"] == 32
    assert v["recommended"]["value"] == "needs_info"


@pytest.mark.parametrize("question", [
    "Frau 40, Zwillingsschwangerschaft 31+5, ET 5.2.2027, wann RSV? ZH",
    "Frau 30, schwanger 36+3, Abrysvo noch möglich? ET 15.12.2026 ZH",
    "Frau 31, SSW 33, ET 1.2.2027, Abrysvo? ZH",
])
def test_r14_10_conflicting_gestation_does_not_authorise_a_dose(question, pack_table):
    r, v = _counter_result(question, "rsv", pack_table)
    assert r["read"]["patient"]["pregnancy_week"] is not None
    assert r["decision"]["question"]["field"] == "due_date"
    assert v["recommended"]["value"] == "needs_info"
    assert v["coverage"]["today"]["value"] in ("not_covered", "needs_info")
    _, corrected = _counter_result(question, "rsv", pack_table, {"due_date": "2027-01-16"})
    assert corrected["recommended"]["value"] == "recommended"


@pytest.mark.parametrize("negative", ["pas immunodéprimée", "pas immunosupprimée"])
def test_r14_11_french_adjective_negation(negative, pack_table):
    q = f"Patiente 63 ans, VD, {negative}, pas de maladie chronique, zona remboursé?"
    r, v = _counter_result(q, "herpes_zoster", pack_table)
    assert r["read"]["patient"]["immunodeficiency"] == "none"
    _assert_no_dose_now(v, "not_recommended")
    _, v = _counter_result("Patiente 63 ans VD, immunodéprimée, zona?", "herpes_zoster", pack_table)
    assert v["recommended"]["value"] == "recommended"


def test_r14_12_swiss_german_negation(pack_table):
    for wording in ("kei Asthma, kei COPD, gsund", "kein Asthma, keine COPD, gesund"):
        r, v = _counter_result(f"Mann 40, ZH, {wording}, Grippe?", "influenza", pack_table)
        assert r["read"]["patient"]["conditions"] == []
        assert v["recommended"]["value"] == "optional_on_request"


def test_r14_13_inhaled_steroid_is_not_oral_steroid(pack_table):
    q = "Frau 45, ZH, nicht schwanger, keine Immunschwäche, Asthma {}, Pneumokokken?"
    r, v = _counter_result(q.format("mit Inhalationskortison täglich"), "pneumococcal", pack_table)
    assert r["read"]["patient"]["conditions"] == ["asthma"]
    assert v["recommended"]["value"] == "not_recommended"
    _, v = _counter_result(q.format(""), "pneumococcal", pack_table)
    assert v["recommended"]["value"] == "needs_info"


@pytest.mark.parametrize("wording", ["mit Diabetes Typ 2 und Herzinsuffizienz NYHA II",
                                     "Diabetes Typ 2, Herzinsuffizienz NYHA II"])
def test_r14_14_separate_diagnoses_are_not_organ_damage(wording, pack_table):
    q = f"Mann 55, ZH, {wording}, keine Immunschwäche, Pneumokokken?"
    r, v = _counter_result(q, "pneumococcal", pack_table)
    assert "diabetes_organ" not in r["read"]["patient"]["conditions"]
    assert v["recommended"]["value"] == "needs_info"
    assert v["coverage"]["today"]["value"] == "needs_info"


@pytest.mark.parametrize("question", ["Mann 58, BS, COPD GOLD 4, keine Immunsuppression, Shingrix?",
                                     "Frau 55, ZH, schweres Asthma, keine Immunschwäche, Gürtelrose?"])
def test_r14_15_severe_lung_disease_supports_zoster(question, pack_table):
    r, v = _counter_result(question, "herpes_zoster", pack_table)
    assert r["read"]["patient"]["immunodeficiency"] == "none"
    assert v["recommended"]["value"] == "recommended"
    assert v["coverage"]["today"]["value"] == "covered_with_medical_order"


@pytest.mark.parametrize("contact", ["Mein Mann hat COPD", "Ich wohne mit meinem Enkel"])
def test_r14_16_household_contact_retains_own_health(contact, pack_table):
    r, v = _counter_result(f"{contact}, ich bin 40, gesund, nicht schwanger, ZH, Grippeimpfung?", "influenza", pack_table)
    assert r["read"]["patient"]["conditions"] == []
    assert v["recommended"]["rule_id"] == "flu.rec.contact"


def test_r14_17_splenectomy_spellings(pack_table):
    for q in ("Herr 35, Splenektomie nach Unfall, LU, Meningokokken und Pneumokokken?",
              "Homme 35 ans, splénectomisé, LU, pneumocoques ?"):
        r, v = _counter_result(q, "pneumococcal", pack_table)
        assert "asplenia" in r["read"]["patient"]["conditions"]
        assert v["recommended"]["rule_id"] == "pcv.rec.risk"


def test_r14_18_diabetes_shorthand_with_organ_effect(pack_table):
    for diagnosis in ("DM2", "Diabetes Typ 2"):
        r = ask({"question": f"Frau 45 ZH, {diagnosis} mit Nephropathie, Grippe- und Covid-Impfung möglich?"}, pack_table)
        assert "diabetes_organ" in r["read"]["patient"]["conditions"]
        assert _vaccine(r["decision"], "influenza")["recommended"]["value"] == "recommended"


def test_r14_19_asthma_biologics_are_rsv_risk(pack_table):
    q = "Mann 60, ZH, keine Immunschwäche, Asthma unter Biologika (Mepolizumab), RSV?"
    r, v = _counter_result(q, "rsv", pack_table)
    assert "asthma_rsv_risk" in r["read"]["patient"]["conditions"]
    assert v["recommended"]["value"] == "recommended"


def test_r14_20_sustained_prednisone_dose(pack_table):
    q = "Frau 48, ZH, nicht schwanger, Prednison 30 mg täglich seit 2 Monaten, Shingrix?"
    r, v = _counter_result(q, "herpes_zoster", pack_table)
    assert r["read"]["patient"]["immunodeficiency"] == "severe"
    assert v["recommended"]["rule_id"] == "hz.rec.age18_severe"


def test_r14_21_relative_clause_does_not_replace_patient_sex(pack_table):
    q = "Mann 40, AG, gesund, aber seine Frau hat COPD und Herzinsuffizienz, Grippeimpfung?"
    r, v = _counter_result(q, "influenza", pack_table)
    assert r["read"]["patient"]["pregnant"] is False
    assert r["read"]["patient"]["conditions"] == []
    assert v["recommended"]["rule_id"] == "flu.rec.contact"


def test_r14_22_stated_severe_copd(pack_table):
    for grade in ("sévère", "GOLD 3"):
        r, v = _counter_result(f"Patient 60, GE, BPCO {grade}, vaccin VRS remboursé?", "rsv", pack_table)
        assert r["read"]["patient"]["conditions"] == ["copd_severe"]
        assert v["recommended"]["rule_id"] == "rsv.rec.18_very_high"
    r = ask({"question": "Herr 53, ZG, Diabetes Typ 2 gut eingestellt HbA1c 6.5, keine Komplikationen, Grippe und Pneumokokken?"}, pack_table)
    assert not any(item["item"] == "diabetes" for item in r["read"]["open"])
    _, v = _counter_result("Patientin 44, VS, keine Immunsuppression, Asthma leicht, Pneumokokken?",
                           "pneumococcal", pack_table)
    assert v["recommended"]["value"] == "not_recommended"


@pytest.mark.parametrize("question", [
    "Frau fast 65 J., Zürich, gesund, keine Immunschwäche, Impfausweis vorhanden, Gürtelrose, zahlt die Kasse ab 2027?",
    "Femme presque 65 ans, Genève, zona?",
    "Woman almost 65 years old, Geneva, shingles?",
])
def test_r14_23_approximate_age_does_not_cross_threshold(question, pack_table):
    r = ask({"question": question}, pack_table)
    assert r["missing"] == ["age"] and r["decision"] is None
    for age, expected in ((64, "not_recommended"), (65, "recommended")):
        _, v = _counter_result(f"Frau {age} J., Zürich, gesund, Gürtelrose?", "herpes_zoster", pack_table)
        assert v["recommended"]["value"] == expected


def test_r14_24_month_only_first_dose(pack_table):
    q = "Femme, 70 ans, Lausanne, rappel zona deuxième dose, première dose en octobre 2026"
    r, v = _counter_result(q, "herpes_zoster", pack_table)
    assert r["read"]["dates"][0][1:] == ("2026-10-01", "2026-10-31")
    assert v["coverage"]["today"]["value"] == "needs_info"
    _, v = _counter_result(q.replace("en octobre 2026", "le 10.10.2026"), "herpes_zoster", pack_table)
    _assert_no_dose_now(v, "due_later")


@pytest.mark.parametrize("question", [
    "Grüezi, d Frau isch 67i, us Fribourg, wett Grippe und Gürteliros, zahlt d Kasse?",
    "Frau 67, Zürich, Gürtelrosä-Impfig?",
])
def test_r14_25_dialect_vaccine_name(question, pack_table):
    r = ask({"question": question}, pack_table)
    assert "herpes_zoster" in r["read"]["vaccines"]
    assert _vaccine(r["decision"], "herpes_zoster")["recommended"]["value"] == "recommended"


def test_r14_27_birth_year_shorthand(pack_table):
    r, v = _counter_result("Patientin *1959, Davos, Pneumokokken bei uns?", "pneumococcal", pack_table)
    assert r["read"]["birth_year"] == ["1959-01-01", "1959-12-31"]
    assert v["recommended"]["rule_id"] == "pcv.rec.age65"


def test_r14_30_poorly_controlled_type_one(pack_table):
    r, v = _counter_result("Frau 55 J., Bern, Diabetes Typ 1 schlecht eingestellt, Gürtelrose?", "herpes_zoster", pack_table)
    assert "diabetes_type1_uncontrolled" in r["read"]["patient"]["conditions"]
    assert v["recommended"]["value"] == "recommended"


def test_r14_31_dialect_canton(pack_table):
    r, v = _counter_result("Grosi, 82i, us Lozärn, Grippe, zahlt d Kasse?", "influenza", pack_table)
    assert r["read"]["patient"]["canton"] == "LU"
    assert v["recommended"]["rule_id"] == "flu.rec.age65"


def test_r14_32_masculine_age_form(pack_table):
    q = "16-jähriger aus Winterthur, FSME Auffrischung, letzte Dosis 2014"
    r, v = _counter_result(q, "tbe", pack_table)
    assert r["read"]["patient"]["age_years"] == 16
    assert r["read"]["patient"]["pregnant"] is False
    assert v["pharmacy"]["rule_id"] != "unknown.pregnant"


@pytest.mark.parametrize("question", [
    "Herr 69 TI, PPV23 im Februar 2026, PCV20 heute?",
    "Frau 69 ZH, PPV23 am 10.02.2026 erhalten, Pneumokokken heute?",
    "Frau 69 ZH, Pneumovax am 10.02.2026, Pneumokokken heute?",
])
def test_r14_33_ppv23_partial_and_exact_dates(question, pack_table):
    r, v = _counter_result(question, "pneumococcal", pack_table, {"immunodeficiency": "none"})
    assert r["read"]["patient"]["history"][0]["vaccine"] == "ppv23"
    if "Februar" in question:
        assert r["decision"]["question"]["field"] == "history[0].date"
        assert v["recommended"]["value"] == "needs_info"
        assert v["coverage"]["today"]["value"] == "not_covered"
    else:
        assert v["recommended"]["rule_id"] == "pcv.rec.after_ppv23"
        _assert_no_dose_now(v, "due_later")


@pytest.mark.parametrize("history", ["Shingrix 2x 2023", "Shingrix 2 Dosen 2023 erhalten",
                                    "Shingrix am 03.03.2023 und 05.05.2023 erhalten"])
def test_r14_34_zoster_dose_count_and_dated_control(history, pack_table):
    r, v = _counter_result(f"Frau 71 ZH, {history}, Gürtelrose nochmal?", "herpes_zoster", pack_table)
    _assert_no_dose_now(v, "up_to_date")
    assert not extract("Ich möchte 2 Dosen Shingrix, bin 71 ZH")["patient"].get("zoster_dose_count")


@pytest.mark.parametrize("when", ["had PCV20 in 2024", "received PCV20 on 12.03.2024"])
def test_r14_35_pcv20_year_or_day(when, pack_table):
    _, v = _counter_result(f"Woman 70, Geneva, {when}, does she need pneumococcal again?", "pneumococcal", pack_table)
    assert v["recommended"]["rule_id"] == "pcv.rec.done"
    _assert_no_dose_now(v, "not_recommended")


@pytest.mark.parametrize("infection", ["Covid vor 2 Monaten durchgemacht", "Covid-Infektion vor 2 Monaten",
                                       "positiver Covid-Test am 05.10.2026"])
def test_r14_36_covid_relative_date(infection, pack_table):
    r, v = _counter_result(f"Mann 66 BS, {infection}, Covid-Impfung heute?", "covid19", pack_table, {"immunodeficiency": "none"})
    assert r["read"]["patient"]["covid19_infection"].startswith("2026-10")
    _assert_no_dose_now(v, "due_later")


@pytest.mark.parametrize("question", [
    "Femme 70 GE, déjà vaccinée contre la grippe en octobre 2026, encore une dose ?",
    "Frau 70 GE, Grippeimpfung am 15.10.2026 erhalten, keine Immunschwäche, noch eine Dosis?",
])
def test_r14_37_flu_month_only_and_dated_control(question, pack_table):
    _, v = _counter_result(question, "influenza", pack_table)
    _assert_no_dose_now(v, "up_to_date")


@pytest.mark.parametrize("dose", ["Shingrix 1. Dosis 03.11.2026", "Shingrix Dosis 1 am 03.11.2026"])
def test_r14_38_ordinal_is_not_sentence_end(dose, pack_table):
    _, v = _counter_result(f"Frau, 68, AG, {dose}, 2. Dosis heute möglich?", "herpes_zoster", pack_table)
    _assert_no_dose_now(v, "due_later")
    assert v["next_due"] == "2027-01-03"


def test_r14_39_flu_season_and_tetanus_year_shorthand(pack_table):
    q = "Herr 80 ZH, Tetanus 2016, Grippe 2026 bereits erhalten, Pneumokokken nie, was ist fällig?"
    r = ask({"question": q}, pack_table)
    assert {d["vaccine"] for d in r["read"]["patient"]["history"]} == {"dT", "influenza"}
    flu = _vaccine(r["decision"], "influenza")
    assert flu["recommended"]["value"] == flu["coverage"]["today"]["value"] == "needs_info"
    _, v = _counter_result(q.replace("Grippe 2026 bereits erhalten", "Grippe am 20.10.2026"), "influenza", pack_table)
    _assert_no_dose_now(v, "up_to_date")


@pytest.mark.parametrize("dose", ["PPV23", "Pneumovax"])
def test_r14_40_requested_product_does_not_relabel_history(dose, pack_table):
    q = f"Herr 69 TI, {dose} am 10.02.2026 erhalten, PCV20 heute?"
    for text in (q, q.replace("erhalten, PCV20", "erhalten. PCV20")):
        r, v = _counter_result(text, "pneumococcal", pack_table)
        assert [(h["vaccine"], h["date"]) for h in r["read"]["patient"]["history"]] == [("ppv23", "2026-02-10")]
        assert v["next_due"] == "2027-02-10"
        _assert_no_dose_now(v, "due_later")


@pytest.mark.parametrize("q", ["Mann 30 ZH, dTpa 2023, Keuchhusten nochmal?",
                              "Frau 47 BE, letzte dTpa 2021, braucht sie Auffrischung?"])
def test_r14_41_bare_dtpa_year(q, pack_table):
    r, v = _counter_result(q, "dtp_booster", pack_table,
                           {"dt_basic_complete": True, "immunodeficiency": "none", "pregnant": False})
    assert r["read"]["patient"]["history"][0]["product"] == "dtpa"
    _assert_no_dose_now(v, "due_later")


@pytest.mark.parametrize("when", ["Tetanus zuletzt 2002", "letzte Tetanusimpfung 2002"])
def test_r14_42_zuletzt_date_is_retained(when, pack_table):
    r, v = _counter_result(f"Mann 66 LU, {when}, jetzt fällig?", "dtp_booster", pack_table,
                           {"dt_basic_complete": True, "immunodeficiency": "none"})
    assert r["read"]["patient"]["history"][0]["date"] == "2002-01-01"
    assert v["recommended"]["rule_id"] == "dtp.rec.65_after_pre65_dose"


def test_r14_43_preserves_own_dose_beside_spouses(pack_table):
    q = "Mann 70 LU, seine Frau hatte letztes Jahr Tetanus, er selbst letzte Tetanus 2010, dT?"
    r, v = _counter_result(q, "dtp_booster", pack_table, {"dt_basic_complete": True, "immunodeficiency": "none"})
    assert [h["date"] for h in r["read"]["patient"]["history"]] == ["2010-01-01"]
    _assert_no_dose_now(v, "due_later")


def test_r14_44_future_administration_date_requires_clarification(pack_table):
    r, v = _counter_result("Herr 72 BE, Shingrix Dosis 1 am 10.01.2027, Dosis 2?", "herpes_zoster", pack_table)
    assert r["decision"]["question"]["field"] == "history"
    assert v["recommended"]["value"] == v["coverage"]["today"]["value"] == "needs_info"


@pytest.mark.parametrize("when", ["il y a 2 mois", "en octobre"])
def test_r14_45_french_relative_infection(when, pack_table):
    q = f"Herr 66 GE, a eu le covid {when}, vaccin covid aujourd'hui?"
    r, v = _counter_result(q, "covid19", pack_table)
    assert r["read"]["patient"]["covid19_infection"] == "2026-10"
    _assert_no_dose_now(v, "due_later")


@pytest.mark.parametrize("question", [
    "Shingrix: Mann 72, Luzern, 1. Dosis erhalten am 10.10.2026, kann er heute die zweite haben?",
    "Mann 72 LU, Shingrix am 10.10.2026, zweite Dosis heute?",
    "Shingrix 2. Dosis, Mann 72 aus Luzern, erste Dosis am 10.10.2026",
])
def test_r14_46_ordinal_date_in_separate_clause(question, pack_table):
    _, v = _counter_result(question, "herpes_zoster", pack_table)
    _assert_no_dose_now(v, "due_later")
    assert v["next_due"] == "2026-12-10"


def test_r14_47_last_tbe_dose_does_not_establish_count(pack_table):
    q = "letzte FSME Impfung 2022, Frau 50, keine Immunschwäche, St. Gallen"
    r, v = _counter_result(q, "tbe", pack_table)
    assert r["decision"]["question"]["field"] == "tbe_dose_count"
    assert v["recommended"]["value"] == v["coverage"]["today"]["value"] == "needs_info"
    for control in (q, "Frau 50, St. Gallen, FSME, 3 Dosen erhalten, letzte Dosis 2022, keine Immunschwäche",
                    "3 Dosen erhalten, letzte Dosis 2022, FSME, Frau 50, St. Gallen, keine Immunschwäche"):
        r, v = _counter_result(control, "tbe", pack_table, {"tbe_dose_count": 3} if control == q else None)
        assert [h["date"] for h in r["read"]["patient"]["history"]] == ["2022-01-01"]
        _assert_no_dose_now(v, "up_to_date")


def test_r14_52_ordinal_week_is_not_second_age(pack_table):
    q = "Si isch schwanger, 34. Wuche, 30i, wohnt z Basel, RSV Impfig?"
    r, v = _counter_result(q, "rsv", pack_table)
    assert r["read"]["patient"]["age_years"] == 30
    assert r["read"]["patient"]["pregnancy_week"] == 33
    assert v["recommended"]["value"] == "needs_info"


def test_r14_53_age_after_patient_role(pack_table):
    r, v = _counter_result("Menveo für Studentin 19 aus Zug, geht in Apotheke?", "meningococcal_acwy", pack_table)
    assert r["read"]["patient"]["age_years"] == 19
    assert v["recommended"]["rule_id"] == "men.rec.teen_catchup"


def test_r14_54_vaccine_first_shorthand(pack_table):
    r = ask({"question": "grippe 70 GE"}, pack_table)
    assert r["read"]["patient"]["age_years"] == 70
    assert _vaccine(r["decision"], "influenza")["recommended"]["rule_id"] == "flu.rec.age65"


def test_r14_56_last_dose_year_in_separate_clause(pack_table):
    q = "FSME Encepur 3. Dosis, Frau 50, St. Gallen, letzte Dosis 2016"
    r, v = _counter_result(q, "tbe", pack_table)
    assert [h["date"] for h in r["read"]["patient"]["history"]] == ["2016-01-01"]
    assert r["decision"]["question"]["field"] == "tbe_dose_count"
    assert v["coverage"]["today"]["value"] == "needs_info"


def test_r14_26_explicit_proxy_subject(pack_table):
    q = "Mutter 45 J. fragt für ihre Tochter 15 J., Zürich, FSME bei uns?"
    r, v = _counter_result(q, "tbe", pack_table)
    assert r["read"]["patient"]["age_years"] == 15
    assert v["pharmacy"]["value"] != "allowed"


def test_r14_27_short_birth_date_does_not_become_dose(pack_table):
    r, v = _counter_result("Herr geb. 12.03.61, Basel, Grippe?", "influenza", pack_table)
    assert r["read"]["patient"]["birth_date"] == "1961-03-12"
    assert not r["read"]["patient"].get("history")
    assert v["recommended"]["rule_id"] == "flu.rec.age65"


def test_r14_29_stated_age_and_exact_birthday(pack_table):
    q = "Herr 64 J., hat am 10. Dezember Geburtstag, Basel-Land, Pneumokokken?"
    r, v = _counter_result(q, "pneumococcal", pack_table, {"conditions": [], "immunodeficiency": "none"})
    assert r["read"]["patient"]["birth_date"] == "1961-12-10"
    _assert_no_dose_now(v, "due_later")
    assert v["next_due"] == "2026-12-10"


def test_r14_55_unique_vaccine_transposition(pack_table):
    r = ask({"question": "Gürtelrsoe impfung 66j ZH, geht heute?"}, pack_table)
    assert r["read"]["vaccines"] == ["herpes_zoster"]
    assert r["read"]["evidence"]["vaccines"] == "Gürtelrsoe"
    assert _vaccine(r["decision"], "herpes_zoster")["recommended"]["value"] == "recommended"


def test_r14_47_two_doses_need_the_first_date(pack_table):
    q = "letzte FSME Impfung 2022, Frau 50, keine Immunschwäche, St. Gallen"
    r, v = _counter_result(q, "tbe", pack_table, {"tbe_dose_count": 2})
    assert r["decision"]["question"]["field"] == "history"
    assert v["coverage"]["today"]["value"] == "needs_info"



@pytest.mark.parametrize("question,age,month", [
    ("Mann, wird nächste Woche 65, Thun, Grippeimpfung, zahlt Kasse?", 64, None),
    ("Mädchen 15, wird im Januar 16, Bern, FSME in der Apotheke?", 15, 1),
    ("Man turns 75 in March, Zurich, RSV vaccine?", 74, 3),
])
def test_r14_28_upcoming_age_is_not_current_age(question, age, month, pack_table):
    r = ask({"question": question}, pack_table)
    assert r["read"]["patient"]["age_years"] == age
    assert r["read"]["patient"].get("birth_month") == month
    assert r["decision"] is not None


def _answer_like_the_counter(result, answer, table):
    """The counter answers a follow-up through /decide with the read facts plus the answer, and drops the read's open items."""
    patient = {**result["read"]["patient"], **answer}
    return decide({"patient": patient, "vaccines": result["read"]["vaccines"] or None,
                   "language": result["language"]}, table)


@pytest.mark.parametrize("question", [
    "Ich bin 55, Zürich, Gürtelrose? Nicht ausreichend eingestellter Typ-1-Diabetes",
    "Ich bin 55, Zürich, Gürtelrose? Schlecht eingestellter Typ-1-Diabetes",
    "Ich bin 55, Zürich, Gürtelrose? Diabetes Typ 1, schlecht eingestellt",
    "J'ai 55 ans, Zurich, zona ? Diabète de type 1 mal équilibré",
    "I'm 55, Zurich, shingles? Type-1 diabetes, poorly controlled",
])
def test_r16_type1_diabetes_uncontrolled_in_any_spelling(question, pack_table):
    r = ask({"question": question}, pack_table)
    assert r["read"]["patient"]["conditions"] == ["diabetes_type1_uncontrolled"]
    assert _vaccine(r["decision"], "herpes_zoster")["recommended"]["value"] == "recommended"
    # answering the next question the way the counter does keeps the indication
    after = _answer_like_the_counter(r, {"immunodeficiency": "none"}, pack_table)
    assert _vaccine(after, "herpes_zoster")["recommended"]["value"] == "recommended"


@pytest.mark.parametrize("question,item", [
    ("Patientin 60, Bern, Grippe und Pneumokokken? Vielleicht COPD", "copd"),
    ("Patiente de 60 ans, Genève, grippe et pneumocoque ? Peut-être une BPCO", "copd"),
    ("Patient 40, Basel, Grippe? vielleicht Asthma", "asthma"),
    ("Woman 62, Bern, flu? She possibly has COPD", "copd"),
])
def test_r16_hedged_condition_stays_open_and_is_asked_first(question, item, pack_table):
    r = ask({"question": question}, pack_table)
    assert item not in (r["read"]["patient"].get("conditions") or [])
    assert any(o.get("item") == item for o in r["read"]["open"])
    q = r["decision"]["question"]
    assert q["field"] == "conditions"
    assert item in [o["value"] for o in q["options"]] and q["options"][-1]["value"] == "none"


@pytest.mark.parametrize("question,code", [
    ("Patient 60, Bern, Grippe? COPD", "copd"),
    ("Patient 40, Basel, Grippe? Asthma, nicht vielleicht sondern sicher", "asthma"),
])
def test_r16_unhedged_condition_stays_definite(question, code, pack_table):
    assert code in ask({"question": question}, pack_table)["read"]["patient"]["conditions"]


def test_r16_open_condition_detail_is_asked_before_other_questions(pack_table):
    # an open diabetes grade beside a missing immune status: the grade is asked first, or the counter loses it
    r = ask({"question": "Ich bin 55, Zürich, Gürtelrose? Diabetes, Grad unklar"}, pack_table)
    q = r["decision"]["question"]
    assert q["field"] == "conditions"
    assert "diabetes_type1_uncontrolled" in [o["value"] for o in q["options"]] or \
        "diabetes_uncontrolled" in [o["value"] for o in q["options"]]


@pytest.mark.parametrize("vaccine,product,kind", [
    ("pneumococcal", "Prevenar 13", "pcv13"),
    ("pneumococcal", "Pneumovax 23", "ppv23"),
    ("dtp_booster", "Boostrix", "dtpa"),
    ("pneumococcal", None, "pneumococcal"),
    ("influenza", "Prevenar 13", "influenza"),  # a product of another vaccine never overrides the named one
])
def test_r16_booklet_dose_product_decides_its_component(vaccine, product, kind):
    from datetime import date as _d
    from navigator.facts import Dose
    assert Dose(vaccine, _d(2024, 1, 1), product).kind == kind


def test_tbe_booster_counts_from_the_last_dose_never_a_first_one(pack_table):
    # a dated first dose of three cannot date the booster: the last dose's date is asked
    r, v = _counter_result("Frau 45, Zürich. FSME: 3 Dosen, die erste am 2.5.2016. Braucht sie FSME?", "tbe", pack_table)
    assert r["read"]["patient"]["tbe_dose_count"] == 3
    assert r["decision"]["question"]["field"] == "history"
    assert v["coverage"]["today"]["value"] == "needs_info"
    # 'n FSME-Dosen' is a count, and a dated last dose with it gives the booster from that dose
    r, v = _counter_result("Mann 40, Bern. 3 FSME-Dosen, die letzte am 2.5.2020. Keine Immunschwäche. FSME?", "tbe", pack_table)
    assert (r["read"]["patient"]["tbe_dose_count"], r["read"]["patient"]["tbe_last_only"]) == (3, True)
    _assert_no_dose_now(v, "up_to_date")
    assert v["next_due"] == "2030-05-02"
