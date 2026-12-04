# Eval cases: values still to source

For Bora, with the data pack open. Fill each value in the named case file (`expected`, and `sources` with page or
table cell), then set `"status": "ready"` and clear `needs`. Rules: values only from the documents, never from the
engine's output; quotes under 15 words (this repo goes public on Sunday); pages and table cells preferred.

Cases already `ready` come from backend tests on `origin/task/2-engine` (see each file's `origin`), from
`docs/CASE.md`, or from `docs/VOICE.md`. Cases whose `origin` is `test_engine.py` or `test_repro_findings.py` ran on
the engine's invented cantonal table: only federal axes were copied, and a check against the real documents
would make them stronger (optional, after the list below).

## D01 Swiss vaccination plan 2026

- `persona/persona-01-flu-67-zh`: flu recommendation at 67, healthy (p. 15, 1.5 c).
- `persona/persona-05-tetanus-45-unknown-history`: dT recommendation at 45 with unknown status (Tabelle 4, note 3).
  The sourced twin `trap/trap-pack-c11` is 60.
- `persona/persona-04-pregnant-31-rsv-pertussis`: pertussis (dtp_booster) in pregnancy when the week is unknown
  (p. 26, 3.1 g: up to 14 days before term). Decide whether the recommendation must stay open.

## D02 KLV Art. 12a reference document (1 Jan 2027)

- `persona/persona-01-flu-67-zh`: flu coverage today and from 1 Jan 2027 at 67 (4.6, pp. 6-7).
- `persona/persona-03-zoster-55-vd-methotrexate`: zoster coverage at 55 with moderate immunodeficiency (p. 19).
  Neighbours: `counter/counter-source-06-zoster-50-moderate-vd` (VD, 50: M/M) and `counter/counter-pack-c2`
  (ZH, 55: M/M).
- `persona/persona-05-tetanus-45-unknown-history`: dT coverage at 45 with unknown status (pp. 4-5).
- `trap/trap-min-age-16-today-zh`: flu coverage on the 16th birthday.

## D03 Commentary on the KLV changes

- `persona/persona-01-flu-67-zh`: what an unknown vaccination record means for coverage from 1 Jan 2027 (p. 3).
- `trap/trap-min-age-16-today-zh`: minimum age for pharmacy billing, exactly 16 (p. 3).

## D05 RSV bulletin 2026

- `persona/persona-04-pregnant-31-rsv-pertussis`: confirm that with the pregnancy week unknown, the maternal RSV
  recommendation cannot be decided (p. 4). Already checked: the recommendation must stay open (needs_info).

## T01 Cantonal table (frozen 2 Dec 2026)

- `persona/persona-01-flu-67-zh`: ZH influenza row (pharmacy at 67).
- `persona/persona-03-zoster-55-vd-methotrexate`: VD zoster row with an immunodeficiency (first dose by a doctor?
  general exclusions?).
- `persona/persona-04-pregnant-31-rsv-pertussis`: ZH RSV and dT rows in pregnancy.
- `persona/persona-05-tetanus-45-unknown-history`: ZH dT row, unknown status.
- `trap/trap-min-age-16-today-zh`: ZH influenza minimum age, and whether "from 16" includes the 16th birthday.
- **New case needed:** the pack says some cantonal texts contradict pharmaSuisse (D04) on purpose. Pick one such
  row (canton x vaccine), note both texts' page or cell, and add a `trap/trap-conflict-<canton>-<vaccine>` case with
  the answer the precedence rule gives (cantonal text wins over pharmaSuisse, CASE.md). The current conflict trap,
  `trap/trap-source-29-flu-68-ti`, covers a cantonal note against a federal document only.

## D04 pharmaSuisse overview (11 Nov 2026)

- The conflicting row for the new conflict case above.

## Decisions (not documents)

- `trap/trap-unconfirmed-booklet-dose`: what should `/api/decide` do with a dose marked `confirmed: false`, ask to
  confirm it or ignore it? Ask jr, then fill `expected` and `expected_question_field`.
- `persona/persona-08-unasked-name-and-insurance`: the expected outcome is HTTP 422 for unknown patient fields
  (VOICE.md). The case format needs a field for an expected error before the harness can score it.
- Year-only or unclear dates in the text a pharmacist types are read by `/api/ask` (engine commit a3ec3e6), not by
  `/api/decide`. Cases for that need their own format (input text, expected facts); none yet.
- `persona/persona-01-flu-67-zh`: VOICE.md expects "no follow-up question", but with the vaccination record not
  answered the sourced behaviour (`trap/trap-source-20-flu-68-record-unspecified`) is to ask for it. Efe decides
  whether the persona should state "has a booklet".
