# VaxGuide CH

VaxGuide CH helps a Swiss pharmacist answer one question at the counter: may this person get this vaccination here
today, and does basic insurance pay for it? The pharmacist enters the person's age, canton and the vaccines asked
for, or photographs the vaccination booklet. For each vaccine the tool gives three separate answers: whether the
Swiss vaccination plan recommends it, whether a pharmacy in that canton may give it, and whether basic insurance
covers it today and from 1 January 2027. Every answer shows the passage, document, version and page it comes from.
When a missing fact could change an answer, the tool asks for that fact instead of guessing. The pharmacist makes
the final decision.

Built by ClaroTech for START Hack League Zurich 2026, case "The Trusted Vaccine Navigator". The repository contains
code and fictional examples only; the private case data pack is never committed.

**Demo video (2:11):** https://drive.google.com/file/d/1EpJihhYEXW50k1F-qz8eKg88_QaOtdMP/view

| | |
|---|---|
| ![The tool asks for the one fact that changes the answers](docs/img/counter-asked.png) | ![Each answer opens the passage it comes from](docs/img/counter-source.png) |
| The tool asks for the one fact that changes the answers. | Each answer opens the passage, page and version of its source. |

## Measured results

From [`eval/results/2026-12-05-baseline.md`](eval/results/2026-12-05-baseline.md), made by `eval/score.py` on 97
scored cases in German and French, and reproduced with the same counts on `main` on 6 December 2026:

- 333 of 337 verdict fields per language match the expected values, which come from the team's own reading of the
  sources (a regression check, not a clinical validation).
- 12 of 12 fields per language are correct on the 6 independent persona cases.
- In all 27 cases where a fact is missing, the engine asks for it instead of answering.
- German and French give identical verdicts, rule IDs and citation locations in 103 of 103 comparisons.
- 528 of 528 verdicts per language carry at least one citation, and at engine start all 154 fixed citation passages
  are found on their stated page or table cell of the source.

## What it does

### Counter assistant

The counter view is the landing view and starts with the booklet when one is available. The pharmacist uploads the
booklet photos first. The reader proposes entries; only entries it marks as unsure are shown to the pharmacist for
Keep, Correct or Remove. Nothing still unsure is sent to the decision engine. After that review, the normal engine
questions collect the remaining facts and the assistant returns a cited verdict. With no booklet, the pharmacist goes
straight to those questions.

### Patient explainer (Part A)

The same decision can be presented in plain language for the patient. Language changes the explanatory text, not the
underlying values, rule IDs or citations.

### Booklet reader (Part B)

The booklet workflow turns photos into candidate vaccination entries, highlights uncertain readings and requires the
pharmacist to Keep, Correct or Remove each unsure entry before it can affect a decision. Clear entries and confirmed
corrections continue into the same explicit rules as a counter question; removed or unresolved entries do not.

### Incoming phone calls

The pharmacist's screen includes an incoming-call panel for a local voice-desk queue. An available entry shows the call
time, selected vaccines, collected answers and any open question. Opening a call puts those facts into the normal
assessment, where the pharmacist sees the engine verdict and evidence, then marks the call as called back. The queue
is local and in-memory: no name, phone number or transcript is stored. The phone loop fills it live as each call
ends (`--callback`, see [`voice/README.md`](voice/README.md)). On the demo laptop the agent picks up a ringing
WhatsApp call by itself after 1.5 s.

## How a decision is made

The decision engine uses coded rules rather than leaving age limits, dose intervals, cantonal permissions or insurance
conditions to a model. Each vaccine has separate, cited verdicts for:

- recommendation according to the Swiss vaccination plan;
- whether a pharmacist may administer it in the selected canton; and
- basic-insurance coverage for the current case date and from 1 January 2027.

Every verdict carries a value, a rule ID, a reason and citations with the source title, version, passage, page or
section where available, and URL. The response also exposes the calculation steps used for the result. If a missing
fact could change a verdict, the engine asks for that fact instead of guessing.

The API contract is in [`contracts/`](contracts/), including the reference request and response examples. The rules
and scope are described in [`docs/CASE.md`](docs/CASE.md). The runtime is intended for official Swiss sources and
does not make diagnoses; the pharmacist remains responsible for the final decision.

## Privacy and data handling

- Use fictional data for the public demo. Do not put the private case data pack or real patient records in this repo.
- Keep the data pack outside the repository and point the local runtime at it with `DATAPACK_DIR` in the process
  environment (the backend does not read a `.env` file; `.env.example` lists the variables).
- The frontend and backend communicate locally during the demo. Leave `DECISION_LOG` unset for no local decision log;
  when it is explicitly configured, it writes locally and must stay on the demo machine because it contains patient
  facts.
- The repository does not commit `.env` or data-pack files.

## Run locally

The backend and frontend are developed as separate workstreams. Use the commands below from the corresponding
directories.

### Backend

The backend is on `main` and is a standard-library HTTP server on `127.0.0.1:8000`. Set the external data-pack
directory before starting it. The data pack stays outside the repository and is not included in the public ZIP:

```sh
cd backend
DATAPACK_DIR=/path/to/data-pack python -m navigator.server --port 8000
```

On PowerShell, the equivalent is:

```powershell
cd backend
$env:DATAPACK_DIR = "C:\path\to\data-pack"
python -m navigator.server --port 8000
```

The engine serves `GET /api/meta`, `POST /api/decide`, `POST /api/ask` and `POST /api/booklet/read`, and the
optional `GET /api/voice/status` and `POST /api/voice/transcribe` (local faster-whisper; without it the status route
reports that voice is not available, transcription answers 503, and the frontend hides the microphone). The phone voice loop runs separately in [`voice/`](voice/README.md).
The frontend development server proxies `/api` to `http://127.0.0.1:8000` (override with `VITE_API_PROXY_TARGET`).

The booklet reader calls a local Ollama server (`BOOKLET_PROVIDER=ollama`, `http://127.0.0.1:11434`, model
`gemma4:e4b` by default). It refuses a base URL that leaves the machine and any cloud model name;
there is no switch to turn this off. Install Pillow (`pip install -e ".[booklet]"`): the reader splits a double page
into its two pages with it, and without it every read entry is marked unclear. For voice, install
`pip install -e ".[voice]"` and set `VOICE_MODEL_DIR` to a local faster-whisper model folder with `HF_HUB_OFFLINE=1`.

### Frontend

```sh
cd frontend
npm install
npm run dev
```

On Windows PowerShell, use `npm.cmd` if the execution policy blocks `npm.ps1`:

```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```

The Vite development server uses port 5173. For a production build or the frontend test suite:

```sh
npm run build
npm test
```

The PowerShell equivalents are `npm.cmd run build` and `npm.cmd test`.

### Full local demo

Run the backend and frontend in two terminals from the repository root. Keep the data pack and any Ollama models
outside the repository:

```powershell
# Terminal 1
cd backend
$env:DATAPACK_DIR = "C:\path\to\data-pack"
python -m navigator.server --port 8000

# Terminal 2
cd frontend
npm.cmd run dev
```

The browser is then available at `http://localhost:5173`; its `/api` requests proxy to the local engine. The backend
can start without a data pack for route smoke tests, but `/api/decide` needs `DATAPACK_DIR` for real decisions.

## Team

| Person | GitHub | Agent name | Owns |
|---|---|---|---|
| Efe Şentürk | `EfSentrk` | `efe` | product, pitch, `docs/`, submission |
| Bora Cem Kürkçü | `Brcmkrk` | `cem` | data, baseline, evaluation, `eval/` |
| Jaafer Rahmani | `bIackr0se` | `jr` | backend decision engine, model calls, `backend/` |
| Merouane Kanoune | `mer1Knn` | `merouane` | frontend, integration, demo machine, `frontend/` |

## Open-source licences used

No third-party source code is copied into this repository. Dependencies are declared in `backend/pyproject.toml` and
`frontend/package.json`. What the repo bundles or tells you to download:

| Component | Licence | How used |
|---|---|---|
| Archivo font (`@fontsource-variable/archivo`) | OFL-1.1 | bundled into the frontend build |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and Whisper weights (small, large-v3-turbo) | MIT | voice loop: pip install, imported; weights downloaded outside the repo |
| [Piper](https://github.com/OHF-Voice/piper1-gpl) engine (`piper-tts`) | GPL-3.0-or-later | voice loop: runs as a separate process on 127.0.0.1, never imported or copied by our code |
| Piper voice `de_DE-thorsten-medium` | CC0 | downloaded outside the repo |
| Piper voice `fr_FR-siwis-medium` | CC BY 4.0 (SIWIS French Speech Synthesis Database, University of Edinburgh) | downloaded outside the repo; credit given here and in [`voice/README.md`](voice/README.md#licences) |
| Piper voice `en_US-ljspeech-medium` | public domain (LJ Speech dataset) | downloaded outside the repo |
| Gemma 4 E4B (`gemma4:e4b`) via [Ollama](https://github.com/ollama/ollama) | model Apache-2.0, Ollama MIT | booklet reader: pulled into a local Ollama server, outside the repo |
| Qwen3-VL 8B instruct (`qwen3-vl:8b-instruct`) via Ollama | Apache-2.0 | booklet reader: locates each read entry on the photo; local Ollama server, outside the repo |
| Qwen3-VL 2B instruct (`qwen3-vl:2b-instruct`) via Ollama | Apache-2.0 | phone agent conversation: local Ollama server, outside the repo |

Frontend npm packages and their licences: [`frontend/README.md`](frontend/README.md#licences). Voice loop details:
[`voice/README.md`](voice/README.md#licences).
