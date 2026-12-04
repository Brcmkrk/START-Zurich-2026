import { describe, expect, it } from 'vitest';
import { assessmentSchema, emptyAssessment, emptyDose, type AssessmentFormValues } from '../features/assessment/schema';

function valid(overrides: Partial<AssessmentFormValues> = {}): AssessmentFormValues {
  return { ...emptyAssessment(), canton: 'ZH', ageYears: '55', ...overrides };
}

/** The i18n message keys of every issue at `path`. */
function messagesAt(values: AssessmentFormValues, path: string): string[] {
  const result = assessmentSchema.safeParse(values);
  if (result.success) return [];
  return result.error.issues.filter((i) => i.path.join('.') === path).map((i) => i.message);
}

describe('assessment form schema', () => {
  it('accepts a minimal valid assessment (canton + age)', () => {
    expect(assessmentSchema.safeParse(valid()).success).toBe(true);
    expect(assessmentSchema.safeParse(valid({ ageYears: '', birthDate: '1971-03-14' })).success).toBe(true);
  });

  it('requires the canton', () => {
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

  it('rejects an invalid or future birth date', () => {
    expect(messagesAt(valid({ birthDate: '1971-02-30' }), 'birthDate')).toEqual(['validation.invalidDate']);
    expect(messagesAt(valid({ birthDate: '2026-12-06' }), 'birthDate')).toEqual(['validation.dateAfterReference']);
    expect(messagesAt(valid({ birthDate: '2026-12-05' }), 'birthDate')).toEqual([]);
  });

  it('rejects empty and future dose fields', () => {
    const empty = valid({ history: [emptyDose()] });
    expect(messagesAt(empty, 'history.0.vaccine')).toEqual(['validation.vaccineRequired']);
    expect(messagesAt(empty, 'history.0.date')).toContain('validation.dateRequired');

    const future = valid({ history: [{ vaccine: 'influenza', date: '2027-01-02', source: 'patient' }] });
    expect(messagesAt(future, 'history.0.date')).toEqual(['validation.dateAfterReference']);

    const bad = valid({ history: [{ vaccine: 'influenza', date: '2026-02-30', source: 'booklet' }] });
    expect(messagesAt(bad, 'history.0.date')).toContain('validation.invalidDate');

    const ok = valid({ history: [{ vaccine: 'influenza', date: '2025-10-15', source: 'booklet', confirmed: true }] });
    expect(assessmentSchema.safeParse(ok).success).toBe(true);
  });

  it('only allows known cantons and vaccines', () => {
    expect(assessmentSchema.safeParse(valid({ canton: 'XX' as AssessmentFormValues['canton'] })).success).toBe(false);
    expect(assessmentSchema.safeParse(valid({ vaccines: ['influenza', 'rsv'] })).success).toBe(true);
    expect(
      assessmentSchema.safeParse(valid({ vaccines: ['measles' as AssessmentFormValues['vaccines'][number]] })).success,
    ).toBe(false);
  });

  it('starts empty with "unknown" for every yes/no fact (the engine asks instead of guessing)', () => {
    const v = emptyAssessment();
    expect(v).toMatchObject({ canton: '', birthDate: '', ageYears: '', pregnant: 'unknown', immunodeficiency: 'unknown', recordAvailable: 'unknown' });
    expect(v.vaccines).toEqual([]);
    expect(v.history).toEqual([]);
  });
});
