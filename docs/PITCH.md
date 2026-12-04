# Pitch: Trusted Vaccine Navigator (draft, Efe)

Status: draft, 5 Dec 2026. Order follows `docs/PLAN.md` (Pitch). Facts come from `docs/CASE.md`, the brief
(`docs/brief/gsk-pharmacy-vaccination.md`) and the contract (`contracts/` on `task/contract`). Neutral wording only:
no company branding, no vaccine brand names, on slides or in speech. Every number marked [TBD] comes from
`eval/score.py` before it is said on stage; if it is not measured, the slide drops it.

## 1. Outline (~5 minutes)

**Slide 0, live hook (0:00-0:40). No slide yet, the tool is on screen.**
- Type the reference case: 55 years, Zurich, flu and shingles. The tool does not answer yet; it asks one question:
  "immunodeficiency?". Answer it and the verdicts change on screen.
- Notes: "This is the question a pharmacist gets in January 2027. Watch the tool ask the one fact it needs instead
  of guessing."

**Slide 1, the problem in the case's own numbers (0:40-1:20).**
- From 1 Jan 2027 pharmacists can give recommended vaccinations to people aged 16+ and bill basic insurance (brief).
- Only 37% of people aged 65+ were vaccinated against flu in winter 2023/24 (brief).
- The answer is spread over the Swiss vaccination plan, federal insurance rules, 26 cantonal rules and a handwritten
  booklet (brief). Target: under 30 seconds, never more than 1 minute (brief).
- Notes: "More questions at the counter, four sources to check, and a patient waiting."

**Slide 2, how it works (1:20-1:50).**
- Three separate verdicts per vaccine, because they come from three legal sources: recommended (vaccination plan
  2026), allowed in this pharmacy in this canton (cantonal table), covered by basic insurance today and from
  1 Jan 2027 (KLV Art. 12a reference document). Each shows the exact passage, document, version and page.
- Rules are coded and traceable (each verdict has a `rule_id`); the model only reads the booklet and writes plain
  language. If a fact is missing the engine asks only the one question that changes a verdict.
- Notes: "Plain search over PDFs is not enough, so the rules are code, and every line on screen points to its source."

**Slide 3, demo (1:50-3:30).** Three counter cases, then the booklet and the patient sheet (script in section 2).
- Notes: "Normal case, tricky case, and a case where the right answer is: a doctor is needed."

**Slide 4, accuracy (3:30-4:00).**
- Agreement with hand-checked answers on the eval set: [TBD: measured by eval/score.py].
- DE and FR give identical verdicts and citations: [TBD: measured by eval/score.py].
- Median and slowest time to answer: [TBD: measured by eval/score.py].
- Notes: "Every number here comes from a script in our repo; you can rerun it."

**Slide 5, at the pharmacy from January 2027, and a pilot (4:00-4:40).**
- Runs in the browser at the counter; nothing about the patient is stored.
- The rules carry the date of their sources; when a source changes, one rule file changes and the tests rerun.
- Pilot proposal: a few pharmacies in two cantons (one German-speaking, one French-speaking) for the first weeks
  of 2027. Measure time per question, how often the tool asked or said "I don't know", and how often the
  pharmacist disagreed with it.
- Notes: "We propose to measure the pilot, not to promise its result."

**Slide 6, team (4:40-5:00).**
- Efe Sentürk: product and pitch. Bora Cem Kürkçü: data and evaluation. Jaafer Rahmani: rules engine.
  Merouane Kanoune: counter screen and integration.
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
- Hand the mouse to a judge: answer the question "No", then change it to "Yes".
- Screen: the question disappears and the three verdicts per vaccine change with each answer, each with its new
  citation. Say only what the screen shows.
- Then switch the language to FR: the text changes, verdicts and citations stay the same (contract rule).

**Case 3, French tricky case.**
- Type in FR: a patient in a French-speaking canton (VD or NE, cantons of the fictional booklets) aged 65+, asking
  for flu and a diphtheria-tetanus booster, with a vaccination history.
- Screen: per vaccine a status (for example due now, booster due, up to date), three verdicts with citations, and
  "Show calculation" for the booster date. If the cantonal table and another source disagree, the screen gives the
  answer from the stated precedence rule and shows the conflicting passage underneath (CASE.md, GSK answer 2).

**Case 4, doctor needed.**
- Type: a pregnant patient (pregnancy week given) or a patient under 16, canton ZH.
- Screen: status "doctor needed" where the engine's rules say so, with the cited reason. GSK names pregnancy,
  immunodeficiency and unknown vaccination status as doctor-needed cases (CASE.md). Confirm on the engine first.

**Part B, booklet reader.**
- Upload one fictional booklet photo. The reader lists entries; an unclear handwritten date is flagged with its
  possible readings and a crop of the image (contract `booklet.success.json` shows this shape). The pharmacist picks
  the right reading; only confirmed entries go into the decision. The status per vaccine follows: up to date, booster
  due, catch-up needed or information missing.
- Notes: "If the tool cannot read an entry with certainty, it says so and asks."

**Part A, patient explainer.**
- One click from the result: the same answer in plain language in the patient's language, no brand, ending with
  "the pharmacist decides" (contract `disclaimer`). Show it as a printable sheet or QR code if built.

## 3. How we answer the jury (weights from CASE.md)

| Criterion | Weight | What we show |
|---|---|---|
| Accuracy and sourcing | 40% | Every verdict with passage, document, version, page; "Show calculation"; DE = FR; booklet statuses; eval result [TBD: measured by eval/score.py] |
| Safety and feasibility | 30% | Coded rules with `rule_id`; one targeted question instead of a guess; doctor-needed cases; nothing stored; how rules are updated |
| Pharmacist usability | 20% | One screen, status line read first, one question at a time; time to answer [TBD: measured by eval/score.py] |
| Creativity | 10% | Today vs 1 Jan 2027 coverage side by side; judge flip; unclear booklet entries with crops; optional phone pre-check (`docs/VOICE.md`) |

## 4. Numbers not measured yet (do not say them until filled)

- Accuracy of verdicts on the eval set: [TBD: measured by eval/score.py]
- Size of the eval set (number of cases, how they were checked): [TBD: measured by eval/score.py]
- Share of DE/FR pairs with identical verdicts and citations: [TBD: measured by eval/score.py]
- Median and maximum seconds to answer, counter case: [TBD: measured by eval/score.py]
- Seconds from booklet photo to status list: [TBD: measured by eval/score.py]
- Booklet entries read correctly / flagged unclear / misread: [TBD: measured by eval/score.py]
- Citation quotes found verbatim in their source: [TBD: measured by eval/score.py]
- Baseline (same questions answered by hand from the documents), if measured: [TBD: measured by eval/score.py]

Numbers we may already say: 37% flu vaccination of 65+ in winter 2023/24, 16+ and 1 Jan 2027, 26 cantons,
30 s target and 1 min maximum (brief); judging weights 40/30/20/10 and the 8 vaccines in the data pack (CASE.md).

## 5. Risks and how we handle them in Q&A

- **Conflicting cantonal rules.** "The data pack says official documents win, and the cantonal text wins over the
  overview where they differ. We code that precedence, give the answer, and show the conflicting passage under it.
  Only when no rule settles it do we say: I don't know, check X." (CASE.md)
- **Missing information.** "The engine asks only for unknowns that change a verdict. If the sources do not answer,
  it says so and names where to check. A wrong answer is worse than no answer." (brief)
- **Privacy.** "Fictional data only, nothing stored. The rules run locally; the patient's name is never asked."
  Open point: whether a cloud model call on fictional data is acceptable (CASE.md, open question 2); have the
  answer ready once GSK replies.
- **Neutrality.** "No brand names on screen or in the explainer; the pharmacist chooses the product." Booklets
  contain brand names; the reader maps them to the vaccine, not the other way round.
- **Keeping rules up to date.** "Each rule is tagged with its document and edition, and the cantonal table with its
  freeze date (2 Dec 2026). A new edition means changing the rule file and rerunning the tests; the screen always
  shows the data version it used."
- **No diagnosis.** "The tool gives general information and says when a doctor is needed; the pharmacist decides."
