# Contracts between backend and frontend

Created after the case reveal by the backend and frontend owners together:

- `openapi.yaml`: the endpoints, request and response shapes.
- `examples/*.json`: real-looking requests and responses per endpoint (`decide.*`, `ask.*`, `booklet.success.json`,
  `error.json`) that the frontend builds against and the backend tests check.

A change to the contract is a `DECISION` on its issue, agreed by both owners, then one PR that changes the contract,
the examples and both sides together.

The current version is **0.5.0** (`openapi.yaml`), described by v0.1 below plus the changes in v0.2 to v0.5.

## First contract (v0.1, 4 Dec)

- `openapi.yaml`: `GET /api/meta`, `POST /api/decide`, `POST /api/booklet/read`.
- `examples/decide.request.json` and `examples/decide.success.json`: the reference case (55 years, ZH, flu and
  shingles, immunodeficiency unknown). The engine returns the one question that changes the answer.
- `examples/booklet.success.json` (synthetic), `examples/error.json`.
- Three verdicts per vaccine, each with its own citations: `recommended` (plan 2026), `pharmacy` (canton),
  `coverage.today` and `coverage.from_2027_01_01` (OKP). `status` is the one line the pharmacist reads first.
- `value`, `rule_id` and citations never depend on `language`; only `reason`, `label`, `headline` and question text do.
- No data pack content in this repo: the backend reads the pack from `DATAPACK_DIR` in `.env`.

## Changes in v0.2 (4 Dec, engine 697f871)

- `language` is `de`, `fr` or `en`. `it` now returns 422 (`field: language`): the frontend language picker drops it.
- The question can be `pregnant` (asked from 16 to 49 when an unknown pregnancy changes a verdict) and `due_date`
  (free input, no options; replaces the `pregnancy_week` question because the RSV window and the first trimester are
  counted in days).
- `birth_date` is also asked when the age at the last dT dose decides the interval.
- Condition codes, as listed by `/api/meta`: `heart_failure_covid` (NYHA II to IV with NT-proBNP above 125 pg/ml, or
  cardiomyopathy) is new; `post_mi_or_resistant_hypertension` is split into `post_mi`, `mi_last_12_months` and
  `resistant_hypertension`; `stroke_or_neuromuscular` into `stroke` and `neuromuscular_breathing`.
- A dose with `source: patient` counts for the history but not as a vaccination record.
- New patient fact `heart_failure_covid_criterion` (boolean or null) and question of the same name, yes/no options:
  with heart failure, COVID-19 counts only with NT-proBNP above 125 pg/ml or a cardiomyopathy, so unknown is asked.
- Input is type-checked: `age_years` 0 to 120 and `pregnancy_week` 1 to 42 (whole numbers), booleans, lists and history
  entries; anything else returns 422 with the field. An unexpected server error returns 500 in the same error shape.
- New `rule_id` values appear in verdicts (for example `unknown.pregnant`, `dtp.rec.immuno_unknown`,
  `canton.<X>.assumed`, `okp.not_due`); values and statuses are unchanged.

## Changes in v0.3 (5 Dec, engine b3f683d)

- History entries take product names and booklet spellings as `vaccine` (Boostrix, Revaxis, DiTePer, Infanrix hexa,
  FSME-Immun, Encepur, Efluelda, Comirnaty, Spikevax, Shingrix, Pneumovax 23, Menveo and others; `product` is tried
  when `vaccine` does not resolve). Vaccines outside the eight (MMR, Priorix, Engerix-B, Twinrix, Gardasil, Bexsero,
  travel vaccines) are accepted and count for nothing; `other` is the id for any such entry. A name the engine cannot
  place returns 422 with `field: patient.history[i].vaccine`: the confirm screen shows it on that row.
- `confirmed: false` entries are no longer ignored. The engine evaluates the request with and without them; verdicts
  that differ are `needs_info` (`rule_id: unknown.history_confirmed`) and the question can be
  `history[i].confirmed` (text names the entry and its date; options `true` = confirm, `false` = remove the entry).
- Unknown keys in the request, the patient or a history entry return 422 with the field (a misspelt `pregnent` would
  otherwise be dropped). `language` must be a string, `vaccines` a list (null or [] = all eight), `product_has_ipv` a
  boolean or null.
- New `rule_id` values: `unknown.history_confirmed`, `men.rec.age_at_dose` (asks `birth_date`), `rsv.rec.65_high`
  with `due_later` on the 65th birthday, `dtp.table4.16_24_six_doses`. Values and statuses are unchanged.


## Changes in v0.4 (5 Dec, engine 766d373)

- New endpoint `POST /api/ask` (`AskRequest`, `AskResponse`; `examples/ask.request.json`, `examples/ask.success.json`).
  It reads a counter question in German, French or English into patient facts, with the words each fact came from
  (`read.evidence`, as typed, for underlining), and returns the same `Decision` as `/api/decide` once canton and age
  are known (`missing` lists them otherwise). To answer its question, send the same `question` again with the answered
  fact in `patient`; a fact in `patient` wins over the text.
- The reader never guesses a fact. A condition named without its grade (diabetes, asthma, COPD, heart failure, kidney
  disease, cancer) or a wound without its kind is listed in `read.open` and evaluated at each candidate; verdicts that
  differ are `needs_info` and the question asks for the grade (`conditions`, options = the grades that change a
  verdict plus `none`) or the kind (`injury`, options `clean_minor`, `other_wound`). For `none`, send
  `read.patient.conditions` unchanged; for any other option, add its code.
- A dose date stated as a year, a month, "vor 12 Jahren" or "mit 25" is a period in `read.dates`; when its two ends
  give different verdicts, the question is `history[i].date` (free date input).
- A birth year without its day ("Jahrgang 1961", "née en 1961", "born in 1961") is `read.birth_year`
  ([first day, last day]); `read.patient.birth_date` holds 1 January. When the two ends give different verdicts, those
  cells are `needs_info` (`rule_id: unknown.birth_date`) and the question is `birth_date` (free date input). A stated
  age wins over the year.
- `read.out_of_scope` names vaccines outside the eight (yellow fever, hepatitis, HPV, MMR, MenB, travel vaccines); the
  answer says the tool does not cover them. `recognised: false` means nothing in the text was a vaccine, a patient fact
  or a vaccination question; `decision` is null.
- Open cells from the reader carry `rule_id` `unknown.condition_grade`, `unknown.injury_kind`,
  `unknown.history_date` or `unknown.birth_date`. New engine `rule_id` `men.rec.teen_done` (MenACWY dose from age 11 already given:
  `not_recommended` with a "done" reason, like PCV and RSV). Values and statuses are unchanged.
- A T01 citation quote is the cantonal table row's own cells under the sheet's column names
  (`Pharmacist may vaccinate: ...; Min. age: ...; Prescription needed: ...; Vaccine-specific note: ...`); the table is
  an English summary that the pack provides, so label it as the table, not as the law's wording. The cantonal min-age
  reason is in the request language and no longer carries the table's English note (it is in the quote).
- When a verdict was evaluated both ways for an unknown fact, `calculation` lists only the steps both readings share,
  plus one `unknown.*` step per open fact; it never shows one reading's value as a fact.
- `/api/meta` adds the condition code `asthma` (bronchial asthma, influenza risk, D01 p25 / D02 p7). Read the list
  from `/api/meta`.
- `Citation.url` is the original document from the pack's source metadata, and PDF links end in `#page=N`, the cited
  page. The `history[i].confirmed` question names the vaccine by its label, not its id.

## Changes in v0.5 (5 Dec, engine 3974326)

- Patient takes five more optional facts, all null = unknown: `birth_month`, `pregnancy_day`, `covid19_infection`,
  `immunodeficiency_present` and `pertussis_this_pregnancy` (see `Patient` in openapi.yaml). `/api/ask` fills them from
  the question; a client that never sends them keeps working.
- `/api/booklet/read` is implemented. Each entry adds `counts_for` (the vaccine the dose counts for) and `note`; the
  read adds `person` (birth date and canton as printed) and `reads` (how many independent transcriptions were compared;
  a disagreement makes the entry unclear). Without a configured reader it answers 502 `reader_unavailable`.
- Values and statuses are unchanged. A dose already given in this pregnancy gives `status: up_to_date` for dTpa.
