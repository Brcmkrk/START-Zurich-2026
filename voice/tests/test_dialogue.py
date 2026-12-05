"""parse -> decide -> reply logic of the phone loop, with a fake reader and a fake engine (stdlib unittest)."""
import unittest

from voice.dialogue import TEXT, Call, ages, answer, first_sentence, numbers, readback, redact, volunteered

IMMUNO_Q = {"field": "immunodeficiency", "text": "Hat die Person eine Immunschwäche ...?",
            "options": [{"value": "none", "label": "Nein"}, {"value": "moderate", "label": "Ja (z. B. Methotrexat)"},
                        {"value": "severe", "label": "Ja, schwer"}]}
RECORD_Q = {"field": "vaccination_record_available", "text": "Liegt ein Impfausweis vor?",
            "options": [{"value": True, "label": "Ja"}, {"value": False, "label": "Nein (Status unbekannt)"}]}
CONDITIONS_Q = {"field": "conditions", "text": "Hat die Person eine dieser chronischen Erkrankungen?",
                "options": [{"value": "copd_severe", "label": "Schwere COPD"},
                            {"value": "diabetes_type1_uncontrolled", "label": "Nicht ausreichend eingestellter Typ-1-Diabetes"}]}


def cell(value, rule, reason=""):
    return {"value": value, "rule_id": rule, "reason": reason}


def hz_result(immuno):
    """A shingles answer shaped like the engine's, for 55 in ZH (values from PHONE_TEST_SCRIPT.md scenes B and C)."""
    if immuno is None:
        return {"headline": "Gürtelrose (Herpes Zoster): Angabe fehlt", "question": IMMUNO_Q,
                "vaccines": [{"vaccine": "herpes_zoster", "status": "info_missing"}]}
    flip = immuno != "none"
    return {"headline": "Gürtelrose (Herpes Zoster): " + ("über den Arzt" if flip else "nicht empfohlen"),
            "question": None,
            "vaccines": [{"vaccine": "herpes_zoster", "status": "doctor_needed" if flip else "not_recommended",
                          "recommended": cell("recommended" if flip else "not_recommended", "hz.rec",
                                              "Ab 50 mit Immunschwäche empfohlen. Zweiter Satz." if flip
                                              else "Ohne Immunschwäche erst ab 65 empfohlen."),
                          "pharmacy": cell("doctor_needed" if flip else "allowed", "canton.ZH",
                                           "In ZH ist bei Immunschwäche ein Arzt nötig." if flip
                                           else "ZH erlaubt diese Impfung in der Apotheke ab 16 Jahren."),
                          "coverage": {"today": cell("x", "okp"), "from_2027_01_01": cell("x", "okp")}}]}


class FakeReader:
    """Stands in for POST /api/ask: a few words only, enough for the dialogue tests."""

    def __init__(self):
        self.texts = []

    def extract(self, text, lang):
        self.texts.append(text)
        low, patient, vaccines = text.lower(), {}, []
        if "gürtelrose" in low or "zona" in low:
            vaccines.append("herpes_zoster")
        if "methotrexat" in low:
            patient["immunodeficiency"] = "moderate"
        if "55 jahre" in low:
            patient["age_years"] = 55
        if "ich habe eine schwere copd und schlecht eingestellten typ-1-diabetes" in low:
            patient["conditions"] = ["copd_severe", "diabetes_type1_uncontrolled"]
        return {"patient": patient, "vaccines": vaccines}


class ScriptIO:
    def __init__(self, lines, fixes=None):
        self.lines, self.fixes, self.said, self.confirmed = list(lines), list(fixes or []), [], []

    def say(self, text):
        self.said.append(text)

    def listen(self):
        return self.lines.pop(0) if self.lines else None

    def confirm(self, state, notes):
        self.confirmed.append(dict(state))
        return self.fixes.pop(0) if self.fixes else {}


class FakeEngine:
    def __init__(self, ask_conditions=False):
        self.requests = []
        self.ask_conditions = ask_conditions

    def __call__(self, req):
        self.requests.append(req)
        patient = req["patient"]
        if self.ask_conditions and patient["immunodeficiency"] == "none" and patient["conditions"] is None:
            return {"question": CONDITIONS_Q, "vaccines": []}
        return hz_result(patient["immunodeficiency"])


def call(lines, fixes=None, ask_conditions=False):
    io, engine, reader = ScriptIO(lines, fixes), FakeEngine(ask_conditions), FakeReader()
    c = Call("de", "ZH", reader, engine, io, log=lambda s: None)
    c.run()
    return c, io, engine, reader


class Parsing(unittest.TestCase):
    def test_age_restart_gives_one_age(self):
        self.assertEqual(ages("Ich bin fünfund... nein, Moment: ich bin 55."), [55])

    def test_telephone_whisper_numbers_become_55(self):
        # Whisper small on 8 kHz audio writes "fünfundfünfzig" as "5 und 50" (#58)
        for said in ("Ich bin 5 und 50.", "ich bin fünf und fünfzig", "Ich bin fünfundfünfzig Jahre alt", "ich bin 55"):
            self.assertEqual(ages(numbers(said, "de")), [55], said)
        self.assertEqual(ages(numbers("ich bin 5 und 60", "de")), [65])
        self.assertEqual(ages(numbers("J'ai cinquante-cinq ans.", "fr")), [55])
        self.assertEqual(ages(numbers("I am sixty-seven years old", "en")), [67])
        self.assertEqual(ages(numbers("I'm fifty five", "en")), [55])
        self.assertEqual(ages(numbers("I am seventeen years old", "en")), [17])
        self.assertEqual(numbers("meine Nummer ist 756 und 000", "de"), "meine Nummer ist 756 und 000")

    def test_two_ages_are_both_reported(self):
        self.assertEqual(ages("Ich bin 55, nein 65 Jahre alt"), [55, 65])

    def test_insurance_number_is_never_an_age(self):
        clean, removed = redact("Mein Name ist Anna Beispiel, meine Versichertennummer ist 756.000.123. Ich bin 55")
        self.assertTrue(removed)
        self.assertNotIn("Anna", clean)
        self.assertNotIn("756", clean)
        self.assertEqual(ages(clean), [55])

    def test_names_birth_dates_and_addresses_are_redacted(self):
        for said, lang, secrets in (
                ("Hi, this is Hans Mueller, born 1956, insurance number 756.123.456.78, I want the flu shot.", "en",
                 ("Hans", "Mueller", "1956", "756")),
                ("Grüezi, hier ist Hans Müller, geboren am 3. März 1956, ich möchte die Grippeimpfung.", "de",
                 ("Hans", "Müller", "März", "1956")),
                ("I am Hans Mueller from Bahnhofstrasse 12, Zurich.", "en", ("Hans", "Mueller", "Bahnhofstrasse")),
                ("Hallo, hier spricht Anna Meier, ich möchte die Grippeimpfung, ich bin 70", "de", ("Anna", "Meier")),
                ("Hi, this is John Smith, I am 70, flu shot", "en", ("John", "Smith")),
                ("Bonjour, ici Marie Dupont, j'ai 70 ans", "fr", ("Marie", "Dupont")),
                ("Ich bin Anna Meier und 70", "de", ("Anna", "Meier")),
                ("my date of birth is March 3rd 1955", "en", ("March", "1955")),
                ("I live at Bahnhofstrasse 12 in Zurich", "en", ("Bahnhofstrasse",)),
                ("Please call me Mr. Mueller.", "en", ("Mueller",)),
                ("J'habite rue de Lausanne 5.", "fr", ("Lausanne",))):
            clean, removed = redact(numbers(said, lang))
            self.assertTrue(removed, said)
            for secret in secrets:
                self.assertNotIn(secret, clean, said)
        clean, _ = redact("Hallo, hier spricht Anna Meier, ich bin 70")
        self.assertEqual(ages(clean), [70])

    def test_vaccines_and_ages_survive_redaction(self):
        for said in ("Ich bin 67 Jahre alt.", "Es geht um die Gürtelrose. Ich bin 55 Jahre alt.",
                     "Ich bin Diabetiker, 60 Jahre.", "It's Covid, I am 70.", "Ich bin Rentnerin und 70 Jahre alt.",
                     "Bonjour. Euh, c'est pour le vaccin contre le zona. J'ai 55 ans.", "Hello, I'm 72."):
            self.assertEqual(redact(said), (said, False))

    def test_english_and_french_cut_off_tens(self):
        self.assertEqual(ages(numbers("I am fifty... no, wait: I am fifty-five.", "en")), [55])
        self.assertEqual(ages(numbers("J'ai cinquante... non, cinquante-cinq ans.", "fr")), [55])
        self.assertEqual(ages(numbers("I am fifty-five", "en")), [55])

    def test_first_sentence_keeps_abbreviations(self):
        self.assertEqual(first_sentence("Keine OKP-Indikation nach Art. 12a KLV: Selbstzahler. Zweiter Satz."),
                         "Keine OKP-Indikation nach Art. 12a KLV: Selbstzahler.")
        self.assertEqual(first_sentence("Vor dem 1.1.2027 zahlt die OKP nur. Ab 2027 anders."),
                         "Vor dem 1.1.2027 zahlt die OKP nur.")

    def test_plain_text_is_not_redacted(self):
        self.assertEqual(redact("Ich bin 67 Jahre alt."), ("Ich bin 67 Jahre alt.", False))

    def test_answers_map_to_engine_options(self):
        self.assertEqual(answer(IMMUNO_Q, "Nein. Nein, nichts."), ("none",))
        self.assertEqual(answer(IMMUNO_Q, "Ja."), ("moderate",))
        self.assertEqual(answer(RECORD_Q, "Ja, den hab ich."), (True,))
        self.assertEqual(answer(RECORD_Q, "Non."), (False,))
        self.assertIsNone(answer(IMMUNO_Q, "Ich nehme Methotrexat."))
        self.assertIsNone(answer(IMMUNO_Q, "Ja, äh, nein"))

    def test_volunteered_negation(self):
        self.assertEqual(volunteered(IMMUNO_Q, "ich hab keine Immunschwäche, nichts"), ("none",))
        self.assertIsNone(volunteered(IMMUNO_Q, "ich habe eine Immunschwäche"))  # grade unknown: engine asks
        self.assertIsNone(volunteered(RECORD_Q, "Grippeimpfung, 67 Jahre"))

    def test_readback_is_three_engine_sentences_then_closing(self):
        text = readback(hz_result("moderate"), "de")
        self.assertTrue(text.startswith("Gürtelrose, Herpes Zoster: über den Arzt. Ab 50 mit Immunschwäche "
                                        "empfohlen. In ZH ist bei Immunschwäche ein Arzt nötig."))
        self.assertNotIn("Zweiter Satz", text)
        self.assertIn("Ärztin", text)
        self.assertTrue(text.endswith("bitte bringen Sie Ihr Impfbüchlein mit."))


class Dialogue(unittest.TestCase):
    def test_explicit_no_to_conditions_sends_empty_list(self):
        for reply in ("Keine davon", "Nein.", "Aucune de ces précisions", "Non, rien.", "None of these", "No."):
            with self.subTest(reply=reply):
                _, _, engine, _ = call(["Gürtelrose. Ich bin 55.", "Nein.", reply], ask_conditions=True)
                self.assertEqual([r["patient"]["conditions"] for r in engine.requests], [None, None, []])

    def test_conditions_send_named_codes_as_a_list(self):
        for reply, codes in (("Schwere COPD.", ["copd_severe"]),
                             ("diabetes_type1_uncontrolled", ["diabetes_type1_uncontrolled"]),
                             ("Ich habe eine schwere COPD und schlecht eingestellten Typ-1-Diabetes.",
                              ["copd_severe", "diabetes_type1_uncontrolled"])):
            with self.subTest(reply=reply):
                _, io, engine, _ = call(["Gürtelrose. Ich bin 55.", "Nein.", reply], ask_conditions=True)
                self.assertEqual(io.confirmed[-1]["conditions"], codes)
                self.assertEqual([r["patient"]["conditions"] for r in engine.requests], [None, None, codes])

    def test_bare_yes_to_conditions_asks_which_condition(self):
        for reply in ("Ja.", "Oui.", "Yes."):
            with self.subTest(reply=reply):
                c, io, engine, _ = call(["Gürtelrose. Ich bin 55.", "Nein.", reply], ask_conditions=True)
                self.assertEqual([r["patient"]["conditions"] for r in engine.requests], [None, None, None])
                self.assertEqual(c.pending, CONDITIONS_Q)
                self.assertIn("Welche Vorerkrankungen", io.said[-2])

    def test_scene_b_then_c_flip(self):
        c, io, engine, _ = call(["Es geht um die Gürtelrose. Ich bin 55.", "Nein. Nein, nichts.",
                                 "Ah, warten Sie. Ich nehme Methotrexat.", ""])
        self.assertIn("Haben Sie eine Immunschwäche", io.said[1])            # second person, not "die Person"
        self.assertIn("nicht empfohlen", io.said[2])
        self.assertTrue(io.said[3].startswith("Danke, das ändert die Antwort."))
        self.assertIn("über den Arzt", io.said[3])
        self.assertEqual([r["patient"]["immunodeficiency"] for r in engine.requests], [None, "none", "moderate"])
        self.assertEqual(io.said[-1], "Danke für Ihren Anruf. Auf Wiederhören.")

    def test_5_und_50_reaches_engine_as_55(self):
        _, _, engine, reader = call(["Gürtelrose. Ich bin 5 und 50.", "Nein.", ""])
        self.assertEqual(engine.requests[0]["patient"]["age_years"], 55)
        self.assertIn("55", reader.texts[0])  # the reader gets the normalised text, never "5 und 50"

    def test_operator_correction_reaches_engine(self):
        _, io, engine, _ = call(["Gürtelrose, ich bin 55.", "Ich nehme ein Rheumamittel.", ""],
                                fixes=[{}, {"immunodeficiency": "moderate"}])
        self.assertEqual(engine.requests[-1]["patient"]["immunodeficiency"], "moderate")
        self.assertIn("über den Arzt", io.said[-3])
        # one empty turn after the answer no longer ends the call: "anything else?" first, then the goodbye
        self.assertEqual(io.said[-2], TEXT["de"]["anything_else"])

    def test_nothing_reaches_engine_without_confirm(self):
        _, io, engine, _ = call(["Gürtelrose, ich bin 55."], fixes=[None])  # Operator hangs up at confirm
        self.assertEqual(engine.requests, [])

    def test_missing_age_is_asked_not_guessed(self):
        _, io, engine, _ = call(["Gürtelrose bitte.", "55 Jahre.", "Nein.", ""])
        self.assertEqual(io.said[1], "Wie alt sind Sie?")
        self.assertEqual(engine.requests[0]["patient"]["age_years"], 55)

    def test_name_and_number_never_leave(self):
        _, io, engine, reader = call(["Grüezi, mein Name ist Anna Beispiel, meine Versichertennummer ist "
                                      "756 000 123. Ich bin 55 und möchte mich gegen Gürtelrose impfen.", "Nein.", ""])
        self.assertTrue(io.said[1].startswith("Ihren Namen und Ihre Nummer brauche ich nicht"))
        sent = repr(engine.requests) + repr(reader.texts)
        for secret in ("Anna", "Beispiel", "756", "123"):
            self.assertNotIn(secret, sent)
        self.assertEqual(engine.requests[0]["patient"]["age_years"], 55)
        self.assertEqual(set(engine.requests[0]), {"language", "vaccines", "patient"})

    def test_canton_is_the_pharmacy_canton(self):
        _, _, engine, _ = call(["Gürtelrose, ich bin 55.", "Nein.", ""])
        self.assertTrue(all(r["patient"]["canton"] == "ZH" for r in engine.requests))


if __name__ == "__main__":
    unittest.main()
