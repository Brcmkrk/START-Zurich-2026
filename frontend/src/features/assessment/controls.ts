import { createContext, useContext } from 'react';
import type { UseFormSetValue } from 'react-hook-form';
import type { SafetyQuestionId } from './model';
import type { AssessmentFormValues } from './schema';

/**
 * The seam for the live flip control (#39, Efe's Codex): change one fact on the result screen and assess again,
 * without retyping. The values go through the same form, validation and request mapping as typed input.
 */
export type AssessmentPatch = Partial<
  Pick<AssessmentFormValues, 'birthDate' | 'ageYears' | 'canton' | 'assessmentDate' | 'immunodeficiencySeverity'>
> & { safety?: Partial<Record<SafetyQuestionId, string>> };

export interface AssessmentControls {
  /** The current form values (in memory). */
  getValues(): AssessmentFormValues;
  /** Sets the given fields; a birth date set here counts as entered by the pharmacist. */
  patch(p: AssessmentPatch): void;
  /** Validates and assesses again (same as pressing "Assess vaccination status"). */
  resubmit(): void;
}

export const AssessmentControlsContext = createContext<AssessmentControls | null>(null);

export function useAssessmentControls(): AssessmentControls {
  const ctx = useContext(AssessmentControlsContext);
  if (!ctx) throw new Error('useAssessmentControls must be used inside the assessment page');
  return ctx;
}

/** Applies a patch to the form. Used by AssessmentPage to implement `patch`. */
export function applyPatch(p: AssessmentPatch, setValue: UseFormSetValue<AssessmentFormValues>, validate: boolean): void {
  const options = { shouldDirty: true, shouldTouch: true, shouldValidate: validate };
  if (p.canton !== undefined) setValue('canton', p.canton, options);
  if (p.birthDate !== undefined) {
    setValue('birthDate', p.birthDate, options);
    setValue('birthDateSource', 'manual', options);
    setValue('birthDateConfirmed', true, options);
  }
  if (p.ageYears !== undefined) setValue('ageYears', p.ageYears, options);
  if (p.assessmentDate !== undefined) setValue('assessmentDate', p.assessmentDate, options);
  if (p.immunodeficiencySeverity !== undefined) setValue('immunodeficiencySeverity', p.immunodeficiencySeverity, options);
  for (const [id, value] of Object.entries(p.safety ?? {}) as [SafetyQuestionId, string | undefined][]) {
    if (value !== undefined) setValue(`safety.${id}`, value, options);
  }
}
