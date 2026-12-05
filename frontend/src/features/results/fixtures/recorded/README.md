# Recorded engine responses for STEP 3 (#57)

These are real answers from the decision engine. They were recorded on a local server and are meant as frontend test fixtures. All patients are fictional.
The citations hold the engine's verbatim source quotes, the same practice as `contracts/examples` and
`frontend/src/features/replay/recordings`.

## Provenance

| | |
|---|---|
| Engine | `origin/task/2-engine` at `7e51c7ca95caca6b1af0950f9c8a5d0e96430173` (2026-12-05 09:37 +0100, "backend: reader round twelve (relative sentences, home town, relative-day doses, record wording)") |
| rules_version | `datapack-2026-12-02 / engine 0.1.0` (identical in every decision) |
| Contract | `origin/task/contract-main` at `63d847b` (PR #56 "the engine's contract on main (v0.5)"). The file's `info.version` still reads `0.4.0` |
| Recorded | 2026-12-05 11:51 machine time (+03:00), which is 09:51 CET |
| Data pack | `DATAPACK_DIR` pointed to a local copy outside the repo (the cantonal table loaded; /api/decide did not answer 503) |
| Decision log | `DECISION_LOG` not set, so the server logged no patient facts |

The engine ran locally with the standard-library server and no extra packages (`python -m navigator.server --port 8000`
in `backend/`, with `DATAPACK_DIR` set). It listened on `http://127.0.0.1:8000` (GET /api/meta, POST /api/decide).
A small script kept outside the repo sent the requests and checked every answer against the contract schemas.

## Files

Each scenario has `<name>.request.json` and `<name>.<lang>.decision.json`, or `.error.json` for a non-200 answer. For fr
and en the request file is `<name>.<lang>.request.json`. `meta.json` is one GET /api/meta answer. The error file is the
verbatim body. The HTTP status (422) appears only in this README.

## Scenario choices (what was sent)

Every request sends `today` and `language` explicitly (default `2026-12-05`, `de`). Facts that are not listed were not sent,
so the engine treats them as unknown (null). Dose entries carry `source: booklet, confirmed: true`.

| # | Name | Request |
|---|---|---|
| 1 | `tbe-2008` | BE, birth_date 1979-08-23 (47). TBE history: basic series 2004-03-10, 2004-04-14, 2005-03-08 and booster 2008-05-20 (product FSME-Immun). The basic doses are needed because the engine's TBE rule counts doses: with 3 or more it computes the booster as last dose + 10 years, and with 1 it treats the dose as the first dose of a basic series. vaccines [tbe] |
| 1x | `tbe-2008-single` (extra) | The same patient with only the 2008-05-20 dose, to show what happens without the basic doses |
| 2 | `tbe-two-doses` | BE, birth_date 1979-08-23. TBE 2020-04-02 and 2020-05-04 (Encepur). vaccines [tbe] |
| 3 | `zoster-first-dose` | ZH, age_years 66. herpes_zoster dose 2026-10-15 (Shingrix). vaccines [herpes_zoster] |
| 4 | `dt-2004` | SG, birth_date 1974-11-02 (52). One dose `dT` 2004-09-07 (Td-pur). The year-only "1977" entry **was not sent**: `Dose.date` is `format: date` (a full YYYY-MM-DD) and the engine refuses partial dates on /api/decide (only /api/ask reads year-only dates as a period). vaccines [dtp_booster] |
| 5 | `allergy-note` | AG, age_years 58, immunodeficiency none, conditions [], vaccination_record_available true, history []. vaccines [influenza, tbe]. The "Penicillin?" allergy note has no field in `Patient` (additionalProperties false), so it is not in the request |
| 6 | `ne-pneumococcal` | NE, age_years 70. The T01 NE pneumococcal row has no age limit ("Not in cantonal list"), and 70 is in the D01 65+ recommendation. vaccines [pneumococcal] |
| 7 | `unknown-status` | BE, age_years 55, vaccination_record_available false, history []. All 8 vaccines, listed explicitly |
| 8a | `pregnant` | ZH, age_years 32, pregnant true, pregnancy_week 33 (no due_date). All 8 |
| 8b | `immunodeficiency-severe` | ZH, age_years 60, immunodeficiency severe. All 8 |
| 9 | `date-2027` | The scenario 3 request with today 2027-01-01 |
| 10 | `zoster-first-dose` de / fr / en | Scenario 3 in three languages: `zoster-first-dose.request.json` (de), `.fr.request.json`, `.en.request.json`, and three decision files |
| x | `conflict-ti` (extra) | TI, age_years 70, immunodeficiency none, conditions [], record true, nursing_home_resident false, history []. vaccines [influenza, pneumococcal]. One of the two request shapes that make the engine emit `conflicts[]` |
| x | `conflict-dt-wound` (extra) | ZH, birth_date 1974-11-02, immunodeficiency none, dt_basic_complete true, injury other_wound, dT 2014-09-07. vaccines [dtp_booster]. The other conflict shape |

Ages under 50 with `pregnant` unknown open a pregnancy branch in the engine (16 to 50). In scenarios 1 and 2 this is what
leaves pharmacy and coverage 2027 open.

## Results (one line each: status / recommended / pharmacy / coverage today / coverage 2027 / next_due / question)

- **tbe-2008**: info_missing / recommended (tbe.rec.resident) / needs_info (unknown.pregnant) / covered_with_medical_order / needs_info / next_due **2018-05-20** (in the past) / question `immunodeficiency`. Calculation "Dosen: 4; letzte Dosis: 20.05.2008; nächste: 20.05.2018"
- **tbe-2008-single**: info_missing / recommended / needs_info (unknown.pregnant) / covered_with_medical_order / needs_info / next_due **2008-06-20** (the 2008 dose is read as the first dose of a basic series) / question `immunodeficiency`
- **tbe-two-doses**: info_missing / recommended / needs_info (unknown.pregnant) / covered_with_medical_order / needs_info / next_due 2020-10-02 (third basic dose, 6 months after the first) / question `immunodeficiency`
- **zoster-first-dose (de, fr, en)**: due_later / recommended (hz.rec.age65) / needs_info (canton.ZH.immunodeficiency) / **not_covered (okp.not_due**: no dose is due today) / needs_info (okp.art4a_1bis.immuno) / next_due 2026-12-15 / question `immunodeficiency`. Every value, rule_id and citation is identical across de/fr/en; only the text differs
- **dt-2004**: info_missing / recommended (dtp.rec.25_64; reason "Letzte Dosis 07.09.2004, Intervall 20 Jahre: fällig seit 07.09.2024") / needs_info (canton.SG.immunodeficiency) / covered_with_medical_order / needs_info (unknown.dt_basic_complete) / next_due **null** / question `immunodeficiency`. The calculation step "Grundimmunisierung offen: Auffrischung und Nachholimpfung beide geprüft" (unknown.dt_basic_complete) shows that the basic series is still open, which the missing 1977 entry might have settled
- **allergy-note**: influenza on_request / optional_on_request / allowed (canton.AG.influenza) / needs_info / needs_info / – ; tbe catch_up / recommended / allowed / covered_with_medical_order / covered_pharmacy / next_due 2026-12-05. Question `nursing_home_resident`. coadministration same_visit_ok
- **ne-pneumococcal**: doctor_needed / recommended (pcv.rec.age65) / doctor_needed (canton.NE.pneumococcal.not_listed) / covered_with_medical_order (okp.before_reform) / covered_with_medical_order (okp.canton_not_pharmacy) / next_due null / no question. **`conflicts` is present but empty (`[]`)**
- **unknown-status**: 7 vaccines info_missing; dtp_booster doctor_needed (rec dtp.rec.unknown_status, pharmacy dtp.unknown_status.serology). Pharmacy needs_info (canton.BE.healthy_only) for the other seven. tbe next_due 2026-12-05. Question `conditions` (42 options, 23 verdicts change)
- **pregnant**: influenza, covid19 and dtp_booster doctor_needed (recommended in pregnancy; pharmacy canton.ZH.pregnancy; 2027 okp.art4a_1bis.pregnancy). tbe, herpes_zoster, pneumococcal, meningococcal_acwy and rsv info_missing; every pharmacy verdict is doctor_needed. rsv recommended needs_info (rsv.maternal.window, "Woche 33+x: der Geburtstermin bestimmt den genauen Tag"), today needs_info, 2027 not_covered. Question `conditions`, not `due_date`
- **immunodeficiency-severe**: influenza, covid19, herpes_zoster (hz.rec.age18_severe) and pneumococcal (pcv.rec.risk) doctor_needed. tbe, dtp_booster, meningococcal_acwy and rsv info_missing. Every pharmacy verdict is doctor_needed (canton.ZH.immunodeficiency). Question `conditions`
- **date-2027**: HTTP **422** `{"error": {"code": "invalid_input", "message": "This prototype evaluates the case date 2026-12-05 only.", "field": "today"}}`
- **conflict-ti**: influenza and pneumococcal both due_now / recommended / allowed / covered_with_medical_order / covered_pharmacy / no question. Each has 1 conflict: winner D03 p3 §2.1 ("… bei Versicherten ab 16 Jahren ohne ärztliche Anordnung"), loser T01 "Cantons TI" row ("… Vaccine and act paid by patient."), precedence_rule `lex_superior`
- **conflict-dt-wound**: booster_due / recommended (dtp.wound.high_risk) / allowed / covered_with_medical_order / covered_pharmacy / next_due 2024-09-07 / no question. 1 conflict: winner D03 p4 §2.1 (tetanus prophylaxis after injury without a medical order), loser D02 p4 §4.1, precedence_rule `lex_superior`

## Observations

- **Conflicts.** Only the two extra requests return a non-empty `conflicts[]`. **NE + pneumococcal does not.** The key
  is present as `[]`. The T01 disagreement with pharmaSuisse appears only inside the T01 citation's quote text
  ("… The pharmaSuisse overview (11.11.2026) shows it as allowed; cantonal text prevails"), with no winner, loser or
  precedence_rule. In this engine a conflict comes from one of three places: a canton whose table note says the patient pays (only TI)
  when 2027 coverage is covered_pharmacy; the dT wound rule (D03 over D02); or a dT dose given before 25 (D01 over D02, `lex_specialis`).
- **Calculation**: present in every decision (1 to 3 steps). **next_due** is set in tbe-2008 (2018-05-20),
  tbe-2008-single (2008-06-20), tbe-two-doses (2020-10-02), zoster-first-dose (2026-12-15), allergy-note tbe and
  unknown-status tbe (2026-12-05), and conflict-dt-wound (2024-09-07). **Question** in every decision except
  ne-pneumococcal, conflict-ti and conflict-dt-wound.
- **Status hides an overdue booster.** tbe-2008 has status `info_missing` and next_due 2018-05-20, which is in the past. The
  booster being due shows only in next_due and the calculation, because pharmacy is open. The frontend should not read
  "nothing due" from the status.
- **Pharmacy rule_id differs from the question.** In scenarios 1 and 2 the pharmacy verdict has rule_id `unknown.pregnant`, but the question is
  `immunodeficiency`. The engine asks the single most decisive fact, so the other open fact (pregnancy) is not asked yet.
- **Dose counts 0 and 1 render as no and yes.** Calculation values read "Dosen: ja" / "doses: yes" / "doses: oui" for one dose
  and "Dosen: nein" for none. One dose: tbe-2008-single, zoster-first-dose de/fr/en, conflict-dt-wound. No doses:
  allergy-note, unknown-status, pregnant and immunodeficiency-severe (tbe, herpes_zoster, meningococcal_acwy). `i18n.VALUE` is keyed by
  True/False, and Python treats 1 == True and 0 == False. This is an engine display bug (for #2 / jr), not a contract issue.
- **Empty citation.** Every pharmacy verdict with a `canton.<X>.immunodeficiency` rule (dt-2004, zoster-first-dose de/fr/en,
  immunodeficiency-severe ×8) contains a T01 citation with section `National_2027!B5`, **quote "" and url ""**. The
  engine hard-codes it (`sources.T01_DOCTOR_CASES`) instead of reading the cell. The cell has text in the data pack
  ("Immunodeficiency; unknown vaccination status without vaccination record; pregnancy; live vaccines …"). The frontend
  should handle an empty quote ("missing evidence"), and the engine should fill it.
- **Short loser quote.** In conflict-dt-wound the loser quote is a heading only ("Tetanus-Prophylaxe bei Verletzungen:").
- **Single 2008 TBE dose.** Sent alone, the 2008-05-20 dose reads as the first dose of a basic series (next 2008-06-20). A
  booster entry needs the earlier doses before the engine computes a booster.
- **dt-2004 next_due is null,** even though the recommended reason gives a date ("fällig seit 07.09.2024"), because
  booster versus catch-up is still open.
- **zoster-first-dose coverage today is not_covered** for a 66-year-old. The rule is okp.not_due: no dose is due before
  2026-12-15. It is not an exclusion.
- **pregnant week 33 without due_date:** RSV is needs_info, but the top question is `conditions`, not `due_date`.
- **today 2027-01-01** is refused with 422 (field `today`). The engine evaluates 2026-12-05 only and gives the 2027 view
  as `coverage.from_2027_01_01`.

## Schema check (validate.py against contract-main v0.5)

15 requests, 14 decisions, 1 error and meta were checked with JSON Schema 2020-12, with date formats and `$ref` to the
contract components, plus manual checks: verdict value sets, both coverage dates, keys the contract does not list, and the
request echoed in today, language and the vaccine list.

- All 15 requests are valid `DecideRequest`. All 14 decisions are valid `Decision`, with no unlisted keys and every
  verdict value inside the contract's sets. The 422 is a valid `Error`.
- **Mismatch 1, meta.json:** `Meta.sources` items `$ref Citation`, which requires `page` and `quote`. The engine's 6
  sources (D01 to D05, T01) have `doc_id, title, publisher, version, url` and no `page` or `quote`. Either the contract
  gets a Source schema or the engine adds the fields.
- **Mismatch 2, content:** 12 citations (the `National_2027!B5` ones above) have `quote: ""` and `url: ""`. This is valid by type,
  but it breaks the contract's "quote: Verbatim from the source, checked by a test".

## Later edits (5 Dec 2026, evening)

- The engine no longer quotes product names. In `zoster-first-dose.{de,fr,en}.decision.json` and
  `pregnant.de.decision.json` the plan and RSV-bulletin passages that named a product were replaced with the engine's
  current passage for the same citation (`sources.D01_HZ_SCHEME` and `sources.D05_MAT_WINDOW`), in which `[…]` stands
  for the product name. Nothing else in these files changed.
- `zoster-first-dose.fr.decision.json` gained `quote_local`, `page_local` and `doc_local` on each plan (D01) citation,
  copied from the engine's registry: the same passage in the French edition of the plan, as a French answer now carries it.
- `sources-local.fr.decision.json` and `sources-local.de.decision.json` (requests `sources-local.fr.request.json` and
  `sources-local.request.json`: ZH, age_years 70, immunodeficiency none, conditions [], record true, nursing_home_resident
  false, vaccines [influenza, herpes_zoster], today 2026-12-05) were recorded with `server.handle` on branch
  `task/sources-version`, with the data pack loaded and pypdf as the text tool. Their `rules_version` is
  `datapack-2026-12-02+a342edde / engine 0.1.0` and they carry `dataset_date`.
