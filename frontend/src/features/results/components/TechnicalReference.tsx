import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { cx } from '../../../components/ui';

export interface RuleReference {
  /** The assessment service's rule id, exactly as sent. */
  id: string;
  /** What the id belongs to when a panel lists several (a calculation step). */
  label?: string;
}

export interface TechnicalReferenceProps {
  refs: RuleReference[];
  className?: string;
}

/**
 * The assessment service's rule id as a secondary technical reference, folded under "Technical details" after the
 * explanation and its sources. The id is shown verbatim for audits and support and is never described here: what
 * a rule means comes only from the service's reason, steps and sources.
 */
export function TechnicalReference({ refs, className }: TechnicalReferenceProps): JSX.Element | null {
  const { t } = useTranslation();
  if (refs.length === 0) return null;
  const labelled = refs.some((r) => r.label);
  return (
    <details className={cx('group text-[14px] leading-snug text-ink-muted', className)}>
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 px-1 font-medium hover:text-ink hover:underline [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
        {t('results.ruleReference.details')}
      </summary>
      <div className="mb-1 ml-1 space-y-1 border-l-2 border-line pl-3">
        <p className="font-semibold">{t('results.ruleReference.label')}</p>
        {labelled ? (
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5">
            {refs.map((r, i) => (
              <div key={`${r.id}-${i}`} className="contents">
                <dt>{r.label}</dt>
                <dd className="text-ink [overflow-wrap:anywhere]">{r.id}</dd>
              </div>
            ))}
          </dl>
        ) : (
          refs.map((r, i) => (
            <p key={`${r.id}-${i}`} className="text-ink [overflow-wrap:anywhere]">
              {r.id}
            </p>
          ))
        )}
        <p>{t('results.ruleReference.hint')}</p>
      </div>
    </details>
  );
}
