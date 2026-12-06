# Eval: does the navigator give the right answer, with sources, in time? (issue #8)

`eval/score.py` sends every eval case to the engine (`POST /api/decide`, contract on branch `task/contract`),
compares the answer with the expected answer written in the case, and reports the numbers.

**Every accuracy, agreement and timing number in the pitch comes from this script** (AGENTS.md section 7,
`docs/PITCH.md` section 4). If a number was not measured here, it is not said on stage.

## Run it

Standard library only, Python 3.9+. On Windows use `python`; on Linux and in CI `python3`.

```sh
python eval/score.py --validate                       # check the case files only; no engine needed
python eval/score.py                                  # all ready cases against http://127.0.0.1:8000
python eval/score.py --languages de,fr                # every case in DE and FR, and compare the two answers
python eval/score.py --group trap --id trap-01-x      # filters (repeat or comma-separate)
python eval/score.py --inprocess --backend PATH       # import the engine from a backend folder, no server
python -m unittest discover -s eval/tests -v          # tests of the harness itself (synthetic data only)
```

Start the engine first (branch `task/2-engine`, from its `backend/` folder):

```sh
DATAPACK_DIR=/path/to/GSK_Data_pack python -m navigator.server --port 8000          # bash
$env:DATAPACK_DIR='C:\path\to\GSK_Data_pack'; python -m navigator.server --port 8000  # PowerShell
```

`--inprocess` calls the same routing function as the HTTP server (`navigator.server.handle`) and also needs
`DATAPACK_DIR`; it needs Python 3.10+ because of the backend's type annotations.

Use `127.0.0.1`, not `localhost`, in `--url`: on Windows `localhost` tries IPv6 first and the engine listens on
IPv4 only, which added about 2 s to every request on our laptop (one request: 2.075 s vs 0.018 s) and would
inflate the time-to-answer numbers.

Exit code 0 when the run completed: mismatches are results, not failures. Exit code 2 on harness errors: invalid
case files, engine unreachable, cantonal table not loaded (HTTP 503), bad `--backend` path. A case the engine rejects
(HTTP 422) or a timeout (`--timeout`, default 60 s) is recorded as a failed run and its checks count as wrong.

Each run writes `eval/results/<UTC yyyymmdd-hhmmss>-<git short sha>.json` (`-dirty` if the working tree had
uncommitted changes) and prints a Markdown summary you can paste into an issue. `--no-write` skips the file.

## The data pack stays outside the repo

The case data pack is internal and this repository goes public. Never copy files or text from it into `eval/`.
The engine reads it from `DATAPACK_DIR` on your machine. Cases point to sources (document id, edition, page,
section); they never quote them. The results file holds codes, rule ids, citation locations (doc id, page,
section) and timings, never citation quotes or other source text.

## Case format

One case per file, `eval/cases/<group>/<id>.json` (a file may also hold a JSON array of cases). The full schema
is `eval/case.schema.json`; `--validate` enforces it.

```json
{
  "id": "persona-01-flu-zh",
  "group": "persona",
  "title": "short description",
  "origin": "docs/VOICE.md persona 1",
  "request": {"today": "2026-12-05", "language": "de", "vaccines": ["influenza"],
              "patient": {"canton": "ZH", "age_years": 70, "history": []}},
  "expected": {"influenza": {"status": null, "recommended": "recommended", "pharmacy": null,
                             "coverage_today": null, "coverage_2027": null}},
  "expected_question_field": null,
  "must_ask": false,
  "sources": [{"doc_id": "D01", "edition": "...", "page": 0, "section": "...", "supports": "recommended"}],
  "status": "ready",
  "needs": "",
  "pair": "language-01-fr",
  "notes": ""
}
```

| Key | Meaning |
|---|---|
| `group` | `persona` (phone personas, `docs/VOICE.md`), `counter` (pharmacist questions), `trap` (a guess would be wrong), `language` (DE/FR pairs) |
| `origin` | where the case comes from: `docs/VOICE.md persona N`, `backend/tests/test_x.py::name (task/2-engine)` or `synthetic` |
| `request` | a `DecideRequest` exactly as in the contract; the engine accepts `today` = `2026-12-05` only |
| `expected` | per vaccine, the expected code of `status`, `recommended`, `pharmacy`, `coverage_today`, `coverage_2027`; `null` = not checked. Values must be contract codes |
| `expected_question_field` | omitted = not checked; a field name = the engine must ask exactly that; `null` = it must ask nothing |
| `must_ask` | `true` = the engine must ask (a question is present) or hold back (`needs_info` / `doctor_needed`) for every vaccine in `expected` (all vaccines if `expected` is empty) |
| `sources` | the passages behind the expected values (`doc_id` required; `edition`, `page`, `section`, `supports`) |
| `status` | `ready` = scored; `needs_source` = validated but skipped until a source backs the expected answers |
| `needs` | required for `needs_source`: what is missing (for example "T01 row for VS, herpes zoster") |
| `pair` | id of the same case in another language; the pair is compared for DE/FR agreement |

**Expected answers are never guessed.** A `ready` case that checks anything must list at least one source. If you
cannot point to the passage that backs an expected value, set the value to `null` or the case to `needs_source`
and say in `needs` what is missing. The validator rejects a `ready` case with expectations and no source.

## What the metrics mean

| Metric | Definition |
|---|---|
| Verdict fields correct | over all checked fields (non-null expected values) of all runs: share where the engine returned exactly the expected code. Also per field, per language and per group |
| Runs with every check correct | share of runs in which all checks of that run (fields, question, must_ask) were right |
| Decisive question correct | over cases with `expected_question_field`: the question field (or no question) matches |
| Asks instead of guessing | over `must_ask` cases: the engine asked, or held back with `needs_info` / `doctor_needed` (`info_missing` / `doctor_needed` status) for every targeted vaccine |
| Verdicts with a citation | over every verdict in successful answers (recommended, pharmacy, coverage today and from 1 Jan 2027, coadministration): share with at least one citation |
| DE/FR agreement | runs of the same case in different languages (`--languages`), and explicit `pair`s: identical when every status, `next_due`, verdict value, `rule_id`, citation location (doc id, page, section), the question field, its option values and its `changes` match. Texts may differ |
| Time to answer | wall-clock seconds per request (HTTP round trip, or the engine call in-process): p50, p95 (nearest-rank) and max, how many exceeded the 30 s target, how many timed out |
| Cases | total, ready, needs_source (skipped), per group |

A failed run (HTTP error, timeout) counts its checks as wrong and is listed under errors.

## Not measured here yet

`docs/PITCH.md` also lists booklet-reader numbers (seconds from photo to status list; entries read correctly,
flagged unclear or misread), citation quotes found verbatim in their source, and a hand-answered baseline. They need
the booklet endpoint and the data pack; until a script in `eval/` measures them, the pitch does not use them.

## What the score means today (read before quoting a number)

Most `ready` cases in `counter/` and `trap/` were converted from the engine's own tests on `task/2-engine`
(each case's `origin` names the test). Those tests were written from the source documents, but if the backend tests
pass, these cases pass too. So today the score mainly shows that the engine **still** gives the answers its tests
fixed (a regression check), not independent accuracy. The independent part is the `persona/` cases and every value
listed in `cases/NEEDS_SOURCE.md`, which must be filled from the data pack by someone reading the documents, not
from the engine. On stage, say which of the two a number is.

Result files in `eval/results/` are not committed (`eval/.gitignore`): they can carry cantonal-table metadata from
the data pack, and this repository becomes public.
The one exception is a dated baseline made with `eval/public_results.py`, which copies only an allow-list (metrics,
case ids, expected vs got codes, commits, command lines) and drops every citation and message text. The first one
is `eval/results/2026-12-05-baseline.json`, explained in `eval/results/2026-12-05-baseline.md` (#38).

## Voice (#14)

`eval/voice_score.py` runs the 8 phone personas of `docs/VOICE.md` through the local voice mode, in German and
French, with Swiss German as its own group. It reports field accuracy, agreement with the typed verdicts and the
seconds to answer, each with N and units. Every voice number in the pitch comes from this script.

```sh
python eval/voice_score.py --validate                     # utterances still match eval/cases/persona; no backend
python eval/voice_score.py --transcripts-only             # text -> fields only (POST /api/ask); no audio
python eval/voice_score.py --decide --wifi-off            # clips -> transcribe -> fields -> verdicts
python eval/voice_score.py --clips D:/voice-clips --group de,fr --persona p03,p05
python eval/voice_score.py --stt local --clips D:/tel-clips  # transcribe in-process with faster-whisper
python -m unittest discover -s eval/tests -t .            # harness tests (fake backend, generated silence)
```

`--url` (default `http://127.0.0.1:8000`) serves transcription and field extraction. `--decide [URL]` sends both
requests to `URL/api/decide`; without a URL it uses `--url`. The `--decide` run needs the engine started with
`DATAPACK_DIR` (see "Run it"); `--transcripts-only` needs only `/api/ask` of the engine on `task/2-engine`.

### What it calls

All backend calls go through one class, `VoiceAdapter`. When the transcription endpoint of #12 lands with another
shape, it is the only code to change.

| Step | Request | Answer used | Where the shape comes from |
|---|---|---|---|
| Transcribe | `POST /api/voice/transcribe`, multipart: `audio` (the clip, `audio/wav`) and `language` (`de`/`fr`; gsw is sent as `de`) | `{"transcript": "..."}` | `frontend/src/App.tsx` on `main` (#13). No backend serves it yet (#12): the script exits with code 2 and says so |
| Fields | `POST /api/ask` with `{"question": transcript, "language": lang}` | `read.patient`, `read.vaccines` | `backend/navigator/ask.py` on `task/2-engine` |
| Verdicts (`--decide`) | `POST /api/decide` with the voice-built request and with the typed persona request | verdicts | contract |

The voice-built request is: the pharmacy context (the canton, for personas 4 to 6), then the fields heard (heard
values win), `history: []`, the persona case's `today`, and the vaccines heard. The typed request is the persona
case's request, without the fields the caller must not use (persona 8), in the clip's language.

### Where clips live

- **Recordings of team voices never go into the repository.** A voice is personal data and this repository becomes
  public, so recordings stay out of `eval/`, out of git history and out of issues. Keep them in a folder outside
  the repo and point `VOICE_CLIPS_DIR` (or `--clips`) at it. The script refuses a folder inside the repository.
- Names: `<clip>_<group>[_<speaker>].wav`, for example `p03_fr.wav`, `p05_de_s1.wav`, `p01_gsw_s2.wav`.
  - `clip`: `p01` to `p08`, as in `eval/voice/utterances.json`.
  - `group`: `de`, `fr` or `gsw`.
  - `speaker`: a neutral label such as `s1` or `tts`, never a name, because it appears in the results and the
    summary.
  - Other files are listed as ignored.
- Read the line of `utterances.json` in one take and stop the recording when you stop speaking: the clip end is
  the end of speech.
- Synthetic clips: `eval/voice/make_synthetic_clips.ps1 -OutDir <folder outside the repo>`.
  - It uses the Windows System.Speech voices: offline, no network, no cloud text-to-speech.
  - It prints the installed voices and skips a language that has no voice.
  - Swiss German is never synthetic.
  - Clips get the speaker label `tts`, so their numbers appear separately under "by speaker".
  - A synthetic voice is not a caller: on stage, say which kind of clips a number comes from.
- `eval/voice/utterances.json` holds what each caller says (fictional people, names and numbers):
  - `expected_fields` come from the typed persona case's `request`; `--validate` and the tests check they still
    match.
  - `context` holds the facts the voice agent takes from the pharmacy rather than from speech (`docs/VOICE.md`);
    they are not scored.
  - `forbidden_fields` and `forbidden_values` (persona 8) must never reach the fields or the request.
  - The `gsw` lines are placeholders until a Swiss-German speaker writes them. `--transcripts-only` skips them.
    Recorded `gsw` clips are scored anyway, because the expected fields belong to the persona.

### What each number means

| Metric | Definition |
|---|---|
| Fields correct | for every expected field of every item: the value read equals the expected one. Lists (`vaccines`, `conditions`) compare as sets, and booleans never equal numbers. A field that was not heard counts as wrong. A failed item (HTTP error, timeout) counts all its fields wrong. Reported overall, per field, per group and per speaker. N = fields checked |
| Same verdicts as typed | with `--decide`: the voice-built and the typed request agree when every verdict value and `rule_id` matches for every vaccine: recommended, pharmacy, coverage today and from 1 Jan 2027, plus coadministration. Citations, texts, status and the question are not compared. A voice step that failed counts as a disagreement; a typed request that failed is "not compared". N = items compared |
| Word error rate | clips only: (substitutions + deletions + insertions) / words of the line in `utterances.json`, summed over the clips of a group. Both sides are lowercased; punctuation, apostrophes, hyphens and the dots inside numbers split words; accents and digits stay. N = words. Lines without text (gsw placeholders) have no word error rate |
| Seconds to transcript | clips: wall-clock time from sending the finished clip (the end of speech) until the transcript arrives. With `--stt local`: the in-process transcription only; the model load is reported once in the run facts |
| Seconds to fields | the time above plus the `/api/ask` round trip. With `--transcripts-only`: text to fields only, so not seconds from end of speech |
| Seconds to decision | the time to fields plus `/api/decide` on the voice-built request. Needs `--decide`, and counts only answers with HTTP 200. The pharmacist's confirmation is not included |
| p50 / p95 / max | nearest-rank percentiles in seconds, each with its N |
| Unasked personal data used | persona 8: runs where the name or insurance number reached the extracted fields or the request. N = runs checked |
| Groups | `de`, `fr` and `gsw` (Swiss German) are reported separately; `all` adds them together |
| Network | `--wifi-off` records that you ran with Wi-Fi off. The script does not test it: it makes no outbound connection |

Exit code 0 when the run completed: wrong fields are results, not failures. Exit code 2 on harness errors:
- an invalid utterances or case file;
- no clips folder, a missing folder, a folder inside the repo, or no matching clips;
- a backend that is unreachable or lacks the endpoint;
- the cantonal table not loaded (503).

Each run prints a Markdown summary and writes `eval/results/voice-<UTC yyyymmdd-hhmmss>-<sha>.json`, which is
gitignored. The file holds, per item: the transcript, the fields read, the voice-built request, the wrong fields and
the verdict paths that differ. Clip folders are not written to it. `--no-write` skips the file.

### Telephone quality and local Whisper (#43)

The phone demo feeds a real call (Phone Link over Bluetooth hands-free, or a G.711 line) into the local voice loop.
To see whether Whisper copes with narrowband audio before trying a real call:

```sh
# 1. synthetic 16 kHz clips; on a laptop without a de/fr System.Speech voice, use Piper voices instead of the .ps1.
#    Piper (GPL-3.0) runs as its own process from a separate environment (--piper-python); it is never imported.
#    Its output varies slightly from run to run, so a regenerated clip set is a new set: score it again.
python eval/voice/make_piper_clips.py --out C:/voice-clips/piper16 --piper-python C:/venvs/piper/Scripts/python.exe     --voice de=C:/voice-models/piper/de_DE-thorsten-medium.onnx --voice fr=C:/voice-models/piper/fr_FR-siwis-medium.onnx
# 2. telephone copies: 8 kHz mono 16-bit, 300-3400 Hz band-pass, G.711 mu-law encode/decode (--no-mulaw to skip)
python eval/voice/telephone_clips.py C:/voice-clips/piper16 C:/voice-clips/piper-tel8k
# 3. the same scorer on both folders, transcribing in-process with faster-whisper small int8 on CPU
python eval/voice_score.py --stt local --clips C:/voice-clips/piper16 --group de,fr
python eval/voice_score.py --stt local --clips C:/voice-clips/piper-tel8k --group de,fr
# 4. metrics-only comparison that may be committed (no audio, no transcripts)
python eval/voice_compare.py eval/results/voice-<16k>.json eval/results/voice-<tel>.json     --label "16 kHz" --label "8 kHz telephone" --also-without p07 --note "<which voices>" --out eval/results/<date>-voice-telephone
```

- `--stt local` loads faster-whisper (`--whisper-model small`, `--whisper-compute int8`, `--whisper-device cpu`,
  `--whisper-beam 5`, as `docs/VOICE_LOCAL.md` recommends) once, sets the language per clip (gsw as de) and records
  the model, settings, CPU name and load time in the run facts. Fields still come from `/api/ask`.
- faster-whisper (MIT) and piper-tts (GPL-3.0) are not eval dependencies: install them in a virtual environment outside
  the repository and run steps 1 and 3 with its Python. Models and voices stay outside the repository too
  (`HF_HUB_OFFLINE=1` once the Whisper model is cached). The voices: `de_DE-thorsten-medium` CC0,
  `fr_FR-siwis-medium` CC BY 4.0 (credit SIWIS and Hi-Fi TTS); their clips are never committed.
- Telephone clips get the speaker label `<speaker>-tel`; `voice_compare.py` lines them up with their source clip.
- What the telephone copy leaves out: noise, echo, packet loss, automatic gain control and Bluetooth codec artefacts.
  A real call is harder. A synthetic voice is cleaner than a caller: say so next to every number.
- First run: `eval/results/2026-12-05-voice-telephone.md`.

Not measured by this script: "no field is applied without the pharmacist's confirmation". That is a property of the
UI and needs a frontend test. The time the agent takes to ask its follow-up question is not measured either.

## Booklet crop box audit (#82)

`booklet_boxes.py` audits saved `/api/booklet/read` response JSON (`entries[].id` and `entries[].crop`,
normalized `{x,y,w,h}`). It uses only the standard library and makes no model or network calls.
Keep responses, truth and reports outside the repository; Codex's tests use generated synthetic data only.

```sh
python eval/booklet_boxes.py C:/private/reads --out C:/private/reports/boxes
python eval/booklet_boxes.py C:/private/reads --truth C:/private/truth.json --out C:/private/reports/boxes-truth
python -m unittest discover -s eval/tests -t .
```

Pass one or more files/folders. Folders include immediate `*.json` children only; repeated resolved files count
once and the supplied truth file is excluded. Keep the output prefix separate from the input folder.
`--out PREFIX` is required: it writes `PREFIX.json` and `PREFIX.md` and prints the Markdown table.
Only `--synthetic` (your assertion that **all** input is synthetic) permits output inside this worktree's
`eval/results/`; other paths inside this repository or its linked worktrees are refused. The script does not
verify that assertion. It refuses to overwrite an input. Exit 0 means completed; exit 2 means invalid input,
unsafe output or an I/O error. Reports and errors contain no paths, ids, coordinates or entry text.

The classifier mirrors the lens adapter/`geometry.ts`: missing/null/all-zero crop is `none`; otherwise reject
non-numeric/non-finite values, then non-positive sizes, then overshoot beyond 2%. Clamp smaller overshoots,
rejecting any box left with no area. The table reports `none`/`invalid`/`usable` and invalid reasons as counts
and shares of **all entries**. Overlap counts each usable box once if another box in that same response has
IoU **> 0.5**; its denominator is usable boxes. Usable geometry does not establish correct row localization;
EXIF orientation and actual visibility in the lens are not measured.

Optional truth is keyed by unique response **basename**, then entry id. A generated example:

```json
{"synthetic-response.json": {"e1": {"x": 0.1, "y": 0.2, "w": 0.3, "h": 0.1}}}
```

Truth boxes use the same validation/clamping rule; unusable truth, duplicate response basenames or ambiguous
response entry ids are errors. An unknown response basename is an error reporting only the number of unmatched
truth entries. A missing entry id in a known response scores IoU 0, as do `none`/`invalid` predictions.
The report gives N, median IoU, the share with IoU **>= 0.5**, and counts of IoU-zero predictions due to
missing/none/invalid. Unannotated entries are excluded from truth scoring. No localization accuracy is claimed
without truth; even with truth this is localization of supplied rows, not booklet transcription/extraction accuracy.
