import type { TFunction } from 'i18next';
import { get, type FieldError, type FieldErrors } from 'react-hook-form';
import type { AssessmentFormValues } from './schema';

/**
 * Error texts for the form. Client-side messages are i18n keys (validation.*) and are translated when shown, so a
 * language switch also switches them. Messages set from a 422 answer (type "server") are the engine's own text.
 */
export function errorText(t: TFunction, error: FieldError | undefined): string | undefined {
  if (!error?.message) return undefined;
  return error.type === 'server' ? error.message : t(error.message);
}

export interface ErrorSummaryItem {
  path: string;
  label: string;
  message: string;
}

const PATIENT_FIELDS: [path: string, labelKey: string][] = [
  ['canton', 'patient.canton.label'],
  ['birthDate', 'patient.birthDate.label'],
  ['ageYears', 'patient.ageYears.label'],
  ['pregnant', 'patient.pregnant.legend'],
  ['immunodeficiency', 'patient.immunodeficiency.legend'],
  ['recordAvailable', 'patient.recordAvailable.legend'],
  ['vaccines', 'patient.vaccines.legend'],
];

const DOSE_FIELDS: [part: string, labelKey: string][] = [
  ['vaccine', 'history.vaccine'],
  ['date', 'history.date'],
  ['source', 'history.source'],
];

/** Every current error in the order the fields appear on screen. */
export function collectErrors(
  t: TFunction,
  errors: FieldErrors<AssessmentFormValues>,
  historyLength: number,
): ErrorSummaryItem[] {
  const items: ErrorSummaryItem[] = [];
  const add = (path: string, label: string) => {
    const message = errorText(t, get(errors, path) as FieldError | undefined);
    if (message) items.push({ path, label, message });
  };
  for (const [path, key] of PATIENT_FIELDS) add(path, t(key));
  for (let i = 0; i < historyLength; i += 1) {
    for (const [part, key] of DOSE_FIELDS) {
      add(`history.${i}.${part}`, `${t('history.entry', { index: i + 1 })}: ${t(key)}`);
    }
  }
  return items;
}
