import { useId, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Disclosure } from '../../../components/ui';
import { formatIsoDate } from '../../../lib/date';
import type { ApiLang } from '../../../types/api';
import type { CalcStep, NextDue } from '../types';
import { uiApiLang } from './DimensionList';
import { EvidenceList } from './EvidenceList';
import { TechnicalReference } from './TechnicalReference';

export interface CalculationPanelProps {
  /** The assessment service's steps, in its order. */
  steps: CalcStep[];
  /** The service's next date or window; null fields were not supplied. */
  nextDue: NextDue;
  /** The service left this vaccine open for missing information. */
  missing: boolean;
  /** Heading level of the panel title. */
  headingLevel?: 3 | 4;
  /** Language of the service's step texts; labelled when it differs from the interface (never presented as translated). */
  language?: ApiLang;
}

/**
 * "Show calculation": the assessment service's steps exactly as supplied (label, value, the step's own sources), then
 * the service's result and, folded last, each step's rule id as a technical reference. The app computes nothing
 * here: no date arithmetic, no interval, no reordering. Dates are only formatted for reading; a partial date ("2019", "03.2021") is shown as given.
 */
export function CalculationPanel({ steps, nextDue, missing, headingLevel = 4, language }: CalculationPanelProps): JSX.Element {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const Heading = headingLevel === 3 ? 'h3' : 'h4';
  const date = (value: string) => formatIsoDate(value, i18n.language);
  const hasResult = nextDue.date !== null || nextDue.earliest !== null || nextDue.latest !== null || nextDue.overdue !== null;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div>
        <Heading id={headingId} className="font-semibold leading-snug text-ink">
          {t('calculation.heading')}
        </Heading>
        <p className="mt-0.5 text-[15px] leading-snug text-ink-muted">{t('calculation.intro')}</p>
        {language && language !== uiApiLang() && (
          <p className="mt-0.5 text-[15px] italic leading-snug text-ink-muted">{t(`results.engineLanguage.${language}`)}</p>
        )}
      </div>

      {steps.length === 0 ? (
        <p className="leading-snug text-ink">{t('calculation.empty')}</p>
      ) : (
        <ol className="flex flex-col gap-2" aria-label={t('calculation.stepsLabel')}>
          {steps.map((step, i) => (
            <CalculationStep
              key={`${step.index}-${i}`}
              step={step}
              language={language}
              sourceHeadingLevel={headingLevel === 3 ? 4 : 5}
            />
          ))}
        </ol>
      )}

      {missing && (
        <Alert tone="warning" live="off">
          {t('calculation.missing')}
        </Alert>
      )}

      {(steps.length > 0 || hasResult) && (
        <div className="rounded-sm border border-line-strong bg-page p-3" data-testid="calculation-result">
          <p className="text-[15px] font-semibold leading-snug text-ink">{t('calculation.result')}</p>
          {nextDue.date !== null && (
            <p className="mt-1 leading-snug text-ink">{t('calculation.nextDate', { date: date(nextDue.date) })}</p>
          )}
          {nextDue.earliest !== null && nextDue.latest !== null && (
            <p className="mt-1 leading-snug text-ink">
              {t('calculation.window', { earliest: date(nextDue.earliest), latest: date(nextDue.latest) })}
            </p>
          )}
          {nextDue.earliest !== null && nextDue.latest === null && (
            <p className="mt-1 leading-snug text-ink">{t('calculation.earliest', { date: date(nextDue.earliest) })}</p>
          )}
          {nextDue.earliest === null && nextDue.latest !== null && (
            <p className="mt-1 leading-snug text-ink">{t('calculation.latest', { date: date(nextDue.latest) })}</p>
          )}
          {nextDue.overdue === true && <p className="mt-1 font-semibold leading-snug text-warning">{t('calculation.overdue')}</p>}
          {nextDue.date === null && nextDue.earliest === null && nextDue.latest === null && (
            <p className="mt-1 leading-snug text-ink-muted">{t('calculation.noDate')}</p>
          )}
        </div>
      )}

      <TechnicalReference
        refs={steps.flatMap((s) => (s.rule_id ? [{ id: s.rule_id, label: t('calculation.step', { index: s.index }) }] : []))}
      />
    </section>
  );
}

function CalculationStep({
  step,
  language,
  sourceHeadingLevel,
}: {
  step: CalcStep;
  language: ApiLang | undefined;
  sourceHeadingLevel: 4 | 5;
}): JSX.Element {
  const { t } = useTranslation();
  const disclosureId = useId();
  return (
    <li className="rounded-sm border border-line bg-surface p-3">
      <p className="text-[15px] font-semibold leading-snug text-ink-muted">{t('calculation.step', { index: step.index })}</p>
      <p lang={language} className="mt-0.5 whitespace-pre-line leading-snug text-ink">
        {step.label}
      </p>
      {step.value.trim() !== '' && (
        <p lang={language} className="mt-1 whitespace-pre-line font-semibold leading-snug text-ink">
          {step.value}
        </p>
      )}
      {step.evidence.length > 0 && (
        <div className="mt-2">
          <Disclosure
            id={disclosureId}
            showLabel={t('calculation.showStepSources', { count: step.evidence.length })}
            hideLabel={t('calculation.hideStepSources')}
          >
            <EvidenceList evidence={step.evidence} headingLevel={sourceHeadingLevel} />
          </Disclosure>
        </div>
      )}
    </li>
  );
}
