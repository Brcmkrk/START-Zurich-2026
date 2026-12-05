# No cloud: what runs where

## The guarantee

Patient data stays on the pharmacy device. That covers the facts typed or spoken, the call audio, transcripts, booklet photos and the text read from them. No such data is sent to any cloud service, in the demo or in production. Every model runs on the device: speech-to-text (faster-whisper), text-to-speech (Piper), the voice dialogue LLM and the booklet reader (both through Ollama), and the decision engine, which is deterministic Python. Each of our components talks to other processes on the same machine over `127.0.0.1` only. Wherever a guard below is marked *to do*, the guarantee depends on configuration until that guard lands.

## Components, where they run, which hosts they may reach

| Component | Runs | Listens on | May connect to |
|---|---|---|---|
| Decision engine (`backend/`, `python -m navigator.server`) | this device | `127.0.0.1:8000` | `127.0.0.1:11434` (Ollama, booklet reader) |
| Booklet reader (`backend/navigator/booklet.py`) | inside the engine | n/a | `127.0.0.1:11434` only |
| Frontend (Vite dev or preview server, browser) | this device | `localhost:5173` (dev), `localhost:4173` (preview) | relative `/api`, proxied to `127.0.0.1:8000` |
| Voice loop (`voice/phone_loop.py`) | this device | n/a | `127.0.0.1:8000` (engine), `127.0.0.1:11434` (LLM), `127.0.0.1:5055` (Piper) |
| Speech-to-text (faster-whisper, in-process) | this device | n/a | none (model loaded from a local folder) |
| Text-to-speech (Piper, separate process) | this device | `127.0.0.1:5055` | none in use (see known limits) |
| Ollama (vision and dialogue models) | this device | `127.0.0.1:11434` | none for inference, once hardened (below) |
| Patient QR page (`frontend/public/p/`) | the patient's phone | n/a | the page's own origin. The data sits in the URL `#fragment`, which is never sent in a request. |

## How it is enforced in code

Guards that exist today:
- **Booklet reader host check:** `provider_settings()` in `backend/navigator/booklet.py` refuses a `BOOKLET_BASE_URL` whose host is not `127.0.0.1`, `localhost` or `::1` (`LOCAL_HOSTS`). The default is Ollama on `127.0.0.1:11434`.
- **Voice engine URL check:** `voice/phone_loop.py` refuses an `--engine` URL whose host is not in `LOCAL_HOSTS`.
- **Voice LLM client:** `voice/llm.py` (`Ollama` class) refuses a non-local URL and opens requests through `ProxyHandler({})`, so no proxy is used. `check()` refuses a model that is not installed locally.
- **Speech-to-text offline:** `voice/audio.py` sets `HF_HUB_OFFLINE=1` and loads faster-whisper from a local folder (`VOICE_MODELS_DIR`).
- **Piper loopback bind:** `voice/audio.py` starts Piper with `--host 127.0.0.1`, overriding Piper's own default of `0.0.0.0`.
- **No proxy for voice audio calls:** `voice/audio.py` sets `NO_PROXY=127.0.0.1,localhost`.
- **Frontend warnings:** `ApiTargetWarning` shows a banner when `VITE_API_BASE` points to a host that is not loopback, and `vite.config.ts` prints a console warning for a non-loopback `VITE_API_PROXY_TARGET`. Both only warn; they do not block.

To do:
- Remove the `BOOKLET_ALLOW_CLOUD` switch and the Anthropic and remote OpenAI-compatible providers from the booklet reader, and drop the `anthropic` extra. *(jr)*
- Booklet reader: refuse Ollama cloud models (a name containing `cloud`, or an `/api/show` entry with `remote_host`). *(jr)*
- Booklet reader: use a no-proxy, no-redirect HTTP opener and check that the host resolves to a loopback address. *(jr)*
- Voice LLM: refuse cloud model names and `/api/tags` entries with `remote_host`/`remote_model`, with tests. *(efe)*
- Voice loop engine calls: use a no-proxy opener, and add `::1` to `NO_PROXY`. *(efe)*
- Live voice tests: refuse a non-local `ENGINE_URL`. *(efe)*
- Piper: refuse a stale server on 5055, tie its lifetime to the voice loop, and clear its last-synthesis text at hang-up. *(efe)*
- Eval Whisper adapter: force `HF_HUB_OFFLINE=1` and load from a local folder. *(cem)*
- Eval HTTP client: use a no-proxy opener and refuse a non-loopback base. *(cem)*
- Frontend: Vite refuses to start with a non-loopback `VITE_API_PROXY_TARGET`. *(merouane)*
- Frontend: the API client throws before `fetch` when `API_BASE` is remote. *(merouane)*
- Frontend: add a CSP `connect-src 'self'`. *(merouane)*
- Design prototype (PR #54): accept `?api=` only for loopback hosts. *(jr)*

## Ollama hardening

A model request sent to the local Ollama server at `127.0.0.1` can still be forwarded to ollama.com when the model is a cloud model. Checking the URL is therefore not enough. On every device that runs the tool:

1. Pull every model you need (`ollama pull ...`) while online.
2. Turn off Ollama cloud: create `~/.ollama/server.json` containing `{"disable_ollama_cloud": true}`, and set the user environment variable `OLLAMA_NO_CLOUD=1`.
3. Quit Ollama completely (the tray app and the server), then start it again. The server log must say `Ollama cloud disabled: true`.
4. In the Ollama settings, turn on Airplane mode and turn off automatic updates. Do not sign in to ollama.com; if signed in, run `ollama signout`.
5. Keep `OLLAMA_HOST` unset (the default is `127.0.0.1:11434`). Never set `OLLAMA_REMOTES` or `OLLAMA_CLOUD_BASE_URL`, and never pull a `:cloud` or `-cloud` tag.
6. Optionally, from an admin shell, block outbound traffic for `ollama app.exe`, `ollama.exe` and `llama-server.exe` with Windows Firewall. Loopback traffic is not affected. Lift the rule only to pull a model.
7. Check that a request naming a cloud model is refused with HTTP 403.

## How to verify it yourself

1. Start the engine, the frontend, Ollama and the voice loop as usual.
2. List every TCP connection of these processes and confirm that each remote address is `127.0.0.1` or `::1`:
   ```powershell
   $ids = Get-Process python,ollama,"ollama app",node,llama-server -ErrorAction SilentlyContinue | Select-Object -Expand Id
   Get-NetTCPConnection | Where-Object { $ids -contains $_.OwningProcess -and $_.RemoteAddress -notin '0.0.0.0','::','127.0.0.1','::1' } |
     Select-Object LocalPort,RemoteAddress,RemotePort,State,OwningProcess
   ```
   Run it in a loop (for example every second) during a full session: a voice call, a decision and a booklet read. The output should be empty. On macOS or Linux, use `lsof -i -P -n` or `netstat -anp`.
3. Check the listening sockets: `Get-NetTCPConnection -State Listen` should show ports 8000, 5055, 11434 and 5173 on `127.0.0.1` only.
4. **Wi-Fi-off run:** disconnect all networks (Wi-Fi off, cable out), then do the whole flow again: a voice call, a booklet photo and a decision. Everything must work the same. Anything that fails offline depends on the network and is a bug.

## Known limits

- **The phone call itself crosses the phone network.** When a caller rings the pharmacy, the call audio travels over the telephone operator's network to the device, as any phone call does. Speech recognition, the dialogue and speech synthesis all happen on the device; we add no further hop.
- **The patient QR code:** the summary in the QR code (vaccine codes, verdicts, next date; no name, age, canton or condition) reaches the patient's phone optically, through the camera. If a public page URL is configured, the phone fetches that page, but the summary stays in the `#fragment`, which is never sent. By default the link points to the device itself.
- **Background traffic with no patient data:**
  - Ollama update checks and model pulls.
  - Package installs (npm, Playwright).
  - Piper's unused voice-download routes.
  - Operating-system telemetry (for example onnxruntime ETW events through Windows diagnostics).

  None of these carries patient data. Hardening, firewall rules and an offline run remove them.
- **Configuration switches:** until the *to do* guards land, a few environment variables can still point a component at a remote host. They are `BOOKLET_*`, `VITE_API_BASE`, `VITE_API_PROXY_TARGET`, `VITE_PATIENT_PAGE_URL`, `HTTP_PROXY` and a cloud model name. Leave them unset.
- **Not covered:** a compromised device, or another local program reading local ports. Piper's `/info` endpoint returns the last sentence it spoke.
