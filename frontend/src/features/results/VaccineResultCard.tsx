import { useTranslation } from 'react-i18next';
import { CitationList, Disclosure, StatusBadge } from '../../components/ui';
import { formatIsoDate } from '../../lib/date';
import type { Decision, VaccineDecision } from '../../types/api';
import { idPart, statusLabel, statusTone } from './presentation';
import { VerdictRow } from './VerdictRow';

interface VaccineResultCardProps {
  decision: Decision;
  vaccine: VaccineDecision;
}

/**
 * One vaccine (#20): status first, then the three verdicts (recommendation, pharmacy, compulsory health insurance today
 * and from 1 Jan 2027), each with its own sources, then "Show calculation". All texts come from the engine.
 */
export function VaccineResultCard({ decision, vaccine }: VaccineResultCardProps) {
  const { t, i18n } = useTranslation();
  const base = `${idPart(decision.decision_id)}-${idPart(vaccine.vaccine)}`;
  const name = vaccine.label ?? t(`vaccines.${vaccine.vaccine}`, { defaultValue: vaccine.vaccine });
  const conflicts = vaccine.conflicts ?? [];

  return (
    <article aria-labelledby={`${base}-title`} className="rounded-md border border-line bg-surface p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={`${base}-title`} className="text-lg font-semibold leading-snug text-ink">
          {name}
        </h3>
        <StatusBadge tone={statusTone(vaccine.status)}>{statusLabel(t, vaccine.status)}</StatusBadge>
      </div>

      {vaccine.next_due && (
        <p className="mt-1 text-ink-muted">
          {t('results.nextDue')}: <span className="font-semibold text-ink">{formatIsoDate(vaccine.next_due, i18n.language)}</span>
        </p>
      )}

      <dl className="mt-3 space-y-3">
        <VerdictRow id={`${base}-rec`} label={t('results.recommended')} verdict={vaccine.recommended} />
        <VerdictRow id={`${base}-pharm`} label={t('results.pharmacy')} verdict={vaccine.pharmacy} />
        <VerdictRow id={`${base}-cov-today`} label={t('results.coverageToday')} verdict={vaccine.coverage.today} />
        <VerdictRow id={`${base}-cov-2027`} label={t('results.coverage2027')} verdict={vaccine.coverage.from_2027_01_01} />
      </dl>

      {conflicts.length > 0 && (
        <section
          aria-labelledby={`${base}-conflicts`}
          className="mt-4 rounded-sm border border-warning/40 bg-warning-soft p-3"
        >
          <h4 id={`${base}-conflicts`} className="font-semibold text-warning">
            {t('results.conflictsTitle')}
          </h4>
          {conflicts.map((c, i) => (
            <div key={i} className="mt-2 space-y-2">
              <p className="text-[15px] text-ink">{t('results.conflictRule', { rule: c.precedence_rule })}</p>
              <div>
                <p className="font-semibold text-ink">{t('results.conflictWinner')}</p>
                <CitationList citations={[c.winner]} />
              </div>
              <div>
                <p className="font-semibold text-ink-muted">{t('results.conflictLoser')}</p>
                <CitationList citations={[c.loser]} />
              </div>
            </div>
          ))}
        </section>
      )}

      {vaccine.calculation.length > 0 && (
        <div className="mt-3 border-t border-line pt-2">
          <Disclosure id={`${base}-calc`} showLabel={t('results.showCalculation')} hideLabel={t('results.hideCalculation')}>
            <ol className="space-y-1.5">
              {vaccine.calculation.map((s, i) => (
                <li
                  key={i}
                  className="grid gap-x-3 border-b border-line pb-1.5 [overflow-wrap:anywhere] last:border-b-0 sm:grid-cols-[minmax(0,1fr)_auto]"
                >
                  <span className="text-ink-muted">{s.step}</span>
                  <span className="font-semibold text-ink">{s.value}</span>
                  {s.rule_id && (
                    <span className="text-[15px] text-ink-muted sm:col-span-2">
                      {t('results.calculationRule', { rule: s.rule_id })}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          </Disclosure>
        </div>
      )}
    </article>
  );
}
