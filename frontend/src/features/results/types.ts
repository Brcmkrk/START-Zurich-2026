import type { ApiLang, Question, VaccineId } from '../../types/api';

/**
 * STEP 3 view model for the results page. lib/api/adapters.ts fills it from the engine's Decision (contract v0.5).
 * Everything clinical in here is copied from the engine: the frontend only attaches display labels and tones
 * through fixed tables (lib/api/adapters.ts), never combines dimensions and never fills a gap with a guess.
 * Fields the contract does not carry yet are null ("not supplied" in the UI).
 */

/** The independent clinical and regulatory dimensions shown per vaccine. */
export type Dimension = 'status' | 'recommendation' | 'pharmacy' | 'coverage_today' | 'coverage_2027' | 'medical_order';

/** Display tone only: confirmed = dark green, attention = amber, restriction = red, unknown = grey. */
export type Tone = 'confirmed' | 'attention' | 'restriction' | 'unknown';

/** How well a piece of evidence is backed, as far as the engine or the dataset says. Never inferred. */
export type SourceQuality =
  | 'cantonal_source'
  | 'secondary_only'
  | 'resolved_conflict'
  | 'unresolved_conflict'
  | 'verification_required'
  | 'not_supplied';

export type EvidenceKind = 'document' | 'dataset_extract' | 'rule_text';

export interface EvidenceRef {
  /** Stable React key within one result. */
  key: string;
  source_id: string;
  document_title: string;
  publisher: string | null;
  source_type: string | null;
  version: string | null;
  publication_date: string | null;
  effective_date: string | null;
  original_language: string | null;
  /** Verbatim, exactly as the engine sent it. Never translated or rewritten. */
  exact_excerpt: string;
  page_number: number | null;
  section_reference: string | null;
  table_reference: string | null;
  row_key: string | null;
  /** Only an approved https link (host listed in the source catalogue); null otherwise. */
  source_url: string | null;
  /**
   * The same passage in the edition of the answer's language (the French plan in a French answer), verbatim as the
   * engine sent it (Citation.quote_local). Shown first; the original above stays available beneath it. null = none.
   */
  local?: LocalExcerpt | null;
  quality: SourceQuality;
  rule_id: string | null;
  supports: Dimension;
  kind: EvidenceKind;
}

export interface LocalExcerpt {
  source_id: string;
  document_title: string;
  publisher: string | null;
  version: string | null;
  exact_excerpt: string;
  page_number: number | null;
  /** Only an approved https link; null otherwise. */
  source_url: string | null;
  /** BCP 47 language of the passage, when the edition states it. */
  language: string | null;
}

export interface DimensionResult {
  dimension: Dimension;
  /** The engine's enum value, unchanged (language independent). null = not supplied. */
  value: string | null;
  /** i18n key of the display label for `value`. */
  labelKey: string;
  tone: Tone;
  rule_id: string | null;
  /** The engine left this cell open (rule id unknown.* or value needs_info). */
  open: boolean;
  /** The engine's one-sentence reason, in `reasonLanguage`. Plain text. */
  reason: string | null;
  reasonLanguage: ApiLang;
  evidence: EvidenceRef[];
  /** A conclusion without any supporting passage: shown as not authoritative. */
  evidenceMissing: boolean;
}

export interface CalcStep {
  /** 1-based, in the engine's order. */
  index: number;
  label: string;
  value: string;
  rule_id: string | null;
  evidence: EvidenceRef[];
}

export interface ConflictView {
  /** The passage the engine applied. */
  winner: EvidenceRef;
  /** The passage the engine did not apply. Always shown, never hidden. */
  loser: EvidenceRef;
  /** The engine's explanation of the precedence. Plain text. */
  precedence_rule: string;
}

/**
 * Presentation buckets for the summary line. Derived from the engine's `status` value alone, through a fixed
 * table (bucketFor in lib/api/adapters.ts). This is a display grouping, not a clinical ranking.
 */
export type SummaryBucket = 'action_needed' | 'up_to_date' | 'needs_review' | 'other' | 'not_evaluated';

export interface NextDue {
  date: string | null;
  earliest: string | null;
  latest: string | null;
  overdue: boolean | null;
}

export interface VaccineResult {
  vaccine_id: VaccineId;
  /** false = the engine's answer did not contain this vaccine: "not evaluated", never "up to date". */
  evaluated: boolean;
  /** The engine's own label for the vaccine (request language), if it sent one. */
  label: string | null;
  status: DimensionResult | null;
  recommendation: DimensionResult | null;
  pharmacy: DimensionResult | null;
  coverage_today: DimensionResult | null;
  coverage_2027: DimensionResult | null;
  /** Display mapping only (see adapters.ts); null when the engine supplies nothing that maps to it. */
  medical_order: DimensionResult | null;
  next_due: NextDue;
  calculation: CalcStep[];
  conflicts: ConflictView[];
  bucket: SummaryBucket;
  /** Some dimension has the restriction tone (explicit restriction or medical order / doctor required). */
  hasRestriction: boolean;
  /** Some dimension is open (unknown.* rule or needs_info). */
  hasOpenInformation: boolean;
}

export type ResultCompleteness = 'completed' | 'incomplete' | 'follow_up_required';

export interface AssessmentInputSummary {
  assessmentDate: string;
  canton: string;
  ageYears: number | null;
  birthDate: string | null;
}

export interface AssessmentResult {
  assessment_id: string;
  completeness: ResultCompleteness;
  /** The date the engine evaluated (Decision.today). */
  assessment_date: string;
  /** Client clock, ISO, when the answer arrived. */
  evaluated_at: string;
  ruleset_version: string;
  /** Data freeze date (Decision.dataset_date, else parsed from rules_version "datapack-YYYY-MM-DD"), or null. */
  dataset_frozen_at: string | null;
  language: ApiLang;
  headline: string | null;
  disclaimer: string | null;
  /** Every requested vaccine, in catalogue order; missing ones with evaluated = false. */
  vaccines: VaccineResult[];
  follow_up: Question | null;
  coadministration: DimensionResult | null;
  /** Every vaccine counted exactly once. */
  counts: Record<SummaryBucket, number>;
  input: AssessmentInputSummary;
  /** true = produced by the development demo adapter from recorded engine output. */
  demo: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Source catalogue (static metadata from the challenge's source list, merged with /api/meta at runtime)

export type SourceType =
  | 'official_recommendation'
  | 'legal_reference'
  | 'commentary'
  | 'industry_overview'
  | 'bulletin'
  | 'dataset'
  | 'rule_text';

export interface SourceCatalogueEntry {
  source_id: string;
  title: string;
  publisher: string | null;
  /** As the source states it ("Stand Februar 2026", "1. Januar 2027"). */
  version: string | null;
  publication_date: string | null;
  effective_date: string | null;
  source_type: SourceType | null;
  original_language: string | null;
  /** i18n key describing what the source is used for. */
  purposeKey: string | null;
  pages: number | null;
  /** Official links known for this source (from /api/meta or the engine's citations). Only https. */
  urls: string[];
}

export type SourceCatalogue = Record<string, SourceCatalogueEntry>;
