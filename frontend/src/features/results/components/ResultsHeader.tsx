import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck, Pencil, Plus, TriangleExclamationPoint } from 'lucide-react';
import { Button, DemoBadge, StatusBadge } from '../../../components/ui';
import { formatIsoDate } from '../../../lib/date';
import type { AssessmentResult } from '../types';
import { EngineText } from './DimensionList';

export type ResultValidity = 'current' | 'stale' | 'incomplete' | 'demo';

/** Validity of the result on screen (not of any clinical conclusion). Demo and stale take precedence. */
export function resultValidity(result: AssessmentResult, stale: boolean, demo: boolean): ResultValidity {
  if (demo) return 'demo';
  if (stale) return 'stale';
  return result.completeness === 'completed' ? 'current' : 'incomplete';
}

export interface ResultsHeaderProps {
  result: AssessmentResult;
  validity: ResultValidity;
  onEdit: () => void;
  onNew: () => void;
}

/**
 * What the result is about and how far it can be relied on: the confirmed age or birth date, the canton, the
 * assessment date, the ruleset version and, kept separate from the assessment date, the date of the data pack.
 */
export function ResultsHeader({ result, validity, onEdit, onNew }: ResultsHeaderProps): JSX.Element {
  const { t, i18n } = useTranslation();
  const date = (value: string) => formatIsoDate(value, i18n.language, 'long');
  const { input } = result;
  const rows: [string, string][] = [];
  if (input.birthDate) rows.push([t('results.header.birthDate'), formatIsoDate(input.birthDate, i18n.language)]);
  if (input.ageYears !== null) rows.push([t('results.header.age'), String(input.ageYears)]);
  rows.push([
    t('results.header.canton'),
    input.canton ? `${t(`cantons.${input.canton}`, { defaultValue: input.canton })} (${input.canton})` : '–',
  ]);
  rows.push([t('results.header.assessmentDate'), date(result.assessment_date)]);
  rows.push([t('results.header.rulesetVersion'), result.ruleset_version]);
  rows.push([
    t('results.header.datasetDate'),
    result.dataset_frozen_at ? date(result.dataset_frozen_at) : t('results.header.datasetNotSupplied'),
  ]);
  rows.push([t('results.header.decisionId'), result.assessment_id]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[15px] font-semibold text-ink-muted">{t('results.header.validity')}</span>
        {validity === 'demo' ? (
          <DemoBadge label={t('results.validity.demo')} />
        ) : validity === 'current' ? (
          // Informational on purpose: "current" is about the inputs, never a green "safe to vaccinate".
          <StatusBadge tone="info" icon={<CircleCheck aria-hidden="true" className="size-4 shrink-0" />}>
            {t('results.validity.current')}
          </StatusBadge>
        ) : (
          <StatusBadge tone="warning" icon={<TriangleExclamationPoint aria-hidden="true" className="size-4 shrink-0" />}>
            {t(`results.validity.${validity}`)}
          </StatusBadge>
        )}
      </div>

      {result.headline && (
        <EngineText text={result.headline} lang={result.language} className="text-lg font-semibold leading-snug text-ink" />
      )}

      <dl className="grid gap-x-4 gap-y-1 text-[15px] sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="font-semibold text-ink-muted">{label}</dt>
            <dd className="text-ink [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[15px] text-ink-muted">{t('results.header.datasetNote')}</p>
      <p className="text-[15px] text-ink-muted">{t('results.engineTexts')}</p>

      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" icon={<Pencil aria-hidden="true" className="size-5" />} onClick={onEdit}>
          {t('results.actions.edit')}
        </Button>
        <Button variant="secondary" icon={<Plus aria-hidden="true" className="size-5" />} onClick={onNew}>
          {t('results.actions.new')}
        </Button>
      </div>
    </div>
  );
}
