# No cloud: what runs where

**The one exception, by team decision (Efe, #19, 5 Dec 2026):** in the demo the booklet photos are read on DACHS, our
university's private GPU cluster (gemma4:e4b on one NVIDIA L40S), never on a commercial cloud. See
[Booklet reader on DACHS](#booklet-reader-on-dachs-demo). Everything else in this table runs on this device.

This document describes the guards that are on `main`. It is an operational guarantee only when the local model
files are installed and the services are started with the local settings below. The phone network and ordinary
operating-system traffic are separate limits; see [Known limits](#known-limits).

## Components, where they run, and which hosts they may reach

| Component | Runs | Listens on | May connect to |
|---|---|---|---|
| Decision engine (`backend/`, `python -m navigator.server`) | this device | `127.0.0.1:8000` | Ollama at `127.0.0.1:11434` for booklet reading: in the demo an SSH tunnel to DACHS, otherwise a local Ollama |
| Booklet reader (`backend/navigator/booklet.py`) | inside the engine | n/a | a loopback Ollama endpoint only; in the demo that endpoint is the tunnel to DACHS |
| Frontend (Vite dev or preview, browser) | this device | `localhost:5173` (dev), `localhost:4173` (preview) | same-origin `/api` and `/voice-desk` proxies |
| Backend voice routes (`/api/voice/*`) | this device | inside the engine | faster-whisper model files or the local Hugging Face cache |
| Phone loop (`voice/phone_loop.py`) | this device | n/a | a loopback engine URL only |
| Speech-to-text (`voice/audio.py`) | this device | n/a | local model files only; no network is used by the audio helper |
| Text-to-speech (Piper, `voice/audio.py`) | this device | `127.0.0.1:5055` | no remote host in the configured flow |
| Patient QR page (`frontend/public/p/`) | patient's phone | n/a | the page's own origin; data is in the URL `#fragment`, not a request |

## Guards that exist on `main`

### Booklet reader — PR #96 and PR #98

`backend/navigator/booklet.py` now has the relevant enforcement in the reader itself:

- only the local `ollama` and `openai` provider names are accepted; the old cloud-provider override is not a bypass;
- a non-loopback `BOOKLET_BASE_URL` is refused, and the hostname is resolved and checked at request time so DNS cannot
  turn an apparently local URL into a remote address;
- model names containing `cloud` or `/` are refused;
- Ollama `/api/show` metadata is checked and remote models (`remote_host` or `remote_model`) are refused;
- requests use an opener with proxies disabled and redirects disabled.

The tests in `backend/tests/test_booklet_local.py` cover the cloud switch, remote providers/models, DNS resolution,
proxy bypass and redirect refusal.

### Booklet reader on DACHS (demo)

The reader's guards above still hold: it requires a loopback endpoint. The demo uses `127.0.0.1:11434`, and that port is an SSH tunnel from
the presenting Mac to an Ollama server in a GPU job on DACHS (the bwHPC cluster at Hochschule Esslingen, reached with
JR's university login). So the booklet photo leaves this device, to the university cluster and nowhere else; no
commercial cloud service sees it. The engine, the counter's answers, voice and the phone agent stay on this device.

- Why: a two-page photo is read in about 3-4 s there after warm-up (measured through the counter's backend on
  5 Dec 2026), against 22.0-23.9 s for one read per photo on a battery-powered laptop with qwen3-vl:4b-instruct (Cem's
  measurement on #19).
- What the screen says: the booklet step, the reading messages, the upload notice, the About page and the footer name a
  dedicated NVIDIA L40S GPU; the booklet step, the footer and the About page also say never on a commercial cloud.
  Build with `VITE_BOOKLET_READER=local` on a laptop that reads with its own Ollama; the screen then says the photo is
  read on this device (`frontend/src/lib/config.ts`, `READER_CONTEXT`).
- Needs: internet at the venue, the tunnel on JR's Mac, and a DACHS job running (one runs until Sunday 6 Dec about 15:50, a second covers Sunday 12:00 to 20:00; after 12:00 the
  tunnel is re-pointed to the job that ends last).
- Fallback if the tunnel or the internet fails: the local reader on a laptop that has it set up; the built-in replay shows a recorded engine decision for a fictional case, not a booklet read. The wording is
  fixed when the frontend starts, so start the fallback laptop's frontend with `VITE_BOOKLET_READER=local` before the
  demo; re-pointing only `BOOKLET_BASE_URL` leaves the screen naming the GPU.

### Backend voice routes — PR #98

`backend/navigator/server.py` exposes `/api/voice/status` and `/api/voice/transcribe`; `backend/navigator/voice.py`
uses in-process faster-whisper on the CPU. If `VOICE_MODEL_DIR` is set, the CTranslate2 model is loaded from that
folder only. If `HF_HUB_OFFLINE=1` (or an equivalent true value) is set, the named model is loaded from the local
cache with `local_files_only=True`.

The route does not force either setting when neither is configured. Therefore a deployment that must be offline must
set `VOICE_MODEL_DIR` or `HF_HUB_OFFLINE=1` before starting the backend; this is an explicit known limit below.

### Frontend — PR #90

`frontend/vite.config.ts` refuses non-loopback `VITE_API_PROXY_TARGET`, `VITE_VOICE_DESK_PROXY_TARGET` and absolute
`VITE_API_BASE` values at start/build time. `frontend/src/lib/config.ts` and the API clients call
`assertLocalApiBase()` before a request, so a remote absolute API base throws before `fetch`. The browser CSP in
`frontend/index.html` also limits `connect-src` to `'self'`. The normal API and voice-desk paths are relative and
therefore stay on the frontend origin.

### Voice helper on `main`

`voice/audio.py` sets `HF_HUB_OFFLINE=1` for the audio helper, loads Whisper from its local model directory, starts
Piper on `127.0.0.1`, and keeps local audio calls out of the proxy. `voice/phone_loop.py` rejects an engine URL whose
host is not `127.0.0.1`, `localhost` or `::1`.

The additional callback/monitor hardening from **PR #76 is not on `main` yet**. Do not describe PR #76's guards as
landed until that PR is merged.

### Evaluation harness — PR #100 where applicable

The booklet evaluation audit is on `main`, but the generic `eval/voice_score.py` local Whisper adapter still accepts
the model name and relies on the caller's cache/offline setup. Do not claim that the evaluation harness itself forces
offline loading unless its invocation sets `HF_HUB_OFFLINE=1` and points at a local model.

## Local Ollama setup

Pull required models while online, then run the local reader (the laptop fallback) with the local Ollama endpoint. The booklet reader refuses cloud
model names and remote model metadata, so a cloud model cannot silently pass through the application. For a genuinely
offline rehearsal, also set Ollama's own cloud-disable option, stop automatic updates, and disconnect the network
before starting the services. Keep `OLLAMA_HOST` local and do not configure remote Ollama endpoints.

## How to verify it yourself

From the repository root:

```powershell
python -m pytest backend/tests/test_booklet_local.py backend/tests/test_voice.py
```

For the frontend guard, set a non-loopback `VITE_API_PROXY_TARGET` or `VITE_API_BASE` and run the Vite command; it must
fail before serving/building. For an end-to-end check, run the app with the model files present, disconnect Wi-Fi and
the network cable, and exercise a booklet read, a decision, and the local voice route. The voice route must be started
with `VOICE_MODEL_DIR` or `HF_HUB_OFFLINE=1` for this to be an offline test.

On Windows, inspect active connections while the flow runs:

```powershell
$ids = Get-Process python,ollama,"ollama app",node,llama-server -ErrorAction SilentlyContinue |
  Select-Object -Expand Id
Get-NetTCPConnection |
  Where-Object { $ids -contains $_.OwningProcess -and $_.RemoteAddress -notin '0.0.0.0','::','127.0.0.1','::1' } |
  Select-Object LocalPort,RemoteAddress,RemotePort,State,OwningProcess
```

The output should be empty during the local flow. On macOS or Linux, use `lsof -i -P -n` or `netstat -anp`.

## Known limits

- The phone call itself crosses the telephone operator's network. The application adds no further hop after the call
  reaches the device.
- The backend voice route can download a model when neither `VOICE_MODEL_DIR` nor `HF_HUB_OFFLINE=1` is configured.
  Set one of them for the no-cloud deployment claim.
- PR #76 is not merged, so callback/monitor-specific voice guards are not part of `main`.
- Ollama model pulls, package installs, operating-system telemetry and Piper's unused voice-download routes can make
  background connections without patient data. An offline run and local firewall policy remove those connections.
- The QR summary reaches the patient's phone optically. If a public page origin is configured, the phone may fetch that
  page, but the summary remains in the URL fragment, which is not sent in the request.
- A compromised device or another local program that reads local ports is outside this guarantee. Piper's `/info`
  endpoint returns the last sentence it spoke.
