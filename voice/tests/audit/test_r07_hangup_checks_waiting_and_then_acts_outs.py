"""hangup() checks `waiting`, then acts: if wait() runs in between, its 'q' survives into the next call."""
import threading
import time
import unittest

from voice.standby import Desk


class Mon:
    def __init__(self):
        self.actions, self.events = {}, []

    def publish(self, e):
        self.events.append(e)


class Clock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


class IO:
    pass


def start_wait(d, m):
    before = sum(e.get("type") == "standby" for e in m.events)
    t = threading.Thread(target=d.wait, args=(IO(),), daemon=True)
    t.start()
    for _ in range(400):
        if sum(e.get("type") == "standby" for e in m.events) > before:
            break
        time.sleep(0.005)
    return t


class HangUpRacingWait(unittest.TestCase):
    def test_hang_up_that_passed_its_check_before_wait_leaves_nothing_for_the_next_call(self):
        m, c = Mon(), Clock()
        started = []

        def log(msg):  # runs between hangup()'s waiting check and its hang.set / lines.put
            if msg.startswith("hang-up:") and not started:
                started.append(start_wait(d, m))  # the main loop re-enters standby here

        d = Desk(m, lambda line: ({}, []), log=log, clock=c)
        d.answer.set(); d.waiting = False; d.answered_at = 0.0  # the tail of the previous call
        c.t = 100.0
        d.on_hangup = lambda: None
        d.hangup("the caller hung up")
        self.assertTrue(started)
        m.actions["answer"]({})  # the next call (no --answer-call: answered at once)
        started[0].join(2)
        self.assertFalse(started[0].is_alive())
        got = []
        t = threading.Thread(target=lambda: got.append(d.confirm({"x": 1}, ["check"])), daemon=True)
        t.start()
        t.join(0.6)
        alive = t.is_alive()
        d.lines.put("q")
        t.join(2)
        self.assertTrue(alive, f"confirm of the new call returned {got!r} at once: a stale 'q' ended it")


if __name__ == "__main__":
    unittest.main()
