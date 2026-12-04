# Eval: does the navigator give the right answer, with sources, in time? (issue #8)

`eval/score.py` sends every eval case to the engine (`POST /api/decide`, contract on branch `task/contract`),
compares the answer with the expected answer written in the case, and reports the numbers.

**Every accuracy, agreement and timing number in the pitch comes from this script** (AGENTS.md section 7,
`docs/PITCH.md` section 4). If a number was not measured here, it is not said on stage.

## Run it

Standard library only, Python 3.9+. On Windows use `python`; on Linux and in CI `python3`.

```sh
python eval/score.py --validate                       # check the case files only; no engine needed
python eval/score.py                                  # all ready cases against http://localhost:8000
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

Exit code 0 when the run completed: mismatches are results, not failures. Exit code 2 on harness errors: invalid
case files, engine unreachable, cantonal table not loaded (HTTP 503), bad `--backend` path. A case the engine rejects
(HTTP 422) or a timeout (`--timeout`, default 60 s) is recorded as a failed run and its checks count as wrong.

Each run writes `eval/results/<UTC yyyymmdd-hhmmss>-<git short sha>.json` (`-dirty` if the working tree had
uncommitted changes) and prints a Markdown summary you can paste into an issue. `--no-write` skips the file.

## The data pack stays outside the repo

The GSK data pack is internal and this repository goes public. Never copy files or text from it into `eval/`.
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
