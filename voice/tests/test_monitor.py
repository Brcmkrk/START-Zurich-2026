"""The live call monitor: the event hook around a fake call (voice/events.py), the SSE server on a random local
port, and the refusal to bind anywhere but 127.0.0.1 (voice/monitor.py). No network beyond 127.0.0.1."""
import contextlib
import io
import json
import threading
import unittest
import urllib.error
import urllib.request

from voice.brain import LLMCall
from voice.dialogue import TEXT, Call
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
        # the first decision, and every fact that changes the answer, goes to the pharmacist: nothing is "auto" here
        self.assertEqual([e["action"] for e in ev if e["type"] == "operator"], ["confirmed", "confirmed"])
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
            raw = r.read()
            self.assertEqual(r.status, 200)
            self.assertIn("default-src 'none'", r.headers["Content-Security-Policy"])
            self.assertEqual(r.headers["Cache-Control"], "no-store")
        self.assertEqual(raw, PAGE.read_bytes())  # bytes with bytes: a CRLF checkout on Windows is served as it is
        body = raw.decode("utf-8")
        self.assertIn("Live call monitor", body)
        for word in ("http://", "https://", "//cdn", "localStorage.", "sessionStorage.", "document.cookie"):
            self.assertNotIn(word, body)
        self.assertEqual(body.count("fetch("), 1)  # the buttons, to a relative path on this server
        self.assertIn('fetch("/" + name', body)

    def post(self, name, body=b"{}", origin="self", host=None):
        headers = {"Content-Type": "application/json"}
        if origin:
            headers["Origin"] = self.mon.url if origin == "self" else origin
        if host:
            headers["Host"] = host
        req = urllib.request.Request(f"{self.mon.url}/{name}", data=body, headers=headers, method="POST")
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=5) as r:
                return r.status
        except urllib.error.HTTPError as e:
            e.close()
            return e.code

    def test_buttons_only_from_our_own_page(self):
        got = []
        self.assertEqual(self.post("answer"), 404)  # no --standby: there are no buttons
        self.mon.actions["answer"] = got.append
        self.assertEqual(self.post("answer", b'{"line": "x"}'), 204)
        self.assertEqual(got, [{"line": "x"}])
        self.assertEqual(self.post("answer", origin=None), 403)                    # not sent by a page of ours
        self.assertEqual(self.post("answer", origin="http://evil.example"), 403)   # another site's page
        self.assertEqual(self.post("answer", host="evil.example"), 403)
        self.assertEqual(self.post("answer", b"[1]"), 400)
        self.assertEqual(self.post("answer", b"{" + b" " * 3000 + b"}"), 400)
        self.assertEqual(self.post("other"), 404)
        self.assertEqual(len(got), 1)

    def test_standby_is_shown_to_a_page_opened_between_calls(self):
        self.mon.publish({"type": "standby", "ringing": True})
        with get(self.mon.url + "/events") as r:
            self.assertEqual(read_events(r, 1), [{"type": "standby", "ringing": True}])
        self.mon.publish({"type": "call_started"})
        with get(self.mon.url + "/events") as r:
            self.assertEqual(read_events(r, 1), [{"type": "call_started"}])  # the call replaced it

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


class FakeMonitor:
    def __init__(self):
        self.events, self.actions = [], {}

    def publish(self, event):
        self.events.append(event)


class Standby(unittest.TestCase):
    def desk(self):
        from voice.phone_loop import parse_fixes
        from voice.standby import Desk
        mon = FakeMonitor()
        return Desk(mon, parse_fixes, log=lambda s: None), mon

    def test_waits_for_the_button(self):
        desk, mon = self.desk()
        threading.Timer(0.3, mon.actions["answer"], [{}]).start()
        desk.wait(ScriptIO([]))  # no audio device: no ring watch, the button alone
        self.assertEqual(mon.events, [{"type": "standby", "ringing": False}])

    def test_ring_watch_reports_sound_then_quiet(self):
        class Block(float):
            def __pow__(self, n):
                return Block(float(self) ** n)

            def mean(self):
                return float(self)

        class Mic:
            def __init__(self, levels, stop):
                self.levels, self.stop = list(levels), stop

            def recorder(self, **kw):
                return self

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def record(self, numframes):
                if len(self.levels) == 1:
                    self.stop.set()
                return Block(self.levels.pop(0))

        desk, mon = self.desk()
        stop = threading.Event()
        desk.watch(Mic([0.0] * 5 + [0.1] * 6 + [0.0] * 40, stop), stop)
        self.assertEqual([e["ringing"] for e in mon.events], [True, False])

    def test_call_accepted_on_the_laptop_starts_the_agent_and_its_end_hangs_up(self):
        desk, mon = self.desk()
        steps = [set(), {"chrome.exe"}, {"5319275A.WhatsAppDesktop_cv1g1gvanyjgm"}]
        desk.waiting = True
        desk.watch_calls(lambda: steps.pop(0), ("whatsapp",), 0, rounds=2)
        self.assertFalse(desk.answer.is_set())   # a browser on the microphone is not a call
        steps = [{"5319275A.WhatsAppDesktop_cv1g1gvanyjgm"}, set()]
        desk.watch_calls(lambda: steps[0], ("whatsapp",), 0, rounds=1)
        self.assertTrue(desk.answer.is_set())
        self.assertFalse(desk.hang.is_set())
        desk.waiting = False                     # the call runs; then the app lets go of the microphone
        seq = [steps[0], set()]
        desk.watch_calls(lambda: seq.pop(0), ("whatsapp",), 0, rounds=2)
        self.assertTrue(desk.hang.is_set())

    def test_a_call_the_operator_hung_up_on_is_not_answered_again(self):
        desk, mon = self.desk()
        polls = []

        def users():
            polls.append(1)
            if len(polls) == 2:  # the Operator hung up; the loop is back in standby (wait() clears the answer)
                desk.answer.clear()
                desk.waiting = True  # the app is still on the microphone
            return {"WhatsApp"}
        desk.waiting = False         # poll 1: the call is running (it was answered)
        desk.answer.set()
        desk.watch_calls(users, ("whatsapp",), 0, rounds=4)
        self.assertFalse(desk.answer.is_set())
        self.assertFalse(desk.hang.is_set())

    def test_language_from_the_answer(self):
        from voice.phone_loop import choose_language
        offered = ("en", "de", "fr")
        self.assertEqual(choose_language("German, please.", offered), "de")
        self.assertEqual(choose_language("Deutsch", offered), "de")
        self.assertEqual(choose_language("En français, s'il vous plaît.", offered), "fr")
        self.assertEqual(choose_language("English, please.", offered), "en")
        self.assertIsNone(choose_language("", offered))
        self.assertIsNone(choose_language("Untertitel im Auftrag des ZDF für funk, 2017", offered))  # Whisper on noise
        self.assertIsNone(choose_language("Ja, gerne.", offered))                # no language named: ask again
        self.assertIsNone(choose_language("Deutsch", ("en",)))                   # a voice we did not load

    def test_confirm_on_the_page(self):
        desk, mon = self.desk()
        state = {"vaccines": ["herpes_zoster"], "age_years": 55, "immunodeficiency": "none"}
        mon.actions["confirm"]({"line": "immunodeficienzy=moderate"})   # typo: asked again, with the reason
        mon.actions["confirm"]({"line": "immunodeficiency=moderate"})
        self.assertEqual(desk.confirm(state, ["DISAGREE immunodeficiency"]), {"immunodeficiency": "moderate"})
        asked = [e for e in mon.events if e["type"] == "operator_needed"]
        self.assertEqual(len(asked), 2)
        self.assertEqual(asked[0]["notes"], ["DISAGREE immunodeficiency"])
        self.assertEqual(asked[0]["fields"]["age_years"], 55)
        self.assertIn("immunodeficienzy", asked[1]["error"])
        mon.actions["confirm"]({"line": ""})
        self.assertEqual(desk.confirm(state, []), {})                   # empty line = confirmed
        mon.actions["hangup"]({})
        self.assertIsNone(desk.confirm(state, []))

    def test_the_page_never_gets_raw_model_text_in_operator_notes(self):
        desk, mon = self.desk()
        mon.actions["confirm"]({"line": ""})
        desk.confirm({"age_years": 55}, [
            "LLM fact dropped: immunodeficiency='I take Methotrexat since my Dr. Muster said so'",
            "LLM failed (model answer is not JSON: 'Sure! You are eligible, see you at Hauptstrasse 5')",
            "DISAGREE immunodeficiency: reader 'none' / model 'moderate'"])
        notes = [e for e in mon.events if e["type"] == "operator_needed"][0]["notes"]
        text = " ".join(notes)
        for word in ("Methotrexat", "Muster", "eligible", "Hauptstrasse"):
            self.assertNotIn(word, text)
        self.assertEqual(notes[0], "LLM fact dropped: immunodeficiency='…'")
        self.assertEqual(notes[2], "DISAGREE immunodeficiency: reader 'none' / model 'moderate'")  # ids stay

    def test_hang_up_from_the_page_ends_the_call(self):
        desk, mon = self.desk()
        io = desk.attach(ScriptIO(["Gürtelrose, ich bin 55 Jahre alt.", "Nein."]))
        self.assertEqual(io.listen(), "Gürtelrose, ich bin 55 Jahre alt.")
        mon.actions["hangup"]({})
        self.assertIsNone(io.listen())
        self.assertEqual(io.lines, ["Nein."])  # not read after the hang-up
        threading.Timer(0.2, mon.actions["answer"], [{}]).start()
        desk.wait(io)                          # the next call starts clean
        self.assertEqual(io.listen(), "Nein.")


    def test_a_double_click_on_answer_does_not_hang_up(self):
        """The hang-up button appears where the answer button was (5 Dec: a second click ended the call)."""
        from voice.standby import HANGUP_GRACE
        desk, mon = self.desk()
        now = [100.0]
        desk.clock = lambda: now[0]
        mon.actions["answer"]({})
        now[0] += 0.4
        mon.actions["hangup"]({})               # the second click of a double click
        self.assertFalse(desk.hang.is_set())
        now[0] += HANGUP_GRACE
        mon.actions["hangup"]({})               # a real hang-up later in the call
        self.assertTrue(desk.hang.is_set())


class Callback(unittest.TestCase):
    """--callback: the agent collects, reads no verdict, and the call lands in the inbox."""

    def call(self, lines, answers):
        from voice.collect import CollectCall, summary
        io = ScriptIO(lines)
        c = CollectCall("de", "ZH", FakeReader(), CostEngine(), io, FakeLLM(answers), log=lambda s: None,
                        conditions=CONDITIONS)
        c.run()
        return io, summary(c, "de")

    def test_asks_the_engine_question_then_promises_a_callback(self):
        from voice.collect import CLOSING
        io, entry = self.call(["Gürtelrose, ich bin 55 Jahre alt.", "Nein."],
                              [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                               ans("Danke.", intent="answer", immunodeficiency="none")])
        self.assertIn("Immunschwäche", io.said[1])                 # the engine's question, as before
        self.assertIn(CLOSING["de"], io.said[2])
        spoken = " ".join(io.said)
        self.assertNotIn("nicht empfohlen", spoken)                # no verdict on the phone
        self.assertNotIn("erst ab 65", spoken)
        self.assertEqual(io.said[-1], TEXT["de"]["bye"])
        self.assertTrue(entry["complete"])
        self.assertIsNone(entry["open_question"])
        self.assertEqual(entry["vaccines"], ["herpes_zoster"])
        self.assertEqual(entry["patient"]["age_years"], 55)
        self.assertEqual(entry["patient"]["immunodeficiency"], "none")
        self.assertEqual(entry["engine"][0]["status"], "not_recommended")
        self.assertEqual(entry["engine"][0]["recommended"], {"value": "not_recommended", "rule_id": "hz.rec"})
        self.assertNotIn("Gürtelrose, ich bin", json.dumps(entry, ensure_ascii=False))  # fields, not the transcript

    def test_a_call_that_breaks_off_says_what_is_still_open(self):
        io, entry = self.call(["Gürtelrose, ich bin 55 Jahre alt."],
                              [ans("Danke.", vaccines=["herpes_zoster"], age_years=55)])
        self.assertFalse(entry["complete"])
        self.assertEqual(entry["open_question"]["field"], "immunodeficiency")
        self.assertEqual(entry["open_question"]["options"][0], "Nein")
        self.assertIsNone(entry["patient"]["immunodeficiency"])

    def test_the_call_never_waits_for_the_pharmacist(self):
        """Issue #43, 5 Dec: the pharmacist is busy; nothing during the call waits for a confirm."""
        from voice.collect import CLOSING, CollectCall, summary
        io = ScriptIO(["Gürtelrose, ich bin 55 Jahre alt.", "Nein."])
        c = CollectCall("de", "ZH", FakeReader(), CostEngine(), io,
                        FakeLLM([ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                                 ans("Danke.", intent="answer", immunodeficiency="moderate")]),
                        log=lambda s: None, conditions=CONDITIONS)
        c.run()
        self.assertEqual(io.confirmed, [])                          # the Operator console was never asked
        self.assertIn(CLOSING["de"], " ".join(io.said))
        entry = summary(c, "de")
        self.assertIsInstance(entry["to_check"], list)
        self.assertTrue(all(isinstance(k, str) and " " not in k for k in entry["to_check"]))  # field names only

    def test_a_call_with_nothing_usable_leaves_no_entry(self):
        io, entry = self.call(["Hallo?"], [ans("Um welche Impfung geht es?", intent="unclear")])
        self.assertIsNone(entry)


class Inbox(unittest.TestCase):
    APP = "http://localhost:5173"  # the pharmacist's screen (Vite dev server)

    def setUp(self):
        self.mon = Monitor(port=0).start()
        self.addCleanup(self.mon.close)

    def request(self, path, origin=None, body=None, method=None, ctype="application/json"):
        headers = {"Origin": origin} if origin else {}
        if body is not None and ctype:
            headers["Content-Type"] = ctype
        req = urllib.request.Request(self.mon.url + path, data=body, headers=headers, method=method)
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=5) as r:
                return r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            e.close()
            return e.code, e.headers, b""

    def test_the_app_on_localhost_reads_and_ticks_off_the_inbox(self):
        self.assertIsNone(self.mon.add_call(None))
        entry = self.mon.add_call({"language": "de", "vaccines": ["influenza"], "patient": {"age_years": 67},
                                   "complete": True, "open_question": None, "headline": "x", "engine": []})
        self.assertRegex(entry["received_at"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$")
        status, headers, body = self.request("/calls", origin=self.APP)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Access-Control-Allow-Origin"], self.APP)
        calls = json.loads(body)["calls"]
        self.assertEqual([c["id"] for c in calls], [entry["id"]])
        self.assertEqual(calls[0]["patient"], {"age_years": 67})
        self.assertEqual(self.request("/calls/done", self.APP, method="OPTIONS")[0], 204)
        status, headers, _ = self.request("/calls/done", self.APP, json.dumps({"id": entry["id"]}).encode())
        self.assertEqual((status, headers["Access-Control-Allow-Origin"]), (204, self.APP))
        self.assertEqual(json.loads(self.request("/calls")[2]), {"calls": []})

    def test_other_sites_get_nothing_and_the_app_cannot_press_call_buttons(self):
        entry = self.mon.add_call({"language": "de", "vaccines": ["influenza"], "patient": {}, "complete": False,
                                   "open_question": None, "headline": None, "engine": []})
        status, headers, _ = self.request("/calls", origin="https://evil.example")
        self.assertIsNone(headers["Access-Control-Allow-Origin"])   # the browser hides the answer from that page
        self.assertEqual(self.request("/calls/done", "https://evil.example", b"{}")[0], 403)
        self.assertEqual(self.request("/calls/done", "https://evil.example", method="OPTIONS")[0], 403)
        pressed = []
        self.mon.actions["answer"] = pressed.append
        self.assertEqual(self.request("/answer", "https://evil.example", b"{}")[0], 403)
        self.assertEqual(self.request("/answer", "https://evil.example", method="OPTIONS")[0], 403)
        self.assertEqual(pressed, [])
        self.assertEqual(len(self.mon.hub.calls), 1)

    def test_the_app_on_localhost_presses_the_call_buttons(self):
        """The app's Voice agent view posts through its /voice-desk proxy: Origin is the app (Vite dev 5173 or
        preview 4173 on loopback), Host is this server."""
        pressed = []
        for name in ("answer", "hangup", "confirm"):
            self.mon.actions[name] = lambda body, name=name: pressed.append((name, body))
        for origin in (self.APP, "http://127.0.0.1:4173", "http://[::1]:5173"):
            self.assertEqual(self.request("/answer", origin, b"{}")[0], 204, origin)
        status, headers, _ = self.request("/confirm", self.APP, b'{"line": "age_years=55"}')
        self.assertEqual((status, headers["Access-Control-Allow-Origin"]), (204, self.APP))
        self.assertEqual(self.request("/hangup", "http://127.0.0.1:4173", b"{}")[0], 204)
        self.assertEqual(self.request("/hangup", self.APP, method="OPTIONS")[0], 204)
        self.assertEqual([p[0] for p in pressed], ["answer"] * 3 + ["confirm", "hangup"])
        self.assertEqual(pressed[3][1], {"line": "age_years=55"})

    def test_call_buttons_refuse_no_origin_null_other_sites_and_other_host_names(self):
        pressed = []
        for name in ("answer", "hangup", "confirm"):
            self.mon.actions[name] = pressed.append
            for origin in (None, "null", "https://evil.example", "http://192.168.1.5:5173", "file://",
                           "http://localhost.evil.example:5173", "chrome-extension://abc"):
                self.assertEqual(self.request("/" + name, origin, b"{}")[0], 403, (name, origin))
            req = urllib.request.Request(f"{self.mon.url}/{name}", data=b"{}", method="POST",
                                         headers={"Origin": self.APP, "Host": "evil.example",
                                                  "Content-Type": "application/json"})
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=5)
            self.assertEqual(cm.exception.code, 403)  # a rebinding page names another host: refused
            cm.exception.close()
        self.assertEqual(pressed, [])

    def test_other_pages_on_localhost_and_simple_posts_cannot_press_buttons(self):
        """Another page on this laptop (another dev server, a notebook) is not the app, and a text/plain or form POST
        (no CORS preflight) is refused even from the app's origin: nobody skips the pharmacist's check."""
        pressed = []
        for name in ("answer", "hangup", "confirm", "calls/done"):
            self.mon.actions[name] = lambda body, name=name: pressed.append(name)
        body = b'{"line": "immunodeficiency=none"}'
        for origin in ("http://localhost:9999", "https://localhost:1", "https://localhost:5173",
                       "http://[::1]:3000", "http://127.0.0.1:8888", "http://localhost"):
            for name in ("answer", "hangup", "confirm", "calls/done"):
                self.assertEqual(self.request("/" + name, origin, body)[0], 403, (name, origin))
            self.assertEqual(self.request("/confirm", origin, method="OPTIONS")[0], 403, origin)
            self.assertIsNone(self.request("/calls", origin)[1]["Access-Control-Allow-Origin"], origin)
        for ctype in ("text/plain", "text/plain;charset=UTF-8", "application/x-www-form-urlencoded",
                      "multipart/form-data; boundary=x", None):
            for origin in (self.APP, "http://localhost:9999"):
                self.assertEqual(self.request("/confirm", origin, body, ctype=ctype)[0], 403, (ctype, origin))
        own = self.mon.url
        self.assertEqual(self.request("/confirm", own, body, ctype="text/plain")[0], 403)  # own page sends JSON
        self.assertEqual(self.request("/confirm", own, body)[0], 204)
        self.assertEqual(self.request("/confirm", self.APP, body, ctype="application/json; charset=utf-8")[0], 204)
        self.assertEqual(pressed, ["confirm", "confirm"])

    def test_the_app_ports_can_be_changed(self):
        mon = Monitor(port=0, app_ports=(5191,)).start()
        self.addCleanup(mon.close)
        pressed = []
        mon.actions["answer"] = pressed.append
        url = mon.url + "/answer"
        for origin, want in (("http://127.0.0.1:5191", 204), (self.APP, 403)):
            req = urllib.request.Request(url, data=b"{}", method="POST",
                                         headers={"Origin": origin, "Content-Type": "application/json"})
            try:
                with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=5) as r:
                    got = r.status
            except urllib.error.HTTPError as e:
                e.close()
                got = e.code
            self.assertEqual(got, want, origin)
        self.assertEqual(len(pressed), 1)

    def test_a_tab_opened_mid_call_rebuilds_the_whole_state(self):
        """Two tabs show the same call: a second page gets the inbox, then the current call's events in order."""
        self.mon.add_call({"language": "en", "vaccines": ["rsv"], "patient": {}, "complete": True,
                           "open_question": None, "headline": None, "engine": []})
        self.mon.publish({"type": "standby", "ringing": False})
        for e in ({"type": "call_started", "lang": "en"}, {"type": "assistant_said", "text": "Hello"},
                  {"type": "caller_heard", "text": "the flu shot"},
                  {"type": "operator_needed", "notes": ["check"], "fields": {}, "error": None}):
            self.mon.publish(e)
        with get(self.mon.url + "/events") as first, get(self.mon.url + "/events") as second:
            a, b = read_events(first, 5), read_events(second, 5)
        self.assertEqual(a, b)
        self.assertEqual([e["type"] for e in a],
                         ["inbox", "call_started", "assistant_said", "caller_heard", "operator_needed"])

    def test_a_one_call_run_keeps_the_inbox_until_the_pharmacist_called_back(self):
        self.assertEqual(self.mon.pending(), 0)
        self.assertTrue(self.mon.wait_until_empty(timeout=0.1))          # nothing waiting: returns at once
        entry = self.mon.add_call({"language": "en", "vaccines": ["influenza"], "patient": {}, "complete": True,
                                   "open_question": None, "headline": None, "engine": []})
        self.assertEqual(self.mon.pending(), 1)
        self.assertFalse(self.mon.wait_until_empty(timeout=0.3, interval=0.05))   # still waiting for the callback
        self.assertEqual(json.loads(self.request("/calls")[2])["calls"][0]["id"], entry["id"])  # still readable
        threading.Timer(0.2, lambda: self.request("/calls/done", self.APP,
                                                  json.dumps({"id": entry["id"]}).encode())).start()
        self.assertTrue(self.mon.wait_until_empty(timeout=5, interval=0.05))
        self.assertEqual(self.mon.pending(), 0)

    def test_a_page_opened_later_gets_the_inbox_and_close_forgets_it(self):
        self.mon.add_call({"language": "en", "vaccines": ["rsv"], "patient": {}, "complete": True,
                           "open_question": None, "headline": None, "engine": []})
        with get(self.mon.url + "/events") as r:
            first = read_events(r, 1)[0]
        self.assertEqual((first["type"], first["calls"][0]["vaccines"]), ("inbox", ["rsv"]))
        self.mon.hub.close()
        self.assertEqual(self.mon.hub.calls, [])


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
