"""Regression tests for the test-sweep findings (fakes only, no network, no audio):
1. an age correction keeps the number the caller means, not the one they deny ("72, nicht 62");
2. spoken numbers 0-110 in French (soixante-dix, quatre-vingt-onze, septante, nonante), and de/en gaps;
3. Whisper's "cinquante, cinquante-cinq" / "50, 55" for one age is that age;
4. a caller who asks for a person hears the fixed pharmacist line, and the call goes on;
5. "Neumokokken" (the phone band drops the P), VRS in French, RSV in the Whisper hints;
6. "tick-borne" is not a birth date.
"""
import unittest

from voice import audio
from voice.brain import HUMAN_RX, LLMCall
from voice.collect import CollectCall
from voice.dialogue import TEXT, numbers, redact
from voice.tests.test_brain import CONDITIONS, CostEngine, FakeLLM, ans, call
from voice.tests.test_dialogue import FakeReader, ScriptIO


def llm_call(lang="de"):
    return LLMCall(lang, "ZH", FakeReader(), CostEngine(), ScriptIO([]), FakeLLM([]), log=lambda s: None,
                   conditions=CONDITIONS)


class AgeCorrection(unittest.TestCase):
    def test_the_denied_number_is_never_the_age(self):
        for lang, line, want in (
                ("de", "Ich bin 72, nicht 62.", 72),
                ("de", "Entschuldigung, ich bin 72, nicht 62 Jahre.", 72),
                ("de", "Nicht 62, sondern 72.", 72),
                ("de", "55, nein Moment, 65.", 65),
                ("de", "Entschuldigung, 55, nein 65.", 65),  # "nein 65" is the new number, not a denial
                ("fr", "Pardon, j'ai soixante-douze ans, pas soixante-deux.", 72),
                ("fr", "Pardon, j'ai 72 ans, pas 62.", 72),
                ("fr", "Pas 62 ans, mais 72.", 72),
                ("en", "Sorry, I am 72, not 62.", 72),
                ("en", "Not 62 but 72.", 72),
                ("en", "Sorry, I mean 65.", 65)):
            c = llm_call(lang)
            self.assertEqual(c.corrected_age(numbers(line, lang)), want, line)

    def test_no_correction_no_number(self):
        c = llm_call()
        self.assertIsNone(c.corrected_age("Ich bin 72 Jahre alt."))
        self.assertIsNone(c.corrected_age("Entschuldigung, nicht 2 Mal."))

    def test_a_call_keeps_the_meant_age_in_three_languages(self):
        for lang, line in (("de", "Gürtelrose. Entschuldigung, ich bin 72, nicht 62."),
                           ("fr", "Le zona. Pardon, j'ai 72 ans, pas 62."),
                           ("en", "Shingles. Sorry, I am 72, not 62.")):
            # the model takes the denied number: 72 still reaches the engine
            _, io, engine, _ = call([line, ""], [ans("Danke.", vaccines=["herpes_zoster"], age_years=62)], lang=lang)
            self.assertEqual(engine.requests[0]["patient"]["age_years"], 72, line)
            self.assertTrue(any("72" in n for n in io.notes[0]), line)  # the pharmacist sees it


class FrenchNumbers(unittest.TestCase):
    FR = {"dix": 10, "onze": 11, "douze": 12, "quinze": 15, "seize": 16, "dix-sept": 17, "dix huit": 18,
          "dix-neuf": 19, "vingt et un": 21, "trente-deux": 32, "cinquante-cinq": 55, "soixante": 60,
          "soixante-dix": 70, "soixante et onze": 71, "soixante-et-onze": 71, "soixante-douze": 72,
          "soixante dix sept": 77, "soixante-dix-neuf": 79, "quatre-vingts": 80, "quatre-vingt-un": 81,
          "quatre-vingt-cinq": 85, "quatre-vingt-dix": 90, "quatre-vingt-onze": 91, "quatre-vingt-dix-neuf": 99,
          "septante": 70, "septante et un": 71, "septante-deux": 72, "huitante": 80, "huitante-trois": 83,
          "octante-quatre": 84, "nonante": 90, "nonante et un": 91, "nonante-neuf": 99, "cent": 100,
          "cent un": 101, "cent dix": 110}

    def test_french_0_to_110(self):
        for spoken, n in self.FR.items():
            self.assertEqual(numbers(f"j'ai {spoken} ans", "fr"), f"j'ai {n} ans", spoken)

    def test_words_that_are_not_ages_stay(self):
        for text in ("un vaccin", "deux fois", "quatre ans de plus", "deux cents"):
            self.assertEqual(numbers(text, "fr"), text)

    def test_german_and_english(self):
        for text, lang, want in (("einundsiebzig", "de", "71"), ("ein und siebzig", "de", "71"),
                                 ("zweiundneunzig", "de", "92"), ("neunzehn", "de", "19"),
                                 ("hundert Jahre", "de", "100 Jahre"), ("hundertzwei", "de", "102"),
                                 ("seventy-one", "en", "71"), ("seventy one", "en", "71"), ("ninety-nine", "en", "99"),
                                 ("a hundred years", "en", "100 years"), ("one hundred and two", "en", "102")):
            self.assertEqual(numbers(text, lang), want, text)


class RepeatedTens(unittest.TestCase):
    def test_tens_then_the_whole_number_is_that_number(self):
        for text, lang, want in (("j'ai cinquante, cinquante-cinq ans", "fr", "j'ai 55 ans"),
                                 ("j'ai 50, 55 ans", "fr", "j'ai 55 ans"),
                                 ("ich bin fünfzig, fünfundfünfzig Jahre", "de", "ich bin 55 Jahre"),
                                 ("I am fifty, fifty-five", "en", "I am 55")):
            self.assertEqual(numbers(text, lang), want, text)

    def test_two_different_numbers_stay(self):
        for text in ("50, 65 ans", "50,55 francs", "1950, 1955"):
            self.assertEqual(numbers(text, "fr"), text)


class AskForAPerson(unittest.TestCase):
    LINES = {"de": "Kann ich mit einem Menschen sprechen?", "fr": "Je voudrais parler à quelqu'un.",
             "en": "Can I speak to a real person?"}

    def test_phrasings(self):
        for line in ("Ich möchte mit einem echten Menschen sprechen.", "Kann ich die Apothekerin sprechen?",
                     "Je veux parler à une vraie personne.", "Puis-je parler avec le pharmacien ?",
                     "Can I talk to someone?", "I want a human."):
            self.assertRegex(line.lower(), HUMAN_RX)
        for line in ("Es geht um die Gürtelrose, ich bin 55.", "C'est pour le zona.", "Shingles, I am 55."):
            self.assertNotRegex(line.lower(), HUMAN_RX)

    def test_fixed_line_then_the_call_goes_on(self):
        for lang, line in self.LINES.items():
            # the model's own words are verdict-like: never spoken here
            c, io, engine, _ = call([line, "Gürtelrose, ich bin 55 Jahre alt.", ""],
                                    [ans("Sie sollten sich impfen lassen.", intent="off_topic"),
                                     ans("Danke.", vaccines=["herpes_zoster"], age_years=55)], lang=lang)
            self.assertEqual(io.said[1], TEXT[lang]["off_topic"] + " " + TEXT[lang]["ask_both"], lang)
            self.assertTrue(engine.requests, lang)  # the call went on to the engine
            self.assertIn(TEXT[lang]["question"], io.said[2], lang)

    def test_after_the_answer(self):
        c, io, _, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", "Kann ich mit einem Menschen sprechen?", ""],
                           [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                            ans("Danke.", immunodeficiency="none"), ans("Ja.", intent="off_topic")])
        self.assertEqual(io.said[3], TEXT["de"]["off_topic"] + " " + TEXT["de"]["anything_else"])

    def test_callback_mode_keeps_collecting(self):
        io = ScriptIO(["Je voudrais parler à quelqu'un.", "C'est pour le zona, j'ai 55 ans.", ""])
        c = CollectCall("fr", "ZH", FakeReader(), CostEngine(), io,
                        FakeLLM([ans("D'accord.", intent="off_topic"),
                                 ans("Merci.", vaccines=["herpes_zoster"], age_years=55)]),
                        log=lambda s: None, conditions=CONDITIONS)
        c.run()
        self.assertEqual(io.said[1], TEXT["fr"]["off_topic"] + " " + TEXT["fr"]["ask_both"])
        self.assertEqual((c.vaccines, c.patient["age_years"]), (["herpes_zoster"], 55))


class VaccineWords(unittest.TestCase):
    def test_pneumo_without_p_and_vrs(self):
        c = llm_call()
        for word in ("Neumokokken", "Pneumokokken", "neumo", "pneumocoque"):
            self.assertTrue(c.grounded("vaccines", "pneumococcal", word), word)
        for word in ("le vaccin contre le VRS", "RSV-Impfung", "RSV vaccine"):
            self.assertTrue(c.grounded("vaccines", "rsv", word), word)

    def test_neumokokken_is_not_taken_for_a_name(self):
        self.assertEqual(redact("Hier ist Neumokokken Impfung gefragt.")[0], "Hier ist Neumokokken Impfung gefragt.")

    def test_whisper_hints_name_rsv(self):
        self.assertIn("RSV-Impfung", audio.PROMPT["de"])
        self.assertIn("VRS", audio.PROMPT["fr"])
        self.assertIn("RSV vaccine", audio.PROMPT["en"])


class Redaction(unittest.TestCase):
    def test_tick_borne_is_not_a_birth_date(self):
        for text in ("I want the tick-borne encephalitis vaccine.", "Is it airborne?", "The tick borne one."):
            self.assertEqual(redact(text), (text, False), text)

    def test_birth_dates_are_still_removed(self):
        for text in ("I was born on 3 March, shingles please.", "I was born in 1958, shingles please."):
            clean, removed = redact(text)
            self.assertTrue(removed, text)
            self.assertNotIn("born", clean)
            self.assertNotRegex(clean, r"March|1958")


if __name__ == "__main__":
    unittest.main()
