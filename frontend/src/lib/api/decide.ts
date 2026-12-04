import { apiClient } from './client';
import { REFERENCE_DATE } from '../config';
import type { ApiLang, DecideRequest, Decision, Patient } from '../../types/api';
import type { AssessmentFormValues, TriState } from '../../features/assessment/schema';

/**
 * POST /api/decide (contract). The frontend only translates the form into the contract shape; every verdict,
 * question and citation comes back from the engine.
 */
export function postDecide(request: DecideRequest): Promise<Decision> {
  return apiClient.post<Decision>('/decide', request);
}

/** Facts answered through the engine's follow-up question that have no field in the form (kept in memory). */
export type ExtraFacts = Record<string, unknown>;

/** Request-level contract fields (not inside `patient`) that the engine may still ask about. */
const REQUEST_LEVEL_FIELDS = ['product_has_ipv'] as const;

export function triToBool(value: TriState): boolean | null {
  if (value === 'yes') return true;
  if (value === 'no') return false;
  return null;
}

/** Maps the form (plus answered follow-up facts) to a DecideRequest. Unknown stays null: the engine asks. */
export function toDecideRequest(values: AssessmentFormValues, extraFacts: ExtraFacts, language: ApiLang): DecideRequest {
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

  const patient: Patient = {
    ...(patientExtras as Partial<Patient>),
    canton: values.canton,
    birth_date: birthDate || null,
    age_years: !birthDate && age ? Number(age) : null,
    pregnant: triToBool(values.pregnant),
    immunodeficiency: values.immunodeficiency === 'unknown' ? null : values.immunodeficiency,
    vaccination_record_available: triToBool(values.recordAvailable),
    history: values.history.map((d) => ({
      vaccine: d.vaccine,
      date: d.date,
      product: d.product?.trim() ? d.product.trim() : null,
      source: d.source,
      confirmed: d.confirmed ?? true,
    })),
  };

  const request: DecideRequest = { today: REFERENCE_DATE, language, patient };
  if (values.vaccines.length > 0) request.vaccines = [...values.vaccines];
  if (productHasIpv !== undefined) request.product_has_ipv = productHasIpv;
  return request;
}
