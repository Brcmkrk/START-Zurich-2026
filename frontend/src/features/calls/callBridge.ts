import type { UseFormSetValue } from 'react-hook-form';
import { CANTON_CODES, type CantonCode } from '../../lib/config';
import type { IncomingCallEntry } from '../../lib/api/voiceDesk';
import { ESSENTIAL_SAFETY_QUESTIONS } from '../assessment/model';
import type { AssessmentFormValues, TriState } from '../assessment/schema';
import { applyVoiceFields, type VoiceFieldValues } from '../assessment/voiceBridge';
import { blankFacts, type Facts } from '../counter/model';
import type { VaccineId } from '../../types/api';

function toTriState(v: boolean | null | undefined): TriState {
  if (v === true) return 'yes';
  if (v === false) return 'no';
  return 'unknown';
}

function toCanton(code: string | null | undefined): CantonCode | '' {
  if (!code) return '';
  const upper = code.toUpperCase() as CantonCode;
  return (CANTON_CODES as readonly string[]).includes(upper) ? upper : '';
}

/**
 * What the call collected, in the voice panel's field names (features/assessment/voiceBridge.ts): the one mapping of a
 * callback entry that the assessment form (applyIncomingCallToForm) and the counter (counterFactsOfCall) both use.
 * "Weakened immune system: yes" without a severity has no field value here: each side asks for the severity.
 */
export function callFields(entry: IncomingCallEntry): VoiceFieldValues {
  const p = entry.patient;
  const values: VoiceFieldValues = {
    canton: toCanton(p.canton),
    ageYears: p.age_years != null ? String(p.age_years) : '',
    pregnant: toTriState(p.pregnant),
    recordAvailable: toTriState(p.vaccination_record_available),
    vaccines: [...entry.vaccines],
  };
  if (p.immunodeficiency === 'none' || p.immunodeficiency === 'moderate' || p.immunodeficiency === 'severe') {
    values.immunodeficiency = p.immunodeficiency;
  } else if (p.immunodeficiency_present === false) {
    values.immunodeficiency = 'none';
  } else if (p.immunodeficiency_present !== true) {
    values.immunodeficiency = 'unknown';
  }
  return values;
}

/** "13:10": the time the call came in, in the screen's locale (the raw value if it is not a date). */
export function formatCallTime(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date);
  } catch {
    return iso;
  }
}

/**
 * Populates the assessment form from an incoming phone pre-check entry (#88), reusing `applyVoiceFields`.
 * Leaves unasked essential safety questions as `'unknown'` so `/api/decide` can run immediately and surface
 * any remaining follow-up question for the pharmacist to ask on callback.
 */
export function applyIncomingCallToForm(
  entry: IncomingCallEntry,
  setValue: UseFormSetValue<AssessmentFormValues>,
): void {
  const p = entry.patient;
  const options = { shouldDirty: true, shouldTouch: true, shouldValidate: false };

  setValue('records', [], options);
  setValue('notes', [], options);
  setValue('birthDate', '', options);
  setValue('birthDateSource', 'manual', options);
  setValue('birthDateConfirmed', true, options);

  if (p.vaccination_record_available === false) {
    setValue('historyMode', 'unavailable', options);
    setValue('historyStatus', 'none_documented', options);
  } else {
    setValue('historyMode', 'manual', options);
    setValue('historyStatus', 'unknown', options);
  }

  for (const qId of ESSENTIAL_SAFETY_QUESTIONS) {
    setValue(`safety.${qId}`, 'unknown', options);
  }

  const voiceValues = callFields(entry);
  if (p.immunodeficiency_present === true && !voiceValues.immunodeficiency) {
    setValue('safety.immunodeficiency', 'yes', options);
    setValue('immunodeficiencySeverity', 'unknown', options);
  }

  applyVoiceFields(voiceValues, setValue, false);

  if (p.conditions && p.conditions.length > 0) {
    setValue('safety.chronic_conditions', 'yes', options);
    setValue('conditions', [...p.conditions], options);
  } else {
    setValue('conditions', [], options);
  }
}

const BOOL_OF: Record<TriState, boolean | null> = { yes: true, no: false, unknown: null };

/**
 * The counter's facts and vaccines for a callback entry, from the same mapping as the form (callFields). Only what
 * the caller said: everything else stays unknown, and the engine asks for it at the counter.
 */
export function counterFactsOfCall(entry: IncomingCallEntry): { facts: Facts; vaccines: VaccineId[] } {
  const v = callFields(entry);
  const age = v.ageYears ? Number(v.ageYears) : NaN;
  const conditions = entry.patient.conditions?.length ? [...entry.patient.conditions] : null;
  return {
    facts: {
      ...blankFacts(),
      canton: v.canton || null,
      age_years: Number.isFinite(age) ? age : null,
      pregnant: v.pregnant ? BOOL_OF[v.pregnant] : null,
      immunodeficiency: v.immunodeficiency && v.immunodeficiency !== 'unknown' ? v.immunodeficiency : null,
      // "yes" without a severity is an answer too: kept, so the engine does not ask it again
      immunodeficiency_present: typeof entry.patient.immunodeficiency_present === 'boolean' ? entry.patient.immunodeficiency_present : null,
      conditions,
      vaccination_record_available: v.recordAvailable ? BOOL_OF[v.recordAvailable] : null,
    },
    vaccines: [...(v.vaccines ?? [])],
  };
}
