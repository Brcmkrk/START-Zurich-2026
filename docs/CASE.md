# Case: GSK "Build the Navigator" (candidate, pending allocation)

Source: GSK case slides presented at the opening, 4 Dec 2026 ("GSK case framework, START Hack Zurich 2026", dated
3 December 2026), photographed by JR. Ranking of cases closes Friday evening; this file describes the case we plan
to rank first. It becomes our case only once the app shows the allocation.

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
6. **Private by design:** fictional data only, nothing stored, nothing leaves the device.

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

## Open questions for GSK (ask at their table)

1. Where is the data pack, and in which format (PDF, HTML, spreadsheet)? Which version and date of the cantonal table?
2. "Nothing leaves the device": is a cloud LLM call acceptable when only fictional data is sent, or do they want a
   model that runs locally?
3. Do the unseen test booklets look like the 5 fictional ones (same layout, handwriting, stickers)?
4. For "covered", is OKP coverage from January 2027 the rule to apply, or today's rules?
