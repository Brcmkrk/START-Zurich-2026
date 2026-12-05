import { z } from 'zod';
import { CANTON_CODES } from '../../lib/config';

/**
 * Provisional frontend models for STEP 2 (AssessmentInput, VaccinationRecord, SafetyAnswer, DynamicQuestion).
 * They describe what the pharmacist entered or confirmed, nothing more: no medical meaning is derived here.
 * lib/api/assessmentAdapter.ts maps them to the FastAPI contract (src/types/api.ts) and reports every value the
 * contract cannot carry yet instead of dropping or guessing it. See frontend/README.md, "Contract mapping".
 */

// ---------------------------------------------------------------------------------------------------------------
// Vaccine catalogue (provisional frontend identifiers; mapped to contract VaccineId in catalogue.ts)

/** The eight categories of the cantonal workbook. `dtap_booster` covers dT / dTpa boosters with or without polio. */
export const CORE_VACCINE_IDS = [
  'influenza',
  'covid19',
  'tbe',
  'herpes_zoster',
  'dtap_booster',
  'pneumococcal',
  'meningococcal',
  'rsv',
] as const;
export type CoreVaccineId = (typeof CORE_VACCINE_IDS)[number];

/** Recorded history only: the frontend never asks the engine for a recommendation on these. */
export const HISTORICAL_VACCINE_IDS = ['mmr', 'hepatitis_a', 'hepatitis_b', 'hpv', 'polio', 'hib', 'other'] as const;
export type HistoricalVaccineId = (typeof HISTORICAL_VACCINE_IDS)[number];

export const CATALOGUE_IDS = [...CORE_VACCINE_IDS, ...HISTORICAL_VACCINE_IDS] as const;
export type CatalogueId = (typeof CATALOGUE_IDS)[number];

/** Antigen components, so a combination vaccine ("DiTePer + Polio", "Infanrix hexa") is one record, many antigens. */
export const ANTIGEN_IDS = [
  'diphtheria',
  'tetanus',
  'pertussis',
  'polio',
  'hib',
  'hepatitis_a',
  'hepatitis_b',
  'measles',
  'mumps',
  'rubella',
  'varicella',
  'hpv',
  'influenza',
  'covid19',
  'tbe',
  'herpes_zoster',
  'pneumococcal',
  'meningococcal_acwy',
  'meningococcal_b',
  'meningococcal_c',
  'rsv',
  'other',
] as const;
export type AntigenId = (typeof ANTIGEN_IDS)[number];

// ---------------------------------------------------------------------------------------------------------------
// Dates with explicit precision

/**
 * exact = "YYYY-MM-DD", month = "YYYY-MM", year = "YYYY", unknown = null.
 * Never padded: a year-only date is never turned into 1 January, a month-only date never into the 1st.
 */
export const DATE_PRECISIONS = ['exact', 'month', 'year', 'unknown'] as const;
export type DatePrecision = (typeof DATE_PRECISIONS)[number];

export const PARTIAL_DATE_PATTERN: Record<Exclude<DatePrecision, 'unknown'>, RegExp> = {
  exact: /^\d{4}-\d{2}-\d{2}$/,
  month: /^\d{4}-\d{2}$/,
  year: /^\d{4}$/,
};

// ---------------------------------------------------------------------------------------------------------------
// Vaccination history

export const HISTORY_ENTRY_MODES = ['upload', 'manual', 'unavailable'] as const;
export type HistoryEntryMode = (typeof HISTORY_ENTRY_MODES)[number];

/** How complete the documentation is. An empty booklet page never means "not vaccinated". */
export const HISTORY_STATUSES = ['complete', 'partial', 'none_documented', 'unknown'] as const;
export type HistoryStatus = (typeof HISTORY_STATUSES)[number];

export const VERIFICATION_STATUSES = [
  'verified',
  'needs_review',
  'unreadable',
  'information_missing',
  'excluded',
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const vaccinationRecordSchema = z
  .object({
    temporary_record_id: z.string().min(1),
    /** null = not identified yet (needs review or information missing). `other` = other or unidentified vaccine. */
    vaccine_id: z.enum(CATALOGUE_IDS).nullable(),
    /** As written in the booklet or said by the pharmacist ("DiTePer + Polio", "Boostrix"). Never translated. */
    original_vaccine_name: z.string().nullable(),
    antigen_components: z.array(z.enum(ANTIGEN_IDS)),
    administration_date: z.string().nullable(),
    date_precision: z.enum(DATE_PRECISIONS),
    /** The date exactly as read or typed ("1977", "05.2008"), kept for verification. */
    original_date_text: z.string().nullable(),
    /** As recorded ("1/2", "1. Dosis"). Never interpreted. */
    dose_annotation: z.string().nullable(),
    /** 1-based page in upload order, null for manual records. */
    source_page: z.number().int().positive().nullable(),
    verification_status: z.enum(VERIFICATION_STATUSES),
  })
  .superRefine((r, ctx) => {
    if (r.date_precision === 'unknown') {
      if (r.administration_date !== null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['administration_date'], message: 'validation.dateUnknownHasValue' });
      }
      return;
    }
    if (r.administration_date === null || !PARTIAL_DATE_PATTERN[r.date_precision].test(r.administration_date)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['administration_date'], message: 'validation.invalidDate' });
    }
  });
export type VaccinationRecord = z.infer<typeof vaccinationRecordSchema>;

export interface ImageRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Frontend-only bookkeeping for a record. Never sent as such; the adapter maps what the contract can carry. */
export interface RecordMeta {
  /** extracted = came from a booklet reader (backend or demo); manual = typed by the pharmacist. */
  origin: 'extracted' | 'manual';
  /** Which reader produced it. `demo` records are synthetic and always labelled. */
  extraction_source: 'backend' | 'demo' | null;
  /** true once the pharmacist confirmed or corrected it. Automatic values stay visibly unconfirmed. */
  human_confirmed: boolean;
  /** The uploaded page image this record was read from (key in the booklet image store). */
  image_id: string | null;
  /** Expiry printed on a vaccine sticker. Never an administration date. */
  expiry_date_text: string | null;
  note: string | null;
  lot: string | null;
  /** Only when the reader supplied one. Never computed or estimated in the frontend. */
  confidence: number | null;
  extracted_text: string | null;
  region: ImageRegion | null;
  /** The page heading the entry stood under. Shown, never used to classify the vaccine. */
  section_heading: string | null;
  /** The reader flagged the entry as unclear (or the classification is uncertain). */
  unclear: boolean;
  unclear_reason: string | null;
  /** Other readings of an unclear date (partial ISO), as supplied by the reader. */
  alternatives: string[];
  /** temporary_record_id of a record from an identical page image: shown as a possible duplicate, never deleted. */
  possible_duplicate_of: string | null;
  /**
   * What the reader returned for this record, frozen at import and never edited, so a pharmacist's correction can be
   * shown next to the original reading (evidence lens). Absent for manual records and for records made before.
   */
  reading?: RecordReading | null;
}

/** The clinically relevant values of an extracted record exactly as the reader returned them. */
export interface RecordReading {
  vaccine_id: VaccinationRecord['vaccine_id'];
  original_vaccine_name: string | null;
  antigen_components: VaccinationRecord['antigen_components'];
  administration_date: string | null;
  date_precision: VaccinationRecord['date_precision'];
  original_date_text: string | null;
  dose_annotation: string | null;
}

/** The reading snapshot of a record's current values (used once, at import). */
export function readingOf(r: VaccinationRecord): RecordReading {
  return {
    vaccine_id: r.vaccine_id,
    original_vaccine_name: r.original_vaccine_name,
    antigen_components: [...r.antigen_components],
    administration_date: r.administration_date,
    date_precision: r.date_precision,
    original_date_text: r.original_date_text,
    dose_annotation: r.dose_annotation,
  };
}

export type RecordDraft = VaccinationRecord & { meta: RecordMeta };

/** A note from the booklet that is not a vaccination (e.g. allergy "Penicillin?"). Shown verbatim, never parsed. */
export interface BookletNote {
  id: string;
  text: string;
  source_page: number | null;
  kind: 'allergy' | 'other';
  extraction_source: 'backend' | 'demo';
}

// ---------------------------------------------------------------------------------------------------------------
// Health and safety questions

export const ANSWER_VALUES = ['yes', 'no', 'unknown'] as const;
export type AnswerValue = (typeof ANSWER_VALUES)[number];

export const SAFETY_QUESTION_IDS = [
  'pregnancy',
  'immunodeficiency',
  'immunosuppressive_treatment',
  'severe_vaccine_reaction',
  'allergies',
  'chronic_conditions',
  'recent_infection',
  'exposure_risk',
  'occupational_travel',
  'post_exposure',
  'wound_tetanus',
  'medical_order',
] as const;
export type SafetyQuestionId = (typeof SAFETY_QUESTION_IDS)[number];

/** Asked up front. The others appear only when the backend asks or the pharmacist opens them. */
export const ESSENTIAL_SAFETY_QUESTIONS: readonly SafetyQuestionId[] = [
  'pregnancy',
  'immunodeficiency',
  'immunosuppressive_treatment',
  'severe_vaccine_reaction',
  'allergies',
];

export const safetyAnswerSchema = z.object({
  question_id: z.string().min(1),
  /** yes | no | unknown for yes/no/unknown questions, an option value otherwise. null = not answered. */
  answer_value: z.string().nullable(),
});
export type SafetyAnswer = z.infer<typeof safetyAnswerSchema>;

export const QUESTION_INPUT_TYPES = ['yes_no_unknown', 'single_choice', 'multi_choice', 'date', 'number'] as const;
export type QuestionInputType = (typeof QUESTION_INPUT_TYPES)[number];

export const dynamicQuestionSchema = z.object({
  question_id: z.string().min(1),
  /** i18n key of the question text. A backend question without a key carries its own text in `text`. */
  translation_key: z.string().min(1),
  input_type: z.enum(QUESTION_INPUT_TYPES),
  available_options: z.array(z.object({ value: z.string(), translation_key: z.string() })),
  required: z.boolean(),
  /** i18n key: why the question is asked (e.g. "asked by the assessment service"). */
  reason_key: z.string().nullable(),
  /** Text supplied by the backend (already in the request language); shown as text, never as HTML. */
  text: z.string().optional(),
});
export type DynamicQuestion = z.infer<typeof dynamicQuestionSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Assessment input (what "Assess vaccination status" submits, before mapping to the contract)

const isoDate = z.string().regex(PARTIAL_DATE_PATTERN.exact);

export const assessmentInputSchema = z
  .object({
    date_of_birth: isoDate.nullable(),
    age_years: z.number().int().min(0).max(120).nullable(),
    /** date_of_birth = age from a (confirmed) birth date; completed_years = only the age was given. */
    age_precision: z.enum(['date_of_birth', 'completed_years']),
    assessment_date: isoDate,
    pharmacy_canton: z.enum(CANTON_CODES),
    vaccination_history_status: z.enum(HISTORY_STATUSES),
    vaccination_records: z.array(vaccinationRecordSchema),
    safety_answers: z.array(safetyAnswerSchema),
  })
  .refine((v) => v.date_of_birth !== null || v.age_years !== null, {
    message: 'validation.ageOrBirthDate',
    path: ['date_of_birth'],
  });
export type AssessmentInput = z.infer<typeof assessmentInputSchema>;
