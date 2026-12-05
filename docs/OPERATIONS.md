# Operations and maintenance

This runbook describes how to keep Trusted Vaccine Navigator safe and current in a pharmacy from 2027 onward. It is
an operational plan for the prototype, not a claim that the current hackathon server is production-ready.

## Safety boundary

The engine is a coded decision system. It does not diagnose a patient or replace the pharmacist. A response keeps
recommendation, pharmacy permission and OKP coverage as separate verdicts, each with a rule ID and citations. When an
unknown fact or an unconfirmed booklet entry could change a verdict, the engine returns `needs_info` and asks for that
fact instead of guessing.

The pharmacist must review the status, calculation and citations before acting. A doctor-needed result remains a referral
to the appropriate medical professional, not an automatic booking or vaccination order.

## Source and rule ledger

The source IDs below are the IDs emitted in citations. The private data pack stays outside the repository; only its
metadata, rule code and synthetic fixtures belong in Git.

| ID | Source and current version | Used for | Code surface |
|---|---|---|---|
| D01 | Swiss vaccination plan 2026, BAG/EKIF, February 2026 | Recommendations, schedules and clinical intervals | `backend/navigator/sources.py`, `rules.py` |
| D02 | KLV Art. 12a reference document, version 1 January 2027 | OKP indications and covered intervals | `sources.py`, `rules.py` |
| D03 | Commentary on KLV changes of 9 June 2026, published 24 June 2026 | Pharmacy permissions, the 1 January 2027 reform and medical-order exceptions | `sources.py`, `rules.py` |
| D04 | pharmaSuisse pharmacy/canton overview, status 11 November 2026 | Registered source metadata and comparison context for the canton table | `sources.py`, `canton.py` |
| D05 | BAG/EKIF RSV bulletin 2026, published 29 September 2026 | RSV recommendations and payment boundary | `sources.py`, `rules.py` |
| T01 | Cantonal table (data-pack workbook), frozen 2 December 2026 | Per-canton permission, minimum age, notes and source/date | `canton.py`, loaded from `DATAPACK_DIR` |
| D01_FR | French edition of the Swiss vaccination plan 2026 (Plan de vaccination suisse 2026), OFSP/CFV, February 2026 | The same passage in French beside every D01 citation of a French answer (`quote_local`, `page_local`, `doc_local`); never a source of a verdict | `sources.py` |
| RULE | Engine rule text | Deterministic calculations and explicit precedence | `backend/navigator/rules.py` |

`backend/navigator/sources.py` is the citation registry. `rules.py` attaches citations to every verdict, while
`canton.py` keeps the source, URL and source date from each T01 row.

Every answer and `GET /api/meta` carry `rules_version`, which `backend/navigator/quotes.py` computes from the loaded
pack: `datapack-<freeze date>+<hash> / engine <version>`, for example `datapack-2026-12-02+a342edde / engine 0.1.0`.
The freeze date is the "Data frozen on" line in the README sheet of the cantonal table, the hash is the first eight
hex digits of a SHA-256 over the names and bytes of the files the rules read (the PDFs in `01_Official_documents`,
`02_Cantonal_table.xlsx` and `04_Sources_metadata.xlsx`), and the engine version is `ENGINE_VERSION` in
`backend/navigator/__init__.py`. A changed source file therefore changes the version without a manual step. Answers
also carry `dataset_date`, the freeze date on its own, which the results header and the patient sheet show, and the
app footer shows `rules_version` with the result of the source check below.

The engine checks every cited passage against the loaded pack when it starts: each quote must still be on its cited
page of its PDF (read with `pdftotext` or, if that is missing, `pypdf`), and each table quote must still be the cell
text. The first line the server prints is the result, for example
`rules datapack-2026-12-02+a342edde / engine 0.1.0; sources ok: 148 passages checked, 0 not checked`, and
`GET /api/meta` returns it as `source_check`. Every verdict that rests on a passage no longer found becomes `needs_info`
with rule ID `source.changed` and the reason "Quelle geändert: <document>, S. <page> prüfen, bevor diese Angabe
verwendet wird." (French and English in the answer's language); the vaccine's status becomes "information missing", and
when the recommendation itself is held, its next date is withheld. The check runs again when a pack file changes size or modification time. Install poppler
(`pdftotext`) or `pypdf` on every machine that runs the engine: without one of them, the PDF passages are reported as
"not checked" (`partial`) and a replaced PDF is not detected.

## Updating BAG, KLV or cantonal rules

When an official source changes, use this sequence:

1. Keep the new official documents and the updated cantonal workbook in the private data-pack directory. Never commit
   the pack, scans, spreadsheets or PDFs to this repository.
2. Record the publisher, effective date, original URL and pack filename in `sources.py`. Update the source version and
   every affected citation in `rules.py`. New citation quotes must be checked against the local source PDF by
   `backend/navigator/quotes.py`, its quote tests and `eval/quotes_check.py`, which also checks every passage the
   engine shows in its answers to the eval cases.
3. If the workbook schema changes, update the standard-library XLSX reader and the field mapping in `canton.py`. Keep
   each canton/vaccine row's permission, minimum age, source and source date; do not replace a row with an unlabelled
   default.
4. Update the affected coded rule and add a regression case in `backend/tests/`. Add or update an independent case in
   `eval/cases/` when the expected decision changes. Keep German and French verdict values, rule IDs and citations
   identical; only explanatory text may vary by language.
5. The data-pack part of `rules_version` changes by itself with the new pack. When the rule code changes, raise
   `ENGINE_VERSION` in `backend/navigator/__init__.py` as the version policy below says. Update the source ledger and
   explain the change in the release notes. Do not silently change the meaning of an existing rule ID.
6. Run the validation and tests below, inspect the changed citations and compare a representative before/after result.
   The pharmacist in charge signs off the source interpretation and the changed answers before rollout.
7. If the request/response shape changes, record a `DECISION` on the relevant GitHub issue, get backend and frontend
   owner agreement, and change the OpenAPI file, examples and both implementations together.

Proposed roles and versioning for a pharmacy rollout from 2027:

- **Owner of a source update**: the release maintainer of the engine (in the team, the backend owner). They watch the
  BAG, the federal KLV publications and the cantonal sources, prepare the change above and build the release.
- **Sign-off**: the pharmacist in charge (the responsible pharmacist of the pharmacy or chain) signs off a release
  after reading the before/after answers of the changed rules. A release that fails a check below is not signed.
- **Gates before sign-off**: backend tests pass; `eval/score.py --languages de,fr` shows no new mismatch and DE/FR
  agreement stays complete; `eval/quotes_check.py` finds every PDF passage on its cited page.
- **Version policy**: a new data pack (new source edition or cantonal table freeze) changes the `datapack-<date>+<hash>`
  part by itself: the date follows the freeze line of the cantonal table and the hash follows every change to a source
  file. A change in what a rule decides raises the minor part of `ENGINE_VERSION`; a fix that changes only wording or a
  citation location raises the patch part. A rule ID never changes meaning: a rule that
  decides differently gets a new ID.

## Resolving conflicting sources

The case rule is explicit: official documents take precedence over other material. When cantonal text and the
pharmaSuisse overview disagree, the cantonal text is the controlling entry in T01. The engine must state the winning
source and retain the losing citation when a conflict is represented in the response.

The current code also encodes two legal precedence cases:

- The federal 1 January 2027 OKP rule supersedes a pre-reform cantonal note that says the patient pays; the result records
  a `lex_superior` conflict.
- The special dT schedule/catch-up interpretation records a `lex_specialis` conflict where the more specific rule wins.

Recommendation, pharmacy permission and coverage are not merged into one opaque score. If no precedence rule settles a
disagreement, stop the action and ask a pharmacist or the responsible medical/legal reviewer rather than selecting a
winner in the UI.

Proposed escalation for a conflict no precedence rule settles:

- **At the counter**: the engine answers `needs_info` or says which source to check; the pharmacist on duty decides
  for this patient or refers to a doctor, as for any doctor-needed result.
- **Escalation contact**: the pharmacist in charge, who brings a question of law to the office of the cantonal
  pharmacist of the canton concerned.
- **Record**: the release maintainer opens an issue in this repository with the two passages (document, version,
  page), the question and, once known, the answer and who gave it. The record holds no patient data. The decision
  becomes a coded precedence rule with a citation and a regression case in the next release.

## Local pharmacy installation

The current backend is a standard-library HTTP server. It reads the private pack at startup from `DATAPACK_DIR`; it
does not copy the pack into the repository. Set the environment for the process and start it from `backend/`:

```sh
cd backend
DATAPACK_DIR=/secure/path/to/data-pack python -m navigator.server --host 127.0.0.1 --port 8000
```

On PowerShell:

```powershell
cd backend
$env:DATAPACK_DIR = "C:\secure\path\to\data-pack"
python -m navigator.server --host 127.0.0.1 --port 8000
```

The repository convention is to keep local values in `.env`, but this server reads `os.environ` directly; the process
must receive the variables through the shell or an approved environment loader. `DECISION_LOG` is optional and is
unset by default. If enabled, it appends the request facts and verdict IDs to a local JSONL file, so it must remain on
the pharmacy machine with a documented retention period. Do not enable it for a demo or pharmacy workflow unless the
retention decision is approved. Keep it unset for phone tests: for `POST /api/ask` it also logs the caller's raw
question text.

The frontend runs locally and proxies `/api` to the backend. From `frontend/`, use the lockfile and the scripts in
`package.json`:

```sh
npm ci --no-audit --no-fund
npm run build
npm test
npm run dev
```

For a demo where a phone scans the patient sheet's QR code, the code must not point to `localhost`, which a phone
cannot open. Build with the laptop's address on the venue Wi-Fi and serve the build on that network, for example
`VITE_PATIENT_PAGE_URL=http://192.168.1.20:4173/p/index.html npm run build` and then `npm run preview -- --host`
(replace the address with the laptop's own, shown by `ipconfig getifaddr en0` on macOS or `ipconfig` on Windows). The
sheet shows a note to the operator while its QR code still points to this machine only.

Patient facts, uploads and decisions live in browser memory during the current frontend flow. The only browser
preference that may be persisted is the selected language. Clear the session after the pharmacist finishes; never put
real patient data in the replay fixtures.

The engine serves six routes: `GET /api/meta`, `POST /api/decide`, `POST /api/ask`, `POST /api/booklet/read`
(multipart field `image`), `GET /api/voice/status` and `POST /api/voice/transcribe`. The voice routes transcribe on
this machine with faster-whisper (`pip install -e ".[voice]"`). `VOICE_MODEL_DIR` names a folder that holds the model,
and with `HF_HUB_OFFLINE=1` nothing is downloaded. Without faster-whisper or the model, both voice routes answer 503,
and the frontend keeps working without voice. The phone voice loop is a separate local process in `voice/` (see
`voice/README.md`).

The booklet reader (`backend/navigator/booklet.py`) runs on this machine by default (team decision: no cloud model, recorded in
the engine docstring; see CASE.md open question 2). It needs Pillow (`pip install -e ".[booklet]"`): Pillow splits a
spread into its two pages, and without it the whole photo is read at once and every entry is marked unclear. Each page
is read twice, at 1024 px and again at 1400 px, and an entry the two reads disagree on is unclear. Its settings, all
read from the process environment:

- `BOOKLET_PROVIDER`: default `ollama`, a local Ollama server at `BOOKLET_BASE_URL` (default
  `http://127.0.0.1:11434`).
- `BOOKLET_MODELS`: comma-separated, one model per read; default `gemma4:e4b`.
- `BOOKLET_NUM_PREDICT`: the output cap per call. The default holds a full page: 30 rows of 60 tokens plus 400, so 2,200
  tokens for one page and twice that for a whole spread. A read cut off at the cap fails.
- `BOOKLET_NUM_CTX`: the context size passed to Ollama; default `BOOKLET_NUM_PREDICT` plus 3,072.
- `BOOKLET_SECOND_READ`: `0` keeps the first read only, which takes about half the time.
- `BOOKLET_TIMEOUT`: seconds for one model call, default 300.
- There is no cloud switch: a base URL that leaves this machine, or a model name containing `cloud`, is refused.
  See `docs/NO_CLOUD.md` for Ollama hardening.

If the reader model is unreachable or answers nonsense, the route answers 502 `reader_unavailable`.

Proposed production setup for a counter workstation:

- **Environment**: no `.env` loader. The operating system's service manager (a Windows service, or a systemd unit on
  Linux) starts the engine and sets `DATAPACK_DIR` and the `BOOKLET_*` values for that service only.
- **Network boundary**: the engine listens on 127.0.0.1 only and the frontend is served on the same workstation, so
  no patient fact crosses the network and the loopback needs no TLS. Access control is the workstation login. A setup
  that serves several workstations from one machine is out of scope until it has TLS and authentication.
- **Data pack**: installed read-only for the service account, from the same signed release as the application.
- **Booklet reader**: Ollama on 127.0.0.1 on the same workstation, with the release's model pulled at install time and
  hardened as in `docs/NO_CLOUD.md`. The pilot measures the read time on the pharmacy's own hardware before the reader
  is used with patients waiting.

## Verification before a rollout

From the repository root, `./scripts/check` runs every part that exists on the branch. The steps one by one (the
last two commands need the data pack, and `eval/score.py --url` needs the engine running on port 8000 as above):

```sh
python -m py_compile tools/team.py
python tests/test_team.py
cd backend
python -m pytest -q
cd ..
python eval/score.py --validate
python eval/score.py --url http://127.0.0.1:8000 --languages de,fr --out <folder outside the repo>
DATAPACK_DIR=/secure/path/to/data-pack python eval/quotes_check.py   # needs pdftotext on PATH
```

The source/quote tests that need the private pack are skipped or incomplete without `DATAPACK_DIR`; run them on the
controlled machine with the pack and `pdftotext` available. The raw score run goes to a folder outside the repo, because it
holds citation locations taken from the pack. Only the public summary made by `eval/public_results.py`
(`eval/results/*.md` and `*.json`) is the source for measured accuracy, agreement or timing numbers in the pitch.

Before a rollout, review:

- `rules_version`, source dates and the effective date shown in citations;
- the engine's first line after the new pack is installed: `sources ok` with no passage "not checked", and no
  `changed` line;
- a normal recommendation, a doctor-needed case, an unknown-fact question and a canton change;
- DE and FR parity for values, rule IDs and citations;
- the private-data gate: no `.env`, data pack, real patient data or voice recordings in the release archive; and
- the pharmacist-facing disclaimer and the final human decision step.

## Pharmacy-chain operating model (proposal for 2027)

- **Topology**: one engine per counter workstation, on 127.0.0.1. There is no central server that holds patient
  facts; a chain shares releases, not data.
- **Update channel**: one signed release pairs the application build with a versioned, read-only data pack. The chain's
  software distribution delivers it; the workstation checks the signature before installing, and a release whose
  signature does not verify is not installed. Rules and sources change only through a release, never by editing a live
  rule file.
- **Before a release**: the gates and the pharmacist-in-charge sign-off of "Updating BAG, KLV or cantonal rules".
- **Rollback**: the previous application and data-pack pair stays installed next to the current one. The pharmacist in
  charge switches back to it in one step when an answer is reported wrong; the release maintainer then adds the case as
  a regression test, fixes it and ships a new signed release.
- **Data protection**: no personal data is stored. Patient facts live in browser memory for the current consultation
  only, and `DECISION_LOG` stays unset; a chain that wants a decision log decides its purpose and retention period with
  its data protection officer first, because the log holds patient facts.
- **Regulation**: whether the tool is a medical device under the Swiss Medical Devices Ordinance (MedDO) is assessed
  before a pilot; the pilot starts only with that assessment done.
- **Incident response**: a pharmacist reports a wrong or unclear answer to the pharmacist in charge, who rolls back if
  patients could be affected and opens the issue described under "Resolving conflicting sources".
