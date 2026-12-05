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

## Additions (v0.2, 5 Dec, all optional and additive)

- `Patient.severe_vaccine_reaction`, `Patient.acute_illness`, `Patient.egg_allergy`: the contraindications of the
  plan (D01 p43, 5 c). Anaphylaxis gives pharmacy rule `contra.anaphylaxis`; a severe acute illness postpones a due
  dose (recommended rule `contra.acute_illness`).
- `Question.input: "date"`: the answer is a date. Field `last_dose.<vaccine>` asks for the last dose when the record
  shows none; the counter adds `{vaccine, date, source: "patient", confirmed: true}` to `patient.history`, and the
  option `unknown` sets `vaccination_record_available` to false (`examples/decide.last_dose_question.json`).
- `VaccineDecision.next_if_given_today`: the next dose date if the due dose is given today, with its own calculation
  step and citation. Calculation steps may carry `citations`.
- `VaccineDecision.status_text`: the status line with the clause a doctor case adds (OKP order, contraindication)
  and, for a catch-up or a booster whose date has passed, since when it is due.
- `VaccineDecision.status_note`: the code of that clause (`order_pregnancy`, `order_unknown_status`, `order_catchup`,
  `order_post_exposure`, `contra_anaphylaxis`, `contra_acute`, or null), so the counter can colour the status chip.
- Pharmacy value `due_later` (rule `contra.acute_illness`): the canton allows the vaccination, but not today.
- `Patient["last_dose.<vaccine>"]`: the date question may also be answered as a patient fact (a date, or `unknown`);
  the engine reads it as the history entry or the unknown status described above.
- The status enum lists `on_request`, which the engine already returned.
