/**
 * Decision -> results view model. The adapter only copies and labels: missing vaccines are "not evaluated", each
 * vaccine is counted once, evidence keeps the engine's words, links are approved only, nothing is synthesized.
 */
import { describe, expect, it } from 'vitest';
import {
  COVERAGE_PRESENTATION,
  PHARMACY_PRESENTATION,
  RECOMMENDATION_PRESENTATION,
  STATUS_PRESENTATION,
  bucketFor,
  datasetDateFrom,
  toAssessmentResult,
  toEvidenceRef,
  type AssessmentContext,
} from '../lib/api/adapters';
import { parseDecision } from '../lib/api/schemas';
import { SOURCE_CATALOGUE, mergeCatalogue } from '../features/sources/catalogue';
import { VACCINE_IDS, VACCINE_STATUSES, type Citation, type Decision, type VaccineId } from '../types/api';
import i18n from '../i18n';
import decideSuccess from './fixtures/contract-v05/decide.success.json';
import meta from '../features/results/fixtures/recorded/meta.json';
import nePneumococcal from '../features/results/fixtures/recorded/ne-pneumococcal.de.decision.json';
import conflictTi from '../features/results/fixtures/recorded/conflict-ti.de.decision.json';
import tbe2008 from '../features/results/fixtures/recorded/tbe-2008.de.decision.json';
import dt2004 from '../features/results/fixtures/recorded/dt-2004.de.decision.json';
import zosterFr from '../features/results/fixtures/recorded/zoster-first-dose.fr.decision.json';
import unknownStatus from '../features/results/fixtures/recorded/unknown-status.de.decision.json';

const catalogue = mergeCatalogue(meta);
const input = { assessmentDate: '2026-12-05', canton: 'ZH', ageYears: 66, birthDate: null };

function result(json: unknown, requested: readonly VaccineId[], extra: Partial<AssessmentContext> = {}) {
  return toAssessmentResult(parseDecision(json), { requested, catalogue, input, evaluatedAt: '2026-12-05T10:00:00.000Z', ...extra });
}

const citation = (overrides: Partial<Citation>): Citation => ({
  doc_id: 'D01',
  title: 'Schweizerischer Impfplan 2026',
  version: 'Stand Februar 2026',
  page: 15,
  section: '1.5 c',
  quote: 'Verbatim passage.',
  ...overrides,
});

describe('presentation tables', () => {
  it('label every engine enum value, with a key that exists in all three languages', () => {
    const tables = [
      [STATUS_PRESENTATION, VACCINE_STATUSES],
      [RECOMMENDATION_PRESENTATION, ['recommended', 'optional_on_request', 'not_recommended', 'due_later', 'needs_info']],
      // due_later: a severe acute illness postpones the dose although the canton allows it (contracts/openapi.yaml)
      [PHARMACY_PRESENTATION, ['allowed', 'doctor_needed', 'followup_doses_only', 'needs_info', 'due_later']],
      [COVERAGE_PRESENTATION, ['covered_pharmacy', 'covered_with_medical_order', 'not_covered', 'needs_info']],
    ] as const;
    for (const [table, values] of tables) {
      expect(Object.keys(table).sort()).toEqual([...values].sort());
      for (const p of Object.values(table)) {
        for (const lng of ['de-CH', 'fr-CH', 'en-CH']) expect(i18n.exists(p.labelKey, { lng }), `${p.labelKey} ${lng}`).toBe(true);
      }
    }
  });

  it('uses the confirmed tone only for affirmations, and the STEP 3 terminology', () => {
    expect(STATUS_PRESENTATION.up_to_date.tone).toBe('confirmed');
    for (const s of ['due_later', 'not_recommended', 'on_request'] as const) expect(STATUS_PRESENTATION[s].tone).not.toBe('confirmed');
    expect(PHARMACY_PRESENTATION.doctor_needed.tone).toBe('restriction');
    expect(COVERAGE_PRESENTATION.covered_with_medical_order.tone).toBe('restriction');
    const de = i18n.getFixedT('de-CH');
    expect(de(STATUS_PRESENTATION.up_to_date.labelKey)).toBe('Impfstatus aktuell');
    expect(de(STATUS_PRESENTATION.booster_due.labelKey)).toBe('Auffrischimpfung fällig');
    expect(de(STATUS_PRESENTATION.catch_up.labelKey)).toBe('Nachholimpfung erforderlich');
    expect(de(PHARMACY_PRESENTATION.followup_doses_only.labelKey)).toBe('Nur Folgeimpfungen erlaubt');
    expect(de('presentation.open')).toBe('Mit den vorliegenden Angaben nicht beurteilbar.');
    expect(i18n.getFixedT('fr-CH')('presentation.open')).toBe('Impossible de se prononcer sur la base des informations disponibles.');
    expect(i18n.getFixedT('en-CH')('presentation.open')).toBe('Cannot determine with the available information.');
  });

  it('bucketFor is the documented table on status alone; a missing vaccine is not evaluated', () => {
    expect(bucketFor('up_to_date')).toBe('up_to_date');
    for (const s of ['due_now', 'booster_due', 'catch_up'] as const) expect(bucketFor(s)).toBe('action_needed');
    for (const s of ['info_missing', 'doctor_needed'] as const) expect(bucketFor(s)).toBe('needs_review');
    for (const s of ['due_later', 'not_recommended', 'on_request'] as const) expect(bucketFor(s)).toBe('other');
    expect(bucketFor(undefined)).toBe('not_evaluated');
    expect(bucketFor(null)).toBe('not_evaluated');
  });
});

describe('toAssessmentResult', () => {
  it('lists every requested vaccine in catalogue order; one the engine did not answer is not evaluated', () => {
    const r = result(decideSuccess, ['herpes_zoster', 'rsv', 'influenza']);
    expect(r.vaccines.map((v) => v.vaccine_id)).toEqual(['influenza', 'herpes_zoster', 'rsv']);
    const rsv = r.vaccines.find((v) => v.vaccine_id === 'rsv')!;
    expect(rsv).toMatchObject({ evaluated: false, bucket: 'not_evaluated', status: null, pharmacy: null, coverage_today: null });
    expect(r.counts.not_evaluated).toBe(1);
    expect(r.counts.up_to_date).toBe(0);
  });

  it('counts each vaccine exactly once', () => {
    const r = result(unknownStatus, VACCINE_IDS);
    const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
    expect(total).toBe(VACCINE_IDS.length);
    expect(r.vaccines).toHaveLength(VACCINE_IDS.length);
    expect(r.counts).toEqual({ action_needed: 0, up_to_date: 0, needs_review: 8, other: 0, not_evaluated: 0 });
  });

  it('maps T01 to a dataset extract with its sheet, a document citation to a document, RULE to rule text', () => {
    const r = result(nePneumococcal, ['pneumococcal']);
    const ev = r.vaccines[0]!.pharmacy!.evidence;
    const t01 = ev.find((e) => e.source_id === 'T01')!;
    expect(t01).toMatchObject({ kind: 'dataset_extract', table_reference: 'Rules', page_number: null, original_language: 'en' });
    expect(t01.section_reference).toMatch(/^Rules NE /);
    expect(ev.find((e) => e.source_id === 'D03')).toMatchObject({ kind: 'document', page_number: 3, section_reference: '2.1' });
    const rule = toEvidenceRef(citation({ doc_id: 'RULE', title: 'Regel', page: null }), 0, {
      catalogue,
      supports: 'status',
      rule_id: 'x',
      keyPrefix: 'k',
    });
    expect(rule?.kind).toBe('rule_text');
  });

  it('keeps the quote verbatim and the engine reason in the decision language', () => {
    const raw = nePneumococcal.vaccines[0]!.pharmacy;
    const r = result(nePneumococcal, ['pneumococcal']);
    const pharmacy = r.vaccines[0]!.pharmacy!;
    expect(pharmacy.reason).toBe(raw.reason);
    expect(pharmacy.reasonLanguage).toBe('de');
    expect(pharmacy.evidence.map((e) => e.exact_excerpt)).toEqual(raw.citations.map((c) => c.quote));
    const fr = result(zosterFr, ['herpes_zoster']);
    expect(fr.language).toBe('fr');
    expect(fr.vaccines[0]!.recommendation!.reasonLanguage).toBe('fr');
  });

  it('shows a link only when it is https and its host is in the catalogue; the rest become null', () => {
    const ev = result(nePneumococcal, ['pneumococcal']).vaccines[0]!.pharmacy!.evidence;
    expect(ev.find((e) => e.source_id === 'T01')!.source_url).toBeNull(); // www.ne.ch is not a catalogue host
    expect(ev.find((e) => e.source_id === 'D03')!.source_url).toMatch(/^https:\/\/www\.bag\.admin\.ch\//);
    const ctx = { catalogue, supports: 'status' as const, rule_id: null, keyPrefix: 'k' };
    expect(toEvidenceRef(citation({ url: 'http://www.bag.admin.ch/x' }), 0, ctx)!.source_url).toBeNull();
    expect(toEvidenceRef(citation({ url: 'javascript:alert(1)' }), 0, ctx)!.source_url).toBeNull();
    expect(toEvidenceRef(citation({ url: 'https://evil.example/bag.admin.ch' }), 0, ctx)!.source_url).toBeNull();
    expect(toEvidenceRef(citation({ url: '' }), 0, ctx)!.source_url).toBeNull();
    expect(toEvidenceRef(citation({ url: '<runtime>' }), 0, ctx)!.source_url).toBeNull();
  });

  it('drops an empty quote from the evidence and flags a dimension left without any', () => {
    const r = result(dt2004, ['dtp_booster']);
    const pharmacy = r.vaccines[0]!.pharmacy!;
    expect(dt2004.vaccines[0]!.pharmacy.citations).toHaveLength(5);
    expect(pharmacy.evidence).toHaveLength(4);
    expect(pharmacy.evidence.every((e) => e.exact_excerpt.trim() !== '')).toBe(true);
    expect(pharmacy.evidenceMissing).toBe(false);

    const onlyEmpty = structuredClone(dt2004) as typeof dt2004;
    onlyEmpty.vaccines[0]!.pharmacy.citations = onlyEmpty.vaccines[0]!.pharmacy.citations.filter((c) => c.quote === '');
    const empty = result(onlyEmpty, ['dtp_booster']).vaccines[0]!.pharmacy!;
    expect(empty.evidence).toEqual([]);
    expect(empty.evidenceMissing).toBe(true);
  });

  it('never makes a conflict out of quote text: only the engine conflicts[] are shown, both sides', () => {
    const ne = result(nePneumococcal, ['pneumococcal']).vaccines[0]!;
    expect(nePneumococcal.vaccines[0]!.conflicts).toEqual([]);
    expect(ne.conflicts).toEqual([]);

    const ti = result(conflictTi, ['influenza', 'pneumococcal']);
    const flu = ti.vaccines.find((v) => v.vaccine_id === 'influenza')!;
    expect(flu.conflicts).toHaveLength(1);
    const c = flu.conflicts[0]!;
    expect(c.winner).toMatchObject({ source_id: 'D03', quality: 'resolved_conflict', kind: 'document' });
    expect(c.loser).toMatchObject({ source_id: 'T01', quality: 'resolved_conflict', kind: 'dataset_extract' });
    expect(c.precedence_rule).toBe('lex_superior');
  });

  it('shows next_due exactly as given and never infers overdue; the bucket follows status alone', () => {
    const tbe = result(tbe2008, ['tbe']).vaccines[0]!;
    expect(tbe.next_due).toEqual({ date: '2018-05-20', earliest: null, latest: null, overdue: null });
    expect(tbe.status?.value).toBe('info_missing');
    expect(tbe.bucket).toBe('needs_review');
  });

  it('shows an open pharmacy cell and an unrelated follow-up question as supplied', () => {
    const r = result(tbe2008, ['tbe']);
    const tbe = r.vaccines[0]!;
    expect(tbe.pharmacy).toMatchObject({ value: 'needs_info', rule_id: 'unknown.pregnant', open: true, tone: 'attention' });
    expect(r.follow_up?.field).toBe('immunodeficiency');
    expect(r.completeness).toBe('follow_up_required');
    expect(tbe.hasOpenInformation).toBe(true);
  });

  it('medical-order line: a display mapping of coverage or pharmacy only, never of status or recommendation', () => {
    const tbe = result(tbe2008, ['tbe']).vaccines[0]!; // coverage today covered_with_medical_order
    expect(tbe.medical_order).toMatchObject({ value: 'medical_order_required', tone: 'restriction', rule_id: 'okp.before_reform' });
    expect(tbe.hasRestriction).toBe(true);

    const ne = result(nePneumococcal, ['pneumococcal']).vaccines[0]!; // coverage today also with medical order
    expect(ne.medical_order?.value).toBe('medical_order_required');

    const pharmacyOnly = structuredClone(nePneumococcal) as typeof nePneumococcal;
    const v = pharmacyOnly.vaccines[0]!;
    v.coverage.today = { ...v.coverage.today, value: 'not_covered' };
    expect(result(pharmacyOnly, ['pneumococcal']).vaccines[0]!.medical_order).toMatchObject({
      value: 'doctor_assessment_required',
      rule_id: 'canton.NE.pneumococcal.not_listed',
    });

    const zoster = result(zosterFr, ['herpes_zoster']).vaccines[0]!; // not_covered today, pharmacy needs_info
    expect(zoster.medical_order).toBeNull();
  });

  it('labels an unknown future value with its own code instead of guessing', () => {
    const json = structuredClone(decideSuccess) as unknown as Decision;
    json.vaccines[0]!.pharmacy.value = 'allowed_with_conditions';
    const pharmacy = toAssessmentResult(json, { requested: ['influenza'], catalogue: SOURCE_CATALOGUE, input }).vaccines[0]!.pharmacy!;
    expect(pharmacy.labelKey).toBe('presentation.pharmacy.allowed_with_conditions');
    expect(i18n.exists(pharmacy.labelKey)).toBe(false);
    expect(pharmacy.tone).toBe('unknown');
  });

  it('carries the run metadata: dataset date parsed from rules_version, no demo flag, input summary', () => {
    const r = result(conflictTi, ['influenza', 'pneumococcal']);
    expect(r).toMatchObject({
      assessment_id: conflictTi.decision_id,
      assessment_date: '2026-12-05',
      ruleset_version: 'datapack-2026-12-02 / engine 0.1.0',
      dataset_frozen_at: '2026-12-02',
      demo: false,
      input,
      evaluated_at: '2026-12-05T10:00:00.000Z',
    });
    expect(r.completeness).toBe('completed');
    expect(r.coadministration).toMatchObject({ value: 'same_visit_ok', tone: 'confirmed' });
    expect(datasetDateFrom('engine 0.2.0')).toBeNull();
    const withDate = { ...structuredClone(conflictTi), dataset_date: '2026-12-01' };
    expect(result(withDate, ['influenza']).dataset_frozen_at).toBe('2026-12-01');
  });

  it('is incomplete when a cell is open without a question, or a requested vaccine is missing', () => {
    const noQuestion = { ...structuredClone(tbe2008), question: null };
    expect(result(noQuestion, ['tbe']).completeness).toBe('incomplete');
    expect(result(conflictTi, ['influenza', 'pneumococcal', 'rsv']).completeness).toBe('incomplete');
  });
});
