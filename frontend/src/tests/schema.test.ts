import { describe, expect, it } from 'vitest';
import { assessmentSchema, emptyAssessment, type AssessmentFormValues } from '../features/assessment/schema';
import { ESSENTIAL_SAFETY_QUESTIONS, type RecordDraft, type RecordMeta } from '../features/assessment/model';

/** A minimal valid assessment: canton, age, history availability and every essential question answered. */
function valid(overrides: Partial<AssessmentFormValues> = {}): AssessmentFormValues {
  const base = emptyAssessment();
  for (const id of ESSENTIAL_SAFETY_QUESTIONS) base.safety[id] = 'unknown';
  return { ...base, canton: 'ZH', ageYears: '55', historyStatus: 'unknown', ...overrides };
}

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

function record(overrides: Partial<RecordDraft> = {}): RecordDraft {
  return {
    temporary_record_id: 'r1',
    vaccine_id: 'tbe',
    original_vaccine_name: 'Encepur',
    antigen_components: ['tbe'],
    administration_date: '2020-04-02',
    date_precision: 'exact',
    original_date_text: '02.04.2020',
    dose_annotation: null,
    source_page: null,
    verification_status: 'verified',
    meta: meta(),
    ...overrides,
  };
}

/** The i18n message keys of every issue at `path`. */
function messagesAt(values: AssessmentFormValues, path: string): string[] {
  const result = assessmentSchema.safeParse(values);
  if (result.success) return [];
  return result.error.issues.filter((i) => i.path.join('.') === path).map((i) => i.message);
}

describe('assessment form schema (STEP 2)', () => {
  it('starts empty: nothing preselected, every safety question unanswered', () => {
    const v = emptyAssessment();
    expect(v).toMatchObject({ canton: '', birthDate: '', ageYears: '', historyMode: '', historyStatus: '', records: [] });
    expect(Object.values(v.safety).every((a) => a === '')).toBe(true);
    expect(v.assessmentDate).toBe('2026-12-05');
  });

  it('accepts a minimal valid assessment, also with only "Unknown" answers', () => {
    expect(assessmentSchema.safeParse(valid()).success).toBe(true);
    expect(assessmentSchema.safeParse(valid({ ageYears: '', birthDate: '1971-03-14' })).success).toBe(true);
  });

  it('requires the canton, never guessed', () => {
    expect(messagesAt(valid({ canton: '' }), 'canton')).toEqual(['validation.cantonRequired']);
  });

  it('requires a birth date or an age', () => {
    expect(messagesAt(valid({ ageYears: '', birthDate: '' }), 'birthDate')).toEqual(['validation.ageOrBirthDate']);
    expect(messagesAt(valid({ ageYears: '   ', birthDate: '  ' }), 'birthDate')).toEqual(['validation.ageOrBirthDate']);
  });

  it('checks the age range and shape', () => {
    expect(messagesAt(valid({ ageYears: '0' }), 'ageYears')).toEqual([]);
    expect(messagesAt(valid({ ageYears: '120' }), 'ageYears')).toEqual([]);
    for (const age of ['121', '-1', '4.5', 'abc', '1000']) {
      expect(messagesAt(valid({ ageYears: age }), 'ageYears'), age).toEqual(['validation.ageRange']);
    }
  });

  it('rejects an invalid birth date or one after the assessment date', () => {
    expect(messagesAt(valid({ birthDate: '1971-02-30' }), 'birthDate')).toEqual(['validation.invalidDate']);
    expect(messagesAt(valid({ birthDate: '2026-12-06' }), 'birthDate')).toEqual(['validation.dateAfterAssessment']);
    // The limit follows the (editable) assessment date.
    expect(messagesAt(valid({ birthDate: '2026-12-06', assessmentDate: '2027-01-01' }), 'birthDate')).toEqual([]);
  });

  it('checks that age and birth date agree on the assessment date', () => {
    // Born 14 Mar 1971: 55 on 5 Dec 2026.
    expect(messagesAt(valid({ birthDate: '1971-03-14', ageYears: '55' }), 'ageYears')).toEqual([]);
    expect(messagesAt(valid({ birthDate: '1971-03-14', ageYears: '54' }), 'ageYears')).toEqual(['validation.ageMismatch']);
    // Born 20 Dec 1971: still 54 on 5 Dec 2026, 55 on 1 Jan 2027.
    expect(messagesAt(valid({ birthDate: '1971-12-20', ageYears: '54' }), 'ageYears')).toEqual([]);
    expect(
      messagesAt(valid({ birthDate: '1971-12-20', ageYears: '54', assessmentDate: '2027-01-01' }), 'ageYears'),
    ).toEqual(['validation.ageMismatch']);
  });

  it('needs a booklet birth date to be confirmed before it is used', () => {
    const prefilled = { ageYears: '', birthDate: '1971-03-14', birthDateSource: 'booklet' as const, birthDateConfirmed: false };
    expect(messagesAt(valid(prefilled), 'birthDate')).toEqual(['validation.birthDateUnconfirmed']);
    expect(messagesAt(valid({ ...prefilled, birthDateConfirmed: true }), 'birthDate')).toEqual([]);
  });

  it('requires a valid assessment date', () => {
    expect(messagesAt(valid({ assessmentDate: '' }), 'assessmentDate')).toEqual(['validation.assessmentDateRequired']);
    expect(messagesAt(valid({ assessmentDate: '2027-02-30' }), 'assessmentDate')).toEqual(['validation.invalidDate']);
    expect(messagesAt(valid({ assessmentDate: '2027-01-01' }), 'assessmentDate')).toEqual([]);
  });

  it('requires the history availability, but "Unknown completeness" is an answer', () => {
    expect(messagesAt(valid({ historyStatus: '' }), 'historyStatus')).toEqual(['validation.historyStatusRequired']);
    expect(messagesAt(valid({ historyStatus: 'unknown' }), 'historyStatus')).toEqual([]);
    expect(messagesAt(valid({ historyStatus: 'none_documented' }), 'historyStatus')).toEqual([]);
  });

  it('tells an unanswered essential question from an explicit Unknown or No', () => {
    const v = valid();
    v.safety = { ...v.safety, pregnancy: '' };
    expect(messagesAt(v, 'safety.pregnancy')).toEqual(['validation.answerRequired']);
    v.safety = { ...v.safety, pregnancy: 'unknown' };
    expect(messagesAt(v, 'safety.pregnancy')).toEqual([]);
    v.safety = { ...v.safety, pregnancy: 'no' };
    expect(messagesAt(v, 'safety.pregnancy')).toEqual([]);
  });

  it('asks the degree only when an immunodeficiency is answered Yes (Unknown degree allowed)', () => {
    const v = valid();
    v.safety = { ...v.safety, immunodeficiency: 'yes' };
    expect(messagesAt(v, 'immunodeficiencySeverity')).toEqual(['validation.answerRequired']);
    expect(messagesAt({ ...v, immunodeficiencySeverity: 'unknown' }, 'immunodeficiencySeverity')).toEqual([]);
    v.safety = { ...v.safety, immunodeficiency: 'no' };
    expect(messagesAt(v, 'immunodeficiencySeverity')).toEqual([]);
  });

  it('does not block an incomplete or unverified history', () => {
    const records = [
      record({ temporary_record_id: 'a', verification_status: 'needs_review', meta: meta({ origin: 'extracted', human_confirmed: false }) }),
      record({ temporary_record_id: 'b', vaccine_id: null, verification_status: 'unreadable', meta: meta({ origin: 'extracted' }) }),
      record({ temporary_record_id: 'c', administration_date: '1977', date_precision: 'year', original_date_text: '1977' }),
      record({ temporary_record_id: 'd', administration_date: null, date_precision: 'unknown', original_date_text: null }),
    ];
    expect(assessmentSchema.safeParse(valid({ historyStatus: 'partial', records })).success).toBe(true);
  });

  it('checks record dates against their precision and needs a vaccine on manual records', () => {
    expect(messagesAt(valid({ records: [record({ administration_date: '1977-01-01', date_precision: 'year' })] }), 'records.0.administration_date')).toEqual([
      'validation.invalidDate',
    ]);
    expect(messagesAt(valid({ records: [record({ administration_date: '2008-02-30', date_precision: 'exact' })] }), 'records.0.administration_date')).toEqual([
      'validation.invalidDate',
    ]);
    expect(messagesAt(valid({ records: [record({ vaccine_id: null })] }), 'records.0.vaccine_id')).toEqual(['validation.vaccineRequired']);
  });
});
