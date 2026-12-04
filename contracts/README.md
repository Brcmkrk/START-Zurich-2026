# Contracts between backend and frontend

Created after the case reveal by the backend and frontend owners together:

- `openapi.yaml`: the endpoints, request and response shapes.
- `examples/success.json` and `examples/error.json`: real-looking responses the frontend builds against before the
  backend endpoint exists.

A change to the contract is a `DECISION` on its issue, agreed by both owners, then one PR that changes the contract,
the examples and both sides together.

## Current contract (v0.1, 4 Dec)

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
