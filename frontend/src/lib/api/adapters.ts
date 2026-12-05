import { VACCINE_IDS } from '../../types/api';
import type { ApiLang, Citation, Decision, VaccineDecision, VaccineId, VaccineStatus, Verdict } from '../../types/api';
import type {
  AssessmentInputSummary,
  AssessmentResult,
  CalcStep,
  ConflictView,
  Dimension,
  DimensionResult,
  EvidenceKind,
  EvidenceRef,
  NextDue,
  ResultCompleteness,
  SourceCatalogue,
  SourceQuality,
  SummaryBucket,
  Tone,
  VaccineResult,
} from '../../features/results/types';
import { httpsUrl, isApprovedSourceUrl } from '../../features/sources/catalogue';
import type { CitationExtras, ValidatedCalculationStep, ValidatedDecision, ValidatedVaccineDecision } from './schemas';

/**
 * Engine Decision (contract v0.5) -> results view model (features/results/types.ts).
 *
 * This file translates; it never decides. Every value, reason, rule id, date and quote is copied from the engine.
 * The only things added are display labels and tones, through the fixed tables below, one table per dimension.
 * No table looks at another dimension, nothing is computed from dates, and a vaccine the engine did not answer for
 * is "not evaluated", never "up to date".
 */

export interface Presentation {
  /** i18n key (namespace presentation). */
  labelKey: string;
  tone: Tone;
}

/**
 * Tones: confirmed = the engine affirms (up to date, recommended, allowed, covered); attention = something to do or to
 * check (due, catch-up, information missing, not covered by OKP); restriction = the pharmacy may not proceed alone
 * (doctor needed, follow-up doses only, medical order needed for reimbursement); unknown = neutral grey.
 */
export const STATUS_PRESENTATION: Record<VaccineStatus, Presentation> = {
  up_to_date: { labelKey: 'presentation.status.up_to_date', tone: 'confirmed' },
  due_now: { labelKey: 'presentation.status.due_now', tone: 'attention' },
  booster_due: { labelKey: 'presentation.status.booster_due', tone: 'attention' },
  catch_up: { labelKey: 'presentation.status.catch_up', tone: 'attention' },
  info_missing: { labelKey: 'presentation.status.info_missing', tone: 'attention' },
  doctor_needed: { labelKey: 'presentation.status.doctor_needed', tone: 'restriction' },
  due_later: { labelKey: 'presentation.status.due_later', tone: 'unknown' },
  not_recommended: { labelKey: 'presentation.status.not_recommended', tone: 'unknown' },
  on_request: { labelKey: 'presentation.status.on_request', tone: 'unknown' },
};

export type RecommendationValue = 'recommended' | 'optional_on_request' | 'not_recommended' | 'due_later' | 'needs_info';
export const RECOMMENDATION_PRESENTATION: Record<RecommendationValue, Presentation> = {
  recommended: { labelKey: 'presentation.recommendation.recommended', tone: 'confirmed' },
  optional_on_request: { labelKey: 'presentation.recommendation.optional_on_request', tone: 'unknown' },
  not_recommended: { labelKey: 'presentation.recommendation.not_recommended', tone: 'unknown' },
  due_later: { labelKey: 'presentation.recommendation.due_later', tone: 'unknown' },
  needs_info: { labelKey: 'presentation.recommendation.needs_info', tone: 'attention' },
};

export type PharmacyValue = 'allowed' | 'doctor_needed' | 'followup_doses_only' | 'needs_info' | 'due_later';
export const PHARMACY_PRESENTATION: Record<PharmacyValue, Presentation> = {
  allowed: { labelKey: 'presentation.pharmacy.allowed', tone: 'confirmed' },
  followup_doses_only: { labelKey: 'presentation.pharmacy.followup_doses_only', tone: 'restriction' },
  doctor_needed: { labelKey: 'presentation.pharmacy.doctor_needed', tone: 'restriction' },
  needs_info: { labelKey: 'presentation.pharmacy.needs_info', tone: 'attention' },
  // the canton allows it, but not today: a severe acute illness postpones the dose (rule contra.acute_illness)
  due_later: { labelKey: 'presentation.pharmacy.due_later', tone: 'attention' },
};

export type CoverageValue = 'covered_pharmacy' | 'covered_with_medical_order' | 'not_covered' | 'needs_info';
export const COVERAGE_PRESENTATION: Record<CoverageValue, Presentation> = {
  covered_pharmacy: { labelKey: 'presentation.coverage.covered_pharmacy', tone: 'confirmed' },
  covered_with_medical_order: { labelKey: 'presentation.coverage.covered_with_medical_order', tone: 'restriction' },
  not_covered: { labelKey: 'presentation.coverage.not_covered', tone: 'attention' },
  needs_info: { labelKey: 'presentation.coverage.needs_info', tone: 'attention' },
};

/**
 * The medical-order line is a display mapping of one engine value, never derived from status or recommendation:
 * coverage today covered_with_medical_order -> "medical order required" (for reimbursement);
 * else pharmacy doctor_needed -> "medical assessment required"; else null ("not supplied separately").
 */
export type MedicalOrderValue = 'medical_order_required' | 'doctor_assessment_required';
export const MEDICAL_ORDER_PRESENTATION: Record<MedicalOrderValue, Presentation> = {
  medical_order_required: { labelKey: 'presentation.medicalOrder.medical_order_required', tone: 'restriction' },
  doctor_assessment_required: { labelKey: 'presentation.medicalOrder.doctor_assessment_required', tone: 'restriction' },
};

export const COADMINISTRATION_PRESENTATION: Record<string, Presentation> = {
  same_visit_ok: { labelKey: 'presentation.coadministration.same_visit_ok', tone: 'confirmed' },
  needs_info: { labelKey: 'presentation.coadministration.needs_info', tone: 'attention' },
};

/**
 * A value the table does not know (a newer engine) keeps a key that does not exist, so the UI falls back to showing
 * the engine's own code as text; its tone is neutral. Never hidden, never guessed.
 */
export function presentationFor(table: Record<string, Presentation>, group: string, value: string): Presentation {
  return Object.prototype.hasOwnProperty.call(table, value)
    ? (table[value] as Presentation)
    : { labelKey: `presentation.${group}.${value}`, tone: 'unknown' };
}

/**
 * Summary bucket from the engine's status alone. A presentation grouping for the summary line, NOT a clinical
 * ranking: due_later, not_recommended and on_request go to "other" with their own label (never "up to date"), and a
 * vaccine missing from the answer is "not evaluated".
 */
const BUCKET: Record<VaccineStatus, SummaryBucket> = {
  up_to_date: 'up_to_date',
  due_now: 'action_needed',
  booster_due: 'action_needed',
  catch_up: 'action_needed',
  info_missing: 'needs_review',
  doctor_needed: 'needs_review',
  due_later: 'other',
  not_recommended: 'other',
  on_request: 'other',
};

export function bucketFor(status: VaccineStatus | null | undefined): SummaryBucket {
  return status ? BUCKET[status] : 'not_evaluated';
}

export const SUMMARY_BUCKETS: readonly SummaryBucket[] = ['action_needed', 'up_to_date', 'needs_review', 'other', 'not_evaluated'];

// ---------------------------------------------------------------------------------------------------------------
// Evidence

const SOURCE_QUALITIES: readonly SourceQuality[] = [
  'cantonal_source',
  'secondary_only',
  'resolved_conflict',
  'unresolved_conflict',
  'verification_required',
  'not_supplied',
];

/** Sheets of the cantonal workbook (T01), as the specification lists them. Only used to label a table reference. */
const T01_SHEETS = ['Overview', 'Rules', 'Cantons', 'National_2027', 'README'] as const;

export function evidenceKind(docId: string): EvidenceKind {
  if (docId === 'T01') return 'dataset_extract';
  if (docId === 'RULE') return 'rule_text';
  return 'document';
}

/** The sheet a T01 section starts with ("Rules NE ...", "National_2027!B5"), or null. Never guessed beyond that. */
function t01Sheet(section: string | null | undefined): string | null {
  if (!section) return null;
  const m = /^([A-Za-z0-9_]+)(?=[\s!]|$)/.exec(section);
  const sheet = m?.[1];
  return sheet && (T01_SHEETS as readonly string[]).includes(sheet) ? sheet : null;
}

interface EvidenceContext {
  catalogue: SourceCatalogue;
  supports: Dimension;
  rule_id: string | null;
  keyPrefix: string;
  /** Set by the engine's conflicts[] (it resolved the disagreement); otherwise only from the citation itself. */
  quality?: SourceQuality;
}

/**
 * One citation -> one evidence entry. An empty quote is no evidence (null), unless `keepEmpty` (conflict entries are
 * always shown, both sides). An empty or unapproved link becomes null.
 */
export function toEvidenceRef(
  citation: Citation,
  index: number,
  ctx: EvidenceContext,
  keepEmpty = false,
): EvidenceRef | null {
  if (!keepEmpty && citation.quote.trim() === '') return null;
  const extras = citation as Citation & CitationExtras;
  const entry = ctx.catalogue[citation.doc_id];
  const url = httpsUrl(citation.url);
  const approved = (u: URL | null) => (u && isApprovedSourceUrl(u.toString(), ctx.catalogue) ? u.toString() : null);
  const supplied = extras.verification_status ?? null;
  const quality: SourceQuality =
    ctx.quality ?? (supplied && (SOURCE_QUALITIES as readonly string[]).includes(supplied) ? (supplied as SourceQuality) : 'not_supplied');
  return {
    key: `${ctx.keyPrefix}-${index}-${citation.doc_id}`,
    source_id: citation.doc_id,
    document_title: citation.title || entry?.title || citation.doc_id,
    publisher: extras.publisher ?? entry?.publisher ?? null,
    source_type: extras.source_type ?? entry?.source_type ?? null,
    version: citation.version || entry?.version || null,
    publication_date: extras.source_date ?? extras.date ?? entry?.publication_date ?? null,
    effective_date: entry?.effective_date ?? null,
    original_language: extras.language ?? entry?.original_language ?? null,
    exact_excerpt: citation.quote,
    page_number: citation.page,
    section_reference: citation.section ?? null,
    table_reference: citation.doc_id === 'T01' ? t01Sheet(citation.section) : null,
    row_key: extras.row_key ?? null,
    source_url: approved(url),
    local:
      citation.quote_local && citation.doc_local
        ? {
            source_id: citation.doc_local.doc_id,
            document_title: citation.doc_local.title,
            publisher: citation.doc_local.publisher ?? null,
            version: citation.doc_local.version || null,
            exact_excerpt: citation.quote_local,
            page_number: citation.page_local ?? null,
            source_url: approved(httpsUrl(citation.doc_local.url)),
            language: citation.doc_local.doc_id.endsWith('_FR') ? 'fr' : null,
          }
        : null,
    quality,
    rule_id: ctx.rule_id,
    supports: ctx.supports,
    kind: evidenceKind(citation.doc_id),
  };
}

function evidenceList(citations: readonly Citation[] | undefined, ctx: EvidenceContext): EvidenceRef[] {
  const out: EvidenceRef[] = [];
  (citations ?? []).forEach((c, i) => {
    const ref = toEvidenceRef(c, i, ctx);
    if (ref) out.push(ref);
  });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Dimensions

function isOpen(value: string | null, ruleId: string | null): boolean {
  return value === 'needs_info' || (ruleId?.startsWith('unknown.') ?? false);
}

function verdictDimension(
  verdict: Verdict | undefined,
  dimension: Dimension,
  table: Record<string, Presentation>,
  group: string,
  language: ApiLang,
  catalogue: SourceCatalogue,
  keyPrefix: string,
): DimensionResult | null {
  if (!verdict) return null;
  const p = presentationFor(table, group, verdict.value);
  const evidence = evidenceList(verdict.citations, { catalogue, supports: dimension, rule_id: verdict.rule_id, keyPrefix });
  return {
    dimension,
    value: verdict.value,
    labelKey: p.labelKey,
    tone: p.tone,
    rule_id: verdict.rule_id,
    open: isOpen(verdict.value, verdict.rule_id),
    reason: verdict.reason || null,
    reasonLanguage: language,
    evidence,
    evidenceMissing: evidence.length === 0,
  };
}

/** The status line has no verdict in the contract (no rule, reason or citations): its evidence is in the others. */
function statusDimension(status: VaccineStatus, language: ApiLang): DimensionResult {
  const p = STATUS_PRESENTATION[status];
  return {
    dimension: 'status',
    value: status,
    labelKey: p.labelKey,
    tone: p.tone,
    rule_id: null,
    open: status === 'info_missing',
    reason: null,
    reasonLanguage: language,
    evidence: [],
    evidenceMissing: false,
  };
}

function medicalOrderDimension(v: VaccineDecision, language: ApiLang, catalogue: SourceCatalogue, keyPrefix: string): DimensionResult | null {
  const coverage = v.coverage.today;
  const source: { verdict: Verdict; value: MedicalOrderValue } | null =
    coverage?.value === 'covered_with_medical_order'
      ? { verdict: coverage, value: 'medical_order_required' }
      : v.pharmacy.value === 'doctor_needed'
        ? { verdict: v.pharmacy, value: 'doctor_assessment_required' }
        : null;
  if (!source) return null;
  const p = MEDICAL_ORDER_PRESENTATION[source.value];
  const evidence = evidenceList(source.verdict.citations, {
    catalogue,
    supports: 'medical_order',
    rule_id: source.verdict.rule_id,
    keyPrefix,
  });
  return {
    dimension: 'medical_order',
    value: source.value,
    labelKey: p.labelKey,
    tone: p.tone,
    rule_id: source.verdict.rule_id,
    open: false,
    reason: source.verdict.reason || null,
    reasonLanguage: language,
    evidence,
    evidenceMissing: evidence.length === 0,
  };
}

function calculationSteps(v: ValidatedVaccineDecision, catalogue: SourceCatalogue): CalcStep[] {
  return v.calculation.map((step: ValidatedCalculationStep, i) => ({
    index: i + 1,
    label: step.step,
    value: step.value,
    rule_id: step.rule_id ?? null,
    evidence: evidenceList(step.citations, {
      catalogue,
      supports: 'status',
      rule_id: step.rule_id ?? null,
      keyPrefix: `${v.vaccine}-calc-${i + 1}`,
    }),
  }));
}

/** Which dimension cites the conflict's winner (a lookup of the engine's own citations; 'status' if none does). */
function conflictDimension(v: VaccineDecision, winner: Citation): Dimension {
  const same = (c: Citation) => c.doc_id === winner.doc_id && c.quote === winner.quote;
  if (v.pharmacy.citations.some(same)) return 'pharmacy';
  if (v.coverage.today?.citations.some(same)) return 'coverage_today';
  if (v.coverage.from_2027_01_01?.citations.some(same)) return 'coverage_2027';
  if (v.recommended.citations.some(same)) return 'recommendation';
  return 'status';
}

function conflictViews(v: VaccineDecision, catalogue: SourceCatalogue): ConflictView[] {
  // Only the engine's conflicts[]: a disagreement mentioned inside a quote is never turned into a conflict here.
  return (v.conflicts ?? []).map((c, i) => {
    const supports = conflictDimension(v, c.winner);
    const ctx = { catalogue, supports, rule_id: null, quality: 'resolved_conflict' as const };
    return {
      winner: toEvidenceRef(c.winner, i, { ...ctx, keyPrefix: `${v.vaccine}-conflict-${i}-winner` }, true) as EvidenceRef,
      loser: toEvidenceRef(c.loser, i, { ...ctx, keyPrefix: `${v.vaccine}-conflict-${i}-loser` }, true) as EvidenceRef,
      precedence_rule: c.precedence_rule,
    };
  });
}

function nextDue(v: ValidatedVaccineDecision): NextDue {
  return {
    date: v.next_due ?? null,
    earliest: v.next_due_earliest ?? null,
    latest: v.next_due_latest ?? null,
    overdue: v.overdue ?? null,
  };
}

function evaluatedVaccine(v: VaccineDecision, language: ApiLang, catalogue: SourceCatalogue): VaccineResult {
  const validated = v as ValidatedVaccineDecision & VaccineDecision;
  const status = statusDimension(v.status, language);
  const recommendation = verdictDimension(v.recommended, 'recommendation', RECOMMENDATION_PRESENTATION, 'recommendation', language, catalogue, `${v.vaccine}-rec`);
  const pharmacy = verdictDimension(v.pharmacy, 'pharmacy', PHARMACY_PRESENTATION, 'pharmacy', language, catalogue, `${v.vaccine}-pharmacy`);
  const coverage_today = verdictDimension(v.coverage.today, 'coverage_today', COVERAGE_PRESENTATION, 'coverage', language, catalogue, `${v.vaccine}-cov-today`);
  const coverage_2027 = verdictDimension(v.coverage.from_2027_01_01, 'coverage_2027', COVERAGE_PRESENTATION, 'coverage', language, catalogue, `${v.vaccine}-cov-2027`);
  const medical_order = medicalOrderDimension(v, language, catalogue, `${v.vaccine}-order`);
  const dims = [status, recommendation, pharmacy, coverage_today, coverage_2027, medical_order].filter(
    (d): d is DimensionResult => d !== null,
  );
  return {
    vaccine_id: v.vaccine,
    evaluated: true,
    label: v.label ?? null,
    status,
    recommendation,
    pharmacy,
    coverage_today,
    coverage_2027,
    medical_order,
    next_due: nextDue(validated),
    calculation: calculationSteps(validated, catalogue),
    conflicts: conflictViews(v, catalogue),
    bucket: bucketFor(v.status),
    hasRestriction: dims.some((d) => d.tone === 'restriction'),
    hasOpenInformation: dims.some((d) => d.open),
  };
}

function notEvaluated(id: VaccineId): VaccineResult {
  return {
    vaccine_id: id,
    evaluated: false,
    label: null,
    status: null,
    recommendation: null,
    pharmacy: null,
    coverage_today: null,
    coverage_2027: null,
    medical_order: null,
    next_due: { date: null, earliest: null, latest: null, overdue: null },
    calculation: [],
    conflicts: [],
    bucket: 'not_evaluated',
    hasRestriction: false,
    hasOpenInformation: false,
  };
}

/**
 * "datapack-2026-12-02 / engine 0.1.0" or "datapack-2026-12-02+a342edde / engine 0.1.0" (the pack's file hash after
 * the date) -> "2026-12-02". Only these forms; otherwise null. The engine also sends dataset_date, which wins.
 */
export function datasetDateFrom(rulesVersion: string): string | null {
  return /(?:^|\s)datapack-(\d{4}-\d{2}-\d{2})(?:\+[0-9a-f]+)?(?:\s|$)/.exec(rulesVersion)?.[1] ?? null;
}

export interface AssessmentContext {
  /** The vaccines the request asked for (DecideRequest.vaccines, or all eight when it was omitted). */
  requested: readonly VaccineId[];
  catalogue: SourceCatalogue;
  input: AssessmentInputSummary;
  /** true = recorded engine output from the development demo adapter. */
  demo?: boolean;
  /** Client clock when the answer arrived (ISO). Default: now. */
  evaluatedAt?: string;
}

export function toAssessmentResult(decision: Decision, ctx: AssessmentContext): AssessmentResult {
  const language = decision.language;
  const byId = new Map(decision.vaccines.map((v) => [v.vaccine, v] as const));
  // Every requested vaccine, plus any the engine answered for unasked, in catalogue order; each exactly once.
  const ids = VACCINE_IDS.filter((id) => ctx.requested.includes(id) || byId.has(id));
  const vaccines = ids.map((id) => {
    const v = byId.get(id);
    return v ? evaluatedVaccine(v, language, ctx.catalogue) : notEvaluated(id);
  });

  const counts = Object.fromEntries(SUMMARY_BUCKETS.map((b) => [b, 0])) as Record<SummaryBucket, number>;
  for (const v of vaccines) counts[v.bucket] += 1;

  const question = decision.question ?? null;
  const completeness: ResultCompleteness = question
    ? 'follow_up_required'
    : vaccines.some((v) => !v.evaluated || v.hasOpenInformation)
      ? 'incomplete'
      : 'completed';

  const extras = decision as Decision & Pick<ValidatedDecision, 'dataset_date'>;
  // Not a per-vaccine dimension: the view model has no own Dimension for it, so it is tagged 'recommendation'
  // (the engine cites the vaccination plan for it). Its label and tone come from its own table.
  const coadministration = decision.coadministration
    ? verdictDimension(decision.coadministration, 'recommendation', COADMINISTRATION_PRESENTATION, 'coadministration', language, ctx.catalogue, 'coadministration')
    : null;

  return {
    assessment_id: decision.decision_id,
    completeness,
    assessment_date: decision.today,
    evaluated_at: ctx.evaluatedAt ?? new Date().toISOString(),
    ruleset_version: decision.rules_version,
    dataset_frozen_at: extras.dataset_date ?? datasetDateFrom(decision.rules_version),
    language,
    headline: decision.headline ?? null,
    disclaimer: decision.disclaimer ?? null,
    vaccines,
    follow_up: question,
    coadministration,
    counts,
    input: ctx.input,
    demo: ctx.demo ?? false,
  };
}
