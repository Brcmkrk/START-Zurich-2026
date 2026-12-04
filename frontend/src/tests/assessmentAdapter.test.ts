import { describe, expect, it } from 'vitest';
import { previewUnsent, toAssessmentInput, toDecideRequest } from '../lib/api/assessmentAdapter';
import type { RecordDraft, RecordMeta } from '../features/assessment/model';
import { emptyAssessment, type AssessmentFormValues } from '../features/assessment/schema';

function meta(overrides: Partial<RecordMeta> = {}): RecordMeta {
  return {
    origin: 'manual',
    extraction_source: null,
    human_confirmed: true,
    image_id: null,
    expiry_date_text: null,
    note: null,
    lot: null,
    confidence: null,
    extracted_text: null,
    region: null,
    section_heading: null,
    unclear: false,
    unclear_reason: null,
    alternatives: [],
    possible_duplicate_of: null,
    ...overrides,
  };
}

function record(overrides: Partial<RecordDraft> & { id: string }): RecordDraft {
  const { id, ...rest } = overrides;
  return {
    temporary_record_id: id,
    vaccine_id: 'influenza',
    original_vaccine_name: 'Grippe',
    antigen_components: ['influenza'],
    administration_date: '2025-10-20',
    date_precision: 'exact',
    original_date_text: '20.10.2025',
    dose_annotation: null,
    source_page: null,
    verification_status: 'verified',
    meta: meta(),
    ...rest,
  };
}

function form(overrides: Partial<AssessmentFormValues> = {}): AssessmentFormValues {
  return { ...emptyAssessment(), canton: 'ZH', ageYears: '67', historyStatus: 'partial', ...overrides };
}

describe('toDecideRequest', () => {
  it('sends the assessment date as today, the canton, and age only without a birth date', () => {
    const { request } = toDecideRequest(form({ assessmentDate: '2027-01-01' }), {}, 'de');
    expect(request.today).toBe('2027-01-01');
    expect(request.language).toBe('de');
    expect(request.patient.canton).toBe('ZH');
    expect(request.patient.age_years).toBe(67);
    expect(request.patient.birth_date).toBeNull();

    const withBirth = toDecideRequest(form({ birthDate: '1959-03-01', ageYears: '67' }), {}, 'fr').request;
    expect(withBirth.patient.birth_date).toBe('1959-03-01');
    expect(withBirth.patient.age_years).toBeNull();
  });

  it('keeps unanswered and unknown as null, and No as false', () => {
    const safety = { ...emptyAssessment().safety };
    expect(toDecideRequest(form({ safety }), {}, 'de').request.patient.pregnant).toBeNull();
    expect(toDecideRequest(form({ safety: { ...safety, pregnancy: 'unknown' } }), {}, 'de').request.patient.pregnant).toBeNull();
    expect(toDecideRequest(form({ safety: { ...safety, pregnancy: 'no' } }), {}, 'de').request.patient.pregnant).toBe(false);
    expect(toDecideRequest(form({ safety: { ...safety, pregnancy: 'yes' } }), {}, 'de').request.patient.pregnant).toBe(true);
  });

  it('maps immunodeficiency with its severity, and never guesses a severity', () => {
    const base = emptyAssessment().safety;
    const run = (answer: string, severity: AssessmentFormValues['immunodeficiencySeverity']) =>
      toDecideRequest(form({ safety: { ...base, immunodeficiency: answer }, immunodeficiencySeverity: severity }), {}, 'de')
        .request.patient.immunodeficiency;
    expect(run('no', '')).toBe('none');
    expect(run('yes', 'moderate')).toBe('moderate');
    expect(run('yes', 'severe')).toBe('severe');
    expect(run('yes', 'unknown')).toBeNull();
    expect(run('yes', '')).toBeNull();
    expect(run('unknown', '')).toBeNull();
  });

  it('maps the history completeness to vaccination_record_available', () => {
    const run = (s: AssessmentFormValues['historyStatus']) =>
      toDecideRequest(form({ historyStatus: s }), {}, 'de').request.patient.vaccination_record_available;
    expect(run('complete')).toBe(true);
    expect(run('partial')).toBe(true);
    expect(run('none_documented')).toBe(false);
    expect(run('unknown')).toBeNull();
  });

  it('maps wound, risk contact and conditions only when known', () => {
    const base = emptyAssessment().safety;
    const unanswered = toDecideRequest(form(), {}, 'de').request.patient;
    expect('injury' in unanswered).toBe(false);
    expect('contact_with_risk_persons' in unanswered).toBe(false);
    expect('conditions' in unanswered).toBe(false);

    const answered = toDecideRequest(
      form({
        safety: { ...base, wound_tetanus: 'clean_minor', exposure_risk: 'yes', chronic_conditions: 'yes' },
        conditions: ['diabetes'],
      }),
      {},
      'de',
    ).request.patient;
    expect(answered.injury).toBe('clean_minor');
    expect(answered.contact_with_risk_persons).toBe(true);
    expect(answered.conditions).toEqual(['diabetes']);

    const noConditions = toDecideRequest(form({ safety: { ...base, chronic_conditions: 'no' } }), {}, 'de').request.patient;
    expect(noConditions.conditions).toEqual([]);
    const unknownWound = toDecideRequest(form({ safety: { ...base, wound_tetanus: 'unknown' } }), {}, 'de').request.patient;
    expect('injury' in unknownWound).toBe(false);
  });

  it('sends verified and to-review exact-date records, confirmed only when verified', () => {
    const records = [
      record({ id: 'r1' }),
      record({
        id: 'r2',
        vaccine_id: 'dtap_booster',
        original_vaccine_name: ' Boostrix ',
        antigen_components: ['diphtheria', 'tetanus', 'pertussis'],
        administration_date: '2009-11-11',
        verification_status: 'needs_review',
        meta: meta({ origin: 'extracted', extraction_source: 'backend', human_confirmed: false }),
      }),
    ];
    const { request, unsent } = toDecideRequest(form({ records }), {}, 'de');
    expect(request.patient.history).toEqual([
      { vaccine: 'influenza', date: '2025-10-20', product: 'Grippe', source: 'pharmacist', confirmed: true },
      { vaccine: 'dtp_booster', date: '2009-11-11', product: 'Boostrix', source: 'booklet', confirmed: false },
    ]);
    expect(unsent).toEqual([]);
  });

  it('never sends a record it cannot represent, and says why', () => {
    const records = [
      record({ id: 'year', administration_date: '1977', date_precision: 'year', original_date_text: '1977' }),
      record({ id: 'month', administration_date: '2008-05', date_precision: 'month' }),
      record({ id: 'nodate', administration_date: null, date_precision: 'unknown' }),
      record({ id: 'mmr', vaccine_id: 'mmr', antigen_components: ['measles', 'mumps', 'rubella'] }),
      record({ id: 'unid', vaccine_id: null }),
      record({ id: 'menb', vaccine_id: 'meningococcal', antigen_components: ['meningococcal_b'] }),
      record({ id: 'excl', verification_status: 'excluded' }),
      record({ id: 'unread', verification_status: 'unreadable' }),
      record({ id: 'miss', verification_status: 'information_missing' }),
    ];
    const { request, unsent } = toDecideRequest(form({ records }), {}, 'de');
    expect(request.patient.history).toEqual([]);
    expect(unsent).toEqual([
      { kind: 'record', id: 'year', reason: 'date_not_exact' },
      { kind: 'record', id: 'month', reason: 'date_not_exact' },
      { kind: 'record', id: 'nodate', reason: 'date_unknown' },
      { kind: 'record', id: 'mmr', reason: 'not_assessable_category' },
      { kind: 'record', id: 'unid', reason: 'not_identified' },
      { kind: 'record', id: 'menb', reason: 'not_assessable_category' },
      { kind: 'record', id: 'excl', reason: 'excluded' },
      { kind: 'record', id: 'unread', reason: 'unreadable' },
      { kind: 'record', id: 'miss', reason: 'information_missing' },
    ]);
  });

  it('lists answered safety questions the contract has no field for, and never adds unknown keys', () => {
    const base = emptyAssessment().safety;
    const values = form({ safety: { ...base, allergies: 'unknown', severe_vaccine_reaction: 'no', medical_order: 'yes' } });
    const { request, unsent } = toDecideRequest(values, {}, 'de');
    expect(unsent).toEqual([
      { kind: 'safety', id: 'severe_vaccine_reaction', reason: 'no_contract_field' },
      { kind: 'safety', id: 'allergies', reason: 'no_contract_field' },
      { kind: 'safety', id: 'medical_order', reason: 'no_contract_field' },
    ]);
    const allowed = [
      'birth_date', 'age_years', 'canton', 'pregnant', 'pregnancy_week', 'due_date', 'immunodeficiency', 'conditions',
      'nursing_home_resident', 'vaccination_record_available', 'injury', 'contact_with_risk_persons',
      'stays_in_tbe_area', 'dt_basic_complete', 'heart_failure_covid_criterion', 'history',
    ];
    for (const key of Object.keys(request.patient)) expect(allowed).toContain(key);
    expect(previewUnsent(values)).toEqual(unsent);
  });

  it('merges engine follow-up answers, with a known form value winning', () => {
    const base = emptyAssessment().safety;
    const facts = { stays_in_tbe_area: true, product_has_ipv: false, vaccination_record_available: true, pregnant: false };
    const { request } = toDecideRequest(
      form({ historyStatus: 'unknown', safety: { ...base, pregnancy: 'yes' } }),
      facts,
      'de',
    );
    expect(request.patient.stays_in_tbe_area).toBe(true);
    expect(request.product_has_ipv).toBe(false);
    expect('product_has_ipv' in request.patient).toBe(false);
    expect(request.patient.vaccination_record_available).toBe(true); // form unknown -> the engine answer stays
    expect(request.patient.pregnant).toBe(true); // a known form value wins
  });

  it('sends the selected vaccines only when some are picked (#41)', () => {
    expect(toDecideRequest(form(), {}, 'de').request.vaccines).toBeUndefined();
    expect(toDecideRequest(form({ vaccines: ['influenza', 'herpes_zoster'] }), {}, 'de').request.vaccines).toEqual([
      'influenza',
      'herpes_zoster',
    ]);
  });
});

describe('toAssessmentInput', () => {
  it('builds the provisional model, drops record meta and keeps unanswered as null', () => {
    const values = form({
      records: [record({ id: 'r1', administration_date: '1977', date_precision: 'year', original_date_text: '1977' })],
      safety: { ...emptyAssessment().safety, pregnancy: 'no', allergies: 'unknown' },
    });
    const input = toAssessmentInput(values);
    expect(input.age_years).toBe(67);
    expect(input.date_of_birth).toBeNull();
    expect(input.age_precision).toBe('completed_years');
    expect(input.pharmacy_canton).toBe('ZH');
    expect(input.vaccination_history_status).toBe('partial');
    expect(input.vaccination_records[0]).not.toHaveProperty('meta');
    expect(input.vaccination_records[0]?.administration_date).toBe('1977');
    expect(input.safety_answers.find((a) => a.question_id === 'pregnancy')?.answer_value).toBe('no');
    expect(input.safety_answers.find((a) => a.question_id === 'allergies')?.answer_value).toBe('unknown');
    expect(input.safety_answers.find((a) => a.question_id === 'immunodeficiency')?.answer_value).toBeNull();
  });

  it('uses the birth date when there is one', () => {
    const input = toAssessmentInput(form({ birthDate: '1959-03-01', ageYears: '' }));
    expect(input.date_of_birth).toBe('1959-03-01');
    expect(input.age_years).toBeNull();
    expect(input.age_precision).toBe('date_of_birth');
  });

  it('rejects structurally invalid input (no canton)', () => {
    expect(() => toAssessmentInput(form({ canton: '' }))).toThrow();
  });
});
