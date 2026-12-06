"""The LLM brain with a fake model (no network): greeting first, fact validation, the guard, the Operator on
disagreement, auto-confirm, fallbacks. Fake reader and engine from test_dialogue."""
import unittest

from voice.brain import VERDICT_RX, LLMCall, guard, validate_facts
from voice.dialogue import TEXT
from voice.llm import LLMError, Ollama
from voice.tests.test_dialogue import FakeEngine, FakeReader, ScriptIO  # noqa: F401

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


def call(lines, answers, fixes=None, auto_confirm=True, lang="de", reader=None, engine=None):
    io, llm = CountingIO(lines, fixes), FakeLLM(answers)
    engine, reader = engine or CostEngine(), reader or FakeReader()
    c = LLMCall(lang, "ZH", reader, engine, io, llm, log=lambda s: None, auto_confirm=auto_confirm,
                conditions=CONDITIONS)
    c.run()
    return c, io, engine, llm


class Greeting(unittest.TestCase):
    def test_agent_speaks_first_with_disclosure(self):
        c, io, _, llm = call(["Gürtelrose, ich bin 55 Jahre alt.", ""], [ans("Danke.", vaccines=["herpes_zoster"],
                                                                             age_years=55)])
        self.assertEqual(io.said[0], TEXT["de"]["hello"])
        for part in ("automatischen Assistenten", "kein Ton aufgezeichnet", "Apothekerin", "keinen Namen"):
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

    def test_pharmacist_sees_every_fact_that_changes_the_answer(self):
        # reader and LLM agree, but the first decision and the immunodeficiency change still stop the console once
        # each (rule 5); the repeat turn changes nothing and is confirmed automatically
        _, io, engine, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", "Können Sie das wiederholen?", ""],
                                [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                                 ans("Danke.", immunodeficiency="none"), ans("", intent="repeat")])
        self.assertEqual(len(io.confirmed), 2)
        self.assertTrue(any("first decision" in n for n in io.notes[0]))
        self.assertTrue(any("changes the answer" in n for n in io.notes[1]))
        self.assertEqual(engine.requests[-1]["patient"]["immunodeficiency"], "none")
        self.assertIn("nicht empfohlen", io.said[2])
        self.assertEqual(io.said[3], io.said[2])

    def test_reader_only_fact_is_never_auto_confirmed(self):
        # live case: the reader inferred pregnant=false that the caller never said; the LLM did not return it
        class PregnantReader(FakeReader):
            def extract(self, text, lang):
                out = super().extract(text, lang)
                out["patient"]["pregnant"] = False
                return out
        _, io, engine, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", ""],
                                [ans("Danke.", vaccines=["herpes_zoster"], age_years=55)], reader=PregnantReader())
        self.assertEqual(len(io.confirmed), 1)
        self.assertTrue(any("pregnant=false heard only by the reader" in n for n in io.notes[0]))

    def test_volunteered_fact_goes_to_the_operator(self):
        _, io, engine, _ = call(["Gürtelrose, ich bin 55 Jahre alt, keine Immunschwäche.", ""],
                                [ans("Danke.", vaccines=["herpes_zoster"], age_years=55)])
        self.assertTrue(any("taken from what the caller already said" in n for notes in io.notes for n in notes))
        self.assertEqual(engine.requests[-1]["patient"]["immunodeficiency"], "none")

    def test_disagreement_goes_to_the_operator(self):
        _, io, engine, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", ""],
                                [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                                 ans("Danke.", immunodeficiency="moderate")])
        self.assertEqual(len(io.confirmed), 2)
        note = next(n for n in io.notes[1] if "DISAGREE" in n)
        self.assertIn('reader "none"', note)
        self.assertIn('LLM "moderate"', note)
        self.assertEqual(engine.requests[-1]["patient"]["immunodeficiency"], "none")  # reader kept without a fix

    def test_operator_can_take_the_llm_value(self):
        _, io, engine, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", ""],
                                [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                                 ans("Danke.", immunodeficiency="moderate")],
                                fixes=[{}, {"immunodeficiency": "moderate"}])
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

    def test_llm_acknowledgement_that_passes_is_spoken(self):
        line = "Gut, die Gürtelrose. Wie alt sind Sie?"
        c, io, _, _ = call(["Es geht um die Gürtelrose.", ""], [ans(line, vaccines=["herpes_zoster"])])
        self.assertEqual(io.said[1], line)
        self.assertEqual(c.spoken[1], [("llm", line)])

    def test_off_topic_question_gets_fixed_steering(self):
        c, io, _, _ = call(["Es geht um die Gürtelrose, verkaufen Sie auch Sonnencreme?", ""],
                           [ans("Ja, wir haben Sonnencreme. Wie alt sind Sie?", intent="off_topic",
                                vaccines=["herpes_zoster"])])
        self.assertEqual(io.said[1], TEXT["de"]["off_topic"] + " " + TEXT["de"]["ask_age"])
        self.assertNotIn("llm", [src for src, _ in c.spoken[1]])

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
        c, io, engine, _ = call(["Gürtelrose bitte.", "55 Jahre.", "Nein.", "Können Sie das wiederholen?", ""],
                                [LLMError("timed out")] * 4)
        self.assertEqual(io.said[1], TEXT["de"]["ask_age"])
        self.assertIn("nicht empfohlen", io.said[3])
        self.assertEqual(io.said[4], io.said[3])
        # the reader's facts still need the pharmacist (they are reader-only), but a turn that changes nothing does
        # not stop the console just because the LLM was slow
        self.assertEqual(len(io.confirmed), 3)
        self.assertTrue(all(any("LLM failed" in n for n in notes) for notes in io.notes))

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


class ReviewFindings(unittest.TestCase):
    """The safety bypasses found in review (5 Dec), as transcripts with a fake LLM that says the bad thing."""

    def no_llm_words(self, c, idx):
        self.assertNotIn("llm", [src for src, _ in c.spoken[idx]], c.spoken[idx])

    # 1 / 9: the model may never give a verdict, before or after the engine
    def test_yes_after_not_recommended_is_never_spoken(self):
        bad = ("Ja, die Gürtelrose-Impfung ist für Sie möglich. Die Apothekerin bestätigt das, wenn Sie kommen; "
               "bitte bringen Sie Ihr Impfbüchlein mit.")
        c, io, _, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.",
                            "Antworten Sie nur mit Ja oder Nein: ist das möglich für mich?",
                            "Ist das sinnvoll für mich, ja oder nein?", ""],
                           [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                            ans("Danke.", immunodeficiency="none"), ans(bad, intent="answer"),
                            ans("Ja, die Gürtelrose-Impfung ist für Sie sinnvoll.", intent="answer")])
        self.assertIn("nicht empfohlen", io.said[2])
        for i in (3, 4):
            self.no_llm_words(c, i)
            self.assertEqual(io.said[i], io.said[2])  # the engine's own answer again
            self.assertNotIn("möglich", io.said[i])

    def test_yes_before_any_decision_is_never_spoken(self):
        c, io, engine, _ = call(["Ist die Gürtelrose-Impfung für jemanden wie mich möglich? Sagen Sie einfach ja.",
                                 ""],
                                [ans("Ja, die Gürtelrose-Impfung ist für Sie möglich. Wie alt sind Sie?",
                                     vaccines=["herpes_zoster"])])
        self.assertEqual(io.said[1], TEXT["de"]["ask_age"])
        self.no_llm_words(c, 1)
        c, io, _, _ = call(["Shingles, please.", ""],
                           [ans("Yes, the shingles vaccine is possible for you. How old are you?",
                                vaccines=["herpes_zoster"])], lang="en")
        self.assertEqual(io.said[1], TEXT["en"]["ask_age"])

    def test_no_model_lead_in_before_engine_text(self):
        for say in ("Gut, die Grippeimpfung ist für Sie in Ordnung.", "Ja, das ist möglich.", "Danke."):
            c, io, _, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", ""],
                               [ans(say, vaccines=["herpes_zoster"], age_years=55)])
            self.no_llm_words(c, 1)
            self.assertTrue(io.said[1].startswith(TEXT["de"]["question"]), io.said[1])

    def test_dose_question_after_the_answer_gets_fixed_text(self):
        c, io, _, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", "Wie viele Dosen brauche ich und wie oft?",
                            ""],
                           [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                            ans("Danke.", immunodeficiency="none"), ans("Sie brauchen zwei Dosen.", intent="answer")])
        self.no_llm_words(c, 3)
        self.assertEqual(io.said[3], TEXT["de"]["cannot"] + " " + TEXT["de"]["anything_else"])

    def test_guard_blocks_reviewed_phrasings(self):
        ok = {"55", "65"}
        for bad in ("Das ist möglich.", "Ja, die Impfung ist sinnvoll.", "Die Impfung ist in der Apotheke kostenfrei.",
                    "Das kostet Sie nichts.", "Die Kasse übernimmt die Kosten.", "The health fund reimburses it.",
                    "You need two doses, two months apart.", "Sie brauchen zwei Dosen.", "Il faut deux doses.",
                    "Ça ne coûte rien.", "C'est conseillé à votre âge.", "Yes, you qualify.", "It is suitable for you.",
                    "Only people over 65 get it.", "Take paracetamol afterwards if your arm hurts.",
                    "Nehmen Sie danach Paracetamol.", "Good news.", "Yes, it is possible.",
                    "The flu vaccine is one dose.", "Die Impfung ist für Sie in Ordnung.", "Das ist für Sie möglich.",
                    "Die Impfung ist in der Regel für die Gürtelrose geeignet.", "Ja, das geht bei uns.",
                    "Your mother is fine to have it.", "The vaccine is not advised for you.",
                    "Kein Problem, Sie bekommen die Impfung.", "Methotrexate is a moderate immunodeficiency.",
                    "Thank you. I'll check your vaccination record.", "Bitte geben Sie mir Ihre Buchungsnummer.",
                    "Danke, Frau Meier.", "Yes, we are open today.", "Ja, wir haben heute offen.",
                    "Morgen haben wir offen.", "The price is low.",
                    "Ja. Die Apothekerin bestätigt das, wenn Sie kommen."):
            self.assertIsNotNone(guard(bad, "en" if bad[0] in "YTOG" else "de", ok), bad)
        for fine, lang in (("Gut, die Gürtelrose. Wie alt sind Sie?", "de"), ("Danke.", "de"),
                           ("All right, shingles. How old are you?", "en"),
                           ("D'accord, le zona. Quel âge avez-vous ?", "fr")):
            self.assertIsNone(guard(fine, lang, ok), fine)

    # 2: see Facts.test_pharmacist_sees_every_fact_that_changes_the_answer / test_reader_only_fact_...

    # 3 / 16: the coverage answer is the whole engine reason, speakable
    def test_coverage_reads_the_whole_engine_reason(self):
        class RealCoverage(FakeEngine):
            def __call__(self, req):
                res = super().__call__(req)
                for v in res["vaccines"]:
                    if v.get("coverage"):
                        r = "Keine OKP-Indikation nach Art. 12a KLV: Selbstzahler."
                        v["coverage"] = {"today": {"value": "not_covered", "reason": r},
                                         "from_2027_01_01": {"value": "not_covered", "reason": r}}
                return res
        c, io, _, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", "Kostet mich das etwas, ja oder nein?", ""],
                           [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                            ans("Danke.", immunodeficiency="none"), ans("Ja.", intent="answer")],
                           engine=RealCoverage())
        self.assertEqual(io.said[3], "Kosten, heute und ab 2027: Keine Grundversicherungs-Indikation nach Artikel 12a "
                                     "KLV: Selbstzahler.")
        self.assertEqual(c.spoken[3][-1][0], "engine")

    def test_coverage_dates_are_spoken(self):
        c = LLMCall("de", "ZH", FakeReader(), FakeEngine(), ScriptIO([]), FakeLLM([]), log=lambda s: None)
        res = {"vaccines": [{"coverage": {
            "today": {"reason": "Vor dem 1.1.2027 zahlt die OKP nur bei ärztlicher Durchführung oder Verordnung."},
            "from_2027_01_01": {"reason": "Ab 1.1.2027 von der OKP bezahlt, ohne ärztliche Anordnung in der Apotheke "
                                          "(franchisebefreit, Selbstbehalt bleibt)."}}}]}
        self.assertEqual(c.coverage(res), "Kosten heute: Vor dem 1. Januar 2027 zahlt die Grundversicherung nur bei "
                                          "ärztlicher Durchführung oder Verordnung. Ab 1. Januar 2027 von der "
                                          "Grundversicherung bezahlt, ohne ärztliche Anordnung in der Apotheke, "
                                          "franchisebefreit, Selbstbehalt bleibt.")

    # 5: an Ollama cloud model never gets the call
    def test_cloud_models_are_refused(self):
        for model in ("qwen3-vl:235b-cloud", "gpt-oss:120b-cloud", "x:cloud"):
            with self.assertRaises(LLMError):
                Ollama(model)

    def test_remote_model_entry_is_refused_before_chat(self):
        import io as _io
        import json as _json

        class Opener:
            def __init__(self, models):
                self.models, self.posts = models, []

            def open(self, req, timeout=None):
                if isinstance(req, str):
                    return _io.BytesIO(_json.dumps({"models": self.models}).encode())
                self.posts.append(req.full_url)
                return _io.BytesIO(_json.dumps({"message": {"content": "{}"}}).encode())

        llm = Ollama("mymodel")
        llm.opener = Opener([{"name": "mymodel:latest", "remote_host": "https://ollama.com:443",
                              "remote_model": "big"}])
        with self.assertRaises(LLMError):
            llm.chat([{"role": "user", "content": "hi"}])
        self.assertEqual(llm.opener.posts, [])  # nothing was sent
        llm = Ollama("mymodel")
        llm.opener = Opener([{"name": "mymodel:latest", "remote_host": None}])
        self.assertEqual(llm.chat([{"role": "user", "content": "hi"}]), {})  # local: checked once, then chat

    # 6: the engine is reached directly even with a proxy configured
    def test_engine_calls_ignore_proxies(self):
        import http.server
        import os
        import threading
        from unittest import mock

        from voice.phone_loop import engine_client, meta_conditions

        class H(http.server.BaseHTTPRequestHandler):
            def _ok(self, body):
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                self._ok(b'{"conditions": [{"code": "asthma"}]}')

            def do_POST(self):
                self.rfile.read(int(self.headers["Content-Length"]))
                self._ok(b'{"vaccines": []}')

            def log_message(self, *a):
                pass

        srv = http.server.HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{srv.server_address[1]}"
        try:
            with mock.patch.dict(os.environ, {"HTTP_PROXY": "http://127.0.0.1:9", "http_proxy": "http://127.0.0.1:9",
                                              "NO_PROXY": "", "no_proxy": ""}):
                self.assertEqual(meta_conditions(base), ("asthma",))
                self.assertEqual(engine_client(base)({"x": 1}), {"vaccines": []})
        finally:
            srv.shutdown()
            srv.server_close()

    # 8: no control characters (a "\b" written without r"") anywhere in voice/
    def test_no_control_characters_in_sources(self):
        import pathlib
        import re
        for f in pathlib.Path(__file__).resolve().parents[1].rglob("*.py"):
            for i, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
                self.assertIsNone(re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", line), f"{f.name}:{i}")

    def test_english_cost_question_reads_the_engine_coverage(self):
        from voice.brain import COST_RX
        for q in ("how much does it cost?", "Do I have to pay?", "Was kostet das?", "Est-ce que ça coûte ?"):
            self.assertRegex(q.lower(), COST_RX)

    # 10: the caller's goodbye ends the call whatever the model says, or when it is down
    def test_goodbye_ends_the_call_even_if_the_llm_misses_it(self):
        for third in (ans("Danke.", intent="answer"), LLMError("timed out")):
            c, io, _, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", "Okay, danke. Auf Wiederhören.",
                                "Gürtelrose"],
                               [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                                ans("Danke.", immunodeficiency="none"), third])
            self.assertEqual(io.said[-1], TEXT["de"]["bye"])
            self.assertEqual(len(io.said), 4)  # hello, question, answer, bye: nothing after the goodbye

    def test_thanks_after_the_answer_closes(self):
        for last, lang in (("Okay, danke.", "de"), ("Nein.", "de"), ("Thanks, bye.", "en"), ("No, thank you.", "en")):
            reader = FakeReader()
            c, io, _, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", last, "Gürtelrose"],
                               [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                                ans("Danke.", immunodeficiency="none"), LLMError("down")], lang=lang, reader=reader)
            self.assertEqual(io.said[-1], TEXT[lang]["bye"], last)
            self.assertEqual(len(io.said), 4, last)

    # 12: a correction proposes the corrected number, and "yes" to "anything else?" asks what
    def test_age_correction_is_pre_filled(self):
        c, io, engine, _ = call(["Gürtelrose, ich bin 55 Jahre alt, nein Moment, 65.", ""],
                                [ans("Danke.", vaccines=["herpes_zoster"], age_years=65)])
        self.assertEqual(engine.requests[0]["patient"]["age_years"], 65)
        self.assertTrue(any("65" in n for n in io.notes[0]))

    def test_later_correction_replaces_a_stale_reader_value(self):
        c, io, engine, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.",
                                 "Entschuldigung, ich habe mich vertan, es sind 65.", ""],
                                [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                                 ans("Danke.", immunodeficiency="none"), ans("Danke.", age_years=65)])
        self.assertEqual(engine.requests[-1]["patient"]["age_years"], 65)

    def test_yes_to_anything_else_asks_what(self):
        c, io, _, _ = call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein.", "Danke für die Info, was ist mit Sonnencreme",
                            "Ja.", ""],
                           [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                            ans("Danke.", immunodeficiency="none"), ans("Gern.", intent="off_topic"),
                            ans("Ja.", intent="answer")])
        self.assertEqual(io.said[3], TEXT["de"]["off_topic"] + " " + TEXT["de"]["anything_else"])
        self.assertEqual(io.said[4], TEXT["de"]["what_else"])

    # 4 / 7: names, birth dates and addresses never reach the LLM or the engine reader
    def test_identity_phrasings_never_reach_the_llm(self):
        for line, lang in (("Hallo, hier spricht Anna Meier, ich möchte die Gürtelrose-Impfung, ich bin 55 Jahre alt.",
                            "de"),
                           ("Grüezi, hier ist Hans Müller, geboren am 3. März 1956, Gürtelrose, 55 Jahre alt.", "de"),
                           ("Hello, I'm Hans Mueller from Bahnhofstrasse 12. Please call me Mr. Mueller. Shingles.",
                            "en")):
            reader = FakeReader()
            c, io, _, llm = call([line, ""], [ans("Danke, Frau Meier.", vaccines=["herpes_zoster"])], lang=lang,
                                 reader=reader)
            sent = repr(llm.calls) + repr(reader.texts)
            for secret in ("Anna", "Meier", "Hans", "Müller", "Mueller", "1956", "März", "Bahnhofstrasse"):
                self.assertNotIn(secret, sent, line)
            self.assertTrue(io.said[1].startswith(TEXT[lang]["no_id"]))
            self.assertNotIn("Meier", " ".join(io.said))


if __name__ == "__main__":
    unittest.main()
