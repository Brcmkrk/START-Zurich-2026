import type { FieldPath } from 'react-hook-form';
import { CANTON_CODES } from '../../lib/config';
import { previewUnsent } from '../../lib/api/assessmentAdapter';
import type { Question } from '../../types/api';
import { SAFETY_QUESTIONS } from '../safety/questions';
import type { DynamicQuestion, SafetyQuestionId } from './model';
import type { AssessmentFormValues } from './schema';

/**
 * Translates between the engine's field names (contract Patient, snake_case) and the STEP 2 form.
 * Pure bookkeeping: no medical meaning is added or removed. The mapping of the form to the request itself lives
 * in lib/api/assessmentAdapter.ts.
 */

export type FormPath = FieldPath<AssessmentFormValues>;

/** Contract patient field -> form field, for the facts the form itself asks. */
export const PATIENT_TO_FORM = {
  canton: 'canton',
  birth_date: 'birthDate',
  age_years: 'ageYears',
  pregnant: 'safety.pregnancy',
  immunodeficiency: 'safety.immunodeficiency',
  vaccination_record_available: 'historyStatus',
  injury: 'safety.wound_tetanus',
  contact_with_risk_persons: 'safety.exposure_risk',
} as const satisfies Record<string, FormPath>;

export type FormBackedField = keyof typeof PATIENT_TO_FORM;

/** Engine field -> the safety question that asks the same thing (for the dynamic question list in section 4). */
const ENGINE_TO_SAFETY: Partial<Record<string, SafetyQuestionId>> = {
  pregnant: 'pregnancy',
  immunodeficiency: 'immunodeficiency',
  injury: 'wound_tetanus',
  contact_with_risk_persons: 'exposure_risk',
  conditions: 'chronic_conditions',
};

export function isFormBackedField(field: string): field is FormBackedField {
  return Object.prototype.hasOwnProperty.call(PATIENT_TO_FORM, field);
}

function boolToAnswer(value: unknown): 'yes' | 'no' | 'unknown' | null {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  if (value === null) return 'unknown';
  return null;
}

/** A form change for an engine answer: one or more paths with their new values. */
export type FormPatch = [path: FormPath, value: unknown][];

/**
 * The form changes for an engine answer to a form-backed field, or null if the value does not fit the form
 * (then the caller keeps it as an extra fact instead of dropping it).
 */
export function toFormPatch(
  field: FormBackedField,
  value: unknown,
  current: Pick<AssessmentFormValues, 'historyStatus'>,
): FormPatch | null {
  switch (field) {
    case 'canton':
      return typeof value === 'string' && (CANTON_CODES as readonly string[]).includes(value)
        ? [['canton', value]]
        : null;
    case 'birth_date':
      return typeof value === 'string'
        ? [
            ['birthDate', value],
            ['birthDateSource', 'manual'],
            ['birthDateConfirmed', true],
          ]
        : null;
    case 'age_years':
      return typeof value === 'number' && Number.isInteger(value) ? [['ageYears', String(value)]] : null;
    case 'pregnant':
    case 'contact_with_risk_persons': {
      const answer = boolToAnswer(value);
      return answer ? [[PATIENT_TO_FORM[field], answer]] : null;
    }
    case 'immunodeficiency':
      if (value === null) return [['safety.immunodeficiency', 'unknown'], ['immunodeficiencySeverity', '']];
      if (value === 'none') return [['safety.immunodeficiency', 'no'], ['immunodeficiencySeverity', '']];
      if (value === 'moderate' || value === 'severe') {
        return [['safety.immunodeficiency', 'yes'], ['immunodeficiencySeverity', value]];
      }
      return null;
    case 'vaccination_record_available':
      if (value === false) return [['historyStatus', 'none_documented']];
      if (value === null) return [['historyStatus', 'unknown']];
      // "A record is available" says nothing about completeness: never upgrade to "complete".
      if (value === true) {
        return current.historyStatus === 'complete' || current.historyStatus === 'partial'
          ? []
          : [['historyStatus', 'partial']];
      }
      return null;
    case 'injury':
      if (value === null) return [['safety.wound_tetanus', 'unknown']];
      return value === 'none' || value === 'clean_minor' || value === 'other_wound'
        ? [['safety.wound_tetanus', value]]
        : null;
  }
}

const HISTORY_PATH = /^history\[(\d+)\](?:\.(\w+))?$/;

/**
 * Index in `records` of the i-th record that was sent as `history[i]` (the adapter sends records in form order and
 * skips the ones it reports as unsent).
 */
export function sentRecordIndex(values: AssessmentFormValues, historyIndex: number): number | null {
  const unsent = new Set(previewUnsent(values).filter((u) => u.kind === 'record').map((u) => u.id));
  let seen = -1;
  for (let i = 0; i < values.records.length; i += 1) {
    const record = values.records[i];
    if (!record || unsent.has(record.temporary_record_id)) continue;
    seen += 1;
    if (seen === historyIndex) return i;
  }
  return null;
}

/** The engine's "history[2].date" as a form path of the matching record; other dose fields mark the vaccine. */
function historyPath(field: string, values: AssessmentFormValues | null): FormPath | null {
  const m = HISTORY_PATH.exec(field);
  if (!m || !values) return null;
  const index = sentRecordIndex(values, Number(m[1]));
  if (index === null) return null;
  return m[2] === 'date' ? `records.${index}.administration_date` : `records.${index}.vaccine_id`;
}

/** The form field a follow-up question about `field` would fill, if the form has one. */
export function questionFormPath(field: string): FormPath | null {
  return isFormBackedField(field) ? PATIENT_TO_FORM[field] : null;
}

/**
 * The form field to mark for a 422 `error.field` such as "patient.birth_date", "patient.history[0].date" or
 * "vaccines". Null when the form has no matching field (the message is still shown in the results area).
 */
export function errorFieldToFormPath(field: string | null, values: AssessmentFormValues | null = null): FormPath | null {
  if (!field) return null;
  if (field === 'vaccines') return 'vaccines';
  if (field === 'today') return 'assessmentDate';
  const name = field.startsWith('patient.') ? field.slice('patient.'.length) : field;
  if (isFormBackedField(name)) return PATIENT_TO_FORM[name];
  return historyPath(name, values);
}

/**
 * The engine's follow-up question as a dynamic question for section 4, when it asks one of the safety questions.
 * Its own text (already in the request language) is kept and shown as text.
 */
export function engineQuestionToDynamic(question: Question | null | undefined): DynamicQuestion | null {
  if (!question) return null;
  const id = ENGINE_TO_SAFETY[question.field];
  if (!id) return null;
  const base = SAFETY_QUESTIONS[id];
  return { ...base, required: true, reason_key: 'steps.askedByService', text: question.text };
}

/** DOM id of a form field's control (or of the wrapper of a choice group). No patient data in ids. */
export function fieldDomId(path: string): string {
  return `assessment-field-${path.replace(/\./g, '-')}`;
}

/**
 * Moves focus to a field: the control itself, or the checked / first radio inside a group. Controls rendered by
 * other features (safety questions, records) are found by their form `name` when they have no fieldDomId.
 */
export function focusField(path: string): void {
  const el = document.getElementById(fieldDomId(path));
  if (el) {
    const target = el.matches('input, select, textarea, button')
      ? el
      : el.querySelector<HTMLElement>('input:checked, input, select, textarea, button');
    target?.focus();
    return;
  }
  const named = Array.from(document.getElementsByName(path)) as HTMLElement[];
  const checked = named.find((n) => n instanceof HTMLInputElement && n.checked);
  (checked ?? named[0])?.focus();
}
