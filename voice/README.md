# voice/: phone pre-check loop (Phone Link test, issue #43)

A caller on a phone call, the pharmacy laptop answering. Each turn:

```
caller speaks -> WASAPI loopback (or mic) -> energy VAD (0.8 s of quiet ends the turn, see "Turn-taking")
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
| `dialogue.py` | the turn logic, standard library only (testable without audio); `--brain rules` |
| `brain.py` | the LLM brain (`--brain llm`, default): a local model holds the conversation, the engine decides |
| `llm.py` | stdlib client for Ollama's `/api/chat` on 127.0.0.1 |
| `audio.py` | capture + VAD, Whisper, Piper process, playback |
| `phone_loop.py` | the CLI and the Operator console |
| `events.py` | the event hook for the live monitor: wraps the io, reader, engine and LLM clients; off = no-op |
| `monitor.py`, `monitor/index.html` | the live call monitor: a stdlib server on 127.0.0.1 and one page |
| `tests/test_dialogue.py` | unit tests with a fake reader and a fake engine |
| `tests/test_scenes_live.py` | scenes A to E of `docs/PHONE_TEST_SCRIPT.md` against the running engine (skipped if it is down) |
| `tests/test_brain.py` | the LLM brain with a fake model: greeting first, fact validation, guard, Operator on disagreement |
| `tests/test_monitor.py` | the event hook around a fake call, the SSE server on a random port, loopback-only bind |
| `tests/test_turns.py` | turn-taking with fakes and a fake clock: greeting delay, the three-language question, end of turn, no answer |
| `tests/test_brain_live.py` | scenes A, B+C in English and German with the real model and engine (skipped unless both answer) |

The voice loop decides nothing: every verdict comes from the engine (`docs/VOICE.md`).

## LLM brain (`--brain llm`, default): a real conversation, the engine still decides

A local model (Qwen3-VL 2B instruct through Ollama, nothing leaves the laptop) talks with the caller; the rules
engine keeps every decision (case requirement: "rules coded, not guessed by a model").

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
| Whisper large-v3-turbo, CTranslate2 (1.62 GB), used on the GPU | Hugging Face [dropbox-dash/faster-whisper-large-v3-turbo](https://huggingface.co/dropbox-dash/faster-whisper-large-v3-turbo) (MIT) | `voice-models\faster-whisper-large-v3-turbo\` |
| Whisper small, CTranslate2 (484 MB), CPU and fallback | Hugging Face [Systran/faster-whisper-small](https://huggingface.co/Systran/faster-whisper-small) | `voice-models\faster-whisper-small\` |
| German voice `de_DE-thorsten-medium` (63 MB) | Hugging Face [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices) `de/de_DE/thorsten/medium/` | `voice-models\voices\` (`.onnx`, `.onnx.json`, `MODEL_CARD`) |
| French voice `fr_FR-siwis-medium` (63 MB) | same repo, `fr/fr_FR/siwis/medium/` | `voice-models\voices\` |

```powershell
$py = "$env:USERPROFILE\voice-venv\Scripts\python.exe"
& $py -c "from huggingface_hub import snapshot_download as d; d('Systran/faster-whisper-small', local_dir=r'$env:USERPROFILE\voice-models\faster-whisper-small')"
& $py -c "from huggingface_hub import snapshot_download as d; d('dropbox-dash/faster-whisper-large-v3-turbo', local_dir=r'$env:USERPROFILE\voice-models\faster-whisper-large-v3-turbo')"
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

### A second demo laptop, from scratch (checklist)

1. Python 3.11, the venv and the packages above, plus the CUDA libraries (`nvidia-cublas-cu12`,
   `nvidia-cudnn-cu12`, see "Whisper on the GPU" below) if the laptop has an NVIDIA GPU.
2. The models above into `%USERPROFILE%\voice-models\`: turbo, small, and the three Piper voices.
3. [VB-CABLE](https://vb-audio.com/Cable/) (VB-Audio, donationware; installs a driver, needs a reboot). Windows sound
   settings: default **recording** device = `CABLE Output`, so the call app hears the agent. Leave the default
   speaker as it is: the agent hears the caller from its loopback. Mute the laptop's own microphone, so the room does
   not reach the call.
4. Ollama with no cloud: `OLLAMA_NO_CLOUD=1` set before `ollama serve`, then `ollama pull qwen3-vl:2b-instruct`.
5. The engine (`backend/`: `python -m navigator.server --port 8000`) and the app (`frontend/`: `npm ci`,
   `npm run dev`, http://127.0.0.1:5173).
6. Phone Link (or another call app) with the phone paired.
7. The agent, from the repository root:

```powershell
$env:PYTHONIOENCODING = "utf-8"
& $py -u -m voice.phone_loop --lang en --canton ZH --standby --ask-language --callback --output "CABLE Input" --llm-timeout 60
```

It prints `Whisper turbo on the GPU (int8_float16)`, then `standby: open http://127.0.0.1:8765 ...` when it is ready
(about a minute). In the app the voice page shows standby; press **answer** once when the call is on the laptop.
`--stt-model small` if turbo is not downloaded or the GPU is short of memory.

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

## Live monitor (`--monitor`)

Watch a call as it happens, in a browser on the same laptop:

```powershell
& $py -m voice.phone_loop --lang en --canton ZH --text --monitor     # typed caller
& $py -m voice.phone_loop --lang de --canton ZH --monitor            # Phone Link or WhatsApp desktop call
```

The loop prints `live monitor: http://127.0.0.1:8765`; open it (before or during the call; `--monitor-port` to
change). Left: the conversation, the agent's greeting first. Right: the facts sent to the engine and who said each one
(reader, LLM, the caller's answer to the engine's question, the Operator), the engine's open question, and one card
per vaccine with recommended / pharmacy / coverage today and from 2027 and their rule ids; a verdict that changed
(the methotrexate flip) is marked with the old value struck through. Bottom: the timings of each turn. In `--text`
mode "end of speech to first sound" is the time from the typed line to the printed reply, Operator wait included.

How it works: `phone_loop.py` wraps what it gives the Call (io, reader, engine client, LLM client, log callback) with
`events.Tap`; the call logic is not touched. Without `--monitor` the Tap returns every object unchanged. Events
(`call_started`, `assistant_said`, `caller_heard`, `facts`, `operator`, `guard`, `engine_question`, `verdicts`,
`latency`, `call_ended`; shapes in `events.py`) go to the page as Server-Sent Events on `/events`. The page is plain
HTML, CSS and JS with no build step. The app's **Voice agent** view (`frontend/src/features/voice-agent/`) shows the
same stream inside the main frontend; both read the state from this server, so any number of tabs show the same call.

**Standby (`--standby`):** the loop loads Whisper and Piper once and waits; the page is the control desk.

```powershell
& $py -m voice.phone_loop --lang en --canton ZH --standby            # implies --monitor
```

- The page shows "Waiting for a call" and the button **Let the AI agent answer**. While there is sound on the call
  input (the ring tone on the laptop speaker) it shows "Incoming call". That is a hint from the sound level only: the
  loop cannot see the phone or WhatsApp, and any sound on the speaker looks the same.
- A person accepts the call in the phone app (WhatsApp Desktop, Phone Link), then presses the button. The agent's
  first sentence plays `--greet-delay` seconds (default 1.0) after the button or the auto-answer.
- When the Operator must check the fields, the page shows the notes and a line to type corrections in
  (`immunodeficiency=moderate`; empty = confirm). **Hang up** ends the call at the next turn; the phone call itself
  is ended in the phone app. After a call the page goes back to standby for the next one. Ctrl+C on the console quits.
- The buttons are POST requests that the server accepts only from a page on this laptop: its own page, or the app's
  **Voice agent** view (`frontend/`, through its same-origin `/voice-desk` proxy). `Host` must name this server on
  127.0.0.1 or localhost, `Origin` must be this server's own page or the app on `http://127.0.0.1`,
  `http://localhost` or `http://[::1]` at the app's ports (5173 and 4173, the Vite dev server and preview;
  `--app-port N`, repeatable, to change them), and the body must be sent as `application/json`, so a browser asks
  first (CORS preflight). No `Origin`, `null`, another site or another page on localhost (another port) is refused.

**Language question (`--ask-language`):** one sentence in three parts, each in its own voice: "Hello. For English,
say English." in English, "Für Deutsch, sagen Sie Deutsch." in German, "Pour le français, dites français." in French,
`--language-gap` seconds apart (default 0.4). The agent goes on in the language the caller names (asked up to twice,
then `--lang`). Nothing is recorded while the agent speaks, neither during this sentence nor during the question that
follows: the caller is heard only after the agent has finished. Nobody speaks
for `--no-answer` seconds after the French sentence: the closing sentence in the three languages, and the call ends;
in callback mode the inbox gets an entry with nothing but the time and `"no_answer": true`. All three voices load at
start, about a minute. The language Whisper thinks it heard is not used: on a noisy clip it writes sentences nobody
said.

**Auto-answer (standby with audio, default on, `--no-auto-answer`):** the agent starts when a call app starts to use
this laptop's microphone and hangs up when it stops. Seen in Windows' own microphone list (names only). WhatsApp
Desktop is on that list; Phone Link did not appear on it during a call on 5 Dec 2026, so with Phone Link a person
presses the button.

**Callback mode (default with the llm brain):** the agent collects and the pharmacist answers. `--no-callback` (or `--brain rules`) reads the engine's verdict to the caller: for tests only, never on a phone line (decision on issue #43).

```powershell
& $py -m voice.phone_loop --lang en --canton ZH --standby --ask-language --callback --output "CABLE Input"
```

- The agent asks the engine's questions as before but reads no verdict. When the engine has no further question the
  phone can ask, the caller hears "I have noted your answers and passed them to the pharmacy. Your pharmacist will
  call you back." (`collect.py`).
- Every call with at least a vaccine or an age becomes an entry in the **call inbox** of the monitor server, also a
  call that broke off. So does every call closed because nobody answered (the closing sentence promises a callback):
  then with `"no_answer": true` and nothing else but the time and `language` (the `--lang` default if the language
  question got no answer). `GET http://127.0.0.1:8765/calls`:

```json
{"calls": [{"id": "9f2c41aa", "received_at": "2026-12-05T15:40:12", "language": "en",
            "vaccines": ["herpes_zoster"],
            "patient": {"canton": "ZH", "age_years": 55, "pregnant": null, "immunodeficiency": "none",
                        "immunodeficiency_present": null, "conditions": null, "vaccination_record_available": null},
            "complete": true, "open_question": null, "headline": "Shingles (herpes zoster): not recommended",
            "engine": [{"vaccine": "herpes_zoster", "label": "Shingles (herpes zoster)", "status": "not_recommended",
                        "recommended": {"value": "not_recommended", "rule_id": "hz.rec.age65"},
                        "pharmacy": {"value": "allowed", "rule_id": "canton.ZH.herpes_zoster"},
                        "coverage_today": {"value": "not_covered", "rule_id": "okp.no_indication"},
                        "coverage_2027": {"value": "not_covered", "rule_id": "okp.no_indication"}}]}]}
```

  `complete: false` means the pharmacist asks the rest on the callback: `open_question` is the engine's question that
  was still open (`field`, `text`, `options`), or null if the call ended before the engine was asked.
  `POST /calls/done` with `{"id": "..."}` removes an entry once the pharmacist called back.
- The entry holds what `/api/decide` gets and nothing else: no name, no phone number, no transcript. The pharmacist
  finds the number in the pharmacy phone's own call list, by `received_at`.
- The inbox lives in memory as long as the loop runs. With `--standby` the loop runs call after call. Without it
  (one call), the loop does not quit after the call while an entry waits: it keeps the inbox up until the pharmacist
  has marked every entry called back, then exits. Ctrl+C quits at once and forgets the inbox.
- The inbox is in memory (at most 50 entries) and is gone when the loop stops. Pages on `localhost` / `127.0.0.1`
  (the pharmacist's screen in the app) may read it and tick entries off; other sites get no answer the browser lets
  them read. The call buttons (answer, hang up, confirm) follow the same rule.
- The fixed greeting says that no audio is recorded. With `--callback` the answers themselves are kept in memory for
  the pharmacist until the callback, as described above.

Speed: fixed sentences (language question, greeting, callback sentence, no-answer closing, goodbye) are synthesized
before the first call, so the caller does not wait for them; other sentences are synthesized once per call and reused
(an engine question asked again). Whisper small on this laptop's CPU takes about 4.3 s per turn however
short the answer is (measured 5 Dec 2026, RTX 2050 laptop, 20 threads); that was most of the wait.

**Whisper on the GPU (`--stt-device auto`, the default):** with an NVIDIA GPU and the CUDA libraries in the venv,
Whisper runs there; otherwise on the CPU as before (`--stt-device cpu` forces that).

```powershell
& $py -m pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12>=9,<10"     # about 1 GB, NVIDIA's licence, not in the repo
```

Measured on the same laptop (RTX 2050, float16, a synthesized test sentence, 5 Dec 2026): 0.25 s for a short answer
and 0.6-0.9 s for an 8 s sentence, against 4.3-4.4 s on the CPU.

**Which Whisper (`--stt-model`, default `turbo`):** on the GPU the loop loads large-v3-turbo (int8_float16), and
falls back to small when the turbo folder is missing or it does not load; on the CPU it is always small. Small mis-heard
one-word language answers on a real call (5 Dec 2026: "Deutsch" guessed as Polish, another answer written in
Japanese). Measured on the RTX 2050 laptop (4 GB) with qwen3-vl:2b loaded in Ollama and Piper voices as the caller
(5 Dec 2026, a local bench script, not in the repo): GPU memory 2.66 GB before, 3.64 GB with turbo loaded; six
language answers ("English.", "English, please.", "Deutsch.", "Deutsch, bitte.", "Français.", "En français, s'il
vous plaît.") all chosen right, 1.0-1.5 s each; one long answer per language written correctly in 0.65 s. A GPU with
less than about 1 GB free next to Ollama should use `--stt-model small`.

**Hearing the language:** Whisper's own language guess is limited to English, German and French: the answer is
written in the likeliest of the three, then in the others, until one names a language (spellings such as "Fransé",
"Franz...", "Deutch", "Ingilizce" count). When none does, the language the caller speaks decides: a French word such
as "bonsoir" or "oui" means French (no thanks words: Whisper writes "Thank you." on a clip without speech). Measured
5 Dec 2026 with turbo on Piper voices cut to telephone band (8 kHz) with line noise, other voices saying the words as
an accent (a local bench script, not in the repo): 19 of 19 answers chosen right, median 1.2 s, at most 2.5 s; line
noise, a 50 Hz hum and a cough chose no language. A live call before this change wrote "français" as "Bonsoir."

**No synthesis during the call:** every fixed sentence is synthesized before the first call; sentences said together
(the greeting and the one question) are joined from their prepared audio, 0.25 s apart. Before (5 Dec 2026) the joined
text was synthesized during the call, and the caller waited after answering the language question.

### Turn-taking (issue #95)

| Flag | Default | What |
|---|---|---|
| `--greet-delay` | 1.0 | seconds from the answer (button or auto-answer) to the first sentence |
| `--language-gap` | 0.4 | seconds between the English, German and French language question |
| `--silence-end` | 0.8 | seconds of quiet that end the caller's turn |
| `--max-turn` | 12 | longest caller turn in seconds |
| `--no-answer` | 10 with audio, off with `--text` | seconds without an answer: one closing sentence ("I am ending the call now. Your pharmacist will call you back.", in the call language) and the call ends; the inbox entry is still written. `0` = off ("repeat" after 20 s, as before) |

- **End of a turn** (`audio.record_turn`): the noise floor is the 20th percentile of the last 3 s of blocks heard while
  nobody spoke, kept from turn to turn within a call (a new call starts with a new floor), so there is no quiet
  calibration at the start of a turn and a caller who talks at once is heard. Speech starts above max(0.006, 3 x
  floor). The turn ends after `--silence-end` s in which every block is below max(that, 0.15 x the caller's speech
  level in this turn); the fading end of a word is louder than that, so a 0.5-0.6 s breath pause does not end the
  turn. It also ends after 1.5 s of steady sound below 0.6 x the speech level (line noise that rose during the turn);
  1.5 s, so that a held "aehm" does not end it. Sound that stays steady in level and in spectrum for 1.5 s from its
  start is line noise or hum: the floor moves up to it (the console says so) and the agent keeps waiting. A voice held
  at one level by the line's AGC is steady in level but not in spectrum, so it is still heard.
- The console prints `[t=... HH:MM:SS.mmm] call answered`, `[t=... HH:MM:SS.mmm] first sound, N s after the answer`
  (monotonic seconds and wall-clock time), and as before the Whisper time per turn and `[latency] end of speech ->
  first sound`.
- **Where the time before the greeting goes:** `--greet-delay` counts from the moment the loop learns about the answer:
  the page button, or the next 0.2 s poll after Windows lists the call app as using the microphone. Neither is the
  moment the call was accepted. To find out, record the phone's screen during a call and compare the moment of
  acceptance with the wall-clock times of the `microphone in use by`, `call answered` and `first sound` lines. Not
  measured yet.
- **Reply time (request 3 of issue #95):** only the end-of-turn part was changed (`--silence-end`). The rest of the
  wait after the caller stops is Whisper (GPU), the engine's reader, the local LLM (about 2 s a turn in text-mode
  runs: `[latency: reader ... | llm ...]` on the console), the engine and Piper for an engine question that was not
  synthesized before, plus the Operator's confirm in callback mode. End of speech to first sound on a real call is not
  measured; the console's `[latency] end of speech -> first sound` line gives it per turn. The 2-3 s target is not
  shown to be met.
- On the CPU, Whisper is the largest part of the wait after each answer; the loop prints a WARNING when it falls back
  to the CPU.
- With `--text`, `--no-answer N` applies to typed lines (off by default so piped scripts are not cut off).

The behaviour above is checked with fakes (no device, a fake clock) in `tests/test_turns.py`. No timing measured on a
real call is quoted here: the numbers from the synthetic runs of 5 Dec 2026 are on issue #95, not from a script in
`eval/`.

Privacy of the monitor:
- The server binds to `127.0.0.1` only and refuses any other address or `Host` name. The page loads nothing from the
  web (its Content-Security-Policy allows only itself).
- Events live in memory: no file, no access log, no localStorage. The events of the current call are kept so a page
  opened mid-call can catch up; when the call ends, the server drops them and the page clears itself. The page also
  clears when the loop stops.
- The caller's text is emitted only after the loop's own redaction (names, ID numbers, long digit runs); fact values
  are emitted only if they are a number, a yes/no or a contract id. No audio.
- The Operator console still prints the transcript as before; the monitor adds no other copy.

## Test

```powershell
python -m unittest discover -s voice/tests -t . -v
```

Standard library only. The live scenes run when the engine answers on `127.0.0.1:8000` (`ENGINE_URL` to change);
the live LLM scenes also need Ollama with the model (`VOICE_LLM_MODEL` to change).

## Privacy

- Only `127.0.0.1` is contacted: the engine (8000), Piper (5055) and, with `--monitor`, the monitor page (8765); `--engine` refuses any other host; `NO_PROXY`
  keeps local calls off any proxy.
- Caller audio and transcripts stay in memory; nothing is written to disk.
- Before any text leaves the loop process, phrases after "mein Name ist / je m'appelle / my name is", after an
  insurance or AHV number cue, and long digit runs are removed; the caller hears that we do not need them.
- `/api/decide` receives structured fields such as canton, age in years, vaccine IDs, yes/no or enum answers,
  and lists of condition codes.
- The local model gets the redacted text only, runs in Ollama on 127.0.0.1, and the conversation history lives in
  memory for the call and is cleared at hang-up.

## Known limits

- **Picking up and hanging up the call app works with WhatsApp Web only** (Mac, the agent's own Chrome window with a
  local DevTools port, `wa_chrome.py`). With `--call-state` and `--answer-call` the agent picks up a ringing call by
  itself after `--answer-after` seconds (1.5 by default; the page's **Let the AI agent answer** button picks up at
  once), and with `--end-call` a hang-up on the page or the end of the agent's call ends the WhatsApp call too; when
  the caller hangs up, the agent stops within about a second. With Phone Link or another call app, the call itself is
  still picked up and ended by a person (or by the caller).
- In callback mode the first decision and every change of a fact that changes the answer still wait for the Operator
  (console or page) with no time limit; that pause is part of the caller's wait (open decision on issue #43).

- **Language is fixed per call** (`--lang`). A caller who switches language mid-call comes out garbled, because
  Whisper is told the language (cem's telephone measurement, #58). The Operator restarts the loop in the other language.
- Standard German only; Swiss German is not supported (`docs/VOICE_LOCAL.md` section 2).
- Italian is not in the contract.
- Only a medication name ("Methotrexat") gives `conditions=[immunosuppressive_therapy]` from the reader, not a
  severity; the engine flips the verdict, and the Operator sets `immunodeficiency` when asked to.

## Licences

| Component | Licence | How used |
|---|---|---|
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | MIT | pip, imported |
| Whisper small weights ([openai/whisper](https://github.com/openai/whisper), [Systran conversion](https://huggingface.co/Systran/faster-whisper-small)) | MIT | downloaded, outside the repo |
| Whisper large-v3-turbo weights ([openai/whisper](https://github.com/openai/whisper), [CTranslate2 conversion](https://huggingface.co/dropbox-dash/faster-whisper-large-v3-turbo)) | MIT | downloaded, outside the repo |
| [soundcard](https://github.com/bastibe/SoundCard) | BSD-3-Clause | pip, imported |
| [numpy](https://numpy.org) | BSD-3-Clause | pip, imported |
| [Piper / piper-tts](https://github.com/OHF-Voice/piper1-gpl) | GPL-3.0-or-later | separate process over 127.0.0.1, never imported or copied |
| Voice `de_DE-thorsten-medium` | CC0 (Thorsten-Voice dataset; rdh base, CC0) | downloaded, outside the repo |
| Voice `fr_FR-siwis-medium` | CC BY 4.0: SIWIS French Speech Synthesis Database (University of Edinburgh datashare); base model trained on Hi-Fi TTS (CC BY 4.0) | downloaded, outside the repo; credit given here |
| [nvidia-cublas-cu12, nvidia-cudnn-cu12](https://pypi.org/project/nvidia-cudnn-cu12/) (optional, GPU Whisper) | NVIDIA proprietary licences (see the PyPI pages) | pip, loaded by CTranslate2; not in the repo |
| [Ollama](https://github.com/ollama/ollama) | MIT | separate local server on 127.0.0.1:11434, HTTP only |
| [Qwen3-VL 2B / 4B instruct](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct) weights | Apache-2.0 | pulled by Ollama, outside the repo |
| Voice `en_US-ljspeech-medium` | trained on the LJ Speech dataset, public domain (MODEL_CARD). Other English voices were not used: `en_GB-alan` is not licensed for commercial use, `en_US-lessac` has a separate Blizzard licence | downloaded, outside the repo |
