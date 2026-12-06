"""watch_calls drops a call-app microphone edge that happens while the loop is not yet in standby."""
import threading
import time
import unittest

from voice.standby import CALL_APPS, Desk


class Mon:
    def __init__(self):
        self.actions, self.events = {}, []

    def publish(self, e):
        self.events.append(e)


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


class MicEdgeOutsideStandby(unittest.TestCase):
    def test_call_accepted_on_laptop_just_before_standby_is_answered(self):
        m = Mon()
        d = Desk(m, lambda line: ({}, []), log=lambda s: None)
        d.answer.set(); d.hang.set(); d.waiting = False  # tail of a call the Operator hung up on; mic released
        seq = [set(), {"WhatsApp.Desktop"}, {"WhatsApp.Desktop"}, {"WhatsApp.Desktop"}, {"WhatsApp.Desktop"}]
        n, waits = [], []

        def mic():
            n.append(1)
            if len(n) == 3:
                waits.append(start_wait(d, m))  # standby begins; the new call is already on the laptop
            return seq[len(n) - 1]

        d.watch_calls(mic, CALL_APPS, 0, rounds=len(seq))
        answered = d.answer.is_set()
        d.answered("cleanup")
        waits[0].join(2)
        self.assertTrue(answered, "a call accepted on the laptop just before standby is never answered")


if __name__ == "__main__":
    unittest.main()
