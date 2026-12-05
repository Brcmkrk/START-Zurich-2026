"""The live call monitor: the event hook around a fake call (voice/events.py), the SSE server on a random local
port, and the refusal to bind anywhere but 127.0.0.1 (voice/monitor.py). No network beyond 127.0.0.1."""
import contextlib
import io
import json
import unittest
import urllib.error
import urllib.request

from voice.brain import LLMCall
from voice.dialogue import Call
from voice.events import Tap, safe
from voice.monitor import PAGE, Handler, Monitor
from voice.tests.test_brain import CONDITIONS, CostEngine, FakeLLM, ans
from voice.tests.test_dialogue import FakeEngine, FakeReader, ScriptIO

NAME = "Mein Name ist Hans Muster, es geht um die Gürtelrose, ich bin 55 Jahre alt."


def run(lines, fixes=None, answers=None):
    """A whole call through a Tap, as phone_loop wires it. Returns the events."""
    events = []
    tap = Tap(events.append, "de")
    io, reader, engine = tap.io(ScriptIO(lines, fixes)), tap.reader(FakeReader()), tap.engine(CostEngine())
    log = tap.log(lambda s: None)
    if answers is None:
        call = Call("de", "ZH", reader, engine, io, log=log)
    else:
        call = LLMCall("de", "ZH", reader, engine, io, tap.llm(FakeLLM(answers)), log=log, conditions=CONDITIONS)
    tap.started("ZH", "rules" if answers is None else "llm", "text")
    call.run()
    tap.ended()
    return events


def kinds(events):
    return [e["type"] for e in events]


def sent(events):
    """The 'sent' facts events as {field: (value, source)}."""
    return [{f["field"]: (f["value"], f["source"]) for f in e["fields"]}
            for e in events if e["type"] == "facts" and e["stage"] == "sent"]


class Hook(unittest.TestCase):
    def test_off_wraps_nothing_and_emits_nothing(self):
        tap = Tap(None)
        io, reader, engine, llm, log = ScriptIO([]), FakeReader(), FakeEngine(), FakeLLM([]), print
        self.assertIs(tap.io(io), io)
        self.assertIs(tap.reader(reader), reader)
        self.assertIs(tap.engine(engine), engine)
        self.assertIs(tap.llm(llm), llm)
        self.assertIs(tap.log(log), log)
        tap.started("ZH", "rules", "text")
        tap.ended()  # no sink: nothing to call, nothing raised

    def test_call_order_greeting_first(self):
        ev = run([NAME, "Nein."])
        self.assertEqual(kinds(ev)[:3], ["call_started", "assistant_said", "caller_heard"])
        self.assertEqual(ev[0]["lang"], "de")
        self.assertEqual(ev[0]["canton"], "ZH")
        self.assertIn("automatischen Assistenten", ev[1]["text"])
        self.assertEqual(kinds(ev)[-1], "call_ended")
        self.assertEqual([e["turn"] for e in ev if e["type"] == "caller_heard"], [1, 2])

    def test_name_is_removed_before_the_event(self):
        ev = run([NAME + " Meine Versichertennummer ist 756.1234.5678.97."])
        heard = next(e for e in ev if e["type"] == "caller_heard")
        self.assertTrue(heard["removed"])
        self.assertIn("55 Jahre", heard["text"])
        dump = json.dumps(ev, ensure_ascii=False)
        for secret in ("Hans", "Muster", "756", "5678"):
            self.assertNotIn(secret, dump)

    def test_facts_question_and_sources(self):
        ev = run([NAME, "Nein."])
        proposed = next(e for e in ev if e["type"] == "facts" and e["stage"] == "proposed")
        self.assertEqual(proposed["source"], "reader")
        self.assertEqual(proposed["fields"], {"age_years": 55, "vaccines": ["herpes_zoster"]})
        first, second = sent(ev)
        self.assertEqual(first["vaccines"], (["herpes_zoster"], "reader"))
        self.assertEqual(first["age_years"], (55, "reader"))
        self.assertEqual(first["canton"], ("ZH", "pharmacy"))
        self.assertEqual(first["immunodeficiency"], (None, None))
        q = next(e for e in ev if e["type"] == "engine_question")
        self.assertEqual(q["id"], "immunodeficiency")
        self.assertEqual(q["options"][0], "Nein")
        self.assertEqual(second["immunodeficiency"], ("none", "answer"))  # the caller's "Nein", mapped by the loop

    def test_methotrexate_flip_is_marked(self):
        ev = run([NAME, "Nein.", "Ich nehme Methotrexat."])
        v = [e for e in ev if e["type"] == "verdicts"]
        self.assertEqual([e["flipped"] for e in v], [False, False, True])
        cells = v[1]["vaccines"][0]["cells"]
        self.assertEqual(cells["recommended"], {"value": "not_recommended", "rule_id": "hz.rec"})
        self.assertEqual(cells["coverage_today"]["rule_id"], "okp")
        flip = v[2]["vaccines"][0]
        self.assertEqual(flip["status"], "doctor_needed")
        self.assertEqual(flip["changed"], {"recommended": "not_recommended", "pharmacy": "allowed"})
        self.assertEqual(sent(ev)[2]["immunodeficiency"], ("moderate", "reader"))

    def test_operator_correction(self):
        ev = run(["Gürtelrose, ich bin 55 Jahre alt."], fixes=[{"age_years": 66}])
        op = next(e for e in ev if e["type"] == "operator")
        self.assertEqual((op["action"], op["fields"]), ("corrected", {"age_years": 66}))
        self.assertEqual(sent(ev)[0]["age_years"], (66, "operator"))
        self.assertEqual(run(["Gürtelrose, ich bin 55 Jahre alt."])[4]["action"], "confirmed")

    def test_latency_once_per_turn(self):
        ev = run([NAME, "Nein."])
        lat = [e for e in ev if e["type"] == "latency"]
        self.assertEqual([e["turn"] for e in lat], [1, 2])
        for e in lat:
            self.assertIsNone(e["stt_ms"])  # typed caller
            for k in ("reader_ms", "engine_ms", "operator_ms", "first_sound_ms"):
                self.assertGreaterEqual(e[k], 0)

    def test_llm_brain_sources_and_auto_confirm(self):
        ev = run(["Gürtelrose, ich bin 55 Jahre alt.", "Nein."],
                 answers=[ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                          ans("Danke.", intent="answer", immunodeficiency="none")])
        llm = [e for e in ev if e["type"] == "facts" and e.get("source") == "llm"]
        self.assertEqual(llm[0]["fields"], {"vaccines": ["herpes_zoster"], "age_years": 55})
        self.assertEqual(llm[0]["intent"], "vaccination")
        self.assertEqual(sent(ev)[0]["age_years"], (55, "reader+llm"))
        self.assertIn("auto", [e["action"] for e in ev if e["type"] == "operator"])
        self.assertIsNotNone(next(e for e in ev if e["type"] == "latency")["llm_ms"])

    def test_only_ids_numbers_and_yes_no_are_fact_values(self):
        self.assertIsNone(safe("ich heisse Hans Muster"))
        self.assertEqual(safe(["herpes_zoster", "Hans Muster"]), ["herpes_zoster"])
        self.assertEqual((safe(55), safe(True), safe("moderate")), (55, True, "moderate"))
        ev = run(["Gürtelrose, 55 Jahre."], answers=[{"facts": {"immunodeficiency": "Hans Muster", "name": "Hans"},
                                                      "intent": "vaccination", "say": "Danke.", "end": False}])
        self.assertNotIn("Hans", json.dumps(ev))


def get(url, host=None, timeout=5):
    req = urllib.request.Request(url, headers={"Host": host} if host else {})
    return urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=timeout)


def read_events(resp, n):
    out = []
    while len(out) < n:
        line = resp.readline().decode("utf-8")
        if not line:
            break
        if line.startswith("data: "):
            out.append(json.loads(line[6:]))
    return out


class Server(unittest.TestCase):
    def setUp(self):
        self.mon = Monitor(port=0).start()
        self.addCleanup(self.mon.close)

    def test_binds_to_loopback_on_a_random_port(self):
        self.assertEqual(self.mon.server.server_address[0], "127.0.0.1")
        self.assertGreater(self.mon.port, 0)
        self.assertEqual(self.mon.url, f"http://127.0.0.1:{self.mon.port}")

    def test_page_is_served_and_loads_nothing_from_the_web(self):
        with get(self.mon.url + "/") as r:
            body = r.read().decode("utf-8")
            self.assertEqual(r.status, 200)
            self.assertIn("default-src 'none'", r.headers["Content-Security-Policy"])
            self.assertEqual(r.headers["Cache-Control"], "no-store")
        self.assertEqual(body, PAGE.read_text(encoding="utf-8"))
        self.assertIn("Live call monitor", body)
        for word in ("http://", "https://", "//cdn", "localStorage.", "sessionStorage.", "document.cookie", "fetch("):
            self.assertNotIn(word, body)

    def test_events_stream_live(self):
        with get(self.mon.url + "/events") as r:
            self.assertTrue(r.headers["Content-Type"].startswith("text/event-stream"))
            self.mon.publish({"type": "call_started", "lang": "en", "canton": "ZH"})
            self.mon.publish({"type": "assistant_said", "text": "Grüezi"})
            got = read_events(r, 2)
        self.assertEqual([e["type"] for e in got], ["call_started", "assistant_said"])
        self.assertEqual(got[1]["text"], "Grüezi")

    def test_late_page_catches_up_and_an_ended_call_is_forgotten(self):
        self.mon.publish({"type": "call_started"})
        self.mon.publish({"type": "caller_heard", "text": "the flu shot"})
        with get(self.mon.url + "/events") as r:
            self.assertEqual([e["type"] for e in read_events(r, 2)], ["call_started", "caller_heard"])
            self.mon.publish({"type": "call_ended"})
            self.assertEqual(read_events(r, 1)[0]["type"], "call_ended")
        self.assertEqual(self.mon.hub.events, [])
        self.mon.publish({"type": "call_started", "n": 2})
        with get(self.mon.url + "/events") as r:
            self.assertEqual(read_events(r, 1), [{"type": "call_started", "n": 2}])  # nothing of the first call

    def test_quiet_stream_keeps_alive_and_close_ends_it(self):
        old, Handler.keepalive = Handler.keepalive, 0.1
        self.addCleanup(setattr, Handler, "keepalive", old)
        with get(self.mon.url + "/events") as r:
            lines = [r.readline() for _ in range(3)]
            self.assertIn(b": keep-alive\n", lines)
            self.mon.hub.close()
            self.assertEqual(read_events(r, 1), [])  # the stream ended
        self.assertEqual(self.mon.hub.events, [])

    def test_other_host_name_and_other_paths_are_refused(self):
        for url, host, status in ((self.mon.url + "/", "evil.example", 403),
                                  (self.mon.url + "/events", f"192.168.1.5:{self.mon.port}", 403),
                                  (self.mon.url + "/../voice/brain.py", None, 404),
                                  (self.mon.url + "/monitor.py", None, 404)):
            with self.assertRaises(urllib.error.HTTPError) as cm:
                get(url, host)
            self.assertEqual(cm.exception.code, status)
            cm.exception.close()


class LocalOnly(unittest.TestCase):
    def test_refuses_any_address_but_loopback(self):
        for host in ("0.0.0.0", "", "::", "localhost", "192.168.1.5", "127.0.0.2"):
            with self.assertRaises(ValueError, msg=host):
                Monitor(host=host, port=0)

    def test_phone_loop_has_the_flags(self):
        from voice import phone_loop
        with self.assertRaises(SystemExit), contextlib.redirect_stdout(io.StringIO()):  # --help exits; flags parse
            phone_loop.main(["--text", "--monitor", "--monitor-port", "0", "--help"])


if __name__ == "__main__":
    unittest.main()
