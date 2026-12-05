import type { TFunction } from 'i18next';
import { get, type FieldError, type FieldErrors } from 'react-hook-form';
import { ESSENTIAL_SAFETY_QUESTIONS } from './model';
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
  /** The numbered section the field is in (1-5), to open it before focusing. */
  step: number;
}

/** Fields in screen order: [path, label key, section]. */
function fieldOrder(): [path: string, labelKey: string, step: number][] {
  return [
    ['historyMode', 'review.label.historyMode', 1],
    ['historyStatus', 'review.label.historyStatus', 1],
    ['birthDate', 'patient.birthDate.label', 3],
    ['ageYears', 'patient.ageYears.label', 3],
    ['assessmentDate', 'patient.assessmentDate.label', 3],
    ['canton', 'patient.canton.label', 3],
    ['vaccines', 'patient.vaccines.legend', 3],
    ...ESSENTIAL_SAFETY_QUESTIONS.map((id): [string, string, number] => [`safety.${id}`, `review.safety.${id}`, 4]),
    ['immunodeficiencySeverity', 'review.label.immunodeficiencySeverity', 4],
  ];
}

/** Every current error in the order the fields appear on screen. */
export function collectErrors(
  t: TFunction,
  errors: FieldErrors<AssessmentFormValues>,
  recordsLength: number,
): ErrorSummaryItem[] {
  const items: ErrorSummaryItem[] = [];
  const add = (path: string, label: string, step: number) => {
    const message = errorText(t, get(errors, path) as FieldError | undefined);
    if (message) items.push({ path, label, message, step });
  };
  const order = fieldOrder();
  for (const [path, key, step] of order.filter(([, , s]) => s === 1)) add(path, t(key), step);
  for (let i = 0; i < recordsLength; i += 1) {
    add(`records.${i}.vaccine_id`, t('review.label.recordVaccine', { index: i + 1 }), 2);
    add(`records.${i}.administration_date`, t('review.label.recordDate', { index: i + 1 }), 2);
  }
  for (const [path, key, step] of order.filter(([, , s]) => s > 1)) add(path, t(key), step);
  return items;
}
