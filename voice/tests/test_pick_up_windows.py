"""Timing windows in the answer and hang-up paths, each driven in a fixed order (events, patched methods and a fake
clock; no real waiting). Every test reproduces one window that let a call be picked up twice, ended twice, or not
ended at all."""
import os
import sys
import threading
import types
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from voice import standby
from voice.standby import CALL_APPS, HANGUP_GRACE, Desk

try:  # phone_loop imports the engine's field reader; a checkout of voice/ alone has no eval package
    import eval.voice_score  # noqa: F401
except ImportError:
    _eval = types.ModuleType("eval")
    _score = types.ModuleType("eval.voice_score")
    _score.VoiceAdapter = Mock
    _eval.voice_score = _score
    sys.modules.setdefault("eval", _eval)
    sys.modules.setdefault("eval.voice_score", _score)

WAIT = 2.0  # safety net for Event.wait only; no passing or failing path waits it out


class Clock:
    def __init__(self, t=100.0):
        self.t = t

    def __call__(self):
        return self.t


def make_desk(clock=None, publish=None):
    monitor = SimpleNamespace(actions={}, publish=publish or Mock())
    desk = Desk(monitor, lambda line: ({}, []), log=lambda s: None, clock=clock or Clock())
    desk.on_hangup = Mock()
    return desk, monitor


class TwoPickUpsForOneRing(unittest.TestCase):
    """1. The page worker's hook has returned and answered() has not run yet: the ring watcher must not run the hook
    a second time."""

    def test_watcher_does_not_pick_up_between_page_hook_and_answer(self):
        clock = Clock(10.0)
        desk, monitor = make_desk(clock)
        desk.waiting = True
        hooks = []
        desk.pick_up = lambda: hooks.append(threading.current_thread().name) or True
        at_answer, release = threading.Event(), threading.Event()
        real_answered = desk.answered
        main = threading.current_thread()

        def answered(how, *rest):
            if threading.current_thread() is not main:  # the page worker: hook done, answer not recorded yet
                at_answer.set()
                release.wait(WAIT)
            real_answered(how, *rest)
        desk.answered = answered

        monitor.actions["answer"]({})
        worker = next(t for t in threading.enumerate() if t.name == "pick-up")
        try:
            self.assertTrue(at_answer.wait(WAIT), "the page worker never reached answered()")
            samples = iter([(10.0, "ringing"), (12.0, "ringing")])

            def state():
                clock.t, now = next(samples)
                return now
            desk.watch_app(state, 2.0, poll=0, rounds=2)
        finally:
            release.set()
            worker.join(WAIT)
        self.assertEqual(hooks, ["pick-up"], "the call app's pick-up ran more than once for one ring")
        self.assertTrue(desk.answer.is_set())
        self.assertFalse(desk.picking)


class EndCallRunsOnce(unittest.TestCase):
    """2. A page hang-up while the end-of-call cleanup runs --end-call must not run --end-call a second time."""

    def test_page_hangup_during_end_call_command(self):
        from voice import phone_loop

        runs = []
        in_flight, release = threading.Event(), threading.Event()
        standbys = []
        results = {}
        monitors = []

        class FakeMonitor:
            url = "http://127.0.0.1:0"

            def __init__(self, **kw):
                self.actions = {}
                monitors.append(self)

            def start(self):
                return self

            def publish(self, event):
                if event.get("type") == "standby" and event.get("ringing") is False:
                    standbys.append(event)
                    if len(standbys) == 1:
                        self.actions["answer"]({})  # wait() has cleared the old answer: this one counts
                    else:
                        raise KeyboardInterrupt  # the second standby: stop the loop (main catches it)

            def add_call(self, entry):
                return None

            def pending(self):
                return 0

            def close(self):
                pass

        def run(cmd, timeout=None, **kw):
            runs.append((list(cmd), threading.current_thread().name))
            if len(runs) == 1:  # the end of the call runs --end-call; the page hang-up comes while it runs
                in_flight.set()
                release.wait(WAIT)
            return SimpleNamespace(returncode=0, stdout="", stderr="")

        call = Mock()
        call.return_value.run = Mock(return_value=None)

        def drive():
            try:
                results["code"] = phone_loop.main(
                    ["--text", "--standby", "--brain", "rules", "--end-call", "end-it", "--monitor-port", "0"])
            except BaseException as e:  # noqa: BLE001 - reported by the test thread
                results["error"] = e

        with patch.dict(os.environ), \
                patch("voice.monitor.Monitor", FakeMonitor), \
                patch.object(phone_loop, "Call", call), \
                patch.object(phone_loop, "VoiceAdapter", Mock()), \
                patch.object(phone_loop, "engine_client", Mock()), \
                patch.object(standby, "HANGUP_GRACE", 0.0), \
                patch("subprocess.run", side_effect=run), \
                patch("builtins.print"):
            loop = threading.Thread(target=drive, name="phone-loop", daemon=True)
            loop.start()
            try:
                self.assertTrue(in_flight.wait(WAIT), "the end of the call never ran --end-call")
                monitors[0].actions["hangup"]({})  # the page's hang-up button, while the first --end-call runs
                for t in [t for t in threading.enumerate() if t.name == "end-call"]:
                    t.join(WAIT)
                self.assertEqual(len(runs), 1, f"--end-call ran again while it was in flight: {runs}")
            finally:
                release.set()
                loop.join(WAIT)
        self.assertFalse(loop.is_alive(), "phone_loop.main did not stop")
        self.assertNotIn("error", results)
        self.assertEqual(runs[0], (["end-it"], "phone-loop"))
        call.return_value.run.assert_called_once_with()


class HangUpAtTheStartOfWait(unittest.TestCase):
    """3. A hang-up pressed as wait() starts (after the previous call) must not end the next call when it is
    answered."""

    def test_hangup_as_wait_begins_does_not_carry_into_next_call(self):
        clock = Clock(100.0)
        pressed = []

        def publish(event):
            if event == {"type": "standby", "ringing": False} and not pressed:
                pressed.append(1)
                monitor.actions["hangup"]({})  # the stray press, as standby is shown again
                monitor.actions["answer"]({})  # the next call
        desk, monitor = make_desk(clock, publish)
        desk.waiting = False  # as the previous call left it
        desk.answered("the previous call")
        clock.t += 10  # long after the previous answer: no grace
        desk.hang.set()  # the previous call ended with a hang-up
        desk.wait(object())
        self.assertEqual(pressed, [1])
        self.assertTrue(desk.answer.is_set())
        self.assertFalse(desk.hang.is_set(), "the next call starts already hung up")


class WindowsMicrophoneWatcher(unittest.TestCase):
    """Windows auto-answer (watch_calls): the call app using the microphone answers, its release hangs up."""

    def watch(self, desk, samples):
        feed = iter(samples)

        def mic_users():
            sample = next(feed)
            return sample() if callable(sample) else sample
        desk.watch_calls(mic_users, CALL_APPS, 0, rounds=len(samples))

    def test_4_release_before_wait_returns_still_hangs_up(self):
        """4. The caller hangs up so soon that the first empty sample comes after the answer but before wait()
        clears waiting."""
        desk, _ = make_desk()
        desk.waiting = True

        def wait_returns():
            desk.waiting = False
            return set()
        self.watch(desk, [{"WhatsApp.Root"}, set(), wait_returns, set()])
        self.assertTrue(desk.answer.is_set())
        self.assertTrue(desk.hang.is_set(), "the caller's hang-up was missed")
        desk.on_hangup.assert_called_once_with()

    def test_5_page_hangup_then_mic_release_ends_once(self):
        """5. The page hangs up during the call (after the grace); the call app then releases the microphone
        before the next wait."""
        clock = Clock(100.0)
        desk, monitor = make_desk(clock)
        desk.waiting = True

        def during_call():
            desk.waiting = False  # wait() returned: the call runs
            clock.t += HANGUP_GRACE + 5
            monitor.actions["hangup"]({})
            return {"WhatsApp.Root"}
        self.watch(desk, [{"WhatsApp.Root"}, during_call, set(), set()])
        self.assertTrue(desk.hang.is_set())
        desk.on_hangup.assert_called_once_with()
        self.assertEqual(desk.lines.qsize(), 1)


if __name__ == "__main__":
    unittest.main()
