import { useId, useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { Calculator, ChevronDown, CircleExclamationPoint, CircleQuestionMark } from 'lucide-react';
import { Button, cx, StatusBadge } from '../../../components/ui';
import type { EvidenceRef, VaccineResult } from '../types';
import { CalculationPanel } from './CalculationPanel';
import { ConflictPanel } from './ConflictPanel';
import { DimensionBadge } from './DimensionBadge';
import { DimensionList, NextDueText } from './DimensionList';
import { EvidenceDrawer } from './EvidenceDrawer';

/** The vaccine's name: the engine's own label if it sent one, else the UI dictionary, else the id. */
export function vaccineDisplayName(t: (key: string, opts?: Record<string, unknown>) => string, v: VaccineResult): string {
  return v.label ?? t(`vaccines.${v.vaccine_id}`, { defaultValue: v.vaccine_id });
}

export interface VaccineRowProps {
  vaccine: VaccineResult;
  assessmentDate: string;
  expanded: boolean;
  changed?: boolean;
  onToggle: () => void;
}

interface DrawerState {
  dimensionLabel: string;
  evidence: EvidenceRef[];
}

/**
 * One vaccine. Collapsed: name, the engine's status, indicators for a restriction or open information, the next
 * vaccination as supplied, and the expand button. Expanded: every dimension with its reason and sources, the
 * calculation and any conflicting sources. A vaccine the engine did not answer for says "not evaluated".
 */
export function VaccineRow({ vaccine, assessmentDate, expanded, changed = false, onToggle }: VaccineRowProps): JSX.Element {
  const { t } = useTranslation();
  const baseId = useId();
  const nameId = `${baseId}-name`;
  const panelId = `${baseId}-panel`;
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [showCalculation, setShowCalculation] = useState(false);
  const name = vaccineDisplayName(t, vaccine);
  const hasNextDue =
    vaccine.next_due.date !== null || vaccine.next_due.earliest !== null || vaccine.next_due.latest !== null;

  return (
    <article
      aria-labelledby={nameId}
      data-flip-changed={changed || undefined}
      className={cx(
        'rounded-md border bg-surface',
        changed && 'ring-2 ring-info ring-offset-2',
        vaccine.hasRestriction ? 'border-error/60' : vaccine.hasOpenInformation ? 'border-warning/60' : 'border-line',
      )}
    >
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={onToggle}
          className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-md px-4 py-3 text-left hover:bg-page"
        >
          <span id={nameId} className="min-w-0 flex-1 basis-40 text-lg font-semibold leading-snug text-ink">
            {name}
          </span>
          <span className="flex flex-wrap items-center gap-2">
            {vaccine.evaluated ? (
              <DimensionBadge result={vaccine.status} />
            ) : (
              <StatusBadge tone="neutral" icon={<CircleQuestionMark aria-hidden="true" className="size-4 shrink-0" />}>
                {t('results.notEvaluated')}
              </StatusBadge>
            )}
            {vaccine.hasRestriction && (
              <span className="inline-flex items-center gap-1 text-[15px] font-semibold text-error">
                <CircleExclamationPoint aria-hidden="true" className="size-4 shrink-0" />
                {t('results.indicator.restriction')}
              </span>
            )}
            {vaccine.hasOpenInformation && (
              <span className="inline-flex items-center gap-1 text-[15px] font-semibold text-ink-muted">
                <CircleQuestionMark aria-hidden="true" className="size-4 shrink-0" />
                {t('results.indicator.open')}
              </span>
            )}
            {changed && <StatusBadge tone="info">{t('results.flip.changed')}</StatusBadge>}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cx('size-5 shrink-0 text-ink-muted transition-transform', expanded && 'rotate-180')}
          />
        </button>
      </h3>
      {vaccine.evaluated && hasNextDue && (
        <p className="-mt-1 px-4 pb-3 text-[15px] text-ink">
          <span className="text-ink-muted">{t('results.nextDueView.inRow')} </span>
          <NextDueText nextDue={vaccine.next_due} />
        </p>
      )}

      <div id={panelId} hidden={!expanded} className="border-t border-line px-4 py-4">
        {expanded &&
          (vaccine.evaluated ? (
            <div className="space-y-4">
              <DimensionList
                vaccine={vaccine}
                assessmentDate={assessmentDate}
                onShowSources={(dimensionLabel, evidence) => setDrawer({ dimensionLabel, evidence })}
              />
              <div>
                <Button
                  variant="secondary"
                  aria-expanded={showCalculation}
                  icon={<Calculator aria-hidden="true" className="size-5" />}
                  onClick={() => setShowCalculation((s) => !s)}
                >
                  {showCalculation ? t('results.hideCalculation') : t('results.showCalculation')}
                </Button>
                {showCalculation && (
                  <div className="mt-3">
                    <CalculationPanel
                      steps={vaccine.calculation}
                      nextDue={vaccine.next_due}
                      missing={vaccine.hasOpenInformation}
                      language={(vaccine.status ?? vaccine.recommendation)?.reasonLanguage}
                    />
                  </div>
                )}
              </div>
              {vaccine.conflicts.length > 0 && <ConflictPanel conflicts={vaccine.conflicts} headingLevel={4} />}
            </div>
          ) : (
            <p className="text-ink">{t('results.notEvaluatedBody')}</p>
          ))}
      </div>

      <EvidenceDrawer
        open={drawer !== null}
        onClose={() => setDrawer(null)}
        title={t('results.drawerTitle', { vaccine: name })}
        dimensionLabel={drawer?.dimensionLabel ?? ''}
        evidence={drawer?.evidence ?? []}
      />
    </article>
  );
}
