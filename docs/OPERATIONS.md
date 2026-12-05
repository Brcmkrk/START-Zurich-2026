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
| RULE | Engine rule text | Deterministic calculations and explicit precedence | `backend/navigator/rules.py` |

`backend/navigator/sources.py` is the citation registry. `rules.py` attaches citations to every verdict, while
`canton.py` keeps the source, URL and source date from each T01 row. `backend/navigator/engine.py` currently reports
`datapack-2026-12-02 / engine 0.1.0` as `rules_version`; a source or rule update must change that version visibly.
The `backend/` files named in this runbook live on the `task/2-engine` branch until it is merged into `main`.

## Updating BAG, KLV or cantonal rules

When an official source changes, use this sequence:

1. Keep the new official documents and the updated cantonal workbook in the private data-pack directory. Never commit
   the pack, scans, spreadsheets or PDFs to this repository.
2. Record the publisher, effective date, original URL and pack filename in `sources.py`. Update the source version and
   every affected citation in `rules.py`. New citation quotes must be checked against the local source PDF by
   `backend/navigator/quotes.py` and its quote tests.
3. If the workbook schema changes, update the standard-library XLSX reader and the field mapping in `canton.py`. Keep
   each canton/vaccine row's permission, minimum age, source and source date; do not replace a row with an unlabelled
   default.
4. Update the affected coded rule and add a regression case in `backend/tests/`. Add or update an independent case in
   `eval/cases/` when the expected decision changes. Keep German and French verdict values, rule IDs and citations
   identical; only explanatory text may vary by language.
5. Bump the engine/data-pack version returned in `rules_version`, update the source ledger and explain the change in
   the release notes. Do not silently change the meaning of an existing rule ID.
6. Run the validation and tests below, inspect the changed citations and compare a representative before/after result.
   A reviewer signs off the source interpretation before rollout.
7. If the request/response shape changes, record a `DECISION` on the relevant GitHub issue, get backend and frontend
   owner agreement, and change the OpenAPI file, examples and both implementations together.

TODO(jr): confirm the production source-update owner, approval/sign-off role and the exact policy for bumping the
`engine` part of `rules_version`.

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

TODO(jr): confirm the named human escalation contact and the audit record required for an unresolved legal conflict.

## Local pharmacy installation

The current backend is a standard-library HTTP server. It reads the private pack at startup from `DATAPACK_DIR`; it
does not copy the pack into the repository. Until the engine is merged, `backend/` exists only on the `task/2-engine`
branch, so check out that branch first (for example `git switch task/2-engine`). Set the environment for the process
and start it from `backend/`:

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

TODO(jr): confirm the supported `.env` loader, process supervisor, TLS/auth boundary and the production booklet-reader
setup before this runbook is used for a real deployment.

## Verification before a rollout

From the repository root, `./scripts/check` runs every part that exists on the branch. The steps one by one (the
`backend/` step needs the `task/2-engine` branch until it is merged, and the last command needs the engine running on
port 8000 as above):

```sh
python -m py_compile tools/team.py
python tests/test_team.py
cd backend
python -m pytest -q
cd ..
python eval/score.py --validate
python eval/score.py --url http://127.0.0.1:8000 --languages de,fr --out <folder outside the repo>
```

The source/quote tests that need the private pack are skipped or incomplete without `DATAPACK_DIR`; run them on the
controlled machine with the pack and `pdftotext` available. The raw score run goes to a folder outside the repo, because it
holds citation locations taken from the pack. Only the public summary made by `eval/public_results.py`
(`eval/results/*.md` and `*.json`) is the source for measured accuracy, agreement or timing numbers in the pitch.

Before a rollout, review:

- `rules_version`, source dates and the effective date shown in citations;
- a normal recommendation, a doctor-needed case, an unknown-fact question and a canton change;
- DE and FR parity for values, rule IDs and citations;
- the private-data gate: no `.env`, data pack, real patient data or voice recordings in the release archive; and
- the pharmacist-facing disclaimer and the final human decision step.

## Pharmacy-chain operating model

The safe model inferred from the current code is a local service per pharmacy or controlled pharmacy workstation:

- distribute a reviewed application build with a versioned, read-only data pack;
- keep patient facts and any optional decision log on the local machine or an explicitly approved private network;
- update source packs and code through a reviewed release, never by editing a live rule file;
- run the full backend/eval/language checks before rollout; and
- retain the previous application and data-pack pair so a faulty update can be rolled back together.

This repository does not yet confirm a multi-site deployment, identity/access control, encrypted transport, centralized
monitoring, backup/restore or a retention/deletion service.

TODO(jr): define and approve the pharmacy-chain topology, update channel, authentication/TLS, audit-log retention,
incident response and rollback owner before production use.
