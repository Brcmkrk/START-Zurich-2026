"""Standby picks up a ringing call (--answer-call, --call-state) and hangs up when the caller ends it."""
import unittest
from voice.standby import Desk

class Mon:
    def __init__(self): self.actions, self.events = {}, []
    def publish(self, e): self.events.append(e)

class Clock:
    def __init__(self): self.t = 0.0
    def __call__(self): return self.t

def desk():
    m, c = Mon(), Clock()
    d = Desk(m, lambda line: ({}, []), log=lambda s: None, clock=c)
    return d, m, c

def feed(d, c, states, step=0.3):
    it = iter(states)
    def state():
        c.t += step
        return next(it)
    d.watch_app(state, 1.5, poll=0, rounds=len(states))

class PickUp(unittest.TestCase):
    def test_picks_up_after_ringing(self):
        d, m, c = desk(); d.waiting = True
        picked = []
        d.pick_up = lambda: picked.append(1) or True
        feed(d, c, ["idle", "ringing", "ringing", "ringing", "ringing", "ringing", "ringing", "ringing"])
        self.assertTrue(d.answer.is_set()); self.assertEqual(picked, [1])

    def test_short_ring_not_picked(self):
        d, m, c = desk(); d.waiting = True
        d.pick_up = lambda: True
        feed(d, c, ["ringing", "ringing", "idle", "ringing", "ringing"])
        self.assertFalse(d.answer.is_set())

    def test_failed_pick_up_does_not_answer(self):
        d, m, c = desk(); d.waiting = True
        d.pick_up = lambda: False
        feed(d, c, ["ringing"] * 8)
        self.assertFalse(d.answer.is_set())

    def test_after_zero_only_button(self):
        d, m, c = desk(); d.waiting = True
        it = iter(["ringing"] * 20)
        d.watch_app(lambda: next(it), 0, poll=0, rounds=20)
        self.assertFalse(d.answer.is_set())

    def test_caller_hangs_up(self):
        d, m, c = desk(); d.waiting = False; d.answer.set()
        ended = []
        d.on_hangup = lambda: ended.append(1)
        feed(d, c, ["call", "call", "idle", "idle", "idle", "idle", "idle"])
        self.assertTrue(d.hang.is_set()); self.assertEqual(ended, [1])

    def test_idle_without_seen_call_does_not_hang_up(self):
        d, m, c = desk(); d.waiting = False; d.answer.set()
        feed(d, c, ["idle"] * 10)
        self.assertFalse(d.hang.is_set())

    def test_page_button_picks_up_first(self):
        d, m, c = desk(); d.waiting = True
        order = []
        d.pick_up = lambda: order.append("pick") or True
        m.actions["answer"]({})
        self.assertTrue(d.answer.wait(2)); self.assertEqual(order, ["pick"])

    def test_page_button_without_ring_still_answers(self):
        d, m, c = desk(); d.waiting = True
        d.pick_up = lambda: False
        m.actions["answer"]({})
        self.assertTrue(d.answer.wait(2))

class HangUpWhileWaiting(unittest.TestCase):
    def test_a_hang_up_in_standby_does_not_end_the_next_call(self):
        d, m, c = desk(); d.waiting = True
        m.actions["hangup"]({})
        self.assertFalse(d.hang.is_set())
        d.pick_up = lambda: True
        m.actions["answer"]({})
        self.assertTrue(d.answer.wait(2))
        self.assertFalse(d.hang.is_set())


class HangUpStopsTheLanguageQuestion(unittest.TestCase):
    def test_no_further_parts_after_a_hang_up(self):
        from voice.phone_loop import AudioIO
        io = object.__new__(AudioIO)
        io.language_gap, io.voices, said = 0.0, {"en": 1, "de": 1, "fr": 1}, []
        io.audio = type("A", (), {"DRAIN": 0.3})
        io.sleep = lambda s: None
        io.use = lambda lang: None
        hung = []
        io.hung_up = lambda: bool(hung)

        def say(text):
            said.append(text)
            hung.append(1)  # the caller hangs up during the first part
        io.say_each(say, {"en": "E", "de": "D", "fr": "F"}, ["en", "de", "fr"])
        self.assertEqual(said, ["E"])


if __name__ == "__main__":
    unittest.main()
