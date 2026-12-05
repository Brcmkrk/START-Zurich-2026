# Pitch: Trusted Vaccine Navigator (draft, Efe)

Status: draft, 5 Dec 2026. Order follows `docs/PLAN.md` (Pitch). Facts come from `docs/CASE.md`, the brief
(`docs/brief/gsk-pharmacy-vaccination.md`) and the contract (`contracts/` on `task/contract`). Neutral wording only:
no company branding, no vaccine brand names, on slides or in speech. Every number marked [TBD] comes from
`eval/score.py` before it is said on stage; if it is not measured, the slide drops it.

## 1. Outline (~5 minutes)

**Slide 0, live hook (0:00-0:40). No slide yet, the tool is on screen.**
- Open the counter landing view. If a booklet is available, upload its photos first. The reader proposes entries; only
  entries it marks as unsure go to the pharmacist for Keep, Correct or Remove. Nothing still unsure reaches the engine.
  Then the normal engine questions collect the remaining facts and the verdict with evidence appears. With no booklet,
  go straight to the questions.
- Notes: "The pharmacist reviews the uncertain entries before the engine sees them, then the tool asks only the facts
  that change the answer instead of guessing."

**Slide 1, the problem in the case's own numbers (0:40-1:20).**
- From 1 Jan 2027 pharmacists can give recommended vaccinations to people aged 16+ and bill basic insurance (brief).
- Only 37% of people aged 65+ were vaccinated against flu in winter 2023/24 (brief).
- The answer is spread over the Swiss vaccination plan, federal insurance rules, 26 cantonal rules and a handwritten
  booklet (brief). Target: under 30 seconds, never more than 1 minute (brief).
- Notes: "More questions at the counter, four sources to check, and a patient waiting."

**Slide 2, how it works (1:20-1:50).**
- The counter starts with booklet photos when they exist: clear entries continue, unsure entries stop for pharmacist
  review, and only kept or corrected entries reach the engine. Without a booklet, the flow starts with the questions.
- Three separate verdicts per vaccine, because they come from three legal sources: recommended (vaccination plan
  2026), allowed in this pharmacy in this canton (cantonal table), covered by basic insurance today and from
  1 Jan 2027 (KLV Art. 12a reference document). Each shows the exact passage, document, version and page.
- Rules are coded and traceable (each verdict has a `rule_id`); the model only reads the booklet and writes plain
  language. If a fact is missing the engine asks only the one question that changes a verdict.
- Notes: "Plain search over PDFs is not enough, so the rules are code, and every line on screen points to its source."

**Slide 3, demo (1:50-3:30).** Booklet-first counter flow, three cases, then the patient sheet (script in section 2).
- Notes: "Normal case, tricky case, and a case where the right answer is: a doctor is needed."

**Slide 4, accuracy (3:30-4:00).**
- Regression agreement with our own reading of the sources: 333/337 verdict fields per language on 97 ready
  cases (98.8%); most of these cases came from the engine's own tests, so this is a regression check, not
  clinical correctness (`eval/results/2026-12-05-baseline.md`).
- Independent persona cases: 12/12 checked fields in DE and 12/12 in FR, on 6 cases (same file). Small set.
- DE and FR give identical verdicts and citations: 103/103 comparisons (same file; the texts may differ).
- Engine response time over HTTP, p50 / max: 0.014 / 0.048 s DE, 0.014 / 0.053 s FR (n=97 each, one laptop).
  Not the time at the counter: no UI, voice or booklet step.
- Notes: "Every number here comes from a script in our repo; you can rerun it."

**Slide 5, at the pharmacy from January 2027, and a pilot (4:00-4:40).**
- Runs in the browser at the counter; nothing about the patient is stored.
- The rules carry the date of their sources; when a source changes, one rule file changes and the tests rerun.
- The built phone portion is the pharmacist's incoming-call panel. When a local voice-desk entry is available, it shows
  the call time, selected vaccines, collected answers and any open question; opening it puts the facts into the normal
  assessment so the pharmacist sees the engine verdict and evidence, then marks it called back. No name, phone number
  or transcript is stored. Live population of that panel from the phone loop and the callback rehearsal are in progress
  (#55). Only call audio crosses the phone network; transcription uses faster-whisper and voice uses Piper on the
  laptop. The pharmacy PBX forwarding unanswered calls to a SIP extension on a local box is the planned production
  path, in progress (#55; `docs/PHONE.md`).
- In the telephone eval, synthetic voices with simulated 8 kHz telephone audio produced 37.2% German WER and 4.9%
  French WER; the eval covers eight clips per language, has no noise, echo, packet loss or Bluetooth codec, and does
  not cover Swiss German. These are a cautious lab result, not a real-call guarantee (`eval/results/2026-12-05-voice-telephone.md`).
- A local LLM conversation brain is in progress (`task/43-voice-llm`); the decision engine remains the source of the
  verdict.
- Pilot proposal: a few pharmacies in two cantons (one German-speaking, one French-speaking) for the first weeks
  of 2027. Measure time per question, how often the tool asked or said "I don't know", and how often the
  pharmacist disagreed with it.
- Notes: "We propose to measure the pilot, not to promise its result."

**Slide 6, team (4:40-5:00).**
- Efe Sentürk: product and pitch. Bora Cem Kürkçü: data, evaluation, and the assessment, booklet review and
  results screens. Jaafer Rahmani: rules engine and the counter screen. Merouane Kanoune: frontend foundation,
  integration and the demo machine.
- Notes: one line each, then "Questions?"

## 2. Demo script

Before going on stage: offline replay switch tested, fixed inputs ready, backup video on the desktop (PLAN.md).
`today` is 5 Dec 2026 for every case (case rule). Rehearse each case on the engine and write down the actual
verdicts here; do not say a verdict on stage that we have not seen the engine return.

**Case 1, normal start (reference case, contract `decide.request.json`).**
- Type: birth date 14.03.1971 (age 55), canton ZH, language DE, vaccines flu and shingles, not pregnant, vaccination
  record available, immunodeficiency left unknown.
- Screen (from the contract example): both vaccines show status "information missing"; one question at the top,
  "Does the person have an immunodeficiency or take medicines that weaken the immune system?", with options No /
  Yes / Yes, severe. The pharmacy verdict cites that ZH excludes immunodeficiency for pharmacy vaccination. The
  same-visit line says flu and shingles can be given together (vaccination plan 2026, intervals section). Coverage
  shows two columns: today and from 1 Jan 2027.
- Open "Show calculation" on shingles: age on 5 Dec 2026, date of the 65th birthday, doses so far.

**Case 2, the judge flips one fact.**
- Hand the mouse to a judge: answer the question "No" with the other decision-changing facts set to known fictional
  values, then change immunodeficiency to "Yes, moderate".
- Screen: the question disappears and the three verdicts per vaccine change with each answer, each with its new
  citation. Say only what the screen shows.
- Then switch the language to FR: the text changes, verdicts and citations stay the same (contract rule).

**Case 3, French tricky case.**
- Type in FR: a patient in a French-speaking canton (VD or NE, cantons of the fictional booklets) aged 65+, asking
  for flu and a diphtheria-tetanus booster, with a vaccination history.
- Screen: per vaccine a status (due now for influenza, due later for the booster in the rehearsal input), three
  verdicts with citations, and "Show calculation" for the booster date. If the cantonal table and another source
  disagree, the screen gives the answer from the stated precedence rule and shows the conflicting passage underneath.

**Case 4, doctor needed.**
- Type: a fictional patient born 15.06.1981, canton ZH, dT booster selected, vaccination status unavailable.
- Screen: status "doctor needed" with the cited reason. The rehearsal returned a recommended dT booster, pharmacy
  `doctor_needed`, and `covered_with_medical_order` for both today and from 1 Jan 2027.

### Engine rehearsal record

Observed on 5 December 2026 against `http://127.0.0.1:8000`, labelled `datapack-2026-12-02 / engine 0.1.0`.
These are rule outcomes from the demo inputs, not measured accuracy or timing numbers.

- **Reference, unknown immunodeficiency (DE and FR):** question `immunodeficiency`. `influenza` is
  `info_missing` with verdicts `optional_on_request / needs_info / needs_info / needs_info`; `herpes_zoster` is
  `info_missing` with `needs_info / needs_info / needs_info / needs_info`. The four verdict values are ordered
  recommendation / pharmacy / coverage today / coverage from 2027.
- **Jury flip, immunodeficiency = none (DE and FR):** no question. `influenza` is `on_request` with
  `optional_on_request / allowed / not_covered / not_covered`; `herpes_zoster` is `not_recommended` with
  `not_recommended / allowed / not_covered / not_covered`.
- **Jury flip, immunodeficiency = moderate (DE and FR):** no question. Both vaccines are `doctor_needed` with
  `recommended / doctor_needed / covered_with_medical_order / covered_with_medical_order`.
- **French tricky case (DE and FR):** fictional patient born 15.06.1959 in VD, three confirmed fictional dT doses,
  influenza and dT booster selected. No question. `influenza` is `due_now` with
  `recommended / allowed / covered_with_medical_order / covered_pharmacy`; `dtp_booster` is `due_later` with
  `due_later / allowed / not_covered / not_covered`. The calculation shows the next booster as 15.06.2040.
- **Doctor-needed case (DE and FR):** fictional patient born 15.06.1981 in ZH with vaccination status unavailable,
  dT booster selected. No question. Status is `doctor_needed` with
  `recommended / doctor_needed / covered_with_medical_order / covered_with_medical_order`.
- DE and FR returned the same statuses, verdict values and rule IDs for these requests; only explanatory text and
  labels changed. The booklet route `POST /api/booklet/read` is implemented on main. In the demo it reads the
  photo with gemma4:e4b on a dedicated NVIDIA L40S GPU (DACHS, through the tunnel; docs/NO_CLOUD.md), about 3-4 s per
  two-page photo after warm-up. For booklet photos, the fallback is a laptop with the local reader already set up. The built-in replay shows a recorded engine decision for a fictional case. No source conflict was returned
  by the French tricky input; do not narrate a conflict unless that exact scenario is rehearsed.

**Part B, booklet reader (first in the counter flow).**
- Upload fictional booklet photos from the counter landing view. The reader lists entries; only an unclear handwritten
  date or other unsure entry is sent to the pharmacist for Keep, Correct or Remove. Nothing still unsure reaches the
  engine. Clear entries and kept or corrected entries continue into the decision; removed entries do not.
- The status per vaccine follows: up to date, booster due, catch-up needed or information missing. Notes: "If the
  tool cannot read an entry with certainty, it says so and asks."

**Part A, patient explainer.**
- One click from the result: the same answer in plain language in the patient's language, no brand, ending with
  "the pharmacist decides" (contract `disclaimer`). Show it as a printable sheet or QR code if built.

## 3. How we answer the jury (weights from CASE.md)

| Criterion | Weight | What we show |
|---|---|---|
| Accuracy and sourcing | 40% | Every verdict with passage, document, version, page; "Show calculation"; DE = FR; booklet statuses; regression 333/337 fields per language, persona 12/12 DE and FR on 6 cases (`eval/results/2026-12-05-baseline.md`) |
| Safety and feasibility | 30% | Coded rules with `rule_id`; one targeted question instead of a guess; doctor-needed cases; nothing stored; how rules are updated |
| Pharmacist usability | 20% | One screen, status line read first, one question at a time; engine response time over HTTP p50 0.014 s (n=97); counter time [TBD] |
| Creativity | 10% | Today vs 1 Jan 2027 coverage side by side; judge flip; unclear booklet entries with crops; optional phone pre-check, local loop (`voice/README.md`) |

## 4. Measured numbers, and what is not measured yet

Measured in `eval/results/2026-12-05-baseline.md` (one run per language, engine commit named there):
- Eval set: 101 cases, 97 scored (`ready`) and 4 skipped (`needs_source`); 337 verdict fields per language.
- Regression agreement: 333/337 fields per language (98.8%), 95/97 runs fully correct. Expected values come from
  the same reading of the sources as the engine; the 2 failing cases are likely stale cases (see the file).
- Independent persona cases: 12/12 fields in DE and 12/12 in FR, on 6 cases.
- Asks instead of guessing: 27/27 `must_ask` cases per language; decisive question right in 64/65.
- DE/FR identical verdicts, rule IDs and citation locations: 103/103 comparisons.
- Verdicts with at least one citation: 528/528 per language (present, not checked verbatim).
- Engine response time over HTTP, p50 / p95 / max: 0.014 / 0.033 / 0.048 s DE, 0.014 / 0.030 / 0.053 s FR
  (n=97 each, one laptop). Engine only, not counter time.

Still not measured (do not say them until filled):
- Seconds at the counter, with the UI: [TBD]
- Seconds from booklet photo to status list: [TBD] (one observed run took minutes on the demo laptop; not an eval
  result)
- Booklet entries read correctly / flagged unclear / misread: [TBD]
- Citation quotes found verbatim in their source: [TBD: score.py does not check this]
- Baseline (same questions answered by hand from the documents): [TBD]

Numbers we may already say: 37% flu vaccination of 65+ in winter 2023/24, 16+ and 1 Jan 2027, 26 cantons,
30 s target and 1 min maximum (brief); judging weights 40/30/20/10 and the 8 vaccines in the data pack (CASE.md).

## 5. Risks and how we handle them in Q&A

- **Conflicting cantonal rules.** "The data pack says official documents win, and the cantonal text wins over the
  overview where they differ. We code that precedence, give the answer, and show the conflicting passage under it.
  Only when no rule settles it do we say: I don't know, check X." (CASE.md)
- **Missing information.** "The engine asks only for unknowns that change a verdict. If the sources do not answer,
  it says so and names where to check. A wrong answer is worse than no answer." (brief)
- **Privacy (stage line).** "This laptop applies coded rules to produce every vaccine verdict, and the pharmacist
  makes the final decision. Our app saves no patient data. The booklet photo is read by an open model on a dedicated
  private GPU, never by a cloud AI service. In a pharmacy, that model would run on a machine in the back office, so
  the photo would stay in the pharmacy." Run the engine without `DECISION_LOG` (unset by default): when it is set, the
  server writes typed questions and patient facts to that file. The app never asks for the patient's name. On the
  phone path the call uses the phone network; in the local phone setup, transcription and the rules engine run on the
  laptop. The callback queue keeps selected answers in memory for the pharmacist, with no phone number or transcript;
  recognized speech is printed to the local console, and the phone keeps its own call list.
- **Privacy questions from the jury.**
  - "Does the photo leave the laptop?" "In this demo, yes. It goes to a dedicated GPU in a university data centre,
    where an open model reads it. No cloud AI service sees it, and our app does not save the photo. In a pharmacy,
    the model would run in the back office."
  - "Isn't a university cluster just a cloud?" "It is a university GPU cluster, not a commercial cloud. We run the
    open-weights model in our own job there. The booklet reader requires a loopback address; in the demo that
    address is an SSH tunnel to our university GPU job. On the Ollama path, the reader rejects cloud model names and
    models Ollama marks as remote. There is no setting to turn off those checks on that path."
  - "Where is the GPU, and who sees the photo?" "One NVIDIA L40S assigned to our job on a German university's
    cluster. No AI company sees the photo, and every booklet in the demo is fictional." Only if pressed: "The
    university operates the machines, like any data centre. That is why the pharmacy design moves the reader into
    the back office."
  - "Could a pharmacy run this?" "We ran the reader on the university GPU. We still need to test whether it fits and
    how fast it runs on an 8 GB card." (The 5.7 GiB snapshot in the sources is a rehearsal probe, not an `eval/`
    result, so it is not a pitch number.)
  - "Is it encrypted?" "From the laptop into the cluster, it runs through an encrypted SSH tunnel. The last step
    inside the cluster's network is not encrypted, so we say encrypted to the cluster, not end to end."
  - "What if the internet drops?" "Decisions, typed questions and French all run offline. For the photo, we can
    switch to a laptop with the local reader already set up. If we use the built-in replay, we label it as a recorded
    decision for a fictional case."
  - "Is this GDPR or Swiss-law compliant?" "We make no legal claim. In this demo, the app does not ask for the patient's
    name, decision logging is off, and we use no commercial cloud AI service. In this demo the booklet photo goes to the university GPU; in a pharmacy it
    would stay in-house."
  - Never say: "nothing leaves the device" or "on this device" for the booklet read; "fully encrypted" or "end to
    end"; "no third party", "our own machine" or "hardware we control" for DACHS; "the only AI step" (the phone
    agent and speech recognition also use models); "runs on any pharmacy PC", "pharmacies already have the
    hardware", any price, or "GDPR compliant"; "a model decides" (models supply facts; coded rules produce the
    verdicts; the pharmacist decides).
- **Cloud model.** No commercial cloud model anywhere. The booklet reader requires a loopback address, and on the
  Ollama path it rejects cloud model names and models Ollama marks as remote, with no setting to bypass those checks;
  in the demo its loopback address is a tunnel to DACHS, our university's private GPU cluster (docs/NO_CLOUD.md). That the case partner allows no cloud model is our team's
  reading, recorded in the engine docstring (CASE.md, open question 2); do not present it as a quote from the
  partner.
- **Sources for the privacy answers.** On 5 Dec 2026, nvidia-smi showed 5,829 MiB in use out of 46,068 MiB on the L40S
  in DACHS job 179136 after a gemma4:e4b image request at the job's default 16,384-token context reached its output
  cap (a snapshot, not a measured peak). The model was the 7.5B Q4_K_M release under Apache 2.0. Fit and speed on an 8 GB
  card are untested, so give no speed for one. Measured: 2.6-3.8 s per two-page photo on the L40S after warm-up
  (through the counter's backend, 5 Dec 2026); 22.0 and 23.9 s for one read per photo on a battery-powered laptop
  with qwen3-vl:4b-instruct (Cem on #19). These are rehearsal measurements, not `eval/` script results. The tunnel:
  `rehearsal/dachs-reader.sh` (SSH to the DACHS login node, then HTTP to the GPU node inside the cluster).
- **Neutrality.** "No brand names on screen or in the explainer; the pharmacist chooses the product." Booklets
  contain brand names; the reader maps them to the vaccine, not the other way round.
- **Keeping rules up to date.** "Each rule is tagged with its document and edition, and the cantonal table with its
  freeze date (2 Dec 2026). A new edition means changing the rule file and rerunning the tests; the screen always
  shows the data version it used."
- **No diagnosis.** "The tool gives general information and says when a doctor is needed; the pharmacist decides."
