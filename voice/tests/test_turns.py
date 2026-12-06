"""Turn-taking on a call (issue #95), with fakes only: no audio device is opened, nothing is played or recorded,
no model is loaded. A fake clock stands in for time, so the tests take no real seconds.

1. the first sentence plays greet_delay s after the answer;
2. the language question is one sentence: its English, German and French part, language_gap s apart, nothing
   recorded while it plays;
3. record_turn ends a turn soon after speech, also on a line whose noise rises, and hears a caller who talks at once;
4. a question without an answer for no_answer s gets one closing sentence in the call language, and the call ends.
"""
import argparse
import unittest

import numpy as np

from voice import audio
from voice.collect import NO_ANSWER, CollectCall, summary
from voice.dialogue import PATIENT_KEYS, TEXT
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
    """The parts of voice.audio that AudioIO uses. play() takes as long as the sound plus DRAIN, on the fake clock.

    clips: what the caller says, one entry per turn: a clip (said at once), (t, clip) (said at fake time t; a recording
    open then hears it, one that ends before t does not) or None (silent through one recording)."""
    DRAIN = audio.DRAIN
    BLOCK, RATE = audio.BLOCK, audio.RATE
    NoiseFloor = audio.NoiseFloor

    def __init__(self, clock, clips=()):
        self.clock, self.clips, self.played, self.waits = clock, list(clips), [], []

    def play(self, speaker, pcm, rate):
        self.played.append((self.clock(), len(pcm) / rate))
        self.clock.sleep(len(pcm) / rate + self.DRAIN)

    def record_turn(self, mic, wait, silence, longest, floor, clock, log=None, stop=None):
        self.waits.append(wait)
        self.recordings = getattr(self, "recordings", []) + [(self.clock(), wait)]
        now = self.clock()
        nxt = self.clips[0] if self.clips else ()
        if nxt is None:
            self.clips.pop(0)
        elif not isinstance(nxt, tuple):
            return self.clips.pop(0)
        elif nxt and nxt[0] <= now + wait:
            t, clip = self.clips.pop(0)
            self.clock.t = max(now, t) + len(clip) / RATE + silence
            return clip
        self.clock.sleep(wait + 0.1)  # record_turn gives up one 0.1 s block after `wait`
        return None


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

    def test_every_call_starts_with_a_fresh_noise_floor(self):
        io, clock, say = audio_io()
        io.floor.reset([0.01] * 30)  # the last call's line was noisy
        io.start_call()
        self.assertEqual(io.floor.level(), 0.0)

    def test_greet_delay_is_a_setting(self):
        io, clock, say = audio_io(greet_delay=0.0)
        io.start_call()
        say("Hello.")
        self.assertAlmostEqual(io.audio.played[0][0], 100.0)


class LanguageQuestion(unittest.TestCase):
    """One sentence in three parts (Efe, 5 Dec evening): "Hello. For English, say English." in English, the German
    part in German, the French part in French, played straight after each other; nothing is recorded while it plays,
    the caller is heard after the French part."""

    def test_one_sentence_english_german_french_then_the_answer(self):
        # EN 100-102 s, DE 103-105 s, FR 106-108 s; the caller answers at 109 s
        io, clock, say = audio_io(clips=[(109.0, np.zeros(RATE, dtype=np.float32))], heard="Deutsch, bitte.")
        io.prepare({lang: [ASK_LANGUAGE[lang]] for lang in ("en", "de", "fr")})
        lang, heard = io.ask_language(say, "en")
        self.assertEqual((lang, heard), ("de", "Deutsch, bitte."))
        self.assertEqual([(lg, t) for _, lg, t in io.said],
                         [("en", ASK_LANGUAGE["en"]), ("de", ASK_LANGUAGE["de"]), ("fr", ASK_LANGUAGE["fr"])])
        starts = [t for t, _ in io.audio.played]
        for (t0, d0), t1 in zip(io.audio.played, starts[1:]):
            self.assertAlmostEqual(t1 - (t0 + d0), 1.0)  # language_gap from the end of one part to the next
        self.assertEqual(io.lang, "de")

    def test_the_parts_say_how_to_choose(self):
        self.assertIn("For English, say English", ASK_LANGUAGE["en"])
        self.assertIn("Deutsch, sagen Sie Deutsch", ASK_LANGUAGE["de"])
        self.assertIn("français, dites français", ASK_LANGUAGE["fr"])

    def test_nothing_is_recorded_while_the_question_plays(self):
        io, clock, say = audio_io(clips=[(102.6, np.zeros(RATE, dtype=np.float32))], heard="English.")
        self.assertEqual(io.ask_language(say, "de"), ("en", "English."))
        self.assertEqual([t for _, _, t in io.said], [ASK_LANGUAGE[lg] for lg in ("en", "de", "fr")])  # all said
        t_end, d_end = io.audio.played[-1]
        self.assertEqual(len(io.audio.recordings), 1)  # one recording, after the French part has drained
        self.assertAlmostEqual(io.audio.recordings[0][0], t_end + d_end + audio.DRAIN)

    def test_each_part_in_its_own_voice(self):
        io, clock, say = audio_io(clips=[(110.0, np.zeros(RATE, dtype=np.float32))])
        io.ask_language(say, "de")
        self.assertEqual(io.synthesized, [("en", ASK_LANGUAGE["en"]), ("de", ASK_LANGUAGE["de"]),
                                          ("fr", ASK_LANGUAGE["fr"])])

    def test_no_answer_asks_once_more_then_closes_in_the_three_languages(self):
        io, clock, say = audio_io(clips=[None, None])
        lang, heard = io.ask_language(say, "de")
        self.assertEqual((lang, heard), (None, ""))
        self.assertEqual(io.audio.waits, [10.0, 10.0])  # only after the whole sentence, never between its parts
        self.assertEqual([t for _, _, t in io.said[:6]], [ASK_LANGUAGE[lg] for lg in ("en", "de", "fr")] * 2)
        self.assertEqual([(lg, t) for _, lg, t in io.said[6:]],
                         [(lg, TEXT[lg]["no_answer"]) for lg in ("en", "de", "fr")])

    def test_without_callback_the_closing_promises_nothing(self):
        io, clock, say = audio_io(clips=[None, None])
        self.assertEqual(io.ask_language(say, "de", closing="bye"), (None, ""))
        self.assertEqual([t for _, _, t in io.said[6:]], [TEXT[lg]["bye"] for lg in ("en", "de", "fr")])

    def test_text_mode_asks_in_the_same_order(self):
        io = TextIO()
        said = []
        io.read = lambda: "français"
        self.assertEqual(io.ask_language(said.append, "de"), ("fr", "français"))
        self.assertEqual(said, [ASK_LANGUAGE[lg] for lg in ("en", "de", "fr")])


class ByLanguage:
    """A Whisper model whose text depends on the language it is told; its own guess is Japanese, as on 5 Dec."""

    def __init__(self, texts, guess=(("ja", 0.6), ("fr", 0.25), ("en", 0.1), ("de", 0.05))):
        self.texts, self.guess, self.told = texts, list(guess), []

    def detect_language(self, clip, **kw):
        return self.guess[0][0], self.guess[0][1], self.guess

    def transcribe(self, clip, language=None, **kw):
        self.told.append(language)
        return [Segment(self.texts.get(language, ""))], argparse.Namespace(language=language)


class HearingTheLanguage(unittest.TestCase):
    def use(self, io, model):
        for stt, _ in io.voices.values():  # one model shared by all languages, as in AudioIO
            stt.model = model

    def test_only_the_offered_languages_likeliest_first(self):
        io, clock, say = audio_io(clips=[(109.0, np.zeros(RATE, dtype=np.float32))])
        model = ByLanguage({"fr": "Français.", "en": "Fransay."})
        self.use(io, model)
        self.assertEqual(io.ask_language(say, "en"), ("fr", "Français."))
        self.assertEqual(model.told, ["fr"])  # never Japanese; French was the likeliest of the three

    def test_the_next_language_is_tried_when_the_first_names_none(self):
        io, clock, say = audio_io(clips=[(109.0, np.zeros(RATE, dtype=np.float32))])
        model = ByLanguage({"fr": "Doich.", "en": "Doitch.", "de": "Deutsch."})
        self.use(io, model)
        self.assertEqual(io.ask_language(say, "en"), ("de", "Deutsch."))
        self.assertEqual(model.told, ["fr", "en", "de"])

    def test_no_speech_is_written_once(self):
        io, clock, say = audio_io(clips=[(109.0, np.zeros(RATE, dtype=np.float32)), None])
        model = ByLanguage({})
        self.use(io, model)
        io.ask_language(say, "en")
        self.assertEqual(model.told, ["fr"])


class SpokenLanguage(unittest.TestCase):
    def use(self, io, model):
        for stt, _ in io.voices.values():
            stt.model = model

    def test_the_5_dec_french_call(self):
        """Whisper wrote "Thank you." as English and "Bonsoir." as French and German: the caller speaks French."""
        io, clock, say = audio_io(clips=[(109.0, np.zeros(RATE, dtype=np.float32))])
        model = ByLanguage({"en": "Thank you.", "fr": "Bonsoir.", "de": "Bonsoir."},
                           guess=(("en", 0.5), ("fr", 0.3), ("de", 0.2)))
        self.use(io, model)
        self.assertEqual(io.ask_language(say, "en"), ("fr", "Thank you."))
        self.assertEqual(model.told, ["en", "fr", "de"])

    def test_spellings_of_the_language_names(self):
        from voice.phone_loop import choose_language
        offered = ("en", "de", "fr")
        for text, lang in (("Fransé.", "fr"), ("Francé", "fr"), ("Fransay.", "fr"), ("France.", "fr"),
                           ("Français.", "fr"), ("Fransızca", "fr"), ("Deutch.", "de"), ("Doitsch.", "de"),
                           ("Almanca", "de"), ("Inglish.", "en"), ("Ingilizce", "en")):
            self.assertEqual(choose_language(text, offered), lang, text)

    def test_thanks_alone_or_noise_choose_nothing(self):
        from voice.phone_loop import spoken_language
        for texts in (["Thank you.", "Merci.", "Vielen Dank."],
                      ["Untertitel im Auftrag des ZDF für funk, 2017", "", ""], ["", "", ""]):
            heard = [(lg, t, -0.3) for lg, t in zip(("en", "fr", "de"), texts)]
            self.assertIsNone(spoken_language(heard, ("en", "de", "fr")), texts)

    def test_the_most_confident_text_wins_when_two_languages_show(self):
        from voice.phone_loop import spoken_language
        heard = [("en", "Yes.", -1.2), ("de", "Ja.", -0.4), ("fr", "Oui.", -0.9)]
        self.assertEqual(spoken_language(heard, ("en", "de", "fr")), "de")
        self.assertEqual(spoken_language(heard, ("en", "fr")), "fr")  # a voice not loaded is never chosen


class PreparedSentences(unittest.TestCase):
    def test_hello_and_the_question_play_from_prepared_audio_at_once(self):
        """5 Dec: the joined text was synthesized during the call, the caller waited after 'English'."""
        from voice.collect import ONE_HELLO, ONE_QUESTION
        io, clock, say = audio_io()
        io.prepare({"en": [ONE_HELLO["en"], ONE_QUESTION["en"]]})
        before = list(io.synthesized)
        say(ONE_HELLO["en"] + " " + ONE_QUESTION["en"])
        self.assertEqual(io.synthesized, before)          # nothing synthesized during the call
        self.assertAlmostEqual(io.audio.played[0][1], 2.0 + 0.25 + 2.0)  # both sentences, 0.25 s apart

    def test_a_part_not_prepared_is_synthesized_as_a_whole(self):
        from voice.collect import ONE_QUESTION
        io, clock, say = audio_io()
        io.prepare({"en": [ONE_QUESTION["en"]]})
        say("Something new. " + ONE_QUESTION["en"])
        self.assertEqual(io.synthesized[-1], ("en", "Something new. " + ONE_QUESTION["en"]))

    def test_the_one_question_call_needs_no_synthesis_after_the_language(self):
        """Every sentence the one-question call can say is prepared before the call (phone_loop.main)."""
        import inspect
        from voice import phone_loop
        src = inspect.getsource(phone_loop.main)
        for name in ("CLOSING", "ONE_HELLO", "ONE_QUESTION", "NOT_GOT", "TO_PERSON", "CALLBACK_BYE", "still_there",
                     "no_answer"):
            self.assertIn(name, src)


class WhisperModel(unittest.TestCase):
    def test_turbo_first_then_small(self):
        import tempfile
        from pathlib import Path
        from voice import phone_loop
        with tempfile.TemporaryDirectory() as d:
            fake = argparse.Namespace(MODELS=Path(d))
            for folder, _ in phone_loop.GPU_WHISPER.values():
                (Path(d) / folder).mkdir()
                (Path(d) / folder / "model.bin").write_bytes(b"")
            tried = []
            real = phone_loop.gpu_whisper_model
            try:
                phone_loop.gpu_whisper_model = lambda a, lang, folder, compute: tried.append((folder, compute))
                self.assertIsNone(phone_loop.gpu_whisper(fake, "en"))  # neither loads: the CPU takes over
                self.assertEqual(tried, [("faster-whisper-large-v3-turbo", "int8_float16"),
                                         ("faster-whisper-small", "float16")])
                (Path(d) / "faster-whisper-large-v3-turbo" / "model.bin").unlink()
                tried.clear()
                phone_loop.gpu_whisper_model = lambda a, lang, folder, compute: tried.append(folder) or "stt"
                self.assertEqual(phone_loop.gpu_whisper(fake, "en"), "stt")
                self.assertEqual(tried, ["faster-whisper-small"])  # turbo missing: small
            finally:
                phone_loop.gpu_whisper_model = real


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
    def test_a_hang_up_ends_the_listening_at_once(self):
        rng = np.random.default_rng(3)
        line = Line(np.concatenate([noise(1, 0.0005, rng), speech(3, 0.05, rng), noise(20, 0.0005, rng)]))
        stop_at = 0.5
        clip = audio.record_turn(line, wait=10.0, clock=line.now, stop=lambda: line.now() >= stop_at)
        self.assertIsNone(clip)
        self.assertLess(line.now(), stop_at + 0.2)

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

    def test_a_breath_pause_after_a_fading_word_does_not_end_the_turn(self):
        """speech() syllables fade out (Hann window): the end of a word is soft before the pause starts."""
        for pause in (0.5, 0.6):
            for seed in range(20):
                rng = np.random.default_rng(seed)
                parts = [np.zeros(RATE), speech(2, 0.05, rng), np.zeros(int(pause * RATE)), speech(2, 0.05, rng),
                         np.zeros(20 * RATE)]
                clip, _ = self.turn(parts, 5.0 + pause)
                self.assertGreaterEqual(len(clip) / RATE, 4.0 + pause, f"pause {pause} s, seed {seed}")

    def test_a_held_hesitation_does_not_end_the_turn(self):
        """'aehm' for 0.8 s at 0.3-0.5 x the speech level is steady, but the caller is not done."""
        t = np.arange(int(0.8 * RATE)) / RATE
        for rel in (0.3, 0.4, 0.5):
            rng = np.random.default_rng(10)
            first, second = speech(2, 0.05, rng), speech(2, 0.05, rng)
            level = np.percentile([audio.rms(first[i:i + audio.BLOCK]) for i in range(0, len(first), audio.BLOCK)], 75)
            aehm = rel * level * np.sqrt(2) * np.sin(2 * np.pi * 140 * t) * (1 + 0.1 * np.sin(2 * np.pi * 3 * t))
            clip, _ = self.turn([np.zeros(RATE), first, aehm, second, np.zeros(20 * RATE)], 5.8)
            self.assertGreaterEqual(len(clip) / RATE, 4.8, f"aehm at {rel} x")

    def agc_speech(self, rng, seconds=3.0):
        """A voice that the line's AGC holds at one level: voiced sounds (a pitch with harmonics) and hissed ones (a
        consonant, high noise) in turn, with no gap, every 50 ms scaled to RMS 0.03. Steady in loudness, not in
        spectrum."""
        out = []
        while sum(len(x) for x in out) < seconds * RATE:
            n = int(rng.uniform(0.08, 0.2) * RATE)
            if rng.random() < 0.3:
                out.append(np.diff(rng.normal(0, 1, n + 1)))  # a consonant: the energy sits high
            else:
                t, f = np.arange(n) / RATE, rng.uniform(100, 250)
                out.append(sum(np.sin(2 * np.pi * f * k * t) / k for k in range(1, 6)))
        s = np.concatenate(out)[:int(seconds * RATE)]
        w = int(0.05 * RATE)
        for i in range(0, len(s), w):
            s[i:i + w] *= 0.03 / audio.rms(s[i:i + w])
        return s

    def test_a_voice_held_at_one_level_is_not_line_noise(self):
        rng = np.random.default_rng(11)
        voice = self.agc_speech(rng)
        levels = [audio.rms(voice[i:i + audio.BLOCK]) for i in range(0, len(voice), audio.BLOCK)]
        self.assertTrue(audio.steady(levels[:15]))  # the loudness alone would call it noise
        floor = audio.NoiseFloor()
        for _ in range(2):  # and the next turn of the same caller, with the floor kept
            line = Line(np.concatenate([noise(0.5, 0.0005, rng), voice, np.zeros(20 * RATE)]))
            clip = audio.record_turn(line, wait=10.0, floor=floor, clock=line.now, log=lambda s: None)
            self.assertIsNotNone(clip)
            self.assertLess(line.now(), 5.0)

    def test_hum_is_line_noise(self):
        rng = np.random.default_rng(12)  # 50 Hz hum with harmonics, nobody speaks
        t = np.arange(30 * RATE) / RATE
        hum = 0.01 * (np.sin(2 * np.pi * 50 * t) + 0.5 * np.sin(2 * np.pi * 150 * t)) + noise(30, 0.0005, rng)
        line = Line(np.concatenate([noise(1, 0.0005, rng), hum]))
        logged = []
        self.assertIsNone(audio.record_turn(line, wait=10.0, clock=line.now, log=logged.append))
        self.assertTrue(any("line noise" in s for s in logged))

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
        c, io = self.call("de", ["Gürtelrose, ich bin 55 Jahre alt.", NO_ANSWER, NO_ANSWER, "Nein."],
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
            c, io = self.call(lang, [NO_ANSWER, NO_ANSWER], [])
            self.assertEqual(io.said, [TEXT[lang]["hello"], TEXT[lang]["still_there"], TEXT[lang]["no_answer"]])

    def test_silence_after_the_greeting_still_writes_an_entry(self):
        """The closing says the pharmacist calls back: the inbox must then hold the call, even with nothing in it."""
        c, io = self.call("fr", [NO_ANSWER, NO_ANSWER], [])
        entry = summary(c, "fr")
        self.assertIsNotNone(entry)
        self.assertTrue(entry["no_answer"])
        self.assertEqual((entry["language"], entry["vaccines"], entry["complete"]), ("fr", [], False))
        self.assertEqual(set(entry["patient"]), set(PATIENT_KEYS))
        self.assertTrue(all(v is None for v in entry["patient"].values()))

    def test_a_caller_who_hangs_up_silently_gets_no_entry(self):
        c, io = self.call("en", [], [])  # listen() returns None: the line was closed, no closing was said
        self.assertNotIn(TEXT["en"]["no_answer"], io.said)
        self.assertIsNone(summary(c, "en"))

    def test_the_language_question_entry_has_the_inbox_shape(self):
        from voice.collect import no_answer_entry
        from voice.monitor import Monitor
        mon = Monitor(port=0)
        try:
            entry = mon.add_call(no_answer_entry("de"))
        finally:
            mon.close()
        self.assertTrue(entry["no_answer"])
        self.assertEqual(entry["language"], "de")
        self.assertIsNone(entry["open_question"])

    def test_unreadable_speech_still_gets_repeat(self):
        c, io = self.call("en", ["", NO_ANSWER, NO_ANSWER], [])
        self.assertEqual(io.said, [TEXT["en"]["hello"], TEXT["en"]["repeat"], TEXT["en"]["still_there"],
                                   TEXT["en"]["no_answer"]])

    def test_one_silence_asks_are_you_still_there_and_the_call_goes_on(self):
        c, io = self.call("de", ["Gürtelrose, ich bin 55 Jahre alt.", NO_ANSWER, "Nein."],
                          [ans("Danke.", vaccines=["herpes_zoster"], age_years=55),
                           ans("Danke.", intent="answer", immunodeficiency="none")])
        self.assertIn(TEXT["de"]["still_there"], io.said)
        self.assertNotIn(TEXT["de"]["no_answer"], io.said)
        self.assertEqual(io.lines, [])  # "Nein." was heard after the prompt
        self.assertEqual(summary(c, "de")["patient"]["immunodeficiency"], "none")

    def test_unreadable_speech_after_a_verdict_does_not_say_goodbye(self):
        """Live call 5 Dec: one unreadable answer after the first verdict ended the call with 'bye'."""
        c, io = self.call("en", ["Shingles, I am 55.", "", "No."],
                          [ans("Thanks.", vaccines=["herpes_zoster"], age_years=55),
                           ans("Thanks.", intent="answer", immunodeficiency="none")])
        self.assertEqual(io.said.count(TEXT["en"]["repeat"]), 1)
        self.assertEqual(io.lines, [])  # "No." was still heard
        self.assertEqual(summary(c, "en")["patient"]["immunodeficiency"], "none")

    def test_three_unreadable_answers_close_with_the_callback_sentence(self):
        c, io = self.call("fr", ["", "", ""], [])
        self.assertEqual(io.said[-1], TEXT["fr"]["no_answer"])
        self.assertNotIn(TEXT["fr"]["bye"], io.said)
        self.assertTrue(summary(c, "fr")["no_answer"])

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


class TextModeExit(unittest.TestCase):
    def test_no_answer_in_text_mode_exits_cleanly(self):
        """--text --no-answer: the stdin reader thread is still blocked at the end; the process must exit 0, not
        crash in the interpreter's shutdown. Rules brain, no callback: needs neither Ollama nor the engine."""
        import os
        import subprocess
        import sys
        r, w = os.pipe()  # stdin stays open: nobody types, the reader thread stays blocked
        p = subprocess.Popen([sys.executable, "-m", "voice.phone_loop", "--text", "--brain", "rules", "--no-callback",
                              "--ask-language", "--no-answer", "0.3", "--lang", "en"],
                             stdin=r, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        os.close(r)
        try:
            out, _ = p.communicate(timeout=60)
        finally:
            p.kill()
            os.close(w)
        out = out.decode("utf-8", "replace")
        self.assertEqual(p.returncode, 0, out)
        self.assertIn(TEXT["en"]["bye"], out)
        self.assertNotIn("Fatal Python error", out)


if __name__ == "__main__":
    unittest.main()


class AsksForAPerson(unittest.TestCase):
    """Efe, 5 Dec: a caller who wants a person hears that the pharmacy calls back, and the call ends."""

    def call(self, lang, lines, answers):
        io = ScriptIO(lines)
        c = CollectCall(lang, "ZH", FakeReader(), CostEngine(), io, FakeLLM(answers), log=lambda s: None,
                        conditions=CONDITIONS)
        c.run()
        return c, io

    def test_each_language_ends_with_the_callback_and_keeps_an_entry(self):
        from voice.collect import TO_PERSON
        for lang, line in (("en", "Can I speak to a real person?"), ("de", "Kann ich mit einem Menschen sprechen?"),
                           ("fr", "Je voudrais parler à quelqu'un.")):
            c, io = self.call(lang, [line, "more words"], [])
            self.assertEqual(io.said[-1], TO_PERSON[lang])
            self.assertEqual(io.lines, ["more words"])  # nothing more was heard: the call ended
            entry = summary(c, lang)
            self.assertTrue(entry["wants_person"])
            self.assertFalse(entry["no_answer"])

    def test_facts_said_before_stay_in_the_entry(self):
        c, io = self.call("de", ["Gürtelrose, ich bin 55 Jahre alt.", "Ich möchte mit der Apothekerin sprechen."],
                          [ans("Danke.", vaccines=["herpes_zoster"], age_years=55)])
        entry = summary(c, "de")
        self.assertEqual((entry["vaccines"], entry["patient"]["age_years"], entry["wants_person"]),
                         (["herpes_zoster"], 55, True))

    def test_a_normal_answer_is_not_a_request_for_a_person(self):
        from voice.collect import PERSON_RX
        for text in ("I am 72 and want the flu shot", "une personne de 70 ans", "Gürtelrose, ich bin 55"):
            self.assertIsNone(PERSON_RX.search(text), text)


class OneQuestion(unittest.TestCase):
    """Efe, 5 Dec evening: language, then ONE question for everything; 'repeat' asks it again and keeps what was
    said; then the callback promise and the caller waits in the queue."""

    def call(self, lang, lines, answers):
        from voice.collect import OneQuestionCall
        io = ScriptIO(lines)
        c = OneQuestionCall(lang, "ZH", FakeReader(), CostEngine(), io, FakeLLM(answers), log=lambda s: None,
                            conditions=CONDITIONS)
        c.run()
        return c, io

    def test_one_answer_then_the_callback(self):
        from voice.collect import CLOSING, ONE_HELLO, ONE_QUESTION
        c, io = self.call("de", ["Gürtelrose, ich bin 55, nicht schwanger, kein Immunproblem."],
                          [ans("Danke.", vaccines=["herpes_zoster"], age_years=55, pregnant=False,
                               immunodeficiency="none")])
        self.assertEqual(io.said[0], ONE_HELLO["de"] + " " + ONE_QUESTION["de"])
        self.assertEqual(io.said[-1], CLOSING["de"])
        self.assertEqual(len(io.said), 2)  # no question per field, no verdict
        entry = summary(c, "de")
        self.assertEqual((entry["vaccines"], entry["patient"]["age_years"]), (["herpes_zoster"], 55))

    def test_a_hang_up_before_the_end_still_promises_the_callback(self):
        from voice.collect import CALLBACK_BYE, ONE_HELLO, ONE_QUESTION
        for lang in ("en", "de", "fr"):
            c, io = self.call(lang, [], [])  # hung up (page or call app) before the caller said anything
            self.assertEqual(io.said, [ONE_HELLO[lang] + " " + ONE_QUESTION[lang], CALLBACK_BYE[lang]], lang)

    def test_every_end_of_the_call_says_the_pharmacist_calls_back(self):
        """Efe, 5 Dec evening: before the agent leaves the line it always says that the pharmacist calls back."""
        from voice.collect import NO_ANSWER
        back = {"en": "call you back", "de": "ruft Sie zurück", "fr": "vous rappellera"}
        ends = {
            "answered": (["Flu shot, I am 70."], [ans("ok", vaccines=["influenza"], age_years=70)]),
            "hung up": ([], []),
            "silence twice": ([NO_ANSWER, NO_ANSWER], []),
            "three unreadable answers": (["", "", ""], []),
            "asks for a person": (["I want to speak to a real person."], []),
        }
        for lang in ("en", "de", "fr"):
            for name, (lines, answers) in ends.items():
                c, io = self.call(lang, list(lines), answers)
                self.assertIn(back[lang], io.said[-1], f"{lang}: {name}")

    def test_repeat_asks_the_same_question_again(self):
        from voice.collect import ONE_QUESTION
        for lang, word in (("en", "Repeat, please."), ("de", "Bitte wiederholen."), ("fr", "Pouvez-vous répéter ?")):
            c, io = self.call(lang, [word, "more"], [ans("ok", vaccines=["influenza"], age_years=70)])
            self.assertEqual(io.said[1], ONE_QUESTION[lang], lang)

    def test_facts_before_repeat_are_kept_and_the_rest_is_filled(self):
        c, io = self.call("en", ["It is about the flu shot, can you repeat that?", "I am 70."],
                          [ans("ok", vaccines=["influenza"]), ans("ok", age_years=70)])
        entry = summary(c, "en")
        self.assertEqual((entry["vaccines"], entry["patient"]["age_years"]), (["influenza"], 70))
        self.assertEqual(sum(1 for s in io.said if "repeat" in s.lower()), 2)  # asked twice, closing once

    def test_silence_asks_once_then_closes(self):
        c, io = self.call("fr", [NO_ANSWER, NO_ANSWER], [])
        self.assertTrue(io.said[1].startswith(TEXT["fr"]["still_there"]))
        self.assertEqual(io.said[-1], TEXT["fr"]["no_answer"])
        self.assertTrue(summary(c, "fr")["no_answer"])

    def test_a_person_request_ends_with_the_callback(self):
        from voice.collect import TO_PERSON
        c, io = self.call("en", ["Can I talk to a real person?"], [])
        self.assertEqual(io.said[-1], TO_PERSON["en"])
        self.assertTrue(summary(c, "en")["wants_person"])

    def test_nothing_usable_asks_again(self):
        from voice.collect import NOT_GOT
        c, io = self.call("en", ["hmm well", "Shingles, I am 66."],
                          [ans("ok"), ans("ok", vaccines=["herpes_zoster"], age_years=66)])
        self.assertTrue(io.said[1].startswith(NOT_GOT["en"]))
        self.assertEqual(summary(c, "en")["patient"]["age_years"], 66)
