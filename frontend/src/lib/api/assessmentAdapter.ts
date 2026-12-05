import { contractDoseVaccine } from '../../features/assessment/catalogue';
import {
  SAFETY_QUESTION_IDS,
  assessmentInputSchema,
  type AssessmentInput,
  type RecordDraft,
  type SafetyQuestionId,
  type VaccinationRecord,
} from '../../features/assessment/model';
import type { AssessmentFormValues } from '../../features/assessment/schema';
import type { ApiLang, DecideRequest, Dose, Immunodeficiency, Injury, Patient } from '../../types/api';
import { REFERENCE_DATE } from '../config';
import { isValidPartialDate } from '../datePrecision';
import type { ExtraFacts } from './decide';

/**
 * The one place where the provisional frontend model meets the FastAPI contract (src/types/api.ts, mirrored from
 * contracts/openapi.yaml). It translates; it never decides. Everything the contract cannot carry yet is returned as
 * an UnsentItem with a reason, so the review step can show it instead of silently dropping or guessing it.
 *
 * Contract gaps (asked on #2): Dose needs an exact ISO date (no month- or year-only dates), Dose has no antigen
 * components or dose annotation, and Patient has no fields for immunosuppressive treatment, previous severe vaccine
 * reaction, allergies, recent infection, occupational/travel vaccination, post-exposure or an existing medical order.
 */

export type UnsentReason =
  | 'date_not_exact'
  | 'date_unknown'
  | 'not_assessable_category'
  | 'not_identified'
  | 'excluded'
  | 'unreadable'
  | 'information_missing'
  | 'no_contract_field';

export interface UnsentItem {
  kind: 'record' | 'safety';
  /** temporary_record_id for records, question_id for safety answers. */
  id: string;
  reason: UnsentReason;
}

/** Safety questions the form asks but the contract has no field for yet. */
export const SAFETY_WITHOUT_CONTRACT_FIELD: readonly SafetyQuestionId[] = [
  'immunosuppressive_treatment',
  'severe_vaccine_reaction',
  'allergies',
  'recent_infection',
  'occupational_travel',
  'post_exposure',
  'medical_order',
];

/** Request-level contract fields (not inside `patient`) that the engine may ask about. */
const REQUEST_LEVEL_FIELDS = ['product_has_ipv'] as const;

const INJURY_VALUES: readonly Injury[] = ['none', 'clean_minor', 'other_wound'];

function answerToBool(value: string | undefined): boolean | null {
  if (value === 'yes') return true;
  if (value === 'no') return false;
  return null;
}

function toImmunodeficiency(values: AssessmentFormValues): Immunodeficiency | null {
  const answer = values.safety.immunodeficiency;
  if (answer === 'no') return 'none';
  if (answer === 'yes' && (values.immunodeficiencySeverity === 'moderate' || values.immunodeficiencySeverity === 'severe')) {
    return values.immunodeficiencySeverity;
  }
  return null;
}

function toRecordAvailable(status: AssessmentFormValues['historyStatus']): boolean | null {
  if (status === 'complete' || status === 'partial') return true;
  if (status === 'none_documented') return false;
  return null;
}

function toConditions(values: AssessmentFormValues): string[] | null {
  const answer = values.safety.chronic_conditions;
  if (answer === 'no') return [];
  if (answer === 'yes' && values.conditions.length > 0) return [...values.conditions];
  return null;
}

/** Why a record cannot go into `history`, or null when it can. */
function recordUnsentReason(r: RecordDraft): UnsentReason | null {
  switch (r.verification_status) {
    case 'excluded':
      return 'excluded';
    case 'unreadable':
      return 'unreadable';
    case 'information_missing':
      return 'information_missing';
    default:
      break;
  }
  const code = contractDoseVaccine(r.vaccine_id, r.antigen_components);
  if (code.code === null) return code.reason;
  if (r.date_precision === 'unknown' || r.administration_date === null) return 'date_unknown';
  if (r.date_precision !== 'exact') return 'date_not_exact';
  if (!isValidPartialDate(r.administration_date, 'exact')) return 'information_missing';
  return null;
}

function toDose(r: RecordDraft): Dose {
  const code = contractDoseVaccine(r.vaccine_id, r.antigen_components);
  const product = r.original_vaccine_name?.trim();
  return {
    vaccine: code.code ?? '',
    date: r.administration_date ?? '',
    product: product ? product : null,
    source: r.meta.origin === 'extracted' ? 'booklet' : 'pharmacist',
    confirmed: r.verification_status === 'verified',
  };
}

/** Records and answered safety questions the contract cannot carry, with the reason. Same logic as toDecideRequest. */
export function previewUnsent(values: AssessmentFormValues): UnsentItem[] {
  const unsent: UnsentItem[] = [];
  for (const r of values.records) {
    const reason = recordUnsentReason(r);
    if (reason) unsent.push({ kind: 'record', id: r.temporary_record_id, reason });
  }
  for (const id of SAFETY_WITHOUT_CONTRACT_FIELD) {
    if ((values.safety[id] ?? '') !== '') unsent.push({ kind: 'safety', id, reason: 'no_contract_field' });
  }
  return unsent;
}

/**
 * Form -> contract DecideRequest. Unknown stays null so the engine can ask; nothing is guessed. Precedence for a
 * patient field: a known form value, else an engine follow-up answer kept in `extraFacts`, else null/omitted.
 */
export function toDecideRequest(
  values: AssessmentFormValues,
  extraFacts: ExtraFacts,
  language: ApiLang,
): { request: DecideRequest; unsent: UnsentItem[] } {
  const patientExtras: Record<string, unknown> = {};
  let productHasIpv: boolean | undefined;
  for (const [field, value] of Object.entries(extraFacts)) {
    if ((REQUEST_LEVEL_FIELDS as readonly string[]).includes(field)) {
      if (field === 'product_has_ipv' && typeof value === 'boolean') productHasIpv = value;
    } else {
      patientExtras[field] = value;
    }
  }

  const birthDate = values.birthDate.trim();
  const age = values.ageYears.trim();
  const injury = values.safety.wound_tetanus;

  // Fields the form owns. null = unknown in the form.
  const fromForm: Partial<Patient> = {
    birth_date: birthDate || null,
    age_years: !birthDate && age ? Number(age) : null,
    pregnant: answerToBool(values.safety.pregnancy),
    immunodeficiency: toImmunodeficiency(values),
    vaccination_record_available: toRecordAvailable(values.historyStatus),
    injury: (INJURY_VALUES as readonly string[]).includes(injury ?? '') ? (injury as Injury) : null,
    contact_with_risk_persons: answerToBool(values.safety.exposure_risk),
    conditions: toConditions(values),
  };
  // Optional fields are sent only when known (from the form or the engine's follow-up), never as an invented null.
  const OPTIONAL: (keyof Patient)[] = ['injury', 'contact_with_risk_persons', 'conditions'];

  const patient: Patient = { ...(patientExtras as Partial<Patient>), canton: values.canton, history: [] };
  for (const [key, value] of Object.entries(fromForm) as [keyof Patient, unknown][]) {
    if (value !== null && value !== undefined) {
      (patient as unknown as Record<string, unknown>)[key] = value;
    } else if (!(key in patientExtras) && !OPTIONAL.includes(key)) {
      (patient as unknown as Record<string, unknown>)[key] = null;
    }
  }
  // "Weakened immune system: yes" without a known severity is an answer as well: the engine refers it, never re-asks it
  if (values.safety.immunodeficiency === 'yes' && patient.immunodeficiency == null && !('immunodeficiency_present' in patientExtras)) {
    patient.immunodeficiency_present = true;
  }
  patient.canton = values.canton;
  patient.history = values.records.filter((r) => recordUnsentReason(r) === null).map(toDose);

  const request: DecideRequest = { today: values.assessmentDate || REFERENCE_DATE, language, patient };
  if (values.vaccines.length > 0) request.vaccines = [...values.vaccines];
  if (productHasIpv !== undefined) request.product_has_ipv = productHasIpv;
  return { request, unsent: previewUnsent(values) };
}

/** Form -> provisional AssessmentInput (spec STEP 2 §13), validated with Zod. Record bookkeeping (meta) is dropped. */
export function toAssessmentInput(values: AssessmentFormValues): AssessmentInput {
  const birthDate = values.birthDate.trim();
  const age = values.ageYears.trim();
  const records: VaccinationRecord[] = values.records.map((r) => ({
    temporary_record_id: r.temporary_record_id,
    vaccine_id: r.vaccine_id,
    original_vaccine_name: r.original_vaccine_name,
    antigen_components: [...r.antigen_components],
    administration_date: r.administration_date,
    date_precision: r.date_precision,
    original_date_text: r.original_date_text,
    dose_annotation: r.dose_annotation,
    source_page: r.source_page,
    verification_status: r.verification_status,
  }));
  return assessmentInputSchema.parse({
    date_of_birth: birthDate || null,
    age_years: !birthDate && age ? Number(age) : null,
    age_precision: birthDate ? 'date_of_birth' : 'completed_years',
    assessment_date: values.assessmentDate,
    pharmacy_canton: values.canton,
    vaccination_history_status: values.historyStatus || 'unknown',
    vaccination_records: records,
    safety_answers: SAFETY_QUESTION_IDS.map((id) => ({
      question_id: id,
      answer_value: (values.safety[id] ?? '') === '' ? null : values.safety[id],
    })),
  });
}
