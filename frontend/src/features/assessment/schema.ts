import { z } from 'zod';
import { CANTON_CODES, REFERENCE_DATE } from '../../lib/config';
import { isAfter, isIsoDate } from '../../lib/date';
import { VACCINE_IDS } from '../../types/api';

/**
 * Form model for one assessment. It only checks that the input is well formed (dates, ranges, required fields).
 * It never decides anything medical: that is the backend's job.
 *
 * Validation messages are i18n keys (validation.*), translated when rendered, so switching the language also
 * switches visible errors without re-validating.
 */

export const TRI_STATE = ['yes', 'no', 'unknown'] as const;
export type TriState = (typeof TRI_STATE)[number];

export const IMMUNODEFICIENCY_CHOICES = ['none', 'moderate', 'severe', 'unknown'] as const;
export const DOSE_SOURCES = ['booklet', 'patient', 'pharmacist'] as const;

const doseSchema = z.object({
  vaccine: z.string().min(1, 'validation.vaccineRequired'),
  date: z
    .string()
    .min(1, 'validation.dateRequired')
    .refine(isIsoDate, 'validation.invalidDate')
    .refine((d) => !isAfter(d, REFERENCE_DATE), 'validation.dateAfterReference'),
  source: z.enum(DOSE_SOURCES),
  /** Product name as read from the booklet (optional, passed through to the engine). */
  product: z.string().optional(),
  /** false = read by the booklet reader and not confirmed yet (contract Dose.confirmed). Missing = confirmed. */
  confirmed: z.boolean().optional(),
});

export const assessmentSchema = z
  .object({
    // `length > 0` instead of `!== ''`: TypeScript would infer a type predicate and drop '' from the form type.
    canton: z.union([z.enum(CANTON_CODES), z.literal('')]).refine((v) => v.length > 0, 'validation.cantonRequired'),
    birthDate: z.string(),
    ageYears: z.string(),
    pregnant: z.enum(TRI_STATE),
    immunodeficiency: z.enum(IMMUNODEFICIENCY_CHOICES),
    recordAvailable: z.enum(TRI_STATE),
    vaccines: z.array(z.enum(VACCINE_IDS)),
    history: z.array(doseSchema),
  })
  .superRefine((v, ctx) => {
    const birth = v.birthDate.trim();
    const age = v.ageYears.trim();
    if (!birth && !age) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['birthDate'], message: 'validation.ageOrBirthDate' });
    }
    if (birth) {
      if (!isIsoDate(birth)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['birthDate'], message: 'validation.invalidDate' });
      } else if (isAfter(birth, REFERENCE_DATE)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['birthDate'], message: 'validation.dateAfterReference' });
      }
    }
    if (age) {
      const n = Number(age);
      if (!/^\d{1,3}$/.test(age) || n < 0 || n > 120) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ageYears'], message: 'validation.ageRange' });
      }
    }
  });

export type AssessmentFormValues = z.infer<typeof assessmentSchema>;
export type DoseFormValues = z.infer<typeof doseSchema>;

export function emptyAssessment(): AssessmentFormValues {
  return {
    canton: '',
    birthDate: '',
    ageYears: '',
    pregnant: 'unknown',
    immunodeficiency: 'unknown',
    recordAvailable: 'unknown',
    vaccines: [],
    history: [],
  };
}

export function emptyDose(): DoseFormValues {
  return { vaccine: '', date: '', source: 'booklet' };
}
