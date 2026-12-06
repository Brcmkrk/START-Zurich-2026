"""Independent checks for Desk's call-app answer and hangup lifecycle."""
from types import SimpleNamespace
import threading
import unittest
from unittest.mock import Mock, patch

from voice.standby import Desk


class CallAppTests(unittest.TestCase):
    def setUp(self):
        monitor = SimpleNamespace(actions={}, publish=Mock())
        self.actions = monitor.actions
        self.now = 10.0
        self.desk = Desk(monitor, None, log=Mock(), clock=lambda: self.now)
        self.desk.waiting = True
        self.desk.pick_up = Mock(return_value=True)
        self.desk.on_hangup = Mock()

    def poll(self, *samples, after=2.0):
        feed = iter(samples)
        assertion_errors = []

        def state():
            self.now, result = next(feed)
            if callable(result):
                try:
                    return result()
                except AssertionError as error:
                    assertion_errors.append(error)
                    raise
            return result

        self.desk.watch_app(state, after, poll=0, rounds=len(samples))
        if assertion_errors:
            raise assertion_errors[0]

    def enter_call(self):
        self.desk.answered("connected")
        self.desk.waiting = False

    def start_wait(self):
        ready = threading.Event()
        original_wait = self.desk.answer.wait

        def signal_wait(timeout):
            ready.set()
            return original_wait(timeout)

        with patch.object(self.desk.answer, "wait", signal_wait):
            waiter = threading.Thread(target=self.desk.wait, args=(object(),), daemon=True)
            waiter.start()
            self.assertTrue(ready.wait(2))
        return waiter

    def finish_wait(self, waiter):
        waiter.join(2)
        self.assertFalse(waiter.is_alive(), "Desk.wait did not finish")
        self.assertTrue(self.desk.answer.is_set())
        self.assertFalse(self.desk.waiting)

    def test_ring_stops_early_and_later_ring_gets_its_own_delay(self):
        self.poll((10, "ringing"), (11, "idle"), (13, "ringing"), (14, "ringing"))
        self.desk.pick_up.assert_not_called()
        self.assertFalse(self.desk.answer.is_set())

    def test_ring_starting_at_clock_zero_counts_toward_threshold(self):
        self.poll((0, "ringing"), (2, "ringing"))
        self.desk.pick_up.assert_called_once_with()

    def test_zero_delay_disables_automatic_pickup(self):
        self.poll((10, "ringing"), (20, "ringing"), after=0)
        self.desk.pick_up.assert_not_called()
        self.assertFalse(self.desk.answer.is_set())

    def test_automatic_pickup_false_keeps_waiting(self):
        self.desk.pick_up.return_value = False
        self.poll((10, "ringing"), (12, "ringing"))
        self.desk.pick_up.assert_called_once_with()
        self.assertFalse(self.desk.answer.is_set())
        self.assertIsNone(self.desk.answered_at)

    # A page answer whose pick-up returns False still answers on purpose: the call was accepted by hand, or it is on a
    # phone on speaker beside the laptop (call.sh phone); test_pick_up.py covers that.

    def test_page_hangup_already_set_suppresses_watcher_hangup(self):
        self.enter_call()

        def hang_on_page():
            self.actions["hangup"]({})
            return "idle"

        self.poll((11, "call"), (12, "idle"), (14, hang_on_page), (15, "idle"))
        self.assertTrue(self.desk.hang.is_set())
        self.desk.on_hangup.assert_called_once_with()
        self.assertEqual(self.desk.lines.qsize(), 1)

    def test_state_exception_interrupts_idle_and_watcher_recovers(self):
        self.enter_call()

        def timeout():
            raise TimeoutError("state command timed out")

        def still_in_call():
            self.assertFalse(self.desk.hang.is_set())
            return "idle"

        self.poll((11, "call"), (12, "idle"), (13, timeout), (14, "idle"), (14.5, still_in_call),
                  (15, "idle"))
        self.assertTrue(self.desk.hang.is_set())
        self.desk.on_hangup.assert_called_once_with()

    def test_second_call_is_answered_after_its_own_ring_interval(self):
        waiters = [self.start_wait()]
        pickup_times = []
        self.desk.pick_up.side_effect = lambda: pickup_times.append(self.now) or True

        def first_connected():
            self.finish_wait(waiters[0])
            return "call"

        def back_to_standby():
            self.assertTrue(self.desk.hang.is_set())
            waiters.append(self.start_wait())
            return "ringing"

        def second_connected():
            self.finish_wait(waiters[1])
            return "call"

        self.poll((10, "ringing"), (12, "ringing"), (13, first_connected), (14, "idle"),
                  (15, "idle"), (16, back_to_standby), (17, "ringing"), (18, "ringing"),
                  (19, second_connected))
        self.assertEqual(pickup_times, [12, 18])
        self.assertFalse(self.desk.hang.is_set())

    def test_second_call_does_not_inherit_first_calls_idle_timer(self):
        self.enter_call()
        waiters = []

        def page_hangs_up_and_main_reenters_wait():
            self.actions["hangup"]({})
            waiters.append(self.start_wait())
            return "ringing"

        def second_call_not_yet_observed():
            self.finish_wait(waiters[0])
            return "idle"

        self.poll((11, "call"), (14, "idle"), (15, page_hangs_up_and_main_reenters_wait),
                  (17, "ringing"), (18, second_call_not_yet_observed), (19, "call"))
        self.desk.pick_up.assert_called_once_with()
        self.assertFalse(self.desk.hang.is_set())
        self.desk.on_hangup.assert_called_once_with()

    def test_page_and_watcher_cannot_issue_two_pickups_for_one_ring(self):
        page_in_hook = threading.Event()
        release_page = threading.Event()
        attempts = []
        current = threading.current_thread()

        def pick_up():
            thread = threading.current_thread()
            attempts.append(thread)
            if thread is not current:
                page_in_hook.set()
                release_page.wait(2)
            return True

        self.desk.pick_up = pick_up
        self.actions["answer"]({})
        try:
            self.assertTrue(page_in_hook.wait(2))
            self.poll((10, "ringing"), (12, "ringing"))
        finally:
            release_page.set()
            if attempts:
                attempts[0].join(2)
        self.assertEqual(len(attempts), 1)

    def test_concurrent_answer_commits_only_one_greeting_timestamp(self):
        page_in_log = threading.Event()
        release_page = threading.Event()
        logs = []
        worker = []
        current = threading.current_thread()

        def pick_up():
            if threading.current_thread() is not current:
                worker.append(threading.current_thread())
            return True

        def log(message):
            logs.append(message)
            if threading.current_thread() is not current:
                page_in_log.set()
                release_page.wait(2)

        self.desk.pick_up = pick_up
        self.desk.log = log
        self.actions["answer"]({})
        try:
            self.assertTrue(page_in_log.wait(2))
            self.poll((11, "ringing"), (13, "ringing"))
        finally:
            release_page.set()
            if worker:
                worker[0].join(2)
        self.assertEqual((len(logs), self.desk.answered_at), (1, 10.0))
