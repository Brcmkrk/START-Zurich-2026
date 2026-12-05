/**
 * Types mirrored from the API contract v0.5: contracts/openapi.yaml on branch task/contract-main (63d847b, JR, PR #56).
 * It adds the Patient facts birth_month, pregnancy_day, covid19_infection, immunodeficiency_present and
 * pertussis_this_pregnancy, /api/ask (AskRequest, AskRead, AskResponse), and the booklet reader's counts_for, note,
 * person and reads. Do not add fields here that the contract does not have: change the contract first (AGENTS.md
 * section 6). Runtime validation of responses lives in lib/api/schemas.ts. All clinical and regulatory logic stays in
 * the FastAPI backend.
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
  source?: DoseSource;
  /**
   * false = read by the booklet reader and not yet confirmed: the engine evaluates with and without the entry and
   * leaves differing verdicts open (unknown.history_confirmed).
   */
  confirmed?: boolean;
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
  /** Where the person lives when it differs from the pharmacy canton: decides the TBE risk area only. */
  home_canton?: string | null;
  dt_basic_complete?: boolean | null;
  /** Only with heart failure: NT-proBNP above 125 pg/ml or a cardiomyopathy (COVID-19 criterion). */
  heart_failure_covid_criterion?: boolean | null;
  /** Month (1-12) of the last birthday when only the age is known; narrows the birth date. */
  birth_month?: number | null;
  /** Days (0-6) past pregnancy_week (32+4 = week 32, day 4). */
  pregnancy_day?: number | null;
  /** Confirmed COVID-19 infection: none_recent, YYYY-MM or YYYY-MM-DD (not after the case date); null = unknown. */
  covid19_infection?: string | null;
  /** An immunodeficiency or immunosuppressive therapy is stated without its severity. */
  immunodeficiency_present?: boolean | null;
  /** A pertussis-containing dose was given in this pregnancy, date unknown. */
  pertussis_this_pregnancy?: boolean | null;
  history: Dose[];
}

export interface DecideRequest {
  today?: string;
  language?: ApiLang;
  /** Omit for all 8. */
  vaccines?: VaccineId[];
  patient: Patient;
  /** dT booster product contains polio (dTpa-IPV). Contract default false; null = unknown. */
  product_has_ipv?: boolean | null;
}

export interface Citation {
  doc_id: string;
  title: string;
  version: string;
  page: number | null;
  section?: string | null;
  quote: string;
  url?: string;
  /**
   * Contract addition (Citation.quote_local, page_local, doc_local): in a French answer, a plan (D01) citation also
   * carries the same passage verbatim from the French edition of the plan. doc_id, page and quote stay the original's.
   */
  quote_local?: string;
  page_local?: number | null;
  doc_local?: LocalEdition;
}

/** The edition a citation's quote_local comes from (contract Citation.doc_local). */
export interface LocalEdition {
  doc_id: string;
  title: string;
  version: string;
  publisher?: string;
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
  /** The status line in the decision language, with the date a catch-up fell due and a doctor case's clause. */
  status_text?: string | null;
  /** The clause's code: order_pregnancy | order_unknown_status | order_catchup | order_post_exposure |
   *  contra_anaphylaxis | contra_acute; null = none. */
  status_note?: string | null;
  /** value: recommended | optional_on_request | not_recommended | due_later | needs_info */
  recommended: Verdict;
  /** value: allowed | doctor_needed | followup_doses_only | needs_info */
  pharmacy: Verdict;
  /** value: covered_pharmacy | covered_with_medical_order | not_covered | needs_info */
  coverage: { today?: Verdict; from_2027_01_01?: Verdict };
  next_due?: string | null;
  /** I1/I2: the next dose date if the vaccine is given today (a series dose 1, a booster interval); null = none. */
  next_if_given_today?: string | null;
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
  /** "date": answered with a date input (I1: field last_dose.<vaccine_id>); the options are the other answers. */
  input?: string | null;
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
  /** The data pack's freeze date (contract Decision.dataset_date); null without a pack. */
  dataset_date?: string | null;
}

export interface Meta {
  today?: string;
  cantons?: Record<string, unknown>[];
  vaccines?: Record<string, unknown>[];
  conditions?: Record<string, unknown>[];
  languages?: string[];
  sources?: Citation[];
  /** Same value as Decision.rules_version: the pack's freeze date and file hash, and the engine version. */
  rules_version?: string;
  dataset_date?: string | null;
  /** Every cited passage checked against the loaded pack once at start (contract Meta.source_check). */
  source_check?: SourceCheck;
}

export interface SourceCheck {
  status: 'ok' | 'partial' | 'changed' | 'unchecked';
  extractor?: string | null;
  checked: number;
  unchecked: number;
  changed: unknown[];
}

export interface ApiErrorBody {
  error: { code: string; message: string; field?: string | null };
}

// ---------------------------------------------------------------------------------------------------------------
// /api/ask (contract v0.5). Types only: the frontend does not call it yet.

export interface AskRequest {
  /** Free text as typed at the counter (de, fr or en). */
  question: string;
  language?: ApiLang;
  /** Facts the pharmacist has answered (same keys as Patient, all optional). A non-null value wins over the text. */
  patient?: Partial<Patient>;
  vaccines?: VaccineId[];
  product_has_ipv?: boolean | null;
}

export interface AskOpenItem {
  item: string;
  field?: string;
  words: string;
  candidates: string[];
}

/** What the reader took from the text, with the words each fact came from. */
export interface AskRead {
  language: ApiLang;
  vaccines: VaccineId[];
  /** I3: pointer says where to check (plan chapter, travel medicine), when the engine has one. */
  out_of_scope: {
    vaccine: string;
    words: string;
    pointer?: string | { kind?: string; citations?: Citation[] } | null;
  }[];
  patient: Partial<Patient>;
  evidence: Record<string, unknown>;
  open: AskOpenItem[];
  /** [i, first day, last day]; i indexes patient.history. */
  dates: [number, string, string][];
  birth_year: [string, string] | null;
  recognised: boolean;
}

export interface AskResponse {
  language: ApiLang;
  read: AskRead;
  recognised: boolean;
  missing: ('canton' | 'age')[];
  decision: Decision | null;
  answer: string;
}

// ---------------------------------------------------------------------------------------------------------------
// /api/booklet/read (contract v0.5)

export interface BookletCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BookletEntry {
  id: string;
  vaccine: string | null;
  section_heading: string;
  date: string | null;
  date_raw: string;
  product: string | null;
  lot: string | null;
  /** Sticker EXP, never a vaccination date. */
  expiry_raw: string | null;
  confidence: number;
  unclear: boolean;
  unclear_reason: string | null;
  /** Other readings of an unclear date (ISO). */
  alternatives: string[];
  /** v0.5: the VaccineId this entry counts for (the product decides over the table heading), other, or null. */
  counts_for?: string | null;
  /** v0.5: what the pharmacist should know about this entry, e.g. written in another vaccine's table. */
  note?: string | null;
  crop?: BookletCrop;
  /**
   * The half of the photo the entry was read from ({x, y, w, h} fractions of the photo as sent, EXIF applied), only when
   * the reader cut the photo into its two pages itself; null or absent otherwise. A page region, never a row box.
   */
  photo_half?: BookletCrop | null;
  /**
   * The table row that holds the entry's date: its four corners [x, y] as fractions of the photo (top left, top right,
   * bottom right, bottom left), following the ruling lines; crop is its bounds. Absent when the row was not found.
   */
  row_outline?: [number, number][];
}

/** v0.5: the owner's details as printed in the booklet, for the pharmacist to compare with the person present. */
export interface BookletPerson {
  birth_date: string | null;
  birth_date_raw: string | null;
  canton: string | null;
}

export interface BookletRead {
  booklet_id: string;
  entries: BookletEntry[];
  person?: BookletPerson | null;
  /** v0.5: independent transcriptions of the photo; entries where they disagree are unclear. */
  reads?: number;
}
