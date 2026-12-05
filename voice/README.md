# voice/: phone pre-check loop (Phone Link test, issue #43)

A caller on a phone call, the pharmacy laptop answering. Each turn:

```
caller speaks -> WASAPI loopback (or mic) -> energy VAD (0.8 s silence ends the turn)
  -> faster-whisper small, int8, CPU, language fixed by --lang
  -> numbers ("5 und 50" -> 55) and redaction (names, ID numbers) in this process
  -> the engine's own reader, POST 127.0.0.1:8000/api/ask (via eval/voice_score.py VoiceAdapter)
     + answers to the engine's question ("Nein", "Ja, den hab ich") mapped to its options
  -> Operator confirms or corrects the fields on the console (the pharmacist-confirms step)
  -> POST 127.0.0.1:8000/api/decide (structured fields only, unknown = null, no name, no free text)
  -> engine question, spoken in second person, and loop; or a read-back of at most three sentences taken from the
     engine result, then "the pharmacist confirms, bring your booklet"
  -> Piper (separate process on 127.0.0.1) -> chosen output device; nothing is recorded while it speaks
```

| File | What |
|---|---|
| `dialogue.py` | the turn logic, standard library only (testable without audio); `--brain rules` |
| `brain.py` | the LLM brain (`--brain llm`, default): a local model holds the conversation, the engine decides |
| `llm.py` | stdlib client for Ollama's `/api/chat` on 127.0.0.1 |
| `audio.py` | capture + VAD, Whisper, Piper process, playback |
| `phone_loop.py` | the CLI and the Operator console |
| `tests/test_dialogue.py` | unit tests with a fake reader and a fake engine |
| `tests/test_scenes_live.py` | scenes A to E of `docs/PHONE_TEST_SCRIPT.md` against the running engine (skipped if it is down) |
| `tests/test_brain.py` | the LLM brain with a fake model: greeting first, fact validation, guard, Operator on disagreement |
| `tests/test_brain_live.py` | scenes A, B+C in English and German with the real model and engine (skipped unless both answer) |

The voice loop decides nothing: every verdict comes from the engine (`docs/VOICE.md`).

## LLM brain (`--brain llm`, default): a real conversation, the engine still decides

A local model (Qwen3-VL 2B instruct through Ollama, nothing leaves the laptop) talks with the caller; the rules
engine keeps every decision (GSK: "rules coded, not guessed by a model").

```
agent speaks first: fixed greeting + disclosure (automatic assistant, nothing recorded, the pharmacist decides,
  please do not say your name), then "which vaccination?"
each caller turn, after numbers() + redaction:
  engine reader  POST /api/ask ------------------  local model    POST 127.0.0.1:11434/api/chat ---+-> compare
     -> {"facts", "intent", "say", "end"}
  facts: contract fields and enum values only; age must be a number the caller said; vaccine, immune and
         pregnancy facts must be in the caller's words; anything else is dropped (logged)
  Operator console (pharmacist) stops: before the first /api/decide of the call; whenever a fact the engine uses
         changes; for any fact only the reader or only the LLM heard (both values shown); on a correction ("55, no
         wait, 65": the last number pre-filled). --auto-confirm only skips turns where nothing needs the pharmacist.
  -> POST /api/decide -> question (engine text, second person) or read-back (engine text, readback())
  what the model may say: only before the official answer, only when the caller made a statement (not a
         question): a short acknowledgement and asking for what is missing ("Gut, die Gürtelrose. Wie alt sind
         Sie?"). Never next to engine text, never after the official answer.
  guard on every model sentence (deny-list, over-blocking is fine): verdict, eligibility (possible, sinnvoll,
         suitable, fine, ...), cost, dose and schedule words, a sentence starting with yes/no, claims to check a
         record, medicines, brand names, names/titles and identity questions, opening hours/prices, numbers other
         than the caller's age, the wrong language, asking again for a known age or vaccine -> a fixed question
  caller questions: before the answer -> the fixed question the engine needs; after it -> "repeat" / "is it
         possible for me?" -> the engine read-back, cost -> the engine's coverage reasons (whole, speakable),
         anything else -> "I cannot answer this from the official sources" (fixed)
  goodbye / "okay, thanks" / "no" after the answer -> the call ends, whatever the model's intent
  the model has --llm-timeout (default 6 s) per turn; after that the turn goes on with the reader's facts
```

Model choice (RTX 2050, 4 GB, measured 5 Dec 2026 in `--text` mode): `qwen3-vl:2b-instruct` answers a turn in
about 0.8-2.8 s (median about 1.5 s) once loaded; `qwen3-vl:4b-instruct` took about 8 s per turn and still invented
facts, so 2B is the default. Change with `--llm-model` or `VOICE_LLM_MODEL`. The 2B model invents facts and verdicts
often; this is why its facts are cross-checked and its sentences guarded, and why the console stops on disagreement.

```powershell
& $py -m voice.phone_loop --lang de --canton ZH --text                       # LLM brain, typed caller
& $py -m voice.phone_loop --lang de --canton ZH --text --no-auto-confirm     # Operator confirms every turn
& $py -m voice.phone_loop --lang de --canton ZH --text --brain rules         # fixed questions only
```

Needs Ollama on `127.0.0.1:11434` with the model pulled (`ollama pull qwen3-vl:2b-instruct`); the loop checks it and
loads the model before the call. `--llm-url` refuses non-local hosts, and Ollama cloud models (a `-cloud` tag, or
a `remote_host` in `/api/tags`) are refused: Ollama would forward the call to ollama.com. Each turn logs
`[latency: reader .. ms | llm .. ms | engine .. ms]` (Whisper and TTS times as before) and every guard replacement.
Hang up from the console with `q` when it stops, or Ctrl+C.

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

Standard library only. The live scenes run when the engine answers on `127.0.0.1:8000` (`ENGINE_URL` to change);
the live LLM scenes also need Ollama with the model (`VOICE_LLM_MODEL` to change).

## Privacy

- Only `127.0.0.1` is contacted: the engine (8000) and Piper (5055); `--engine` refuses any other host; `NO_PROXY`
  keeps local calls off any proxy.
- Caller audio and transcripts stay in memory; nothing is written to disk.
- Before any text leaves the loop process, phrases after "mein Name ist / je m'appelle / my name is", after an
  insurance or AHV number cue, and long digit runs are removed; the caller hears that we do not need them.
- `/api/decide` gets only canton, age in years, vaccine ids and yes/no or enum answers.
- The local model gets the redacted text only, runs in Ollama on 127.0.0.1, and the conversation history lives in
  memory for the call and is cleared at hang-up.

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
| [Ollama](https://github.com/ollama/ollama) | MIT | separate local server on 127.0.0.1:11434, HTTP only |
| [Qwen3-VL 2B / 4B instruct](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct) weights | Apache-2.0 | pulled by Ollama, outside the repo |
| Voice `en_US-ljspeech-medium` | trained on the LJ Speech dataset, public domain (MODEL_CARD). Other English voices were not used: `en_GB-alan` is not licensed for commercial use, `en_US-lessac` has a separate Blizzard licence | downloaded, outside the repo |
