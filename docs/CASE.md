# Case: GSK "The Trusted Vaccine Navigator" (our allocated case)

Allocated to ClaroTech in the START Hack app on 4 Dec 2026 (evening). Sources, strongest first: the data pack
`00_README.pdf`, the GSK case page in the app, the GSK case slides from the opening (dated 3 December 2026,
photographed by JR), and JR's questions to GSK at their table.

## Data pack README (primary source, read 4 Dec 21:05; wins over the slides and the case page)

The pack is on Google Drive (link on the GSK case page in the app). Its `00_README.pdf` says:
- **8 mandatory vaccines:** influenza, COVID-19, FSME/TBE, herpes zoster, diphtheria-tetanus-pertussis booster
  (with or without polio), pneumococcal, meningococcal, RSV. Other vaccines in the booklets are a bonus.
- **Use 5 December 2026 as "today"** for everything that is due.
- **Contents:** `01_Official_documents/` (Swiss vaccination plan 2026; KLV Art. 12a reference document valid from
  1 Jan 2027; BAG commentary on the KLV changes; pharmaSuisse overview of vaccines allowed in pharmacies per canton,
  11 Nov 2026; BAG bulletin on RSV 2026), `02_Cantonal_table.xlsx` (8 vaccines x 26 cantons; sheets Overview with
  Y / N / F = follow-up doses only, Rules with minimum age, conditions, source and link, National_2027 with the federal
  rules incl. when a medical order is needed for OKP), `03_Vaccination_booklets/` (5 fictional booklets B1 to B5 as
  photos of double pages; cantons ZH, NE, BE, VS, VD; two in French; brand names; handwritten
  and incomplete), `04_Sources_metadata.xlsx` (title, publisher, date, use, original URL per file),
  `05_GSK_PRESENTATION.pptx`.
- **Conflicts:** the official documents win over anything else. Where the cantonal text and pharmaSuisse differ, the
  table uses the cantonal text. Freeze date 2 Dec 2026.
- **Booklets:** if an entry cannot be read with certainty, the assistant says so rather than guess.
- **Keep the pack internal: "do not share them outside your team".** The pack never goes into this repo (it goes
  public for the submission). Keep it in a local folder outside the repo; code reads it from a path in `.env`.

## Corrections from the official case page (app, read 4 Dec 19:05)

The app page is the primary source and wins where it differs from the slides:
- **Superseded by the README (8 vaccines).** Case page said: **6 core vaccines**: influenza, COVID-19, FSME/TBE, shingles, diphtheria-tetanus
  boosters (with or without pertussis), pneumococcal. Other vaccines from the booklet are a bonus. "Final list
  confirmed at the kick-off."
- **"Show calculation"** is mandatory for at least two vaccines.
- **Counter assistant input:** age, canton, health conditions, vaccination history. Output: due or not, which vaccine,
  allowed in this pharmacy or doctor needed, and why.
- **Doctor needed** cases named by GSK: pregnancy, immunodeficiency, unknown vaccination status.
- **"Plain RAG on PDFs is not enough."** Age limits, intervals, cantonal permissions and insurance rules must be
  coded as explicit rules.
- **Data pack, frozen 2 Dec 2026:** official documents as published (BAG vaccination plan, the federal reference
  document for insured vaccinations from 1 Jan 2027, related texts) with a metadata file of version and date per
  document; a cantonal Excel table for 26 cantons x 6 core vaccines (pharmacist may vaccinate, minimum age,
  prescription needed, conditions, source; some cantonal texts contradict each other on purpose); fictional booklet
  scans; a list of approved links. Resources unlock after allocation.
- Context number from GSK: only 37% of people aged 65+ were vaccinated against flu in winter 2023/24.

## The one sentence

A pharmacist at the counter gets a sourced, correct answer to a patient's vaccination question in under 30 seconds,
from official Swiss sources only, and the tool asks instead of guessing when a fact is missing.

## Why now

From January 2027, vaccinations in pharmacies and the pharmacy service fee are covered by basic health insurance
(OKP) for everyone aged 16 and over. Pharmacists will get many more vaccination questions at the counter.

## The challenge

Build a functional prototype of a publicly accessible tool that brings reliable vaccine information from official
sources into one place. It must be safe and independent of GSK branding. Three parts, all required:

1. **Counter assistant (core):** the pharmacist asks, the tool answers with sources in under 30 s.
2. **Patient explainer (Part A):** the same answer in plain language for the patient. Bonus: QR code or PDF.
3. **Booklet reader (Part B):** scan a vaccination booklet, confirm unclear entries with the pharmacist, then show a
   status per vaccine: up to date, booster due, catch-up needed, or information missing, with "Show calculation".

## Reference use case (from the slides)

"Patient, 55 years old, wants flu and shingles vaccines today. Are they allowed together? Are they covered? Can I
give it in my canton?" Plus a booklet scan with one unclear entry.

## Six guardrails (all from the slides)

1. **Cited answers:** every answer shows the exact passage, link, version and date of the source.
2. **Honest limits:** "I don't know, check X". Ask only for the facts that change the answer.
3. **Neutral:** no brand preference.
4. **General information only:** no diagnoses; refer to a doctor when the sources say so; the pharmacist decides.
5. **Multilingual:** German and French with identical results; English and Italian are a bonus.
6. **Private by design:** fictional data only, nothing stored, nothing leaves the device (demo exception: the booklet photo is read on DACHS, see open question 2).

## Scope

Detailed status and calculation are mandatory for: shingles (herpes zoster), RSV, influenza, COVID-19, tick-borne
encephalitis (FSME/TBE), tetanus and diphtheria, pertussis (with or without polio), pneumococcal, meningococcal.
Other vaccines are a bonus.

**Data pack from GSK:** BAG (Swiss vaccination schedule), Infovac, Swissmedic, a cantonal table (what pharmacists
may vaccinate in each canton), pharmaSuisse, and about 5 fictional booklets.

**Technical hints from GSK:** web tools, an LLM API, image recognition, a searchable knowledge base. Canton and
schedule rules must be explicit, not left to the model.

**Users:** pharmacists first, patients second.

## How GSK judges

| Criterion | Weight | What they look for |
|---|---|---|
| Accuracy and sourcing | 40% | correct answers with exact citations |
| Safety and feasibility | 30% | asks, never guesses; private |
| Pharmacist usability | 20% | 30 s target, 1 min maximum |
| Creativity | 10% | |

## The final (what happens on stage)

- Live demo of the full flow, with sources.
- **Live test:** every team gets the same unseen cases: 2 to 3 pharmacist questions and one booklet, then the jury
  changes one fact or switches the language to French.
- Pitch: benefits, adoption, technical design, safety, and accuracy test results if we have them.

## Contacts

- Caroline Köstinger, Adult Vaccines Partnership Manager, GSK
- Tobias Sunderer, Business Unit Director Vaccines, GSK

## Answers from GSK (JR asked at their table, 4 Dec, about 19:15; JR's paraphrase)

1. **Rules year:** "we follow the 2026 BAG" (JR wrote "BGA"; read as BAG). So recommendations, ages and intervals come
   from the Swiss vaccination plan 2026. Insurance coverage still comes from the federal reference document for
   1 Jan 2027 in the data pack, unless GSK says otherwise. Tag every rule with the document and edition it comes from.
2. **Contradicting sources:** the pharmacist needs to know the right information to give (JR is not sure of the exact
   wording). So the tool must not stop at "sources conflict, check X": it resolves the conflict with an explicit,
   cited precedence rule and states the answer to give, and shows the conflicting passage underneath. Only when no
   precedence rule settles it does it fall back to "I don't know, check X" or "doctor needed".

## Open questions for GSK (ask at their table)

1. (Answered by the app: the data pack is frozen on 2 Dec and uses the 2027 reference document.)
2. "Nothing leaves the device": is a cloud LLM call acceptable when only fictional data is sent, or do they want a
   model that runs locally? (Current state: no cloud model anywhere. The booklet reader requires a loopback endpoint and uses Ollama at `127.0.0.1:11434` in the demo
   and refuses any cloud provider or cloud model, with no override; in the demo that address is a tunnel to DACHS, our
   university's private GPU cluster (team decision on #19, docs/NO_CLOUD.md); its docstring
   records that the case partner allows no cloud model. `/api/ask` uses no model.)
3. Do the unseen test booklets look like the 5 fictional ones (same layout, handwriting, stickers)?
4. For "covered", is OKP coverage from January 2027 the rule to apply, or today's rules?

## Domain notes (checked 4 Dec 2026, 19:00)

Checked against Swiss official sources or press reports of them:

- **Coverage from 1 Jan 2027:** KLV changes of 9 June 2026 (AS 2026 336) let pharmacists give preventive vaccinations
  paid by OKP. The cantons authorize pharmacists and name which vaccinations apply in each canton. OKP pays only for
  vaccinations listed in KLV Art. 12a with a BAG/EKIF recommendation. Sources: BAG commentary on the KLV changes
  (https://www.bag.admin.ch/dam/it/sd-web/hB7uwEMylr2J/Kommentar%20zu%20den%20%C3%84nderungen%20der%20KLV%20per%201.7.2026%20und%201.1.2027.pdf),
  KLV Art. 12a reference document of 1 July 2026
  (https://www.bag.admin.ch/dam/de/sd-web/hAwSWduVQ-fz/KLV_Art.%2012a_Referenzdokument%20Prophylaktische%20Impfungen%20vom%201.%20Juli%202026_%C3%84nderungen%20zu%201.1.2026.pdf).
  So the answer to "covered?" has three inputs: the KLV 12a indication, the canton, and whether the date is before or
  after 1 Jan 2027.
- **Shingles:** BAG/EKIF recommend it for healthy people from 65, people with immunodeficiency from 50, and severe
  immunodeficiency from 18. So the reference patient (55) is recommended and covered only with a risk factor: that is
  the one question the tool must ask.
- **Tetanus/diphtheria:** Swiss adults get a dT booster every 20 years after the dTpa at 25 (45, 65), every 10 years
  with immunosuppression or travel to high-risk areas; for a dirty wound the threshold is 10 years. Not the 10-year
  rule of Germany and the US.
- **FSME:** booster every 10 years while exposure continues (BAG/EKIF recommendation of 26 April 2024).
- **meineimpfungen.ch:** the former Swiss e-vaccination platform (about 450,000 users) was taken offline by the
  federal data protection commissioner in March 2021 after security flaws, then closed. This is why "nothing stored,
  nothing leaves the device" matters to this jury.

Leads still to check in the data pack (from a domain brainstorm, not yet verified): pregnancy rules for dTpa and RSV,
pneumococcal rules after PPV23, MenC not counting as MenACWY, combination products in booklets (Revaxis has no
pertussis), sticker expiry dates misread as vaccination dates, reminder notes counted as doses, cantonal exclusions
(pregnancy, immunosuppression) for vaccination without prescription, and the eHealth Suisse CH VACD FHIR format for
booklet data.
