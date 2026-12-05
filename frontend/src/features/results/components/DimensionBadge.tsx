import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleDashed, CircleQuestionMark } from 'lucide-react';
import { StatusBadge, type Tone as BadgeTone } from '../../../components/ui';
import type { DimensionResult, Tone } from '../types';

/**
 * Display tone -> badge tone. A table, nothing else: confirmed = success (dark green), attention = warning (amber),
 * restriction = error (red), unknown = neutral grey. The label is always shown as text next to the icon.
 */
export const TONE_TO_BADGE: Record<Tone, BadgeTone> = {
  confirmed: 'success',
  attention: 'warning',
  restriction: 'error',
  unknown: 'neutral',
};

export interface DimensionBadgeProps {
  /** null = the assessment service did not supply this dimension. */
  result: DimensionResult | null;
  /** Shown instead of the generic "not supplied" text when `result` is null. */
  emptyLabel?: string;
}

/**
 * One engine conclusion as a badge: the label of the engine's own value in the tone of the presentation table.
 * A conclusion without a supporting source passage is shown grey with a dashed icon: it is not authoritative.
 */
export function DimensionBadge({ result, emptyLabel }: DimensionBadgeProps): JSX.Element {
  const { t } = useTranslation();
  if (!result || result.value === null) {
    return (
      <StatusBadge tone="neutral" icon={<CircleQuestionMark aria-hidden="true" className="size-4 shrink-0" />}>
        {emptyLabel ?? t('results.notSupplied')}
      </StatusBadge>
    );
  }
  // An unknown label key shows the engine's code as it is, never hides it.
  const label = t(result.labelKey, { defaultValue: result.value });
  if (result.evidenceMissing) {
    return (
      <StatusBadge tone="neutral" icon={<CircleDashed aria-hidden="true" className="size-4 shrink-0" />}>
        {label}
      </StatusBadge>
    );
  }
  const tone = TONE_TO_BADGE[result.tone];
  return (
    <StatusBadge
      tone={tone}
      icon={tone === 'neutral' ? <CircleQuestionMark aria-hidden="true" className="size-4 shrink-0" /> : undefined}
    >
      {label}
    </StatusBadge>
  );
}
