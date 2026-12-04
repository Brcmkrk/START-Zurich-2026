/**
 * Types mirrored from the API contract: contracts/openapi.yaml on branch task/contract (f55f17e, JR), which is newer
 * than the copy on main (it drops `it`, adds product_has_ipv, heart_failure_covid_criterion and the on_request
 * status). Do not add fields here that the contract does not have: change the contract first (AGENTS.md section 6).
 * All clinical and regulatory logic stays in the FastAPI backend.
 */

export const VACCINE_IDS = [
  'influenza',
  'covid19',
  'tbe',
  'herpes_zoster',
  'dtp_booster',
  'pneumococcal',
  'meningococcal_acwy',
  'rsv',
] as const;
export type VaccineId = (typeof VACCINE_IDS)[number];

/** Languages the backend answers in (contract Lang). The UI locales de-CH, fr-CH and en-CH map to de, fr and en. */
export type ApiLang = 'de' | 'fr' | 'en';

export type DoseSource = 'booklet' | 'patient' | 'pharmacist';
export type Immunodeficiency = 'none' | 'moderate' | 'severe';
export type Injury = 'none' | 'clean_minor' | 'other_wound';

export interface Dose {
  /** VaccineId or a component such as dT, dTpa, dTpa-IPV, PCV13, PCV20, PPV23, MenC, zoster_live. */
  vaccine: string;
  /** ISO date YYYY-MM-DD. */
  date: string;
  product?: string | null;
  /** patient = said by the patient: counts for the medical history, not as a vaccination record for OKP. */
  source: DoseSource;
  /** false = read by the booklet reader and not yet confirmed. */
  confirmed: boolean;
}

/** Every field except canton may be null = unknown. The engine asks only for unknowns that change a verdict. */
export interface Patient {
  birth_date?: string | null;
  age_years?: number | null;
  canton: string;
  pregnant?: boolean | null;
  pregnancy_week?: number | null;
  due_date?: string | null;
  immunodeficiency?: Immunodeficiency | null;
  conditions?: string[] | null;
  nursing_home_resident?: boolean | null;
  vaccination_record_available?: boolean | null;
  injury?: Injury | null;
  contact_with_risk_persons?: boolean | null;
  stays_in_tbe_area?: boolean | null;
  dt_basic_complete?: boolean | null;
  /** Only with heart failure: NT-proBNP above 125 pg/ml or a cardiomyopathy (COVID-19 criterion). */
  heart_failure_covid_criterion?: boolean | null;
  history: Dose[];
}

export interface DecideRequest {
  today?: string;
  language?: ApiLang;
  /** Omit for all 8. */
  vaccines?: VaccineId[];
  patient: Patient;
  product_has_ipv?: boolean;
}

export interface Citation {
  doc_id: string;
  title: string;
  version: string;
  page: number | null;
  section?: string | null;
  quote: string;
  url?: string;
}

export interface Verdict {
  value: string;
  rule_id: string;
  reason: string;
  citations: Citation[];
}

export type VaccineStatus =
  | 'due_now'
  | 'booster_due'
  | 'catch_up'
  | 'up_to_date'
  | 'due_later'
  | 'not_recommended'
  | 'info_missing'
  | 'doctor_needed'
  | 'on_request';

export const VACCINE_STATUSES: readonly VaccineStatus[] = [
  'due_now',
  'booster_due',
  'catch_up',
  'up_to_date',
  'due_later',
  'not_recommended',
  'info_missing',
  'doctor_needed',
  'on_request',
];

export interface CalculationStep {
  step: string;
  value: string;
  rule_id?: string | null;
}

export interface SourceConflict {
  winner: Citation;
  loser: Citation;
  precedence_rule: string;
}

export interface VaccineDecision {
  vaccine: VaccineId;
  label?: string;
  status: VaccineStatus;
  /** value: recommended | optional_on_request | not_recommended | due_later | needs_info */
  recommended: Verdict;
  /** value: allowed | doctor_needed | followup_doses_only | needs_info */
  pharmacy: Verdict;
  /** value: covered_pharmacy | covered_with_medical_order | not_covered | needs_info */
  coverage: { today?: Verdict; from_2027_01_01?: Verdict };
  next_due?: string | null;
  calculation: CalculationStep[];
  conflicts?: SourceConflict[];
}

export interface QuestionOption {
  value: unknown;
  label: string;
}

/** The single most decisive missing fact. Present only if an unknown fact would change a verdict. */
export interface Question {
  field: string;
  text: string;
  options?: QuestionOption[];
  changes?: string[];
}

export interface Decision {
  decision_id: string;
  today: string;
  language: ApiLang;
  rules_version: string;
  headline?: string;
  question?: Question | null;
  vaccines: VaccineDecision[];
  coadministration?: Verdict | null;
  disclaimer?: string;
}

export interface Meta {
  today?: string;
  cantons?: Record<string, unknown>[];
  vaccines?: Record<string, unknown>[];
  conditions?: Record<string, unknown>[];
  languages?: string[];
  sources?: Citation[];
}

export interface ApiErrorBody {
  error: { code: string; message: string; field?: string | null };
}
