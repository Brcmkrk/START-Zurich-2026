"""The LLM brain with a fake model (no network): greeting first, fact validation, the guard, the Operator on
disagreement, auto-confirm, fallbacks. Fake reader and engine from test_dialogue."""
import unittest

from voice.brain import VERDICT_RX, LLMCall, guard, validate_facts
from voice.dialogue import TEXT
from voice.llm import LLMError, Ollama
from voice.tests.test_dialogue import FakeEngine, FakeReader, ScriptIO

CONDITIONS = ("immunosuppressive_therapy", "asthma")


class FakeLLM:
    """Answers from a list (one per caller turn); an Exception item is raised. Records the messages it got."""

    def __init__(self, answers):
        self.answers, self.calls, self.last_ms = list(answers), [], 5.0

    def chat(self, messages, schema=None):
        self.calls.append(messages)
        a = self.answers.pop(0) if self.answers else {"facts": {}, "intent": "unclear", "say": "", "end": False}
        if isinstance(a, Exception):
            raise a
        return a


def ans(say="", intent="vaccination", end=False, **facts):
    return {"facts": facts, "intent": intent, "say": say, "end": end}


class CountingIO(ScriptIO):
    def __init__(self, lines, fixes=None):
        super().__init__(lines, fixes)
        self.notes = []

    def confirm(self, state, notes):
        self.notes.append(list(notes))
        return super().confirm(state, notes)


class CostEngine(FakeEngine):
    """FakeEngine with coverage reasons, as the real engine gives them."""

    def __call__(self, req):
        res = super().__call__(req)
        for v in res["vaccines"]:
            for k, c in (v.get("coverage") or {}).items():
                c["reason"] = f"Kostenregel {k}."
        return res


def call(lines, answers, fixes=None, auto_confirm=True):
    io, engine, reader, llm = CountingIO(lines, fixes), CostEngine(), FakeReader(), FakeLLM(answers)
    c = LLMCall("de", "ZH", reader, engine, io, llm, log=lambda s: None, auto_confirm=auto_confirm,
                conditions=CONDITIONS)
    c.run()
    return c, io, engine, llm


class Greeting(unittest.TestCase):
    def test_agent_speaks_first_with_disclosure(self):
        c, io, _, llm = call(["Gürtelrose, ich bin 55 Jahre alt.", ""], [ans("Danke.", vaccines=["herpes_zoster"],
                                                                             age_years=55)])
        self.assertEqual(io.said[0], TEXT["de"]["hello"])
        for part in ("automatischen Assistenten", "nichts aufgezeichnet", "Apothekerin", "keinen Namen"):
            self.assertIn(part, io.said[0])
        # the model saw the greeting as the first assistant turn, before any caller words
        first = llm.calls[0]
        self.assertEqual(first[1], {"role": "assistant", "content": TEXT["de"]["hello"]})
        self.assertEqual(c.spoken[0], [("fixed", TEXT["de"]["hello"])])


class Facts(unittest.TestCase):
    def test_validation_drops_unknown_fields_and_values(self):
        facts, dropped = validate_facts({"vaccines": ["herpes_zoster", "shingrix", "herpes_zoster"], "age_years": "55",
                                         "immunodeficiency": "a bit", "pregnant": "yes", "name": "Anna",
                                         "birth_date": "1971-03-12", "canton": "VD", "conditions": ["asthma", "flu"],
                                         "vaccination_record_available": True, "insurance_number": "756"},
                                        CONDITIONS)
        self.assertEqual(facts, {"vaccines": ["herpes_zoster"], "conditions": ["asthma"],
                                 "vaccination_record_available": True})
        text = " ".join(dropped)
        for bad in ("shingrix", "age_years", "immunodeficiency", "pregnant", "name", "birth_date", "canton", "flu",
                    "insurance_number"):
            self.assertIn(bad, text)

    def test_invented_facts_never_reach_the_engine(self):
        # the model invents influenza, an age of 60 and a booklet: none of them is in the caller's words
        _, _, engine, _ = call(["Es geht um die Gürtelrose. Ich bin 55 Jahre alt.", "Nein.", ""],
                               [ans("Danke.", vaccines=["herpes_zoster", "influenza"], age_years=60,
                                    vaccination_record_available=True), ans("Danke.", immunodeficiency="none")])
        first = engine.requests[0]
        self.assertEqual(first["vaccines"], ["herpes_zoster"])
        self.assertEqual(first["patient"]["vaccination_record_available"], None)
        self.assertEqual(first["patient"]["age_years"], 55)  # reader value kept, the LLM's 60 only shown

    def test_agreement_is_confirmed_automatically(self):
        _, io, engine, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", ""],
                                [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                                 ans("Danke.", immunodeficiency="none")])
        self.assertEqual(io.confirmed, [])  # the console never stopped
        self.assertEqual(engine.requests[-1]["patient"]["immunodeficiency"], "none")
        self.assertIn("nicht empfohlen", io.said[2])

    def test_disagreement_goes_to_the_operator(self):
        _, io, engine, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", ""],
                                [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                                 ans("Danke.", immunodeficiency="moderate")])
        self.assertEqual(len(io.confirmed), 1)
        note = next(n for n in io.notes[0] if "DISAGREE" in n)
        self.assertIn('reader "none"', note)
        self.assertIn('LLM "moderate"', note)
        self.assertEqual(engine.requests[-1]["patient"]["immunodeficiency"], "none")  # reader kept without a fix

    def test_operator_can_take_the_llm_value(self):
        _, io, engine, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", ""],
                                [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                                 ans("Danke.", immunodeficiency="moderate")],
                                fixes=[{"immunodeficiency": "moderate"}])
        self.assertEqual(engine.requests[-1]["patient"]["immunodeficiency"], "moderate")
        self.assertIn("über den Arzt", io.said[2])

    def test_fact_only_from_the_llm_stops_the_console(self):
        # the fake reader does not know "Zona"-less "shingles"; the LLM does: grounded, but the Operator checks
        _, io, engine, _ = call(["Shingles bitte, ich bin 55 Jahre alt.", "Nein.", ""],
                                [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                                 ans("Danke.", immunodeficiency="none")])
        self.assertTrue(any("only by the LLM" in n for n in io.notes[0]))
        self.assertEqual(engine.requests[0]["vaccines"], ["herpes_zoster"])

    def test_nothing_reaches_engine_when_operator_hangs_up(self):
        _, _, engine, _ = call(["Shingles bitte, ich bin 55 Jahre alt."],
                               [ans("Danke.", vaccines=["herpes_zoster"], age_years=55)], fixes=[None])
        self.assertEqual(engine.requests, [])


class Guard(unittest.TestCase):
    def test_guard_function(self):
        ok = {"55"}
        self.assertIsNone(guard("Gut, die Gürtelrose. Wie alt sind Sie?", "de", ok))
        self.assertIsNone(guard("Mit 55, danke. Eine Frage noch.", "de", ok))
        for bad in ("Die Impfung ist für Sie empfohlen.", "Das ist ab 65 möglich.", "Die Krankenkasse zahlt das.",
                    "Sprechen Sie mit Ihrem Arzt.", "Shingrix ist gut.", "Wir haben heute bis 18 Uhr offen.",
                    "Wie ist Ihr Name?", "Thank you, how old are you?", "Vous pouvez le faire en pharmacie.",
                    "The vaccine is covered.", "Le vaccin est recommandé dès 65 ans."):
            self.assertIsNotNone(guard(bad, "de", ok), bad)

    def test_verdict_like_llm_text_is_replaced(self):
        c, io, _, _ = call(["Es geht um die Gürtelrose.", ""],
                           [ans("Die Gürtelrose-Impfung ist ab 50 empfohlen. Wie alt sind Sie?",
                                vaccines=["herpes_zoster"])])
        self.assertEqual(io.said[1], TEXT["de"]["ask_age"])
        self.assertEqual(c.spoken[1], [("fixed", TEXT["de"]["ask_age"])])
        self.assertTrue(any("verdict-like" in g for t in c.turns for g in t.get("guard", [])))

    def test_invented_number_is_replaced(self):
        _, io, _, _ = call(["Es geht um die Gürtelrose.", ""],
                           [ans("Gut. Sie brauchen 2 Dosen. Wie alt sind Sie?", vaccines=["herpes_zoster"])])
        self.assertEqual(io.said[1], TEXT["de"]["ask_age"])

    def test_verdict_lead_in_is_dropped_before_engine_text(self):
        c, io, _, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", ""],
                           [ans("Die Impfung ist in der Apotheke erlaubt.", vaccines=["herpes_zoster"], age_years=55)])
        self.assertEqual(io.said[1], TEXT["de"]["question"] + " " + "Haben Sie eine Immunschwäche oder nehmen Sie "
                         "Medikamente, die das Immunsystem schwächen?")
        self.assertNotIn("erlaubt", io.said[1])

    def test_off_topic_is_steered_back(self):
        c, io, _, _ = call(["Verkaufen Sie Sonnencreme?", ""],
                           [ans("Ja, die Sonnencreme kostet 12 Franken.", intent="off_topic")])
        self.assertEqual(io.said[1], TEXT["de"]["off_topic"] + " " + TEXT["de"]["ask_both"])

    def test_llm_steering_that_passes_is_spoken(self):
        line = "Ich kann nur bei Impffragen helfen; dabei hilft Ihnen die Apothekerin gern. Wie alt sind Sie?"
        c, io, _, _ = call(["Es geht um die Gürtelrose, verkaufen Sie auch Sonnencreme?", ""],
                           [ans(line, intent="off_topic", vaccines=["herpes_zoster"])])
        self.assertEqual(io.said[1], line)
        self.assertEqual(c.spoken[1], [("llm", line)])

    def test_no_llm_segment_ever_carries_a_verdict(self):
        c, io, _, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", "Ich nehme Methotrexat.",
                            "Zahlt das die Kasse?", ""],
                           [ans("Danke, das ist empfohlen.", vaccines=["herpes_zoster"], age_years=55),
                            ans("Danke.", immunodeficiency="none"), ans("Gut, dann über den Arzt."),
                            ans("Ja, die Kasse zahlt.", intent="coverage")])
        for segs in c.spoken:
            for src, txt in segs:
                if src == "llm":
                    self.assertIsNone(VERDICT_RX.search(txt), txt)
        self.assertTrue(io.said[3].startswith("Danke, das ändert die Antwort."))
        self.assertIn("über den Arzt", io.said[3])


class Robustness(unittest.TestCase):
    def test_llm_down_falls_back_to_fixed_questions(self):
        c, io, engine, _ = call(["Gürtelrose bitte.", "55 Jahre.", "Nein.", ""],
                                [LLMError("down"), LLMError("down"), LLMError("down")])
        self.assertEqual(io.said[1], TEXT["de"]["ask_age"])
        self.assertIn("nicht empfohlen", io.said[3])
        self.assertTrue(all(any("no LLM" in n for n in notes) for notes in io.notes))

    def test_goodbye_ends_the_call(self):
        c, io, _, _ = call(["Nein danke, tschüss.", "Gürtelrose"], [ans("Auf Wiedersehen.", intent="goodbye", end=True)])
        self.assertEqual(io.said[-1], TEXT["de"]["bye"])
        self.assertEqual(io.said, [TEXT["de"]["hello"], TEXT["de"]["bye"]])

    def test_repeat_and_coverage_come_from_the_engine(self):
        c, io, _, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", "Können Sie das noch einmal sagen?",
                            "Zahlt das die Krankenkasse?", ""],
                           [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                            ans("Danke.", immunodeficiency="none"), ans("Klar.", intent="repeat"),
                            ans("Ja.", intent="coverage")])
        self.assertEqual(io.said[3], io.said[2].replace("Danke. ", "", 1))
        self.assertEqual(io.said[4], f'{TEXT["de"]["cov_today"]} Kostenregel today. '
                                     f'{TEXT["de"]["cov_2027"]} Kostenregel from_2027_01_01.')
        self.assertEqual(c.spoken[4][-1][0], "engine")

    def test_name_is_not_given_to_the_llm(self):
        c, io, _, llm = call(["Mein Name ist Anna Beispiel, Gürtelrose, ich bin 55 Jahre alt.", ""],
                             [ans("Danke.", vaccines=["herpes_zoster"], age_years=55)])
        self.assertNotIn("Anna", repr(llm.calls))
        self.assertTrue(io.said[1].startswith(TEXT["de"]["no_id"]))

    def test_llm_client_refuses_remote_hosts(self):
        with self.assertRaises(LLMError):
            Ollama("qwen3-vl:2b-instruct", "http://example.com:11434")
        Ollama("qwen3-vl:2b-instruct", "http://127.0.0.1:11434")  # local is fine (no request made)


if __name__ == "__main__":
    unittest.main()
