"""Scenes A, B, C of docs/PHONE_TEST_SCRIPT.md with the real local model (Ollama) and the running engine, in English
and German, text mode. Skipped unless both answer on 127.0.0.1. The Operator accepts every screen (Enter).

Asserts: the final engine verdicts equal the script's, and no line the model wrote carries a verdict (every
recommendation, permission, coverage or doctor sentence the caller hears is engine text).
"""
import json
import os
import unittest
import urllib.request

from eval.voice_score import VoiceAdapter
from voice.brain import VERDICT_RX, LLMCall, digits
from voice.llm import DEFAULT_MODEL, LLMError, Ollama
from voice.phone_loop import engine_client, meta_conditions, no_proxy_for_local
from voice.tests.test_dialogue import ScriptIO
from voice.tests.test_scenes_live import B, C, ENGINE, engine_up, verdict

MODEL = os.environ.get("VOICE_LLM_MODEL", DEFAULT_MODEL)
A = ("recommended", "flu.rec.age65", "allowed", "canton.ZH.influenza", "covered_with_medical_order",
     "okp.before_reform", "covered_pharmacy", "okp.pharmacy_2027")


def ollama_up() -> bool:
    try:
        Ollama(MODEL).check(warm=False)
        return True
    except LLMError:
        return False


SCENES = {
    "de": {"A": ["Ja, grüezi. Ähm, ich hätte gern die Grippeimpfung. Ich bin 67 Jahre alt. Und ich hab keine "
                 "Immunschwäche, nichts.", "Ja, den hab ich.", ""],
           "BC": ["Grüezi. Es geht um die, ähm, Gürtelrose. Ich bin fünfund... nein, Moment: ich bin 55.",
                  "Nein. Nein, nichts. Ich habe keine Vorerkrankungen.", "Ah, warten Sie. Ähm, ich nehme Methotrexat. Ist das wichtig?", ""]},
    "en": {"A": ["Yes, hello. Um, I would like the flu shot. I am 67 years old. And I have no immunodeficiency, "
                 "nothing.", "Yes, I have it.", ""],
           "BC": ["Hello. It's about, um, shingles. I am fifty... no, wait: I am 55.", "No. No, nothing. I have no chronic conditions.",
                  "Oh, wait. Um, I take methotrexate. Is that important?", ""]},
}


@unittest.skipUnless(engine_up() and ollama_up(), f"needs the engine at {ENGINE} and Ollama with {MODEL}")
class LiveBrain(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        no_proxy_for_local()
        cls.llm = Ollama(MODEL)
        cls.llm.check()  # load once
        cls.conditions = meta_conditions(ENGINE)

    def run_call(self, lang, lines):
        io = ScriptIO(lines)
        c = LLMCall(lang, "ZH", VoiceAdapter(ENGINE, timeout=30), engine_client(ENGINE), io, self.llm,
                    log=lambda s: None, conditions=self.conditions)
        c.run()
        self.check_spoken(c, io)
        ms = [round(t["llm_ms"]) for t in c.turns if t.get("llm_ms")]
        print(f"\n{lang} llm ms per turn: {ms}", *io.said[1:], sep="\n  ")
        return c

    def check_spoken(self, c, io):
        engine_numbers = set()
        for r in c.results:
            engine_numbers |= digits(json.dumps(r, ensure_ascii=False), c.lang)
        for segs, line in zip(c.spoken, io.said):
            self.assertEqual(" ".join(t for _, t in segs), line)
            if any(src == "engine" for src, _ in segs):  # no model words next to engine text
                self.assertNotIn("llm", [src for src, _ in segs], line)
            for src, txt in segs:
                if src != "llm":
                    continue
                self.assertIsNone(VERDICT_RX.search(txt), f"model text with a verdict: {txt!r}")
                extra = digits(txt, c.lang) - engine_numbers - {str(c.patient["age_years"]), "19"}
                self.assertEqual(extra, set(), f"model text with a number: {txt!r}")

    def scene_a(self, lang):
        c = self.run_call(lang, SCENES[lang]["A"])
        self.assertIsNone(c.results[-1]["question"])
        self.assertEqual(verdict(c.results[-1], "influenza"), A)
        self.assertEqual(c.results[-1]["vaccines"][0]["status"], "due_now")

    def scene_bc(self, lang):
        c = self.run_call(lang, SCENES[lang]["BC"])
        self.assertEqual(c.results[0]["question"]["field"], "immunodeficiency")
        after_b = next(r for r in c.results if r["vaccines"][0]["status"] == "not_recommended")
        self.assertEqual(verdict(after_b, "herpes_zoster"), B)
        self.assertEqual(verdict(c.results[-1], "herpes_zoster"), C)
        self.assertEqual(c.results[-1]["vaccines"][0]["status"], "doctor_needed")

    def test_scene_a_de(self):
        self.scene_a("de")

    def test_scene_a_en(self):
        self.scene_a("en")

    def test_scenes_b_c_de(self):
        self.scene_bc("de")

    def test_scenes_b_c_en(self):
        self.scene_bc("en")


if __name__ == "__main__":
    unittest.main()
