import type { FieldPath } from 'react-hook-form';
import { CANTON_CODES } from '../../lib/config';
import { IMMUNODEFICIENCY_CHOICES, type AssessmentFormValues, type TriState } from './schema';

/**
 * Translates between the engine's field names (contract Patient, snake_case) and the form's fields.
 * Pure bookkeeping: no medical meaning is added or removed.
 */

export type FormPath = FieldPath<AssessmentFormValues>;

/** Contract patient field -> form field, for the facts the form itself asks. */
export const PATIENT_TO_FORM = {
  canton: 'canton',
  birth_date: 'birthDate',
  age_years: 'ageYears',
  pregnant: 'pregnant',
  immunodeficiency: 'immunodeficiency',
  vaccination_record_available: 'recordAvailable',
} as const satisfies Record<string, FormPath>;

export type FormBackedField = keyof typeof PATIENT_TO_FORM;

export function isFormBackedField(field: string): field is FormBackedField {
  return Object.prototype.hasOwnProperty.call(PATIENT_TO_FORM, field);
}

function boolToTri(value: unknown): TriState | null {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  if (value === null) return 'unknown';
  return null;
}

/**
 * The form value for an engine answer to a form-backed field, or null if the value does not fit the form
 * (then the caller keeps it as an extra fact instead of dropping it).
 */
export function toFormValue(field: FormBackedField, value: unknown): string | null {
  switch (field) {
    case 'canton':
      return typeof value === 'string' && (CANTON_CODES as readonly string[]).includes(value) ? value : null;
    case 'birth_date':
      return typeof value === 'string' ? value : null;
    case 'age_years':
      return typeof value === 'number' && Number.isInteger(value) ? String(value) : null;
    case 'pregnant':
    case 'vaccination_record_available':
      return boolToTri(value);
    case 'immunodeficiency':
      if (value === null) return 'unknown';
      return typeof value === 'string' && (IMMUNODEFICIENCY_CHOICES as readonly string[]).includes(value) ? value : null;
  }
}

const HISTORY_PATH = /^history\[(\d+)\](?:\.(\w+))?$/;

/** The engine's "history[2].date" as a form path ("history.2.date"); other dose fields mark the vaccine select. */
function historyPath(field: string): FormPath | null {
  const m = HISTORY_PATH.exec(field);
  if (!m) return null;
  const index = Number(m[1]);
  const part = m[2];
  if (part === 'date') return `history.${index}.date`;
  if (part === 'source') return `history.${index}.source`;
  return `history.${index}.vaccine`;
}

/** The form field a follow-up question about `field` would fill, if the form has one. */
export function questionFormPath(field: string): FormPath | null {
  if (isFormBackedField(field)) return PATIENT_TO_FORM[field];
  const m = HISTORY_PATH.exec(field);
  return m && m[2] === 'date' ? historyPath(field) : null;
}

/**
 * The form field to mark for a 422 `error.field` such as "patient.birth_date", "patient.history[0].date" or
 * "vaccines". Null when the form has no matching field (the message is still shown in the results area).
 */
export function errorFieldToFormPath(field: string | null): FormPath | null {
  if (!field) return null;
  if (field === 'vaccines') return 'vaccines';
  const name = field.startsWith('patient.') ? field.slice('patient.'.length) : field;
  if (isFormBackedField(name)) return PATIENT_TO_FORM[name];
  return historyPath(name);
}

/** DOM id of a form field's control (or of the wrapper of a choice group). No patient data in ids. */
export function fieldDomId(path: string): string {
  return `assessment-field-${path.replace(/\./g, '-')}`;
}

/** Moves focus to a field: the control itself, or the checked / first radio inside a group. */
export function focusField(path: string): void {
  const el = document.getElementById(fieldDomId(path));
  if (!el) return;
  const target = el.matches('input, select, textarea, button')
    ? el
    : el.querySelector<HTMLElement>('input:checked, input, select, textarea, button');
  target?.focus();
}
