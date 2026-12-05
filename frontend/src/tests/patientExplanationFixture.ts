import type { VaccineId } from '../types/api';
import type { AssessmentResult, Dimension, DimensionResult, VaccineResult } from '../features/results/types';

/**
 * Synthetic STEP 3 view-model results for the patient explanation tests. The engine's free text deliberately
 * contains a product name ("Shingrix") so the tests can prove it never reaches the patient text.
 */

export const BRAND_IN_ENGINE_TEXT = 'Shingrix';

export function dim(dimension: Dimension, value: string | null, open = false): DimensionResult {
  return {
    dimension,
    value,
    labelKey: `verdictValue.${value ?? 'not_supplied'}`,
    tone: 'unknown',
    rule_id: value === null ? null : `test.${dimension}.${value}`,
    open,
    reason: `${BRAND_IN_ENGINE_TEXT}: engine reason for ${dimension} = ${value ?? 'none'}.`,
    reasonLanguage: 'de',
    evidence: [],
    evidenceMissing: true,
  };
}

export interface VaccineValues {
  status?: string | null;
  recommendation?: string | null;
  pharmacy?: string | null;
  coverage_today?: string | null;
  coverage_2027?: string | null;
  next_due?: Partial<VaccineResult['next_due']>;
  open?: boolean;
  evaluated?: boolean;
}

export function vaccine(id: VaccineId, v: VaccineValues = {}): VaccineResult {
  const evaluated = v.evaluated ?? true;
  const make = (d: Dimension, value: string | null | undefined) =>
    evaluated && value !== undefined && value !== null ? dim(d, value, v.open ?? false) : null;
  return {
    vaccine_id: id,
    evaluated,
    label: `${BRAND_IN_ENGINE_TEXT} (engine label)`,
    status: make('status', v.status),
    recommendation: make('recommendation', v.recommendation),
    pharmacy: make('pharmacy', v.pharmacy),
    coverage_today: make('coverage_today', v.coverage_today),
    coverage_2027: make('coverage_2027', v.coverage_2027),
    medical_order: null,
    next_due: { date: null, earliest: null, latest: null, overdue: null, ...v.next_due },
    calculation: [],
    conflicts: [],
    bucket: evaluated ? 'other' : 'not_evaluated',
    hasRestriction: false,
    hasOpenInformation: v.open ?? false,
  };
}

export function result(vaccines: VaccineResult[], over: Partial<AssessmentResult> = {}): AssessmentResult {
  return {
    assessment_id: 'test-assessment',
    completeness: 'completed',
    assessment_date: '2026-12-05',
    evaluated_at: '2026-12-05T09:00:00.000Z',
    ruleset_version: 'test-rules',
    dataset_frozen_at: null,
    language: 'de',
    headline: `${BRAND_IN_ENGINE_TEXT} headline from the engine`,
    disclaimer: null,
    vaccines,
    follow_up: null,
    coadministration: null,
    counts: { action_needed: 0, up_to_date: 0, needs_review: 0, other: vaccines.length, not_evaluated: 0 },
    input: { assessmentDate: '2026-12-05', canton: 'ZH', ageYears: 67, birthDate: null },
    demo: false,
    ...over,
  };
}

/** A typical mixed result: booster due with a medical order from 2027, one open, one not evaluated. */
export function mixedResult(over: Partial<AssessmentResult> = {}): AssessmentResult {
  return result(
    [
      vaccine('herpes_zoster', {
        status: 'booster_due',
        recommendation: 'recommended',
        pharmacy: 'allowed',
        coverage_today: 'covered_pharmacy',
        coverage_2027: 'covered_with_medical_order',
        next_due: { date: '2027-03-01' },
      }),
      vaccine('dtp_booster', {
        status: 'info_missing',
        recommendation: 'needs_info',
        pharmacy: 'doctor_needed',
        coverage_today: 'needs_info',
        coverage_2027: 'needs_info',
        open: true,
      }),
      vaccine('rsv', { evaluated: false }),
    ],
    over,
  );
}
