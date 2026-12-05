# Voice mode, fully on-device: technical decision (proposal)

Status: proposal, 5 Dec 2026 (all sources opened on 5 Dec 2026). Complements `docs/VOICE.md`, which uses a cloud
voice agent. Here **nothing leaves the laptop**: no cloud speech API and no browser Web Speech API for recognition
(MDN: "Depending on the browser, your audio might be sent to a server-based recognition service";
[MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API)). Nothing below is
measured by us; every speed figure is a **published** figure from the named source.

## 1. Speech-to-text that runs locally

| | faster-whisper (Python) | whisper.cpp (C++ server) | transformers.js (browser) |
|---|---|---|---|
| Code licence | MIT ([repo](https://github.com/SYSTRAN/faster-whisper)) | MIT ([repo](https://github.com/ggml-org/whisper.cpp)) | Apache-2.0 ([repo](https://github.com/huggingface/transformers.js)) |
| Weights | OpenAI Whisper, MIT for code and weights ([openai/whisper](https://github.com/openai/whisper)); CT2 conversions e.g. [Systran/faster-whisper-small](https://huggingface.co/Systran/faster-whisper-small) MIT | same weights in ggml format, [ggerganov/whisper.cpp](https://huggingface.co/ggerganov/whisper.cpp) MIT | same weights in ONNX, e.g. [onnx-community/whisper-base](https://huggingface.co/onnx-community/whisper-base) |
| Windows install | `pip install faster-whisper` (Python 3.9+; PyAV bundles FFmpeg). `ctranslate2` 4.9.2 has win_amd64 wheels for CPython 3.9-3.15 ([PyPI](https://pypi.org/project/ctranslate2/#files)) | build with CMake + MSVC (`cmake -B build`, `cmake --build build --config Release`); release v1.9.6 ships binaries but we did not confirm the Windows asset names ([releases](https://github.com/ggml-org/whisper.cpp/releases)) | `npm i @huggingface/transformers`; in Vite, serve models and `.wasm` from our own origin |
| CPU / GPU | CPU `int8`; NVIDIA GPU needs CUDA 12 + cuDNN 9 (Windows: Purfview archive on PATH) | CPU, CUDA, Vulkan (cross-vendor), OpenVINO, others | WASM (CPU) or `device: "webgpu"` ([guide](https://huggingface.co/docs/transformers.js/en/guides/webgpu)); HF states global WebGPU support ~85% as of Mar 2026 |
| Serving | in-process in a Python service (the engine itself is a standard library HTTP server; the built loop in `voice/` runs Whisper in its own process) | `whisper-server`, default `127.0.0.1:8080`, `POST /inference` multipart `file`; language set at start with `-l` ([server](https://github.com/ggml-org/whisper.cpp/tree/master/examples/server)) | no server; audio never leaves the tab |
| Offline switch | load from a local folder; `HF_HUB_OFFLINE=1` makes no Hub calls ([HF env](https://huggingface.co/docs/huggingface_hub/package_reference/environment_variables)) | local `.bin` file only | `env.allowRemoteModels = false`, `env.localModelPath`, `env.backends.onnx.wasm.wasmPaths` (default is a CDN) ([custom usage](https://huggingface.co/docs/transformers.js/en/custom_usage)) |

**Model sizes** (OpenAI table: params / VRAM; whisper.cpp README: disk / RAM; HF file listings for the rest):

| Model | Params | ggml disk / RAM | CT2 `model.bin` | ONNX (browser) | Note |
|---|---|---|---|---|---|
| tiny | 39M | 75 MiB / ~273 MB | not checked | not checked | ~10x relative speed (A100, English) |
| base | 74M | 142 MiB / ~388 MB | not checked | encoder q4 18.8 MB + merged decoder q4 124 MB | ~7x |
| small | 244M | 466 MiB / ~852 MB; `q5_1` 190 MB | 484 MB | not checked | ~4x |
| turbo (large-v3-turbo) | 809M | 1.62 GB; `q5_0` 574 MB, `q8_0` 874 MB | 1.62 GB ([mobiuslabs](https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo)) | encoder q4 425 MB + merged decoder q4 334 MB ([files](https://huggingface.co/onnx-community/whisper-large-v3-turbo/tree/main/onnx)) | 4 decoder layers instead of 32, "minor quality degradation" vs large-v3 ([card](https://huggingface.co/openai/whisper-large-v3-turbo)); not trained for translation |

**Published speed figures** (faster-whisper README, 13 min of audio, beam 5; not measured by us):
- `small` on CPU (i7-12700K, 8 threads): faster-whisper int8 1m42s (1477 MB RAM); whisper.cpp fp32 2m05s;
  openai/whisper fp32 6m58s.
- `large-v2` on GPU (RTX 3070 Ti): faster-whisper int8 59s (2926 MB VRAM); whisper.cpp fp16 1m05s.
- transformers.js: no Whisper speed figures found on the pages we opened.

**Languages:** Whisper is multilingual (99 languages); German, French and Italian are among the languages in the
per-language WER chart of the [openai/whisper README](https://github.com/openai/whisper) ("performance varies widely
depending on the language"). Set `language="de"|"fr"|"it"|"en"` explicitly instead of auto-detect on short clips.
Note: the contract `Lang` enum is `[de, fr, en]`; Italian speech can be parsed but the answer text needs `it` added
by a contract decision, or falls back to `en`.

## 2. Swiss German: nothing solid for a public repo

| Item | Licence | Why not usable as is |
|---|---|---|
| [STT4SG-350](https://swissnlp.org/datasets/) (ZHAW, FHNW, UZH; 343 h, 316 speakers) | research: META-SHARE ResearchUsageOnly NoRedistribution; commercial on request by email | signed licence needed; ZHAW says "research and commercial purposes" ([ZHAW](https://www.zhaw.ch/en/about-us/news/news-releases/news-detail/event-news/new-swiss-german-speech-to-text-corpus-launched-at-acl-2023/)) but only via agreement |
| SDS-200 | same as STT4SG-350 | same |
| FHNW Whisper large-v2 fine-tune ([Timmel et al., arXiv 2412.15726](https://arxiv.org/html/2412.15726v3)) | code public ([Whisper-finetune](https://github.com/i4ds/Whisper-finetune)), licence not stated | paper does not release the model weights |
| [Flix-AI/flix-swissgerman-full](https://huggingface.co/Flix-AI/flix-swissgerman-full) (independent, [arXiv 2606.07608](https://arxiv.org/html/2606.07608), May 2026; large-v3, 1.55B) | Apache-2.0 on the card | trained on SRF, PlaySuisse, YouTube under "Research use (Art. 24d URG)"; the paper itself warns that data restrictions "may invalidate the Apache 2.0 license"; outputs Standard German, ~25.6% WER on ASGDTS (author's figure) |
| [Flurin17/whisper-large-v3-turbo-swiss-german](https://huggingface.co/Flurin17/whisper-large-v3-turbo-swiss-german) | CC BY-NC 4.0 | non-commercial; rights go to the case partner |
| [nizarmichaud/whisper-large-v3-turbo-swissgerman](https://huggingface.co/nizarmichaud/whisper-large-v3-turbo-swissgerman) | MIT tag | card says it "had to be taken down" because of dataset licences |

Decision: use stock Whisper, ask callers to speak Standard German, and report Swiss German as its own evaluation
group. Do not ship a Swiss German fine-tune in the repo.

## 3. Text-to-speech locally

**Piper** (engine now [OHF-Voice/piper1-gpl](https://github.com/OHF-Voice/piper1-gpl), **GPL-3.0-or-later**; old
`rhasspy/piper` MIT repo archived 6 Oct 2025). `pip install piper-tts` (1.9.0, 3 Dec 2026, win_amd64 wheel,
[PyPI](https://pypi.org/project/piper-tts/#files)); `python3 -m piper_tts.download_voices <voice>`;
`python3 -m piper_tts.http_server -m <voice>` serves `POST /synthesize` on port 5000 (pass `--host 127.0.0.1`;
default host not documented) ([CLI](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/CLI.md),
[HTTP](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/API_HTTP.md)). Piper grants no licence over voices;
the MODEL_CARD's licence covers only the voice's own dataset, so follow the base-voice chain
([LICENSING](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/LICENSING.md)). Voices were retrained in late 2026
to drop the research-only lessac base, so only freshly downloaded copies qualify
([COMMERCIAL_USE](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/COMMERCIAL_USE.md)).

| Voice | Dataset licence | Base | Use? |
|---|---|---|---|
| `de_DE-thorsten-medium` (63 MB) | CC0 ([card](https://huggingface.co/rhasspy/piper-voices/raw/main/de/de_DE/thorsten/medium/MODEL_CARD)) | rdh (CC0) | **yes**, no credit needed |
| `de_DE-thorsten-high` | CC0 | lessac (research only) | no |
| `de_DE-kerstin-medium` / `de_DE-mls-medium` | CC0 / CC BY 4.0 | hifi_tts_92 (CC BY 4.0) / scratch | yes, with credit |
| `de_DE-eva_k-x_low` (and other M-AILABS voices) | "See URL" (M-AILABS) | scratch | not on the commercial list: no |
| `fr_FR-siwis-medium` | CC BY 4.0 ([card](https://huggingface.co/rhasspy/piper-voices/raw/main/fr/fr_FR/siwis/medium/MODEL_CARD)) | hifi_tts_92 | **yes**, credit SIWIS + Hi-Fi TTS |
| `fr_FR-upmc-medium` | CC BY-SA 4.0 | hifi_tts_92 | avoid (share-alike open question) |
| `fr_FR-tom-medium` | AGPLv3 ([card](https://huggingface.co/rhasspy/piper-voices/raw/main/fr/fr_FR/tom/medium/MODEL_CARD)) | not stated | no |
| `it_IT-paola-medium` | CC0 ([card](https://huggingface.co/rhasspy/piper-voices/raw/main/it/it_IT/paola/medium/MODEL_CARD)) | hifi_tts_92 | **yes**, credit Hi-Fi TTS |
| `it_IT-riccardo-x_low` | "See URL" (M-AILABS) | scratch | no |

GPL note: we call Piper as a separate process over localhost and never copy its code into the repo; list it and
each voice's credit in `README.md`. Voice files stay out of git (downloaded by a setup script).

**Alternative: OS voices through `speechSynthesis`, only those with `voice.localService === true`** ("supplied by
a local speech synthesizer service", [MDN](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice/localService)).
No model files and no licence in our repo, but voice quality and availability depend on the Windows language packs;
filter out remote voices in code. ([Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), Apache-2.0, has French
and Italian but **no German** per its [VOICES.md](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md).)

## 4. Transcript to `DecideRequest` without a cloud LLM

Recommendation: **deterministic parser** in `backend/` (stdlib), returning each field with the matched words as
evidence and `null` when nothing matched. It is testable, identical across languages, and fits "rules, not guessed by
a model". Steps: lowercase, strip accents for matching, then
1. Numbers: Whisper usually writes digits; otherwise convert words with
   [text2num](https://github.com/allo-media/text2num) (MIT; de, fr, it, en; `alpha2digit(text, "de")`). Age = a number
   2-110 next to an age cue (`bin|jahre|alt|ans|j'ai|anni|ho|years|old|aged`); two candidates = ask, never pick.
2. Canton: two-letter codes and names in four languages (Zürich/Zurich/Zurigo, Bern/Berne/Berna, Waadt/Vaud,
   Genf/Genève/Ginevra, Wallis/Valais/Vallese, Tessin/Ticino, Graubünden/Grisons/Grigioni, ...). At the counter
   and on the phone the canton defaults to the pharmacy's canton; a spoken canton is shown, not silently applied.
3. Vaccines and yes/no from the table below; negation window of 3 words (`kein|nicht|nein|pas|non|no|not`).

| `VaccineId` / field | DE | FR | IT | EN |
|---|---|---|---|---|
| `influenza` | Grippe, Influenza, Grippeimpfung | grippe, influenza | influenza, antinfluenzale | flu, influenza |
| `covid19` | Covid, Corona, Coronavirus | covid, coronavirus | covid, coronavirus | covid, corona |
| `tbe` | Zecken, Zeckenimpfung, FSME, Hirnhautentzündung (Zecken) | tiques, encéphalite à tiques, FSME, TBE | zecche, encefalite da zecche, TBE | tick, tick-borne encephalitis, TBE |
| `herpes_zoster` | Gürtelrose, Herpes Zoster | zona, herpès zoster | fuoco di Sant'Antonio, herpes zoster | shingles, zoster |
| `dtp_booster` | Starrkrampf, Tetanus, Diphtherie, Keuchhusten, Auffrischung | tétanos, diphtérie, coqueluche, rappel | tetano, difterite, pertosse, richiamo | tetanus, diphtheria, whooping cough, booster |
| `pneumococcal` | Pneumokokken, Lungenentzündung | pneumocoque, pneumonie | pneumococco, polmonite | pneumococcal, pneumonia |
| `meningococcal_acwy` | Meningokokken, Hirnhautentzündung | méningocoque, méningite | meningococco, meningite | meningococcal, meningitis |
| `rsv` | RSV, RS-Virus | VRS, RSV, virus respiratoire syncytial | VRS, RSV, virus respiratorio sinciziale | RSV |
| yes | ja, genau, stimmt, jo | oui, exact, c'est ça | sì, esatto, certo | yes, yeah, correct |
| no | nein, nei, keine, nicht | non, pas, aucun | no, nessuno | no, none, not |
| `pregnant` | schwanger, Schwangerschaft | enceinte, grossesse | incinta, gravidanza | pregnant |
| `immunodeficiency` | Immunschwäche, Immunsuppression, Chemotherapie | immunodéficience, immunosuppresseur | immunodeficienza, immunosoppressione | immunodeficiency, immunosuppressed |

"Hirnhautentzündung" is ambiguous (TBE vs meningococcal): ask, never map silently. Medication names are not mapped
to `immunodeficiency` by the parser; the engine's own `question` asks for it, and the pharmacist confirms.

Optional later: a small local instruction model through [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/grammars/README.md),
which can convert "a subset of JSON Schema" to a GBNF grammar (`-j`) so output is valid JSON. Only as a fallback for
phrasings the parser misses, still with the confirm step; it adds a multi-GB download and an untested error mode.

## 5. Recommended architecture (5 bullets + proof + metrics)

- **STT in the backend:** faster-whisper `small`, `int8` on CPU (GPU only if the demo laptop has CUDA 12), loaded
  once at startup from a local folder with `HF_HUB_OFFLINE=1`; try `turbo` only if measured p95 is acceptable.
- **Audio path:** browser `getUserMedia` + `MediaRecorder`, push-to-talk, one clip per answer, `POST` to a new
  localhost endpoint (e.g. `/api/voice/transcribe` returning `{transcript, fields, evidence}`); backend binds
  `127.0.0.1` only, audio is held in memory and never written to disk or logged. New endpoint = contract decision
  with `jr` and `merouane` (AGENTS.md section 6).
- **Confirm before decide:** the UI shows each parsed field as a chip with the words it came from; unparsed fields stay
  empty; `/api/decide` is called only after the pharmacist taps "Confirm" (zero unconfirmed fields reach the engine).
- **Question back:** the engine's `question` text is spoken with Piper (`127.0.0.1:5000/synthesize`) or a
  `localService` OS voice, and shown on screen; the answer goes through the same STT -> parse -> confirm loop.
- **Browser-only variant** (if the backend path slips): transformers.js `whisper-base` q4 on WebGPU/WASM with
  `allowRemoteModels = false` and model + `.wasm` files under `frontend/public/models/` (not committed).
- **Proof on stage:** Wi-Fi off (airplane mode) before the demo; DevTools Network tab shows only `localhost`; a
  Content-Security-Policy `connect-src 'self' http://127.0.0.1:*` makes any other request fail visibly;
  optionally `netstat -ano` showing only loopback connections for the Python process.
- **Measure (scripts in `eval/`):** field accuracy per field and language on recorded fictional persona clips; same
  verdicts (`value`, `rule_id`) as the typed request for the same persona; p50/p95 time from end of speech to spoken
  answer, laptop model named; Swiss German speakers as a separate group; count of unconfirmed fields reaching
  `/api/decide` (must be 0). No number goes in the pitch until these scripts produce it.

## 6. Risks and fallbacks

| Risk | Fallback |
|---|---|
| Model download on venue Wi-Fi (CT2 small 484 MB, turbo 1.62 GB; Piper voice ~63 MB) | pre-download at home into a folder outside git; copy via USB stick to the demo laptop; `HF_HUB_OFFLINE=1` |
| Noisy stage, crosstalk | push-to-talk, headset or close mic, fixed `language` per session, confirm screen catches errors |
| Swiss German dialect | prompt "please speak Standard German"; typed form always available; report the dialect group honestly |
| CPU too slow on the demo laptop | drop to `base`; keep clips short; measure p95 before choosing |
| No CUDA / cuDNN mismatch on Windows | CPU `int8` is the default path; GPU is optional |
| WebGPU missing in the demo browser | WASM backend, or the backend STT path |
| Licence drift (GPL engine, CC BY credits, old lessac-based voice copies) | fresh downloads, MODEL_CARD kept next to each voice, credits in `README.md` |
| Wrong field parsed (e.g. age vs year) | evidence chip + confirm; ambiguity -> ask, never guess |
