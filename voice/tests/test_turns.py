"""Turn-taking on a call (issue #95), with fakes only: no audio device is opened, nothing is played or recorded,
no model is loaded. A fake clock stands in for time, so the tests take no real seconds.

1. the first sentence plays greet_delay s after the answer;
2. the language question is said in English, German and French, in that order, language_gap s apart;
3. record_turn ends a turn soon after speech, also on a line whose noise rises, and hears a caller who talks at once;
4. a question without an answer for no_answer s gets one closing sentence in the call language, and the call ends.
"""
import argparse
import unittest

import numpy as np

from voice import audio
from voice.collect import NO_ANSWER, CollectCall, summary
from voice.dialogue import TEXT
from voice.events import Tap
from voice.phone_loop import ASK_LANGUAGE, AudioIO, TextIO
from voice.tests.test_brain import CONDITIONS, CostEngine, FakeLLM, ans
from voice.tests.test_dialogue import FakeReader, ScriptIO

RATE = audio.RATE


class Clock:
    def __init__(self, t=100.0):
        self.t = t

    def __call__(self):
        return self.t

    def sleep(self, s):
        self.t += max(0.0, s)


class FakeAudio:
    """The parts of voice.audio that AudioIO uses. play() takes as long as the sound plus DRAIN, on the fake clock."""
    DRAIN = audio.DRAIN
    NoiseFloor = audio.NoiseFloor

    def __init__(self, clock, clips=()):
        self.clock, self.clips, self.played, self.waits = clock, list(clips), [], []

    def play(self, speaker, pcm, rate):
        self.played.append((self.clock(), len(pcm) / rate))
        self.clock.sleep(len(pcm) / rate + self.DRAIN)

    def record_turn(self, mic, wait, silence, longest, floor, clock):
        self.waits.append(wait)
        clip = self.clips.pop(0) if self.clips else None
        if clip is None:
            self.clock.sleep(wait)  # nobody spoke for `wait` s
        return clip


class FakeTTS:
    rate = 1000

    def __init__(self, lang, log):
        self.lang, self.log = lang, log

    def __call__(self, text):
        self.log.append((self.lang, text))
        return np.zeros(2000, dtype=np.float32)  # 2 s of sound


class Segment:
    def __init__(self, text):
        self.text = text


class FakeModel:
    def __init__(self, text):
        self.text = text

    def transcribe(self, clip, **kw):
        return [Segment(self.text)], argparse.Namespace(language="en")


class FakeSTT:
    def __init__(self, text):
        self.model = FakeModel(text)
        self.text = text

    def __call__(self, clip):
        return self.text


def args(**kw):
    base = dict(greet_delay=1.0, language_gap=1.0, silence_end=0.7, max_turn=12.0, no_answer=10.0)
    return argparse.Namespace(**{**base, **kw})


def audio_io(clips=(), heard="English, please.", langs=("en", "de", "fr"), **kw):
    """An AudioIO on fakes: fake clock, fake player/recorder, one fake voice per language."""
    clock = Clock()
    io = object.__new__(AudioIO)
    io.audio = FakeAudio(clock, clips)
    io.clock, io.sleep = clock, clock.sleep
    io.mic = io.speaker = None
    io.timings(args(**kw))
    io.synthesized = []
    io.voices = {lang: (FakeSTT(heard), FakeTTS(lang, io.synthesized)) for lang in langs}
    io.use(langs[0])
    io.said = []
    say = io.say

    def recording_say(text):
        io.said.append((clock(), io.lang, text))
        say(text)
    return io, clock, recording_say


class Greeting(unittest.TestCase):
    def test_first_sentence_plays_one_second_after_the_answer(self):
        io, clock, say = audio_io()
        io.prepare({"en": [TEXT["en"]["hello"]]})
        answered = clock()
        io.start_call(answered)
        say(TEXT["en"]["hello"])
        self.assertAlmostEqual(io.audio.played[0][0] - answered, 1.0)
        say(TEXT["en"]["repeat"])  # only the first sentence waits
        self.assertAlmostEqual(io.audio.played[1][0], io.audio.played[0][0] + 2.0 + audio.DRAIN)

    def test_the_delay_counts_from_the_answer_not_from_the_first_say(self):
        from voice.phone_loop import parse_fixes
        from voice.standby import Desk

        class Mon:
            actions = {}

            def publish(self, e):
                pass
        io, clock, say = audio_io()
        desk = Desk(Mon(), parse_fixes, log=lambda s: None, clock=clock)
        desk.waiting = True
        apps = iter([set(), {"C:#Program Files#WindowsApps#5319275A.WhatsAppDesktop"}])
        desk.watch_calls(lambda: next(apps), ("whatsapp",), poll=0, rounds=2)
        self.assertTrue(desk.answer.is_set())
        self.assertEqual(desk.answered_at, 100.0)
        clock.sleep(0.4)  # the loop wakes up, the call starts
        io.start_call(desk.answered_at)
        say(TEXT["en"]["hello"])
        self.assertAlmostEqual(io.audio.played[0][0], 101.0)

    def test_greet_delay_is_a_setting(self):
        io, clock, say = audio_io(greet_delay=0.0)
        io.start_call()
        say("Hello.")
        self.assertAlmostEqual(io.audio.played[0][0], 100.0)


class LanguageQuestion(unittest.TestCase):
    def test_asked_in_english_german_french_one_second_apart(self):
        io, clock, say = audio_io(clips=[np.zeros(RATE, dtype=np.float32)], heard="Deutsch, bitte.")
        io.prepare({lang: [ASK_LANGUAGE[lang]] for lang in ("en", "de", "fr")})
        lang, heard = io.ask_language(say, "de")
        self.assertEqual((lang, heard), ("de", "Deutsch, bitte."))
        self.assertEqual([(lg, t) for _, lg, t in io.said],
                         [("en", ASK_LANGUAGE["en"]), ("de", ASK_LANGUAGE["de"]), ("fr", ASK_LANGUAGE["fr"])])
        starts = [t for t, _ in io.audio.played]
        for (t0, d0), t1 in zip(io.audio.played, starts[1:]):
            self.assertAlmostEqual(t1 - (t0 + d0), 1.0)  # 1 s from the end of one sentence to the next
        self.assertEqual(io.lang, "de")

    def test_each_sentence_in_its_own_voice(self):
        io, clock, say = audio_io(clips=[np.zeros(RATE, dtype=np.float32)])
        io.ask_language(say, "de")
        self.assertEqual(io.synthesized, [("en", ASK_LANGUAGE["en"]), ("de", ASK_LANGUAGE["de"]),
                                          ("fr", ASK_LANGUAGE["fr"])])

    def test_no_answer_closes_in_the_three_languages(self):
        io, clock, say = audio_io(clips=[None])
        lang, heard = io.ask_language(say, "de")
        self.assertEqual((lang, heard), (None, ""))
        self.assertEqual(io.audio.waits, [10.0])
        self.assertEqual([(lg, t) for _, lg, t in io.said[3:]],
                         [(lg, TEXT[lg]["no_answer"]) for lg in ("en", "de", "fr")])

    def test_text_mode_asks_in_the_same_order(self):
        io = TextIO()
        said = []
        io.read = lambda: "français"
        self.assertEqual(io.ask_language(said.append, "de"), ("fr", "français"))
        self.assertEqual(said, [ASK_LANGUAGE[lg] for lg in ("en", "de", "fr")])


def speech(seconds, level, rng):
    """Speech-like sound: 0.25 s syllables of varying loudness with short gaps, RMS about `level`."""
    out = []
    t = np.arange(int(0.25 * RATE)) / RATE
    while sum(len(x) for x in out) < seconds * RATE:
        amp = level * rng.uniform(0.6, 1.8) * np.sqrt(2)
        out.append(amp * np.sin(2 * np.pi * rng.uniform(120, 300) * t) * np.hanning(len(t)) * 1.6)
        out.append(np.zeros(int(rng.uniform(0.02, 0.12) * RATE)))
    return np.concatenate(out)[:int(seconds * RATE)]


class Line:
    """A fake loopback device that plays `signal` block by block; .pos is the audio time read so far."""

    def __init__(self, signal):
        self.signal, self.pos = np.asarray(signal, dtype=np.float32), 0

    def recorder(self, **kw):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def record(self, numframes):
        out = self.signal[self.pos:self.pos + numframes]
        self.pos += numframes
        if len(out) < numframes:
            out = np.concatenate([out, np.zeros(numframes - len(out), np.float32)])
        return out[:, None]

    def now(self):
        return self.pos / RATE


def noise(seconds, level, rng):
    return rng.normal(0, level, int(seconds * RATE))


class EndOfTurn(unittest.TestCase):
    def turn(self, parts, end, **kw):
        line = Line(np.concatenate(parts))
        clip = audio.record_turn(line, clock=line.now, **{"wait": 10.0, **kw})
        return clip, line.now() - end

    def test_ends_soon_after_speech_on_a_quiet_line(self):
        rng = np.random.default_rng(1)
        parts = [noise(1, 0.0005, rng), speech(3, 0.05, rng), noise(20, 0.0005, rng)]
        clip, after = self.turn(parts, 4.0)
        self.assertIsNotNone(clip)
        self.assertLessEqual(after, 0.9)
        self.assertGreaterEqual(len(clip) / RATE, 3.0)

    def test_noise_that_rises_after_the_start_does_not_hold_the_turn(self):
        rng = np.random.default_rng(2)  # quiet before, line noise 0.007 from the moment the caller talks
        s = speech(3, 0.05, rng)
        parts = [noise(1, 0.001, rng), s + noise(3, 0.007, rng), noise(20, 0.007, rng)]
        clip, after = self.turn(parts, 4.0)
        self.assertIsNotNone(clip)
        self.assertLessEqual(after, 1.0)

    def test_quiet_loopback_speech_counts_as_speech(self):
        rng = np.random.default_rng(3)  # a soft caller (RMS 0.012) over digital silence
        parts = [np.zeros(RATE), speech(3, 0.012, rng), np.zeros(20 * RATE)]
        clip, after = self.turn(parts, 4.0)
        self.assertIsNotNone(clip)
        self.assertGreaterEqual(len(clip) / RATE, 3.0)
        self.assertLessEqual(after, 0.9)

    def test_a_caller_who_talks_at_once_is_heard(self):
        rng = np.random.default_rng(4)  # no quiet calibration first: speech from the first sample
        clip, after = self.turn([speech(3, 0.05, rng), np.zeros(20 * RATE)], 3.0)
        self.assertIsNotNone(clip)
        self.assertGreaterEqual(len(clip) / RATE, 2.9)

    def test_a_short_pause_does_not_end_the_turn(self):
        rng = np.random.default_rng(5)
        parts = [np.zeros(RATE), speech(2, 0.05, rng), np.zeros(int(0.4 * RATE)), speech(2, 0.05, rng),
                 np.zeros(20 * RATE)]
        clip, after = self.turn(parts, 5.4)
        self.assertGreaterEqual(len(clip) / RATE, 4.4)

    def test_noise_alone_is_no_answer(self):
        rng = np.random.default_rng(6)  # the line gets louder, nobody speaks
        line = Line(np.concatenate([noise(1, 0.001, rng), noise(30, 0.008, rng)]))
        self.assertIsNone(audio.record_turn(line, wait=10.0, clock=line.now))
        self.assertLess(line.now(), 11.0)

    def test_the_floor_is_kept_between_turns(self):
        rng = np.random.default_rng(7)
        floor = audio.NoiseFloor()
        for _ in range(2):
            line = Line(np.concatenate([noise(1, 0.004, rng), speech(2, 0.05, rng), noise(10, 0.004, rng)]))
            self.assertIsNotNone(audio.record_turn(line, wait=10.0, clock=line.now, floor=floor))
        self.assertAlmostEqual(floor.level(), 0.004, delta=0.001)

    def test_longest_turn_is_capped(self):
        rng = np.random.default_rng(8)
        clip, _ = self.turn([speech(30, 0.05, rng)], 0.0, longest=12.0)
        self.assertLessEqual(len(clip) / RATE, 12.1)


class NoAnswer(unittest.TestCase):
    def call(self, lang, lines, answers):
        io = ScriptIO(lines)
        c = CollectCall(lang, "ZH", FakeReader(), CostEngine(), io, FakeLLM(answers), log=lambda s: None,
                        conditions=CONDITIONS)
        c.run()
        return c, io

    def test_silence_after_a_question_closes_the_call_and_keeps_the_entry(self):
        c, io = self.call("de", ["Gürtelrose, ich bin 55 Jahre alt.", NO_ANSWER, "Nein."],
                          [ans("Danke.", vaccines=["herpes_zoster"], age_years=55)])
        self.assertIn("Immunschwäche", io.said[1])
        self.assertEqual(io.said[-1], TEXT["de"]["no_answer"])
        self.assertEqual(io.said.count(TEXT["de"]["no_answer"]), 1)
        self.assertNotIn(TEXT["de"]["bye"], io.said)
        self.assertEqual(io.lines, ["Nein."])  # nothing more was heard: the call ended
        entry = summary(c, "de")
        self.assertEqual(entry["vaccines"], ["herpes_zoster"])
        self.assertEqual(entry["open_question"]["field"], "immunodeficiency")

    def test_the_closing_is_in_the_call_language(self):
        for lang in ("en", "fr", "de"):
            c, io = self.call(lang, [NO_ANSWER], [])
            self.assertEqual(io.said, [TEXT[lang]["hello"], TEXT[lang]["no_answer"]])

    def test_unreadable_speech_still_gets_repeat(self):
        c, io = self.call("en", ["", NO_ANSWER], [])
        self.assertEqual(io.said, [TEXT["en"]["hello"], TEXT["en"]["repeat"], TEXT["en"]["no_answer"]])

    def test_audio_listen_waits_ten_seconds_then_reports_no_answer(self):
        io, clock, say = audio_io(clips=[None])
        self.assertIs(io.listen(), NO_ANSWER)
        self.assertEqual(io.audio.waits, [10.0])
        io, clock, say = audio_io(clips=[None], no_answer=0)  # --no-answer 0: as before, 'repeat' after 20 s
        self.assertEqual(io.listen(), "")
        self.assertEqual(io.audio.waits, [20.0])

    def test_the_monitor_wrapper_passes_no_answer_through(self):
        io = Tap(lambda e: None, "de").io(ScriptIO([NO_ANSWER]))
        self.assertIs(io.listen(), NO_ANSWER)

    def test_text_mode_waits_for_ever_unless_asked(self):
        import queue
        io = TextIO(no_answer=0.05)
        io.lines = queue.Queue()  # no stdin reader thread in the test: nobody types
        self.assertIs(io.listen(), NO_ANSWER)
        self.assertIsNone(TextIO().no_answer)

    def test_every_language_has_the_closing(self):
        for lang in ("de", "fr", "en"):
            self.assertTrue(TEXT[lang]["no_answer"])
            self.assertIn(lang, ASK_LANGUAGE)


if __name__ == "__main__":
    unittest.main()
