export type Lang = 'de' | 'fr' | 'en' | 'it';

export type VaccineId =
  | 'influenza'
  | 'covid19'
  | 'tbe'
  | 'herpes_zoster'
  | 'dtp_booster'
  | 'pneumococcal'
  | 'meningococcal_acwy'
  | 'rsv';

export interface Dose {
  vaccine: string;
  date: string;
  product?: string | null;
  source: 'booklet' | 'patient' | 'pharmacist';
  confirmed: boolean;
}

export interface Patient {
  birth_date?: string | null;
  age_years?: number | null;
  canton: string;
  pregnant?: boolean | null;
  pregnancy_week?: number | null;
  due_date?: string | null;
  immunodeficiency?: 'none' | 'moderate' | 'severe' | null;
  conditions?: string[] | null;
  nursing_home_resident?: boolean | null;
  vaccination_record_available?: boolean | null;
  injury?: 'none' | 'clean_minor' | 'other_wound' | null;
  history: Dose[];
}

export interface DecideRequest {
  today?: string;
  language: Lang;
  vaccines?: VaccineId[];
  patient: Patient;
}

export interface Citation {
  doc_id: string;
  title: string;
  version: string;
  page?: number | null;
  section?: string | null;
  quote: string;
  url: string;
}

export interface Verdict {
  value: string;
  rule_id: string;
  reason: string;
  citations: Citation[];
}

export interface CalculationStep {
  step: string;
  value: string;
  rule_id?: string | null;
}

export interface VaccineDecision {
  vaccine: VaccineId;
  label: string;
  status:
    | 'due_now'
    | 'booster_due'
    | 'catch_up'
    | 'up_to_date'
    | 'due_later'
    | 'not_recommended'
    | 'info_missing'
    | 'doctor_needed';
  recommended: Verdict;
  pharmacy: Verdict;
  coverage: {
    today: Verdict;
    from_2027_01_01: Verdict;
  };
  next_due?: string | null;
  calculation: CalculationStep[];
  conflicts?: unknown[];
}

export interface QuestionOption {
  value: string;
  label: string;
}

export interface FollowUpQuestion {
  field: string;
  text: string;
  options: QuestionOption[];
  changes: string[];
}

export interface Decision {
  decision_id: string;
  today: string;
  language: Lang;
  rules_version: string;
  headline: string;
  question?: FollowUpQuestion | null;
  vaccines: VaccineDecision[];
  coadministration?: string | null;
  disclaimer: string;
}

export interface BookletEntry {
  id: string;
  vaccine: string;
  section_heading: string;
  date?: string | null;
  date_raw: string;
  product?: string | null;
  lot?: string | null;
  expiry_raw?: string | null;
  confidence: number;
  unclear: boolean;
  unclear_reason?: string | null;
  alternatives: string[];
}

export interface BookletRead {
  booklet_id: string;
  entries: BookletEntry[];
}
