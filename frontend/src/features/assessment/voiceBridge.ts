import type { UseFormSetValue } from 'react-hook-form';
import type { CantonCode } from '../../lib/config';
import type { VaccineId } from '../../types/api';
import type { AssessmentFormValues, TriState } from './schema';

/**
 * What the voice panel (#13, features/voice) proposes, in the field names it has always used. The voice code stays
 * independent of the STEP 2 form shape; this bridge maps a confirmed proposal onto the form. Pure bookkeeping:
 * nothing is inferred that the pharmacist did not confirm.
 */
export interface VoiceFieldValues {
  canton?: CantonCode | '';
  birthDate?: string;
  ageYears?: string;
  pregnant?: TriState;
  immunodeficiency?: 'none' | 'moderate' | 'severe' | 'unknown';
  recordAvailable?: TriState;
  vaccines?: VaccineId[];
}

/** Applies confirmed voice fields to the form. `validate` = re-validate (after a first submit). */
export function applyVoiceFields(
  values: VoiceFieldValues,
  setValue: UseFormSetValue<AssessmentFormValues>,
  validate: boolean,
): void {
  const options = { shouldDirty: true, shouldTouch: true, shouldValidate: validate };
  if (values.canton !== undefined) setValue('canton', values.canton, options);
  if (values.birthDate !== undefined) {
    setValue('birthDate', values.birthDate, options);
    setValue('birthDateSource', 'manual', options);
    setValue('birthDateConfirmed', true, options);
  }
  if (values.ageYears !== undefined) setValue('ageYears', values.ageYears, options);
  if (values.pregnant !== undefined) setValue('safety.pregnancy', values.pregnant, options);
  if (values.immunodeficiency !== undefined) {
    const v = values.immunodeficiency;
    if (v === 'none') {
      setValue('safety.immunodeficiency', 'no', options);
      setValue('immunodeficiencySeverity', '', options);
    } else if (v === 'unknown') {
      setValue('safety.immunodeficiency', 'unknown', options);
      setValue('immunodeficiencySeverity', '', options);
    } else {
      setValue('safety.immunodeficiency', 'yes', options);
      setValue('immunodeficiencySeverity', v, options);
    }
  }
  if (values.recordAvailable !== undefined) {
    // "Yes, there is a record" says nothing about completeness: keep what the pharmacist chose, else leave it open.
    if (values.recordAvailable === 'no') setValue('historyStatus', 'none_documented', options);
    else if (values.recordAvailable === 'unknown') setValue('historyStatus', 'unknown', options);
  }
  // As in STEP 1: the vaccines said in the sentence replace the selection.
  if (values.vaccines !== undefined) setValue('vaccines', [...values.vaccines], options);
}
