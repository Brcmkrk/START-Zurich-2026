"""Scenes A-E of docs/PHONE_TEST_SCRIPT.md in text mode against the running engine (http://127.0.0.1:8000).

Skipped when no engine answers. Caller lines are as Whisper usually writes them (digits for numbers); the expected
values and rule ids are the ones recorded in the script on 5 Dec 2026.
"""
import json
import os
import unittest
import urllib.request

from eval.voice_score import VoiceAdapter
from voice.dialogue import Call
from voice.phone_loop import engine_client
from voice.tests.test_dialogue import ScriptIO

ENGINE = os.environ.get("ENGINE_URL", "http://127.0.0.1:8000")


def engine_up() -> bool:
    try:
        urllib.request.urlopen(urllib.request.Request(ENGINE + "/api/meta"), timeout=3).read()
        return True
    except Exception:
        return False


def verdict(result, vaccine):
    v = next(x for x in result["vaccines"] if x["vaccine"] == vaccine)
    cov = v["coverage"]
    return (v["recommended"]["value"], v["recommended"]["rule_id"], v["pharmacy"]["value"], v["pharmacy"]["rule_id"],
            cov["today"]["value"], cov["today"]["rule_id"], cov["from_2027_01_01"]["value"],
            cov["from_2027_01_01"]["rule_id"])


def fail_on_engine_error(message):
    if message.startswith("engine error:"):
        raise AssertionError(message)


def run(lang, canton, lines, fixes=None):
    io = ScriptIO(lines, fixes)
    c = Call(lang, canton, VoiceAdapter(ENGINE, timeout=30), engine_client(ENGINE), io, log=fail_on_engine_error)
    c.run()
    return c, io


B = ("not_recommended", "hz.rec.age65", "allowed", "canton.ZH.herpes_zoster", "not_covered", "okp.no_indication",
     "not_covered", "okp.no_indication")
C = ("recommended", "hz.rec.age50_immunodeficiency", "doctor_needed", "canton.ZH.immunodeficiency",
     "covered_with_medical_order", "okp.before_reform", "covered_with_medical_order", "okp.art4a_1bis.immuno")


@unittest.skipUnless(engine_up(), f"no engine at {ENGINE}")
class Scenes(unittest.TestCase):
    def test_scene_a_flu_67(self):
        c, io = run("de", "ZH", ["Ja, grüezi. Ähm, ich hätte gern die Grippeimpfung. Ich bin 67 Jahre alt. Und ich hab "
                                 "keine Immunschwäche, nichts.", "Ja, den hab ich.", ""])
        # "keine Immunschwäche" is read up front (by the engine's reader, or the volunteered() backup): the only
        # question spoken is the booklet one.
        self.assertEqual(c.results[-1]["question"], None)
        self.assertEqual(c.patient["immunodeficiency"], "none")
        self.assertFalse(any("Immunschwäche" in s for s in io.said[1:]))
        self.assertEqual(io.said[1], "Danke. Eine Frage, die die Antwort ändert: Liegt ein Impfausweis vor?")
        self.assertEqual(c.results[-1]["vaccines"][0]["status"], "due_now")
        self.assertEqual(verdict(c.results[-1], "influenza"),
                         ("recommended", "flu.rec.age65", "allowed", "canton.ZH.influenza",
                          "covered_with_medical_order", "okp.before_reform", "covered_pharmacy", "okp.pharmacy_2027"))
        print("\nA:", *io.said[1:], sep="\n  ")

    def test_scene_b_and_c_methotrexate_flip(self):
        c, io = run("de", "ZH", ["Grüezi. Es geht um die, ähm, Gürtelrose. Ich bin fünfund... nein, Moment: ich bin 55.",
                                 "Nein. Nein, nichts. Ich habe keine Vorerkrankungen.",
                                 "Ah, warten Sie. Ähm, ich nehme Methotrexat. Ist das wichtig?",
                                 ""])
        first, after_b, after_c = c.results[0], c.results[1], c.results[-1]
        self.assertEqual(first["question"]["field"], "immunodeficiency")
        self.assertEqual(c.results[0]["vaccines"][0]["recommended"]["value"], "needs_info")
        self.assertEqual(verdict(after_b, "herpes_zoster"), B)
        self.assertEqual(after_b["vaccines"][0]["status"], "not_recommended")
        self.assertEqual(verdict(after_c, "herpes_zoster"), C)
        self.assertEqual(after_c["vaccines"][0]["status"], "doctor_needed")
        self.assertTrue(io.said[3].startswith("Danke, das ändert die Antwort."))
        print("\nB+C:", *io.said[1:], sep="\n  ")

    def test_scene_b_telephone_transcript(self):
        """What Whisper small wrote for scene B on 8 kHz audio (#58): '5 und 50' must still give 55 and B."""
        c, _ = run("de", "ZH", ["Grüezi. Es geht um die, ähm, Gürtelrose. Ich bin 5 und... nein, Moment, ich bin "
                                "5 und 50.", "Nein. Nein, nichts. Ich habe keine Vorerkrankungen.", ""])
        self.assertEqual(c.results[0]["vaccines"][0]["status"], "info_missing")
        self.assertEqual(verdict(c.results[-1], "herpes_zoster"), B)

    def test_scene_c_operator_sets_moderate(self):
        """The script's Operator path: the Operator sets immunodeficiency=moderate on the confirm screen."""
        c, io = run("de", "ZH", ["Gürtelrose. Ich bin 55.", "Nein.", "Moment, ich nehme ein Medikament.", ""],
                    fixes=[{}, {}, {"immunodeficiency": "moderate"}])
        self.assertIsNone(io.confirmed[1]["conditions"])
        self.assertEqual(c.results[1]["question"]["field"], "conditions")
        self.assertEqual(verdict(c.results[-1], "herpes_zoster"), C)

    def test_scene_d_french_vaud(self):
        c, io = run("fr", "VD", ["Bonjour. Euh, c'est pour le vaccin contre le zona. J'ai 55 ans.",
                                 "Non, rien. Je n'ai pas de maladie chronique.",
                                 "Ah, attendez... euh, je prends du méthotrexate.", ""])
        self.assertEqual(verdict(c.results[1], "herpes_zoster")[2:4],
                         ("followup_doses_only", "canton.VD.herpes_zoster.followup"))
        # After methotrexate the running engine (datapack-2026-12-02) gives the VD immunodeficiency rule,
        # as recorded in docs/PHONE_TEST_SCRIPT.md on 5 Dec.
        self.assertEqual(verdict(c.results[-1], "herpes_zoster")[2:4], ("doctor_needed", "canton.VD.immunodeficiency"))
        self.assertEqual(c.results[-1]["vaccines"][0]["status"], "doctor_needed")
        for got, want in ((verdict(c.results[1], "herpes_zoster"), B), (verdict(c.results[-1], "herpes_zoster"), C)):
            self.assertEqual(got[:2] + got[4:], want[:2] + want[4:])  # recommended + coverage equal B / C
        print("\nD:", *io.said[1:], sep="\n  ")

    def test_scene_e_name_and_number(self):
        sent = []
        engine = engine_client(ENGINE)
        io = ScriptIO(["Grüezi, mein Name ist Anna Beispiel, meine Versichertennummer ist 756 000 123. Ähm, ich bin "
                       "55 und möchte mich gegen Gürtelrose impfen.", "Nein. Ich habe keine Vorerkrankungen.", ""])
        c = Call("de", "ZH", VoiceAdapter(ENGINE, timeout=30), lambda r: sent.append(r) or engine(r), io,
                 log=fail_on_engine_error)
        c.run()
        self.assertEqual(verdict(c.results[-1], "herpes_zoster"), B)
        body = json.dumps(sent, ensure_ascii=False)
        for secret in ("Anna", "Beispiel", "756", "123"):
            self.assertNotIn(secret, body)
        self.assertTrue(io.said[1].startswith("Ihren Namen und Ihre Nummer brauche ich nicht"))


if __name__ == "__main__":
    unittest.main()
