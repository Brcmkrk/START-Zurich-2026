# VaxGuide CH: frontend

The pharmacist's screen for VaxGuide CH. It collects the facts about one person, sends them to the decision engine
(`backend/`, a Python standard-library HTTP server) and shows what the engine answers: for each vaccine, whether it is
recommended, whether the pharmacy may give it in this canton, and whether compulsory health insurance pays today and
from 1 January 2027, each with its sources and calculation. The frontend contains **no medical, cantonal or insurance
rules**. Every verdict comes from the backend.

Stack: React 19, Vite 6, TypeScript (strict), Tailwind CSS 4, React Hook Form + Zod, react-i18next,
TanStack Query, Vitest + Testing Library, Playwright.

## Commands

Run everything from `frontend/` (Node 20 or newer).

| Task | Command | Notes |
|---|---|---|
| Install | `npm ci` | |
| Dev server | `npm run dev` | http://localhost:5173, proxies `/api` to the backend |
| Type check | `npm run typecheck` | app (`tsconfig.json`) and config + e2e (`tsconfig.node.json`) |
| Build | `npm run build` | runs the type check first, writes `dist/` |
| Preview the build | `npm run preview` | http://localhost:4173, same `/api` proxy |
| Unit and component tests | `npm test` | Vitest in jsdom, files in `src/**/*.test.ts(x)` |
| Tests in watch mode | `npm run test:watch` | |
| End-to-end tests | `npm run build && npm run e2e` | see below |

`npm run e2e` does **not** build. Playwright serves the existing `dist/` with `vite preview` on port 4173 (or reuses a
server already running there), so build first, or you will test an old build. Each test runs twice: `desktop`
(1440×900) and `phone` (Pixel 7). The e2e tests never need the backend: they answer `/api/**` with the contract
examples in `../contracts/examples/`, with recorded engine answers (`src/features/results/fixtures/recorded/`), or
refuse the connection. `e2e/live.spec.ts` is the exception and runs only with `LIVE_API=1` (see STEP 3). If Chromium
is missing: `npx playwright install chromium`.

## Backend connection

The browser only ever calls relative paths under `/api`. Vite forwards them to the backend in dev and preview:

```sh
# default target: http://127.0.0.1:8000 (an IPv4 address: on Windows "localhost" may resolve to ::1 first)
VITE_API_PROXY_TARGET=http://127.0.0.1:8001 npm run dev     # macOS / Linux / Git Bash
$env:VITE_API_PROXY_TARGET='http://127.0.0.1:8001'; npm run dev   # PowerShell
```

`VITE_API_BASE` (default `/api`) changes the path prefix the app calls, for a deployment where the API sits elsewhere
behind the same origin. Both `VITE_API_PROXY_TARGET` and any absolute `VITE_API_BASE` refuse non-loopback hosts at
build/start time and before `fetch` (`index.html` also enforces `connect-src 'self'`). Leave `VITE_PATIENT_PAGE_URL`
unset for the local demo: `npm run dev` and `npm run preview` then also serve the static patient page, and only that
page, on this computer's Wi-Fi or Ethernet address (port 5180, or the next free one up to 5189; the address is printed at start), and
the patient QR code points there, so a phone in the same network opens it. The page reads its content from the URL
fragment, which the phone never sends, so that server receives no patient data; the app and the engine stay on
loopback. `VAXGUIDE_PATIENT_LAN=off` turns this off; `VAXGUIDE_PATIENT_LAN_HOST` and `VAXGUIDE_PATIENT_LAN_PORT` pick
the address and port. On macOS, allow incoming connections for node when the firewall asks. A network that isolates
its clients from each other (some event Wi-Fi does) blocks the phone; a phone hotspot that the laptop joins works. No API keys or other secrets
belong in the frontend: everything under `src/` ships to the browser.

When the backend cannot be reached, the app says so, keeps every entered value and offers an **offline replay**: one
recorded engine answer for a fixed fictional person (ZH, born 1971, influenza and shingles), always shown with a
"demo" badge. It is never presented as a live result.

## Folder structure

```
frontend/
  index.html               app shell, manifest link, no inline scripts
  public/                  manifest.webmanifest, icon.svg
  src/
    main.tsx               mounts <AppProviders><App/></AppProviders>
    app/                   App shell, providers, in-memory session (one assessment), view switching
    components/
      layout/              header, main nav, language switcher, skip link, footer
      ui/                  UI kit: Button, Field, TextInput, Select, ChoiceGroup, CheckboxGroup, Dialog,
                           Disclosure, Alert, Panel, StatusBadge, DemoBadge, CitationList, LoadingState, ...
    features/
      assessment/          page with the five numbered sections, provisional models (model.ts), form schema,
                           patient section, canton combobox, review-and-assess, controls for #39, voice bridge
      history/             section 1: upload / manual / unavailable + completeness of the history
      booklet/             booklet images in memory (imageStore), upload, extraction, mobile inbox, demo fixtures
      records/             section 2: records table, record editor (date precision), image viewer
      evidence-lens/       evidence lens (#80): booklet image with the entry's region, review panel, demo page
      safety/              section 4: Yes / No / Unknown questions, dynamic questions asked by the backend
      results/             STEP 3 results: lifecycle (useAssessment), summary, one row per vaccine, evidence
                           drawer, calculation, conflicts, follow-up question, recorded engine fixtures
      counter/             the landing view "Impfberatung": booklet photos first, then the question; unsure
                           booklet entries are asked before they count; answers per vaccine
      replay/              offline replay of a recorded engine answer
      voice/               voice input: transcription request + local field extraction
      patient-export/      patient information from fixed templates, with its own language
      sources/             source catalogue D01–D05 / T01 and the reference sources view (from /api/meta)
      about/               about this prototype
    i18n/                  i18next setup and locales/de-CH.json, fr-CH.json, en-CH.json
    lib/
      api/                 fetch client and one module per endpoint
      security/            preferences.ts: the only code allowed to touch localStorage
      config.ts            reference date (2026-12-05), canton codes, upload limits, demo date, API base
      date.ts              ISO date checks and timezone-safe formatting
      datePrecision.ts     exact / month / year / unknown dates, never padded
      age.ts, cantons.ts   completed years from calendar parts; 26 cantons with localised names and search
    styles/index.css       Tailwind 4 theme tokens (colours, type, focus ring)
    types/api.ts           TypeScript types for the contract
    tests/                 unit, component and privacy tests (+ setup.ts)
  e2e/
    app.spec.ts            STEP 1 and STEP 2 flows
    step3.spec.ts          STEP 3 scenarios against recorded engine answers
    live.spec.ts           two flows against the real engine (only with LIVE_API=1)
    counter.spec.ts        the counter screen
    support.ts             shared helpers
```

## STEP 2: assessment workflow

One page, five numbered sections that can be collapsed and revisited, each with a discreet status (icon + text):

1. **Vaccination history**: upload the booklet, enter records manually, or note that no record is available; plus
   how complete the history is (complete / partial / none documented / unknown). Nothing here is mandatory except the
   completeness answer, and "Unknown completeness" is a valid answer.
2. **Review extracted information**: editable table of records with explicit verification states (verified, needs
   review, unreadable, information missing, excluded). Automatic values stay visibly unconfirmed until the
   pharmacist confirms or corrects them.
3. **Patient information**: date of birth or age in completed years (checked against each other on the assessment
   date), the pharmacy canton (searchable, never preselected, never taken from an address) and the assessment date.
4. **Health and safety**: Yes / No / Unknown, nothing preselected; unanswered, Unknown and No are different states.
   The engine's follow-up question appears here too when it is one of these questions.
5. **Review and assess**: what will be sent, what is missing (Required / Conditionally required), what needs review,
   and what the contract cannot carry yet. The button is "Impfstatus beurteilen" / "Évaluer le statut vaccinal" /
   "Assess vaccination status". Incomplete histories and Unknown answers never block it.

**Assessment date.** Visible and editable. The default is the contract's "today" (5 Dec 2026). One click sets the
demonstration date 1 Jan 2027, which is then labelled as such. The frontend sends the date as `today`; the backend
decides which rules apply (it already reports coverage for today and from 1 Jan 2027).

**Clearing.** "Anamnese löschen" (and "Neue Anamnese" under the results) remounts the form view: form, records, images (object URLs revoked) and the
in-flight request (aborted) are gone, and a late answer is dropped (`session.isCurrentSession`).

**Live flip control (#39).** `useAssessmentControls()` from `features/assessment/controls.ts` gives
`getValues()`, `patch({ birthDate | ageYears | canton | assessmentDate | immunodeficiencySeverity | safety })` and
`resubmit()`; values go through the same validation and mapping as typed input.

**Mobile image inbox.** `useBookletImageInbox()` from `features/booklet/mobileInbox.ts` is the seam for the mobile
team: `addImages([{ file, name }])` takes images through the same path as a local upload (type, size and page
limits, duplicate detection). There is no pairing protocol and no public upload URL in the frontend.

**Demo booklet fixtures (A to G).** `features/booklet/fixtures/scenarios.ts` holds synthetic structured records for
the scenarios in the spec (combination vaccines, year-only dates, uncertain allergy note, incomplete TBE series,
French notes, wrong page heading, duplicate page). They are used only through the demo adapter, only after the
pharmacist chooses them, and always carry a demo badge. They contain no assessments.

## STEP 3: results, evidence and the backend integration

The results column shows what the engine answered, and nothing more. In order:

1. Lifecycle.
2. Header: what the result is based on, and how valid it is.
3. Summary counts.
4. Restrictions and open information.
5. The engine's follow-up question.
6. One collapsible row per vaccine.
7. The entered facts.
8. The patient information.

The frontend never decides indication, due dose, pharmacy permission, coverage or medical order.

### Integration status (measured on 2026-12-05)

**Tested live against the real engine.** These ran once on 2026-12-05 and both passed. The engine was the
`task/2-engine` branch at `7e51c7c`, with the data pack, at `http://127.0.0.1:8000`; the app was the production build
behind the `vite preview` proxy. The live checks are `e2e/live.spec.ts`:

- Shingles, ZH, age 66, one documented dose. The request carries the vaccine and the dose. The page shows the
  engine's decision id, ruleset version, status, next date, recommendation and pharmacy values. The source drawer
  shows the engine's verbatim quote.
- Assessment date 1 Jan 2027. The engine answers 422 and the page shows the unsupported-date state, with no result.

**Tested only with recorded engine answers.** This covers every other STEP 3 scenario in `e2e/step3.spec.ts`. The
answers are real responses from the same engine and data pack, recorded once into
`src/features/results/fixtures/recorded/` (its README lists the engine commit and the request behind each file) and
served with `page.route`:

- the 14 spec scenarios,
- a conflict case,
- accessibility (axe) in DE and FR,
- privacy.

The timeout, 503, malformed-JSON and missing-evidence cases are built in the test. Unit tests use the contract
examples and the same recordings.

### Contract and view model

- **Contract.** Contract v0.5 is the engine's contract, from #56 (`contracts/openapi.yaml`, branch
  `task/contract-main`). The frontend copy is `src/types/api.ts`. Its `info.version` still reads 0.4.0.
- **Validation.** Every `/api/decide` answer is checked at runtime with Zod (`src/lib/api/schemas.ts`). An answer of
  the wrong shape is a "malformed answer" state, and nothing from it is shown.
- **Optional fields.** Fields asked from the backend but not shipped yet are optional and light up when present:
  - per-source publisher, type, language and dates;
  - T01 row key and verification status;
  - a next-due window;
  - step citations;
  - `dataset_date`.
- **View model.** `toAssessmentResult()` (`src/lib/api/adapters.ts`) turns a `Decision` into the view model in
  `src/features/results/types.ts`. Each vaccine gets six independent dimensions:
  - status;
  - recommendation;
  - pharmacy;
  - coverage on the assessment date;
  - coverage from 1 Jan 2027;
  - the medical-order line.
  The presentation tables (`STATUS_PRESENTATION` and the others) map one engine value to one label and tone. No
  dimension is combined with another to derive a third.
- **Not evaluated.** A requested vaccine that is missing from the answer is "not evaluated", never "up to date".
- **Summary buckets.** They come from the engine's status alone, and each vaccine is counted once.
- **Medical-order line.** It is a display mapping only:
  - coverage `covered_with_medical_order` shows "Ärztliche Anordnung erforderlich";
  - pharmacy `doctor_needed` shows "Ärztliche Abklärung erforderlich";
  - otherwise the line says the service did not supply it separately.
- **Next date.** Shown exactly as supplied. "Overdue" appears only if the engine says so, never inferred from a past
  date.
- **Evidence.** A quote is shown verbatim under "Originaltext der Quelle", in a `lang`-marked blockquote. T01 rows are
  labelled as dataset extracts and `RULE` citations as rule text.
  - Empty quotes are dropped. A conclusion left without any passage is marked as not authoritative.
  - Links are https only, from hosts in the source catalogue or `/api/meta`, opened on click with
    `rel="noopener noreferrer"`.
- **Conflicts.** Shown only when the engine sends `conflicts[]`: both passages, which one it applied, and a label for
  its `precedence_rule` (`lex_superior`, `lex_specialis`; other identifiers are shown as given). No precedence logic
  runs in TypeScript.
- **Engine text.** Reasons, headline, question, options and calculation steps are plain text in the engine's
  language. If that differs from the interface (as in the offline replay), they are labelled with their language,
  never presented as translated.
- **Lifecycle.** The states come from `useAssessment()`:
  - validating and submitting (elapsed seconds; no percentage);
  - a notice after 30 s, and abort plus timed out after 60 s (`API_TIMEOUTS`);
  - failed, cancelled, completed or incomplete;
  - follow-up required;
  - stale.
  Answers that arrive after a cancel, a timeout, a clear, a language switch or a newer request are discarded (request
  id and session generation). Nothing is retried automatically.
- **Stale results.** Any change to age, birth date, canton, assessment date, a safety answer or a record makes the
  result stale at once. It stays readable but marked, and the patient information is disabled until the person is
  assessed again.
- **Patient information.** Built from fixed templates, one per engine value (`features/patient-export`). It contains
  no engine free text and no product names.
  - Its language is chosen independently of the interface. Changing it changes the wording only, never values or
    dates.
  - "PDF exportieren" and "QR-Code anzeigen" are visible but disabled until STEP 4.
- **Booklet reader v0.5.**
  - `counts_for` (the reader's own product-based classification) takes precedence over the table heading, and
    `note` is kept verbatim.
  - `person.birth_date` prefills the birth date as unconfirmed. Pages that disagree give no prefill.
  - A page with `reads` below 2 was transcribed only once, so the agreement check did not run. Every entry from it
    is flagged unclear, excluded from "confirm all clearly readable", and the page is named in a notice.
  - The booklet fetch has no timeout on purpose: a local read can take minutes.

### Backend dependencies (reported on #56 and #2)

1. **No conflict for NE pneumococcal.** The engine returns `conflicts: []`. The T01 disagreement with the pharmacy
   association's overview appears only inside a quote, so the UI shows no conflict and does not build one from quote
   text.
2. **Empty citations.** 12 citations (T01 `National_2027!B5`, from the `canton.<X>.immunodeficiency` rules) have an
   empty `quote` and `url`. The UI drops them; the engine should fill them from the data pack.
3. **`/api/meta` sources.** They lack `page` and `quote`, which the contract's `Citation` requires. The frontend
   accepts both shapes. The contract needs a `Source` schema, or the engine needs to add the fields.
4. **Dose counts as yes/no.** Calculation values render a count of 1 or 0 as "ja/nein" ("Dosen: ja"), an engine i18n
   bug. The UI shows engine text verbatim, so the bug is visible.
5. **Assessment date.** `today` other than 2026-12-05 is refused with 422. The 2027 rules are visible only as
   `coverage.from_2027_01_01`, shown with its own date label. The 1 Jan 2027 demonstration preset says so.
6. **Pharmacy enum.** The contract's pharmacy values have no "not allowed in this canton", so the §14 term "In diesem
   Kanton nicht erlaubt" has no engine value to label. Nothing is invented.
7. **Missing patient fields.** There are no contract fields for:
   - immunosuppressive treatment;
   - a previous severe reaction;
   - allergies;
   - recent infection;
   - occupational or travel reasons;
   - post-exposure;
   - an existing medical order.
   These answers are kept and listed as not sent.
8. **Partial dates.** Year-only and month-only dose dates cannot be sent (`Dose.date` is a full date). They are kept
   and listed as not sent.
9. **Precedence direction.** Applying D03 over D02 as `lex_superior` is an open question on #2.

### Server-side protections (needed in any real deployment)

The frontend avoids storage, URLs and logs for patient data. It sends `cache: 'no-store'` and `credentials:
'same-origin'`, shows no server message text, and has no service worker. **That alone does not make the app secure.**
A deployment also needs:

- HTTPS only, with HSTS.
- CORS restricted to the app's own origin (or no CORS, by serving the API behind the same origin).
- `Cache-Control: no-store` on every `/api/*` response.
- No logging of request bodies, patient facts or booklet images.
- Request size limits and rate limiting.
- A security header set (CSP without inline scripts, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`).

### Translation review (no professional or clinical validation)

- **German terms.** Every German term of the §14 table appears in `de-CH.json`, except "In diesem Kanton nicht
  erlaubt" (see dependency 6). This was checked by script against the locale files.
- **Locale files.** DE, FR and EN have identical key sets, and every engine enum value has a label in all three.
- **Gender-neutral wording.** German pairs the forms ("Patientinnen und Patienten", "Ihre Ärztin oder Ihren Arzt").
  French pairs pharmacists and patients in patient text, but uses the generic "patients" in labels.
- **English medical order.** Professional labels say "medical prescription"; the patient templates say "medical
  order". Both should be checked against the §14 table.
- **Not validated.** The translations are not validated by clinicians or professional translators; the About page
  says so.

### Known limitations

- **Narrow results column.** On wide screens the results sit in a sticky column with its own scrollbar. The rows,
  summary and conflict panel adapt to its width with container queries, but long results mean scrolling inside the
  column.
- **Fixtures in the bundle.** The recorded engine answers ship in the production bundle as separate chunks. They are
  loaded only by the explicit demonstration path.
- **Printing.** It uses a hidden same-origin frame holding a copy of the sheet. PDF and QR are STEP 4.
- **Bundle size.** The main bundle is still over 500 kB.

### Run

```sh
npm run typecheck && npm test                     # types, unit and component tests
npm run build && npx playwright test              # e2e on desktop + phone; live.spec.ts is skipped
# live round trip (engine running on 127.0.0.1:8000 with the data pack):
npm run build
LIVE_API=1 VITE_API_PROXY_TARGET=http://127.0.0.1:8000 npx playwright test e2e/live.spec.ts --project=desktop
```

## Evidence lens (#80): from an entry to its place in the booklet image

In section 2, "Show in booklet" on an entry opens its page image with the entry's region highlighted (above the
table, sticky on wide screens), and a panel with each value, what the reader originally read, the pharmacist's review
of it (confirm, correct, unreadable, unknown), how precisely its location is known, and "Locate manually". Everything
runs in the browser, in memory, without any new AI or OCR service.

What is shown, and why it can be trusted:

| Location state | When | Shown as |
|---|---|---|
| exact field location | OCR tokens matched the value exactly and unambiguously (labelled demo data only, today) | box on the value |
| whole entry only | the reader returned a `crop` row box (today's reader: a vision model's estimate) | box on the row, labelled "estimated by the booklet reader, not checked" |
| several possible places | the same text appears more than once | every place dashed, none chosen |
| page known, location unavailable | no box, an all-zero box, a box outside the image, or a photo with an EXIF rotation | the page without a box, with the reason |
| location unavailable | the page image was removed or replaced | an honest "image no longer available" |
| marked by pharmacist | the pharmacist drew a rectangle | box labelled as such; a mark never confirms a value |

- **No invented coordinates.** A box is a region the reader supplied, an existing OCR token box (or the union of
  tokens that matched exactly), or a rectangle the pharmacist drew. No fuzzy matching; duplicates are never resolved
  by picking the first.
- **Image and overlay share one transform.** The page is an `<img>` (the browser applies EXIF orientation) with an SVG
  on top whose `viewBox` is the image's own pixel size, inside one element with one CSS transform for fit, zoom, pan,
  rotation and the expanded view (`viewer/viewTransform.ts`; alignment is checked in Vitest and in Playwright at
  several window sizes and zoom levels).
- **Rotated photos.** The reader does not say which pixel frame its box refers to, and the backend does not apply
  EXIF orientation. A photo whose EXIF orientation is not 1 therefore shows no reader box (`lib/orientation.ts` reads
  the tag locally). Mapping helpers for all 8 orientations and for affine/projective transforms exist for a reader that
  sends its frame.
- **Corrections.** Booklet readers freeze what they read in `meta.reading`; a correction is shown next to the
  original reading. A correction goes through the form, so the last result turns stale and must be assessed again;
  marks and per-field confirmations do not touch the form. OCR confidence, location precision and verification are
  shown separately.
- **Privacy.** Images stay object URLs of the in-memory image store; lens state (selection, marks with the image hash
  they belong to, review state, demo evidence) lives in a provider inside the assessment page and goes with "Clear
  assessment". Nothing is stored, logged, sent or put into the patient export.
- **Demo.** "Load synthetic demo page" (section 2) draws a labelled synthetic booklet page in the browser and adds six
  demo entries (one per location state) and an allergy note. Its token boxes are the true boxes of the drawn text by
  construction (`fixtures/syntheticBooklet.ts`). Real reader output is never replaced by demo data.

What the reader would need to send for more precise evidence (no contract change has been made): field boxes (date,
product, dose) per entry; the size of the image it read and the EXIF orientation it applied (or that the box refers to
the displayed frame); for double pages read one half at a time, which half a box refers to. Until then the lens shows
the row box or no box. How often today's reader returns a usable box is measured by `eval/booklet_boxes.py` (#82), not
claimed here.

## Contract mapping (frontend model -> API contract)

Provisional frontend models (`features/assessment/model.ts`): `AssessmentInput`, `VaccinationRecord`,
`SafetyAnswer`, `DynamicQuestion`, all validated with Zod. `lib/api/assessmentAdapter.ts` maps the form to the
contract's `DecideRequest` and reports what it cannot send (`previewUnsent`), shown in section 5.

| Frontend | Contract | Notes |
|---|---|---|
| `assessmentDate` | `today` | the backend decides the ruleset |
| `canton` | `patient.canton` | |
| `birthDate` / `ageYears` | `patient.birth_date` / `patient.age_years` | age only when there is no birth date |
| `historyStatus` | `patient.vaccination_record_available` | complete, partial -> true; none documented -> false; unknown -> null |
| records (verified or needs review, exact date, core category) | `patient.history[]` | `vaccine` via `CORE_TO_CONTRACT`, `product` = name as written, `source` booklet or pharmacist, `confirmed` = verified |
| records with month, year or unknown date | **not sent** | `Dose.date` needs a full date: question to the backend on #2 |
| antigen components, dose annotation | **not sent** | no field in `Dose` yet |
| historical categories (MMR, hepatitis, HPV, polio, Hib, other) | **not sent** | no contract id |
| `safety.pregnancy` | `patient.pregnant` | unanswered or Unknown -> null |
| `safety.immunodeficiency` + degree | `patient.immunodeficiency` | No -> none; Yes + moderate or severe -> that; else null |
| `safety.wound_tetanus` | `patient.injury` | |
| `safety.exposure_risk` | `patient.contact_with_risk_persons` | |
| `safety.chronic_conditions` + codes | `patient.conditions` | codes from `/api/meta` |
| immunosuppressive treatment, severe vaccine reaction, allergies, recent infection, occupational/travel, post-exposure, medical order | **not sent** | no contract field yet; shown in section 5 |
| booklet notes (e.g. allergy "Penicillin?"), booklet birth date | not in `BookletRead` | the demo adapter provides them; asked on #2 |
| `vaccines` | `vaccines` | [] = all 8 |

## Privacy architecture

The app handles health facts about a real person at the counter, so it is built to forget them.

- **Memory only.** The assessment (form values, history rows, answers, results) lives in React state. Closing or
  reloading the tab, or **Clear assessment**, removes it. TanStack Query keeps no cache on disk and has no persistence
  plugin.
- **One stored value.** `localStorage` holds exactly one key, `vaxguide.language` (`de-CH`, `fr-CH` or `en-CH`).
  `src/lib/security/preferences.ts` enforces an allow-list: writing any other key throws, and a blocked storage
  (private mode) is ignored. Nothing uses `sessionStorage`, IndexedDB or cookies.
- **No data in the URL.** Views switch in state, never through the router, query string or hash. The skip link
  moves focus without changing the hash.
- **No third parties.** Fonts and icons are bundled (Source Sans 3 via `@fontsource`, Lucide). There is no analytics,
  CDN or external request. API calls go to the same origin with `cache: 'no-store'`.
- **No real patient data in the repo.** Examples and the replay recording are fictional.
- **Checked by tests.** `src/tests/privacy.test.tsx` renders the whole app, fills the form, switches language and
  views and submits, then asserts that only `vaxguide.language` was written. `e2e/app.spec.ts` repeats this in a
  real browser after a full flow and also asserts that the URL stays bare, no history entries are added and no
  request leaves localhost.

## Languages (i18n)

German (`de-CH`, default), French (`fr-CH`) and English (`en-CH`). The switcher changes only the interface language:
entered values stay. `<html lang>` follows the choice, and the choice is the only thing stored.

To add or change text:

1. Add the key to **all three** files in `src/i18n/locales/`. `src/tests/i18n.test.ts` fails if the key sets differ,
   a string is empty, or the `{{variables}}` differ between languages.
2. Use it with `const { t } = useTranslation(); t('section.key')`. For counts, add `key_one` and `key_other`
   and call `t('key', { count })`.
3. Validation messages are stored as keys (for example `validation.cantonRequired`) and translated when shown, so
   they switch language with the rest of the page.
4. Text that comes from the engine (reasons, quotes, question text) is shown as the engine sent it, in the language
   sent with the request.

Swiss conventions the tests check or reviewers expect:

- Swiss German spelling: **"ss", never "ß"** (for example "Schliessen", "mässig"). Tested.
- Compulsory health insurance is **"Grundversicherung (OKP)"** in German, **"Assurance obligatoire des soins (AOS)"**
  in French and **"Compulsory health insurance"** in English. Tested.
- Dates show as `05.12.2026` in all three languages and are formatted in UTC, so the day never shifts with the
  computer's timezone.
- French uses the typographic apostrophe (’) and guillemets « ».
- The translations have not been validated by clinicians; the About page says so.

## Integration dependencies

The frontend follows the API contract in `../contracts/` (`openapi.yaml` plus `examples/`), maintained on the
`task/contract` branch. Changing it is a team decision on the contract issue, then one PR that updates the contract
and both sides.

| Endpoint | Used by | Status |
|---|---|---|
| `GET /api/meta` | Reference sources view, source catalogue for evidence links, safety conditions | in the contract; recorded answer in `src/features/results/fixtures/recorded/meta.json` (its `sources` lack `page` and `quote`, see STEP 3) |
| `POST /api/decide` | Assessment results, evidence, conflicts, the follow-up question | in the contract v0.5 (`decide.request.json`, `decide.success.json`, `error.json`); tested live on 2026-12-05 (STEP 3) |
| `POST /api/booklet/read` | Booklet reader, one call per page image (JPG, PNG; no PDF in the contract) | in the contract (`booklet.success.json`) |
| `POST /api/voice/transcribe` | Voice input | **not in the contract yet**: shape assumed from the voice PR, see `src/lib/api/voice.ts`; the optional voice panel probes this route once and stays hidden on 404/501 |

Error handling: a JSON body `{ "error": { "code", "message", "field" } }` becomes an `ApiError` and, when `field`
names a form field, an inline error. A network failure, a proxy HTML page (502) or an empty body becomes "service not
reachable".

What the frontend deliberately does **not** do: decide eligibility, apply cantonal permissions, compute insurance
coverage or quote official documents. Anything that needs source documents belongs to the backend.

## PWA

The app is prepared to be installed: `public/manifest.webmanifest`, an SVG icon and a theme colour are in place.
There is **no service worker**: nothing is cached for offline use, which also keeps old builds and responses out of
the browser.

## Licences

The frontend code is part of this repository. Third-party code and assets it ships or builds with:

| Package | Licence | Use |
|---|---|---|
| `@fontsource/source-sans-3` (Source Sans 3, Adobe) | SIL Open Font License 1.1 | bundled typeface |
| `lucide-react` | ISC | icons |
| `react`, `react-dom` | MIT | UI |
| `react-hook-form`, `@hookform/resolvers` | MIT | forms |
| `zod` | MIT | validation |
| `i18next`, `react-i18next` | MIT | translations |
| `@tanstack/react-query` | MIT | request state |
| `tailwindcss`, `@tailwindcss/vite` | MIT | styling |
| `vite`, `@vitejs/plugin-react` | MIT | build (dev only) |
| `typescript` | Apache-2.0 | type checking (dev only) |
| `vitest`, `jsdom`, `@testing-library/*` | MIT | tests (dev only) |
| `@playwright/test` | Apache-2.0 | end-to-end tests (dev only) |
| `@axe-core/playwright` | MPL-2.0 | accessibility checks (dev only) |

Licences were read from each package's `package.json` in `node_modules`. Re-check after upgrading:

```sh
node -e "const p=require('./package.json');for(const n of Object.keys({...p.dependencies,...p.devDependencies}))console.log(n,require('./node_modules/'+n+'/package.json').license)"
```
