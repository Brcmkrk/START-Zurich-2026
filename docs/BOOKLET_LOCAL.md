# Booklet reading, fully on-device: which vision model (proposal)

Status: proposal and test plan, 5 Dec 2026 (sources opened on 5 Dec 2026). Sister doc of `docs/VOICE_LOCAL.md`.
**No number below was produced by a script in this repository.** Sizes, licences and benchmark scores are copied from the named page; scores
on model cards are **vendor claims**; every speed figure is our **estimate** until section 4 has been run.

## 0. What the reader needs, and why these photos are hard

jr's reader (`backend/navigator/booklet.py` on `main`) asks a vision model for one JSON object: per filled row the
table heading, the date character for character, the product text, sticker lot/EXP, a legibility flag and a note.
Code then maps rows to vaccines and dates, and two reads must agree or the entry is "unclear". The local path is the
reader's default: `BOOKLET_PROVIDER=ollama` calls Ollama's native chat API on `http://127.0.0.1:11434`
(`BOOKLET_BASE_URL`) with the image, a JSON schema and temperature 0. With Pillow installed (`pip install -e
".[booklet]"`), each page of the spread is read on its own at 1024 px and read again at 1400 px; without Pillow the
whole photo is read and every entry is marked unclear. `BOOKLET_MODELS` lists one model per read (default
`gemma4:e4b`), and the reads run one after the other. The output cap (`BOOKLET_NUM_PREDICT`) holds a full page by
default (2,200 tokens per page), and `BOOKLET_NUM_CTX` defaults to that cap plus 3,072. Model boxes are not used.
A base URL that leaves the machine and any cloud model are refused, with no override
(team decision: local only; the engine docstring records it, see CASE.md open question 2).

What we saw on the photos (looked at locally, not copied anywhere): 12 double-page spreads (B1-B5), each about
1920 px wide, shot at an angle on a desk; printed headings in DE or FR with DE/FR/IT subtitles; dates in several
hands and formats (`3.4.15`, `19/1.16`, `28.5.93`, `08.05.2015`, `15.10.2026` plus "1re dose"); printed stickers
with a barcode, "Lot:" and "EXP:" (an EXP date is not a vaccination date); red/blue/purple stamps with a signature
written across them; entries in the "wrong" table (a COVID-19 vaccine on the influenza page). The pack README gives **no
ground truth** and says an entry that cannot be read with certainty must be reported as such.

## 1. Candidates for 4 GB VRAM (RTX 2050) + 16 GB RAM

Sizes are the Ollama download (weights q4_K_M + vision projector). Over ~3.5 GB, Ollama splits layers between GPU
and CPU, which is slower (estimate). "Speed" = our estimate for one booklet read (image + ~1-2k output tokens).

| Model (Ollama tag) | Size | Fits 4 GB? | Document/OCR evidence | Languages | Licence | Verdict |
|---|---|---|---|---|---|---|
| **Qwen3-VL 4B Instruct** (`qwen3-vl:4b-instruct`) | 3.3 GB (2.5 GB model + 839 MB projector), needs Ollama ≥ 0.12.7 ([Ollama](https://ollama.com/library/qwen3-vl:4b-instruct)) | tight, maybe partial CPU | card claims OCR "robust in low light, blur, and tilt"; no handwriting claim, no 4B scores in text ([HF](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct)) | 32 OCR languages (vendor) | **Apache-2.0** | **primary**: non-thinking, follows JSON prompts, commercial OK |
| **Qwen3.5 4B** (`qwen3.5:4b`) | 3.3 GB (2.6 GB q4_K_M + 676 MB projector) ([Ollama](https://ollama.com/library/qwen3.5:4b)) | tight | OCRBench 85.0, OmniDocBench1.5 86.2, CC-OCR 76.7 (vendor, [HF](https://huggingface.co/Qwen/Qwen3.5-4B)) | 201 (vendor) | **Apache-2.0** | dropped: thinks by default, its read was dropped (see risks, section 6) |
| Qwen3-VL 2B Instruct (`qwen3-vl:2b-instruct`) | 1.9 GB ([tags](https://ollama.com/library/qwen3-vl/tags)) | yes, fully on GPU | as 4B, smaller | 32 | Apache-2.0 | speed fallback if 4B is too slow |
| Qwen2.5-VL 3B (`qwen2.5vl:3b`) | 3.2 GB ([tags](https://ollama.com/library/qwen2.5vl/tags)) | tight | DocVQA 93.9 (vendor, [HF](https://huggingface.co/Qwen/Qwen2.5-VL-3B-Instruct)) | multi | **Qwen Research Licence: non-commercial only** ([LICENSE](https://huggingface.co/Qwen/Qwen2.5-VL-3B-Instruct/blob/main/LICENSE)) | **no**: rights go to the case partner |
| Qwen2.5-VL 7B (`qwen2.5vl:7b`) | 6.0 GB | no, mostly CPU | strong document model (base of olmOCR) | multi | Apache-2.0 | too slow here (estimate) |
| Gemma 4 E2B / E4B (`gemma4:e2b`, `e4b`) | 4.6-7.5 GB / 6.6-9.5 GB ([tags](https://ollama.com/library/gemma4/tags)) | no, partial CPU | OmniDocBench1.5 edit distance E4B 0.181, E2B 0.290 (vendor); image token budget up to 1120, "higher budgets" advised for OCR ([HF](https://huggingface.co/google/gemma-4-E4B-it)) | 35+ | Apache-2.0 (HF metadata) | worth a try later if Qwen fails; never use the `:cloud` tags |
| MiniCPM-V 2.6 (`minicpm-v`) | 5.5 GB, q2_K 4.1 GB ([tags](https://ollama.com/library/minicpm-v/tags)) | no | known OCR strength (not checked today) | multi | MiniCPM model licence (not opened today) | skip: size + licence check |
| Llama 3.2 Vision 11B (`llama3.2-vision`) | 7.8 GB ([tags](https://ollama.com/library/llama3.2-vision/tags)) | no | - | EN-first | Llama 3.2 licence: "Built with Llama" notice; multimodal rights not granted to EU-domiciled people/companies ([USE_POLICY](https://github.com/meta-llama/llama-models/blob/main/models/llama3_2/USE_POLICY.md)) | skip: size and EU clause |
| Granite 3.2 Vision 2B (`granite3.2-vision`) | 2.4 GB ([Ollama](https://ollama.com/library/granite3.2-vision)) | yes | "visual document understanding" (vendor); no language list | ? | not on the page | skip unless Qwen fails |
| Molmo 3 4B (`molmo3`) | 4.5 GB, Apache-2.0 | no | no OCR claim; page says "runs on Mac only for now" ([Ollama](https://ollama.com/library/molmo3)) | - | Apache-2.0 | skip |
| Moondream, SmolVLM, Florence-2 | small | yes | captioning/short OCR; weak at long structured JSON (our judgement, pages not opened today) | EN-first | permissive | skip |

**OCR-specialised (stage 1 of a two-stage pipeline, need new code):**

| Model | Size | Evidence | Licence | Note |
|---|---|---|---|---|
| GLM-OCR 0.9B (`glm-ocr`) | 1.8 GB q8 / 2.7 GB bf16 ([Ollama](https://ollama.com/library/glm-ocr)) | OmniDocBench1.5 94.62, Real5 "scanning" 92.67 (vendor, [HF](https://huggingface.co/zai-org/GLM-OCR)); one third-party prescription-handwriting test ranks it first on character error ([dev.to](https://dev.to/kaniel_outis/how-well-can-ocr-read-doctor-handwriting-in-2026-54hn), not verified) | **MIT** (+ PP-DocLayoutV3 Apache-2.0) | fixed prompts ("Text Recognition:", "Table Recognition:"); JSON only via a strict schema prompt |
| PaddleOCR-VL 0.9B (v1.6 exists) | ~1B params | "handwritten text and historical documents", 109 languages (vendor, [HF](https://huggingface.co/PaddlePaddle/PaddleOCR-VL)) | **Apache-2.0** | best via the PaddleOCR pipeline (Python), community Ollama build only |
| olmOCR 2 7B | 8B params | fine-tune of Qwen2.5-VL-7B; language tag English only ([HF](https://huggingface.co/allenai/olmOCR-2-7B-1025)) | Apache-2.0 | too big, English-only: skip |
| docTR, PP-OCRv5, TrOCR | small | classic detect+recognise; TrOCR reads single lines only | Apache-2.0 / Apache-2.0 / MIT (repos not opened today) | no layout or table understanding |

## 2. Recommendation

The recommendation below is the proposal from the morning of 5 Dec. Since #98, the reader's default is `gemma4:e4b`,
and its second read is the same model on the page at a second resolution (1400 px instead of 1024 px), not a second
model. `BOOKLET_MODELS` still accepts the models listed here.

- **Primary: `qwen3-vl:4b-instruct`** (Apache-2.0, 3.3 GB, no thinking mode, one call gives jr's JSON incl. boxes).
- **Fallback and second read: `qwen3-vl:2b-instruct`** (Apache-2.0, 1.9 GB), also if the 4B is too slow.
  `qwen3.5:4b` is dropped: its read was dropped in our one observed run (see section 6).
- **Second read = a different model**, e.g. `BOOKLET_MODELS=qwen3-vl:4b-instruct,qwen3-vl:2b-instruct` (see section 6
  for why not `qwen3.5:4b`). At temperature 0 the
  same local model returns the same text twice, so "two reads agree" would catch nothing (see risks).
- **Two-stage (GLM-OCR or PaddleOCR-VL + small LLM): not today.** It is probably the stronger reader of characters,
  but loses the per-row boxes and the table/heading link unless we parse its table output, and it needs new code
  in jr's paths. Best later use: an *independent* check of the date strings only (its errors are unlikely to
  match the VLM's), not a replacement.
- Expect the local reader to mark **more entries unclear** than the cloud one. That is acceptable: unclear means the
  pharmacist confirms, which is the behaviour the pack asks for.

## 3. Licences to list in README if we ship it

Ollama (MIT, runtime, separate process), Qwen3-VL-4B-Instruct and Qwen3-VL-2B-Instruct (Apache-2.0: keep the licence and
NOTICE, no endorsement). Do **not** ship Qwen2.5-VL-3B (research licence) or Llama 3.2 Vision without a legal read.

## 4. Test plan for today (45 min) - needs Efe's yes for each download

**Needs a yes:** Ollama installer from [ollama.com/download](https://ollama.com/download) (Windows, size shown on the
page), `qwen3-vl:4b-instruct` (3.3 GB), `qwen3-vl:2b-instruct` (1.9 GB). Optional cloud reference run (sends the pack images to
Anthropic; the pack README says keep the files internal): only with Efe's explicit yes, otherwise skip it.
Machine today: RTX 2050 4096 MiB, driver 555.97, 75 GB free on C:, Python 3.11.9.

1. **(0-12 min) Install and pull.** Run OllamaSetup.exe; then in PowerShell:
   `ollama --version` (need ≥ 0.12.7), `ollama pull qwen3-vl:4b-instruct`, `ollama pull qwen3-vl:2b-instruct`.
   No Modelfile: the reader sends `num_ctx` itself on the native API (`BOOKLET_NUM_CTX`, default the output cap plus
   3,072).
2. **(12-15 min) Go offline.** Turn Wi-Fi off. `ollama ps` after a first call shows the GPU/CPU split
   (record it). Ollama must listen on `127.0.0.1:11434` only (do not set `OLLAMA_HOST=0.0.0.0`).
3. **(15-18 min) Start jr's server** from a checkout of `origin/task/2-engine` (`backend/`):
   ```powershell
   # BOOKLET_PROVIDER=ollama and BOOKLET_BASE_URL=http://127.0.0.1:11434 are the defaults
   $env:BOOKLET_MODELS="qwen3-vl:4b-instruct,qwen3-vl:2b-instruct"; $env:BOOKLET_TIMEOUT="900"
   $env:DATAPACK_DIR="<path to the data pack>"; python -m navigator.server --port 8000
   ```
4. **(18-25 min) One spread first** (`*.jpg`) to time it; output goes to a folder **outside the repo**:
   ```powershell
   $out="..\local_reads"; mkdir $out -Force   # run from the repo root: a sibling folder, never inside the repo
   $env:DATAPACK_DIR="<path to the data pack>"   # second window: step 3 keeps the first one busy
   $booklets="$env:DATAPACK_DIR\<booklet photo folder>"
   Get-ChildItem "$booklets\*.jpg" | % {
     $t=Measure-Command { curl.exe -s -F "image=@$($_.FullName)" http://127.0.0.1:8000/api/booklet/read -o "$out\$($_.BaseName).json" }
     "$($_.BaseName),$([int]$t.TotalSeconds)" | Add-Content "$out\times.csv" }
   ```
   If one spread takes over ~3 min, run one spread per booklet (5) instead of all 12.
5. **(25-40 min) Run the rest** (same loop over `*.jpg`). Meanwhile a teammate writes the truth by hand from the
   photos: `truth.csv` (spread, table, date as written, ISO date, product) in the same folder, never in the repo.
6. **(40-45 min) Compare** per spread, model pair vs truth:
   rows found / rows in truth; dates correct among entries *not* marked unclear; **wrong-and-clear** count (a wrong
   date or vaccine not flagged: the number that must be 0); unclear rate; seconds per spread; reads that failed
   (HTTP 502 `reader_unavailable`, no JSON). Optional control: `BOOKLET_MODELS=qwen3-vl:4b-instruct,qwen3-vl:4b-instruct` to show how
   little a same-model second read catches. Results go into `eval/` as a script before any number reaches the pitch.

## 5. Risks

- **Hallucinated dates.** Small VLMs fill gaps: they "complete" `3.4.15` to `03.04.2015`, read `19/1.16` as one
  date, or take the sticker EXP as the vaccination date. jr's design limits the damage: the prompt asks for the date
  as written, code (not the model) parses it, a slash-or-1 gives both readings, and any disagreement makes the
  entry unclear. That rule only works if the two reads can disagree: **use two different models**.
- **Thinking mode.** Qwen3.5 thinks by default ([HF](https://huggingface.co/Qwen/Qwen3.5-4B)); thinking tokens count
  against the output cap and cost minutes. The reader now sends `think: false` and caps output at a full page
  (`BOOKLET_NUM_PREDICT`, 2,200 tokens per page by default), so a read that runs past the cap fails instead of running on.
- **VRAM.** 3.3 GB of weights + image + KV cache will likely exceed 4 GB, so Ollama offloads part to CPU (estimate:
  several times slower). The two reads are sent in parallel, but on one 4 GB GPU Ollama may load the models one
  after the other (estimate). A page could take minutes (estimate): fine for a back-office check, not for a live stage demo. For the demo,
  pre-read the photo or use the 2B model.
- **Context and resolution.** A ~1920x1400 photo becomes thousands of image tokens for Qwen-style encoders
  (estimate); with prompt and an answer for ~10 rows this can pass a small default context and the JSON gets cut
  (reader returns 502). Hence `BOOKLET_NUM_CTX` (default the output cap plus 3,072). The reader now crops the left
  and right page into two calls (needs Pillow).
- **Boxes.** Small models give rough or invented boxes; the UI crop may point at the wrong row. Check visually.
- **Privacy.** Local only if: no `:cloud` model tag, Ollama on 127.0.0.1, test once with Wi-Fi off.

## 6. First observations (5 Dec)

Efe ran two model pairs once each on one spread, on his laptop (RTX 2050 4 GB). Their times and counts are not kept
here, because no script produced them. One finding does not depend on those numbers: `qwen3.5:4b` thinks by default,
and its read was dropped, so the pair gave only one read and nothing to compare. Two sizes of `qwen3-vl` gave two
reads. Any number for the pitch comes from a script in `eval/`.
