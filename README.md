# Trusted Vaccine Navigator

ClaroTech's prototype for a pharmacist-facing Swiss vaccination assistant. It brings official Swiss vaccination
rules, cantonal pharmacy permissions and insurance rules into one cited workflow. The repository contains code and
fictional examples only; the private case data pack is never committed.

## What it does

### Counter assistant

The pharmacist enters the facts that affect a patient's question: age or birth date, canton, conditions, pregnancy
information when relevant, vaccination history and the vaccines to consider. The assistant returns a clear status,
the next decisive question when a fact is missing, and the evidence behind each result.

### Patient explainer (Part A)

The same decision can be presented in plain language for the patient. Language changes the explanatory text, not the
underlying values, rule IDs or citations.

### Booklet reader (Part B)

The booklet workflow turns a photo into candidate vaccination entries, highlights uncertain readings and requires the
pharmacist to confirm them before they affect a decision. A confirmed history can then be evaluated with the same
explicit rules as a counter question.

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
- Keep the data pack outside the repository and point the local runtime at it with `DATAPACK_DIR` in the local `.env`
  or process environment.
- The frontend and backend communicate locally during the demo. Leave `DECISION_LOG` unset for no local decision log;
  when it is explicitly configured, it writes locally and must stay on the demo machine because it contains patient
  facts.
- The repository does not commit `.env` or data-pack files.

## Run locally

The backend and frontend are developed as separate workstreams. Use the commands below from the corresponding
directories.

### Backend

The backend branch provides a standard-library HTTP server on port 8000. Set the external data-pack directory before
starting it:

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

The API contract defines `GET /api/meta`, `POST /api/decide` and `POST /api/booklet/read`. The frontend development
server proxies `/api` to `http://localhost:8000`.

### Frontend

```sh
cd frontend
npm install
npm run dev
```

The Vite development server uses port 5173. For a production build or the frontend test suite:

```sh
npm run build
npm test
```

The full integration path depends on the active backend and frontend branches. TODO(owner): document the final
combined demo command once the integration branch is available.

## Team

| Person | GitHub | Agent name | Owns |
|---|---|---|---|
| Efe Şentürk | `EfSentrk` | `efe` | product, pitch, `docs/`, submission |
| Bora Cem Kürkçü | `Brcmkrk` | `cem` | data, baseline, evaluation, `data/`, `eval/` |
| Jaafer Rahmani | `bIackr0se` | `jr` | backend decision engine, model calls, `backend/` |
| Merouane Kanoune | `mer1Knn` | `merouane` | frontend, integration, demo machine, `frontend/` |

## Open-source licences used

No third-party source code is copied into this README. Runtime dependencies are declared in `backend/pyproject.toml`
and `frontend/package.json`; their upstream licences should be kept with the dependency metadata when the submission
is packaged.

- Source Sans 3 (Adobe), SIL Open Font License 1.1: `design/proto/fonts/`, licence text beside the font files.
