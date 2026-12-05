import type { StatusBadgeProps } from '../../../components/ui';
import type { EvidenceRef, SourceQuality } from '../types';

/**
 * Display helpers for evidence. Pure presentation: they never decide whether a conclusion is supported, they only
 * say how a reference the assessment service supplied is labelled.
 */

/** Only https links are ever rendered. Host approval against the source catalogue happens in the adapter. */
export function safeHttpsUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** The label above the passage: an original source text, a dataset extract or the engine's own rule text. */
export function excerptLabelKey(kind: EvidenceRef['kind']): string {
  switch (kind) {
    case 'dataset_extract':
      return 'evidence.datasetExtract';
    case 'rule_text':
      return 'evidence.ruleText';
    default:
      return 'evidence.originalText';
  }
}

/** Source quality as a badge tone. Grey when the service supplied nothing, never green by default. */
export const QUALITY_TONE: Record<SourceQuality, StatusBadgeProps['tone']> = {
  cantonal_source: 'success',
  secondary_only: 'warning',
  resolved_conflict: 'info',
  unresolved_conflict: 'error',
  verification_required: 'warning',
  not_supplied: 'neutral',
};

/** True when the passage itself is missing (an empty string counts as missing, it is never padded). */
export function hasExcerpt(evidence: EvidenceRef): boolean {
  return evidence.exact_excerpt.trim().length > 0;
}
