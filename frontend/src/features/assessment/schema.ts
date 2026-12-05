import { z } from 'zod';
import { CANTON_CODES, REFERENCE_DATE, type CantonCode } from '../../lib/config';
import { isAfter, isIsoDate } from '../../lib/date';
import { ageMatches } from '../../lib/age';
import { VACCINE_IDS, type VaccineId } from '../../types/api';
import {
  ESSENTIAL_SAFETY_QUESTIONS,
  HISTORY_ENTRY_MODES,
  HISTORY_STATUSES,
  PARTIAL_DATE_PATTERN,
  SAFETY_QUESTION_IDS,
  type BookletNote,
  type HistoryEntryMode,
  type HistoryStatus,
  type RecordDraft,
  type SafetyQuestionId,
} from './model';

/**
 * The assessment form (STEP 2). It only checks that the input is well formed and that required inputs are there.
 * It never decides anything medical: an incomplete vaccination history or an "Unknown" answer never blocks
 * submission; the backend turns those into missing-information or doctor-needed outcomes.
 *
 * Validation messages are i18n keys (validation.*), translated when rendered, so a language switch also switches
 * visible errors without re-validating.
 */

export const TRI_STATE = ['yes', 'no', 'unknown'] as const;
export type TriState = (typeof TRI_STATE)[number];

export const IMMUNODEFICIENCY_SEVERITIES = ['moderate', 'severe', 'unknown'] as const;
export type ImmunodeficiencySeverity = (typeof IMMUNODEFICIENCY_SEVERITIES)[number];

export interface AssessmentFormValues {
  historyMode: '' | HistoryEntryMode;
  historyStatus: '' | HistoryStatus;
  /** useFieldArray name 'records' (the RHF key `id` is free: records use temporary_record_id). */
  records: RecordDraft[];
  notes: BookletNote[];
  /** Exact ISO 'YYYY-MM-DD' or ''. */
  birthDate: string;
  birthDateSource: 'manual' | 'booklet';
  /** false while prefilled from a booklet and not yet confirmed by the pharmacist. */
  birthDateConfirmed: boolean;
  /** Completed years as typed, or ''. */
  ageYears: string;
  /** Exact ISO, default REFERENCE_DATE (the contract's "today"). */
  assessmentDate: string;
  /** Never preselected. */
  canton: CantonCode | '';
  /** '' = unanswered; 'yes' | 'no' | 'unknown' or an option value. */
  safety: Record<SafetyQuestionId, string>;
  /** Only when safety.immunodeficiency = 'yes'. */
  immunodeficiencySeverity: '' | ImmunodeficiencySeverity;
  /** Condition codes from /api/meta, only when safety.chronic_conditions = 'yes'. */
  conditions: string[];
  /** Contract ids to assess; [] = all 8 (#41). */
  vaccines: VaccineId[];
}

export function emptySafetyAnswers(): Record<SafetyQuestionId, string> {
  return Object.fromEntries(SAFETY_QUESTION_IDS.map((id) => [id, ''])) as Record<SafetyQuestionId, string>;
}

export function emptyAssessment(assessmentDate: string = REFERENCE_DATE): AssessmentFormValues {
  return {
    historyMode: '',
    historyStatus: '',
    records: [],
    notes: [],
    birthDate: '',
    birthDateSource: 'manual',
    birthDateConfirmed: true,
    ageYears: '',
    assessmentDate,
    canton: '',
    safety: emptySafetyAnswers(),
    immunodeficiencySeverity: '',
    conditions: [],
    vaccines: [],
  };
}

const custom = (ctx: z.RefinementCtx, path: (string | number)[], message: string) =>
  ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });

/**
 * Structural checks only. Records are kept loose here (z.custom) and checked in superRefine, so that the form keeps
 * every bookkeeping field of a RecordDraft untouched.
 */
export const assessmentSchema: z.ZodType<AssessmentFormValues> = z
  .object({
    historyMode: z.union([z.enum(HISTORY_ENTRY_MODES), z.literal('')]),
    historyStatus: z.union([z.enum(HISTORY_STATUSES), z.literal('')]),
    records: z.array(z.custom<RecordDraft>((v) => typeof v === 'object' && v !== null)),
    notes: z.array(z.custom<BookletNote>((v) => typeof v === 'object' && v !== null)),
    birthDate: z.string(),
    birthDateSource: z.enum(['manual', 'booklet']),
    birthDateConfirmed: z.boolean(),
    ageYears: z.string(),
    assessmentDate: z.string(),
    canton: z.union([z.enum(CANTON_CODES), z.literal('')]),
    safety: z.record(z.enum(SAFETY_QUESTION_IDS), z.string()) as z.ZodType<Record<SafetyQuestionId, string>>,
    immunodeficiencySeverity: z.union([z.enum(IMMUNODEFICIENCY_SEVERITIES), z.literal('')]),
    conditions: z.array(z.string()),
    vaccines: z.array(z.enum(VACCINE_IDS)),
  })
  .superRefine((v, ctx) => {
    // Assessment date: required, a real calendar day.
    const assessmentDate = v.assessmentDate.trim();
    const dateOk = isIsoDate(assessmentDate);
    if (!assessmentDate) custom(ctx, ['assessmentDate'], 'validation.assessmentDateRequired');
    else if (!dateOk) custom(ctx, ['assessmentDate'], 'validation.invalidDate');

    // Canton of the pharmacy: required, never guessed.
    if (v.canton.length === 0) custom(ctx, ['canton'], 'validation.cantonRequired');

    // Birth date or age in completed years.
    const birth = v.birthDate.trim();
    const age = v.ageYears.trim();
    if (!birth && !age) custom(ctx, ['birthDate'], 'validation.ageOrBirthDate');
    let birthOk = false;
    if (birth) {
      if (!isIsoDate(birth)) custom(ctx, ['birthDate'], 'validation.invalidDate');
      else if (dateOk && isAfter(birth, assessmentDate)) custom(ctx, ['birthDate'], 'validation.dateAfterAssessment');
      else birthOk = true;
      if (birthOk && v.birthDateSource === 'booklet' && !v.birthDateConfirmed) {
        custom(ctx, ['birthDate'], 'validation.birthDateUnconfirmed');
      }
    }
    let ageOk = false;
    if (age) {
      const n = Number(age);
      if (!/^\d{1,3}$/.test(age) || n < 0 || n > 120) custom(ctx, ['ageYears'], 'validation.ageRange');
      else ageOk = true;
    }
    if (birthOk && ageOk && dateOk && !ageMatches(birth, Number(age), assessmentDate)) {
      custom(ctx, ['ageYears'], 'validation.ageMismatch');
    }

    // Vaccination history availability: required, but "Unknown completeness" is a valid answer.
    if (v.historyStatus.length === 0) custom(ctx, ['historyStatus'], 'validation.historyStatusRequired');

    // Essential safety questions: an answer is required; "Unknown" counts as an answer.
    for (const id of ESSENTIAL_SAFETY_QUESTIONS) {
      if (!v.safety[id]) custom(ctx, ['safety', id], 'validation.answerRequired');
    }
    if (v.safety.immunodeficiency === 'yes' && v.immunodeficiencySeverity.length === 0) {
      custom(ctx, ['immunodeficiencySeverity'], 'validation.answerRequired');
    }

    // Records: structure only. Incomplete or unverified records never block.
    v.records.forEach((r, i) => {
      if (r.meta?.origin === 'manual' && r.vaccine_id === null && r.verification_status !== 'excluded') {
        custom(ctx, ['records', i, 'vaccine_id'], 'validation.vaccineRequired');
      }
      if (r.date_precision === 'unknown') return;
      const value = r.administration_date;
      if (value === null || !PARTIAL_DATE_PATTERN[r.date_precision].test(value)) {
        custom(ctx, ['records', i, 'administration_date'], 'validation.invalidDate');
      } else if (r.date_precision === 'exact' && !isIsoDate(value)) {
        custom(ctx, ['records', i, 'administration_date'], 'validation.invalidDate');
      }
    });
  }) as unknown as z.ZodType<AssessmentFormValues>;

/** Which inputs the review section lists, and how. */
export type RequirementLevel = 'required' | 'conditional' | 'optional';
