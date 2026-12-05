# voice/: phone pre-check loop (Phone Link test, issue #43)

A caller on a phone call, the pharmacy laptop answering. Each turn:

```
caller speaks -> WASAPI loopback (or mic) -> energy VAD (0.8 s silence ends the turn)
  -> faster-whisper small, int8, CPU, language fixed by --lang
  -> numbers ("5 und 50" -> 55) and redaction (names, ID numbers) in this process
  -> the engine's own reader, POST 127.0.0.1:8000/api/ask (via eval/voice_score.py VoiceAdapter)
     + direct answers mapped to the engine's options
     + chronic conditions sent as a list of codes, with [] for an explicit denial and null while unknown
  -> Operator confirms or corrects the fields on the console (the pharmacist-confirms step)
  -> POST 127.0.0.1:8000/api/decide (structured fields only, unknown = null, no name, no free text)
  -> engine question, spoken in second person, and loop; or a read-back of at most three sentences taken from the
     engine result, then "the pharmacist confirms, bring your booklet"
  -> Piper (separate process on 127.0.0.1) -> chosen output device; nothing is recorded while it speaks
```

| File | What |
|---|---|
| `dialogue.py` | the turn logic, standard library only (testable without audio) |
| `audio.py` | capture + VAD, Whisper, Piper process, playback |
| `phone_loop.py` | the CLI and the Operator console |
| `tests/test_dialogue.py` | unit tests with a fake reader and a fake engine |
| `tests/test_scenes_live.py` | scenes A to E of `docs/PHONE_TEST_SCRIPT.md` against the running engine (skipped if it is down) |

The voice loop decides nothing: every verdict comes from the engine (`docs/VOICE.md`).

## Setup (Windows, Python 3.11)

```powershell
python -m venv $env:USERPROFILE\voice-venv
& $env:USERPROFILE\voice-venv\Scripts\python.exe -m pip install faster-whisper soundcard numpy piper-tts flask
```

Models live **outside the repository**, in `%USERPROFILE%\voice-models\` (override with `VOICE_MODELS_DIR`):

| What | From | Stored in |
|---|---|---|
| Whisper small, CTranslate2 (484 MB) | Hugging Face [Systran/faster-whisper-small](https://huggingface.co/Systran/faster-whisper-small) | `voice-models\faster-whisper-small\` |
| German voice `de_DE-thorsten-medium` (63 MB) | Hugging Face [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices) `de/de_DE/thorsten/medium/` | `voice-models\voices\` (`.onnx`, `.onnx.json`, `MODEL_CARD`) |
| French voice `fr_FR-siwis-medium` (63 MB) | same repo, `fr/fr_FR/siwis/medium/` | `voice-models\voices\` |

```powershell
$py = "$env:USERPROFILE\voice-venv\Scripts\python.exe"
& $py -c "from huggingface_hub import snapshot_download as d; d('Systran/faster-whisper-small', local_dir=r'$env:USERPROFILE\voice-models\faster-whisper-small')"
# voices: download <name>.onnx, <name>.onnx.json and MODEL_CARD from
#   https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/thorsten/medium/
#   https://huggingface.co/rhasspy/piper-voices/resolve/main/fr/fr_FR/siwis/medium/
#   https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ljspeech/medium/
```

At run time Whisper loads with `HF_HUB_OFFLINE=1` (no Hub calls).

**Piper engine:** the last binary release of the archived `rhasspy/piper` repo (2023.11.14-2) cannot load the
current voice files (their MODEL_CARD says "Requires Piper 1.5 or higher"; the binary fails with a phoneme error), so
the loop uses `piper-tts` 1.9 from PyPI (the maintained engine, OHF-Voice/piper1-gpl). It runs as its own process,
`python -m piper.http_server` bound to `127.0.0.1:5055`; our code never imports it. Its `/download` route is never
called.

## Run

Start the engine first (`http://127.0.0.1:8000`, see `backend/`), **without** `DECISION_LOG` for phone tests: `/api/ask`
would write the question text to that log. Then, from the repository root:

```powershell
$py = "$env:USERPROFILE\voice-venv\Scripts\python.exe"
& $py -m voice.phone_loop --lang de --canton ZH --text                       # typed caller, printed replies
& $py -m voice.phone_loop --lang de --canton ZH                              # Phone Link: loopback in, default speaker out
& $py -m voice.phone_loop --lang de --canton ZH --output "CABLE Input"       # return path through VB-CABLE
& $py -m voice.phone_loop --lang fr --canton VD --input mic                  # a person at the laptop mic
```

`--input` is `loopback` (what the default speaker plays: the caller on a Phone Link call), `mic`, or part of a device
name; `--output` is part of a speaker name. The console prints the transcript, the Whisper time, the fields, every
request body and the verdicts with rule ids, and `[latency] end of speech -> first sound`.

**Operator console**, after every caller turn: `Enter` confirms; `field=value ...` corrects (for example
`immunodeficiency=moderate`, `age_years=55`, `vaccines=herpes_zoster`, `null` = unknown); `q` hangs up. Notes marked
`!` say what to check: several ages heard, no clear answer, name or number removed, immunosuppressive therapy heard
while `immunodeficiency=none`. Silence after the read-back ends the call.

## Test

```powershell
python -m unittest discover -s voice/tests -t . -v
```

Standard library only. The live scenes run when the engine answers on `127.0.0.1:8000` (`ENGINE_URL` to change).

## Privacy

- Only `127.0.0.1` is contacted: the engine (8000) and Piper (5055); `--engine` refuses any other host; `NO_PROXY`
  keeps local calls off any proxy.
- Caller audio and transcripts stay in memory; nothing is written to disk.
- Before any text leaves the loop process, phrases after "mein Name ist / je m'appelle / my name is", after an
  insurance or AHV number cue, and long digit runs are removed; the caller hears that we do not need them.
- `/api/decide` gets only structured fields such as canton, age in years, vaccine ids and condition codes.

## Known limits

- **Language is fixed per call** (`--lang`). A caller who switches language mid-call comes out garbled, because
  Whisper is told the language (cem's telephone measurement, #58). The Operator restarts the loop in the other language.
- Standard German only; Swiss German is not supported (`docs/VOICE_LOCAL.md` section 2).
- No English Piper voice was licence-checked yet: `--lang en` works with `--text` only. Italian is not in the contract.
- Only a medication name ("Methotrexat") gives `conditions=[immunosuppressive_therapy]` from the reader, not a
  severity; the engine flips the verdict, and the Operator sets `immunodeficiency` when asked to.

## Licences

| Component | Licence | How used |
|---|---|---|
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | MIT | pip, imported |
| Whisper small weights ([openai/whisper](https://github.com/openai/whisper), [Systran conversion](https://huggingface.co/Systran/faster-whisper-small)) | MIT | downloaded, outside the repo |
| [soundcard](https://github.com/bastibe/SoundCard) | BSD-3-Clause | pip, imported |
| [numpy](https://numpy.org) | BSD-3-Clause | pip, imported |
| [Piper / piper-tts](https://github.com/OHF-Voice/piper1-gpl) | GPL-3.0-or-later | separate process over 127.0.0.1, never imported or copied |
| Voice `de_DE-thorsten-medium` | CC0 (Thorsten-Voice dataset; rdh base, CC0) | downloaded, outside the repo |
| Voice `fr_FR-siwis-medium` | CC BY 4.0: SIWIS French Speech Synthesis Database (University of Edinburgh datashare); base model trained on Hi-Fi TTS (CC BY 4.0) | downloaded, outside the repo; credit given here |
| Voice `en_US-ljspeech-medium` | trained on the LJ Speech dataset, public domain (MODEL_CARD). Other English voices were not used: `en_GB-alan` is not licensed for commercial use, `en_US-lessac` has a separate Blizzard licence | downloaded, outside the repo |
