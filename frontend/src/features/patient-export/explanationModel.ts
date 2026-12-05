import type { TFunction } from 'i18next';
import { formatIsoDate, isIsoDate } from '../../lib/date';
import type { VaccineId } from '../../types/api';
import type { AssessmentResult, DimensionResult, VaccineResult } from '../results/types';

/**
 * Patient explanation (STEP 3 §13, part A) as a structured, language-independent model, so the same content can be
 * rendered on screen now and exported to PDF in STEP 4.
 *
 * Every line is an i18n key from the reviewed `patientInfo` templates, chosen by looking up ONE engine value in a
 * table (status, recommendation, pharmacy or coverage). Nothing here combines dimensions to derive another, adds a
 * medical claim, or computes a date: dates come from the engine and are only formatted. Engine free text (reasons,
 * labels) is never copied into the patient text, so no brand name or untranslated sentence can reach it.
 */

export interface ExplanationText {
  key: string;
  /** ISO dates from the engine, formatted in the patient's language at render time. */
  dates?: Record<string, string>;
}

export interface VaccineExplanation {
  vaccineId: VaccineId;
  status: ExplanationText;
  /** Why the vaccination may be relevant: the engine's recommendation value in plain words. */
  recommendation: ExplanationText | null;
  pharmacy: ExplanationText | null;
  /** The engine left at least one open cell for this vaccine (missing information). */
  historyNeedsClarification: boolean;
  /** Display mapping only: pharmacy value doctor_needed. */
  doctorAssessmentNeeded: boolean;
  /** Display mapping only: coverage value covered_with_medical_order, per coverage date. */
  medicalOrderForReimbursement: { today: boolean; from2027: boolean };
  /** The two flags above as lines (doctor's assessment, medical order today, medical order from 2027). */
  requirements: ExplanationText[];
  /** Coverage per date, plus the fixed limitation note: payment is not guaranteed, deductible and co-payment. */
  coverage: { today: ExplanationText; from2027: ExplanationText; condition: ExplanationText };
  /** Only when the engine supplied a date or a window; never computed here. */
  nextDue: ExplanationText | null;
  nextSteps: ExplanationText[];
}

export interface PatientExplanation {
  assessmentId: string;
  assessmentDate: string;
  rulesetVersion: string;
  datasetFrozenAt: string | null;
  /** Not every question is settled (open question or incomplete assessment): shown as a note, never hidden. */
  partial: boolean;
  vaccines: VaccineExplanation[];
  /** Requested but not evaluated by the engine: listed as "not assessed", never as up to date. */
  notEvaluated: VaccineId[];
  closing: ExplanationText[];
}

const NS = 'patientInfo';

/** The second coverage date of the contract (coverage.from_2027_01_01). Only formatted, never compared. */
export const COVERAGE_2027_DATE = '2027-01-01';

/** Engine status -> template. Unknown values fall back to `status.unknown`. */
export const STATUS_TEMPLATE: Readonly<Record<string, string>> = {
  due_now: `${NS}.status.due_now`,
  booster_due: `${NS}.status.booster_due`,
  catch_up: `${NS}.status.catch_up`,
  up_to_date: `${NS}.status.up_to_date`,
  due_later: `${NS}.status.due_later`,
  not_recommended: `${NS}.status.not_recommended`,
  info_missing: `${NS}.status.info_missing`,
  doctor_needed: `${NS}.status.doctor_needed`,
  on_request: `${NS}.status.on_request`,
};

/** Engine recommendation value -> template. */
export const RECOMMENDATION_TEMPLATE: Readonly<Record<string, string>> = {
  recommended: `${NS}.recommendation.recommended`,
  optional_on_request: `${NS}.recommendation.optional_on_request`,
  not_recommended: `${NS}.recommendation.not_recommended`,
  due_later: `${NS}.recommendation.due_later`,
  needs_info: `${NS}.recommendation.needs_info`,
};

/** Engine pharmacy value -> template. */
export const PHARMACY_TEMPLATE: Readonly<Record<string, string>> = {
  allowed: `${NS}.pharmacy.allowed`,
  followup_doses_only: `${NS}.pharmacy.followup_doses_only`,
  doctor_needed: `${NS}.pharmacy.doctor_needed`,
  needs_info: `${NS}.pharmacy.needs_info`,
};

/** Engine coverage value -> template. "covered" is always conditional, never "free of charge". */
export const COVERAGE_TEMPLATE: Readonly<Record<string, string>> = {
  covered_pharmacy: `${NS}.coverage.covered_pharmacy`,
  covered_with_medical_order: `${NS}.coverage.covered_with_medical_order`,
  not_covered: `${NS}.coverage.not_covered`,
  needs_info: `${NS}.coverage.needs_info`,
};

/** Status values for which the next step is to talk to the pharmacy about the vaccination (status alone). */
const DISCUSS_STATUSES = new Set(['due_now', 'booster_due', 'catch_up']);

function lookup(table: Readonly<Record<string, string>>, value: string | null | undefined, fallback: string): string {
  if (value && Object.prototype.hasOwnProperty.call(table, value)) return table[value] as string;
  return fallback;
}

function valueOf(dim: DimensionResult | null | undefined): string | null {
  return dim?.value ?? null;
}

function coverageText(dim: DimensionResult | null | undefined): ExplanationText {
  const value = valueOf(dim);
  if (value === null) return { key: `${NS}.coverage.not_supplied` };
  return { key: lookup(COVERAGE_TEMPLATE, value, `${NS}.coverage.unknown`) };
}

function nextDueText(v: VaccineResult): ExplanationText | null {
  const { date, earliest, latest } = v.next_due;
  if (date && isIsoDate(date)) return { key: `${NS}.nextDue.date`, dates: { date } };
  if (earliest && latest && isIsoDate(earliest) && isIsoDate(latest)) {
    return { key: `${NS}.nextDue.window`, dates: { from: earliest, to: latest } };
  }
  if (earliest && isIsoDate(earliest)) return { key: `${NS}.nextDue.earliest`, dates: { date: earliest } };
  return null;
}

function explainVaccine(v: VaccineResult): VaccineExplanation {
  const status = valueOf(v.status);
  const recommendation = valueOf(v.recommendation);
  const pharmacy = valueOf(v.pharmacy);
  const doctorAssessmentNeeded = pharmacy === 'doctor_needed';
  const medicalOrderForReimbursement = {
    today: valueOf(v.coverage_today) === 'covered_with_medical_order',
    from2027: valueOf(v.coverage_2027) === 'covered_with_medical_order',
  };
  const historyNeedsClarification = v.hasOpenInformation;

  const requirements: ExplanationText[] = [];
  if (doctorAssessmentNeeded) requirements.push({ key: `${NS}.requirement.doctor` });
  if (medicalOrderForReimbursement.today) requirements.push({ key: `${NS}.requirement.medicalOrderToday` });
  if (medicalOrderForReimbursement.from2027) {
    requirements.push({ key: `${NS}.requirement.medicalOrder2027`, dates: { date: COVERAGE_2027_DATE } });
  }

  // Each step comes from one displayed value; duplicates are dropped.
  const nextSteps: ExplanationText[] = [];
  const add = (key: string) => {
    if (!nextSteps.some((s) => s.key === key)) nextSteps.push({ key });
  };
  if (status && DISCUSS_STATUSES.has(status)) add(`${NS}.next.discussVaccination`);
  if (doctorAssessmentNeeded) add(`${NS}.next.seeDoctor`);
  if (medicalOrderForReimbursement.today || medicalOrderForReimbursement.from2027) add(`${NS}.next.askMedicalOrder`);
  if (historyNeedsClarification) add(`${NS}.next.bringRecords`);

  return {
    vaccineId: v.vaccine_id,
    status: { key: lookup(STATUS_TEMPLATE, status, `${NS}.status.unknown`) },
    recommendation:
      recommendation === null ? null : { key: lookup(RECOMMENDATION_TEMPLATE, recommendation, `${NS}.recommendation.unknown`) },
    pharmacy: pharmacy === null ? null : { key: lookup(PHARMACY_TEMPLATE, pharmacy, `${NS}.pharmacy.unknown`) },
    historyNeedsClarification,
    doctorAssessmentNeeded,
    medicalOrderForReimbursement,
    requirements,
    coverage: {
      today: coverageText(v.coverage_today),
      from2027: coverageText(v.coverage_2027),
      condition: { key: `${NS}.coverageCondition` },
    },
    nextDue: nextDueText(v),
    nextSteps,
  };
}

/** Pure: the same result always gives the same explanation, whatever the interface or patient language. */
export function buildExplanation(result: AssessmentResult): PatientExplanation {
  const evaluated = result.vaccines.filter((v) => v.evaluated);
  return {
    assessmentId: result.assessment_id,
    assessmentDate: result.assessment_date,
    rulesetVersion: result.ruleset_version,
    datasetFrozenAt: result.dataset_frozen_at,
    partial: result.completeness !== 'completed' || result.follow_up !== null,
    vaccines: evaluated.map(explainVaccine),
    notEvaluated: result.vaccines.filter((v) => !v.evaluated).map((v) => v.vaccine_id),
    closing: [{ key: `${NS}.closing.pharmacist` }, { key: `${NS}.closing.notAdvice` }],
  };
}

/** Renders one line in the given language: dates formatted for that locale, nothing else interpolated. */
export function renderText(t: TFunction, text: ExplanationText, locale: string): string {
  const dates: Record<string, string> = {};
  for (const [name, iso] of Object.entries(text.dates ?? {})) dates[name] = formatIsoDate(iso, locale, 'long');
  return t(text.key, dates);
}
