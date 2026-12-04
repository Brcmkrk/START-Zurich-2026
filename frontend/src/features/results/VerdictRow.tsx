import { useTranslation } from 'react-i18next';
import { CitationList, Disclosure, StatusBadge } from '../../components/ui';
import type { Verdict } from '../../types/api';
import { verdictLabel, verdictTone } from './presentation';

interface VerdictRowProps {
  id: string;
  label: string;
  verdict: Verdict | null | undefined;
}

/** One verdict (#20): the engine's value, its reason and its own expandable citations. Use inside a <dl>. */
export function VerdictRow({ id, label, verdict }: VerdictRowProps) {
  const { t } = useTranslation();
  if (!verdict) return null;
  const count = verdict.citations.length;
  return (
    <div className="border-t border-line pt-3 first:border-t-0 first:pt-0">
      <dt className="text-[15px] font-semibold text-ink-muted">{label}</dt>
      <dd className="mt-1.5 space-y-1.5">
        <StatusBadge tone={verdictTone(verdict.value)}>{verdictLabel(t, verdict.value)}</StatusBadge>
        <p className="text-ink">{verdict.reason}</p>
        {count > 0 && (
          <Disclosure
            id={`${id}-sources`}
            showLabel={t('results.showSources', { count })}
            hideLabel={t('results.hideSources')}
          >
            <CitationList citations={verdict.citations} />
          </Disclosure>
        )}
      </dd>
    </div>
  );
}
