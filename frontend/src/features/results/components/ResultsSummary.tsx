import { useId, type JSX, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck, CircleQuestionMark, TriangleExclamationPoint } from 'lucide-react';
import { cx } from '../../../components/ui';
import type { AssessmentResult } from '../types';

export interface ResultsSummaryProps {
  counts: AssessmentResult['counts'];
}

function Tile({ icon, label, value, className }: { icon: ReactNode; label: string; value: number; className: string }) {
  return (
    // dt and dd sit directly in the wrapper div (valid description list); the icon is part of the term.
    // Narrow results column: one row per tile (label left, count right); wide: three tiles side by side.
    <div className={cx('flex items-center justify-between gap-3 rounded-md border bg-surface px-3 py-2 @md:block', className)}>
      <dt className="flex min-w-0 items-center gap-2 text-[15px] leading-snug text-ink">
        {icon}
        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      </dt>
      <dd className="text-2xl font-bold leading-tight text-ink">{value}</dd>
    </div>
  );
}

/**
 * Counts per presentation bucket (from the engine's status alone, each vaccine exactly once). A display grouping,
 * not a clinical ranking: "others" keep their own label in the rows below and are never folded into "up to date".
 */
export function ResultsSummary({ counts }: ResultsSummaryProps): JSX.Element {
  const { t } = useTranslation();
  // Read defensively: a bucket missing from the object counts as 0.
  const c = counts as Partial<Record<string, number>>;
  const n = (key: string) => c[key] ?? 0;
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="@container space-y-2">
      <h3 id={headingId} className="text-lg font-semibold text-ink">
        {t('results.summary.title')}
      </h3>
      <dl className="grid gap-2 @md:grid-cols-3">
        <Tile
          className="border-warning/60"
          icon={<TriangleExclamationPoint aria-hidden="true" className="size-5 shrink-0 text-warning" />}
          label={t('results.summary.action_needed')}
          value={n('action_needed')}
        />
        <Tile
          className="border-success/60"
          icon={<CircleCheck aria-hidden="true" className="size-5 shrink-0 text-success" />}
          label={t('results.summary.up_to_date')}
          value={n('up_to_date')}
        />
        <Tile
          className="border-warning/60"
          icon={<CircleQuestionMark aria-hidden="true" className="size-5 shrink-0 text-warning" />}
          label={t('results.summary.needs_review')}
          value={n('needs_review')}
        />
      </dl>
      <p className="text-[15px] text-ink">
        <span>{t('results.summary.other', { n: n('other') })}</span>
        <span aria-hidden="true"> · </span>
        <span>{t('results.summary.not_evaluated', { n: n('not_evaluated') })}</span>
      </p>
      <p className="text-[15px] text-ink-muted">{t('results.summary.note')}</p>
    </section>
  );
}
