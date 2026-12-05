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
