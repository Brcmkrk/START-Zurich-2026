import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpenText, CircleQuestionMark } from 'lucide-react';
import { Button, StatusBadge } from '../../../components/ui';
import { currentLocale, LOCALE_TO_API } from '../../../i18n';
import { formatIsoDate } from '../../../lib/date';
import type { ApiLang } from '../../../types/api';
import type { Dimension, DimensionResult, EvidenceRef, NextDue, VaccineResult } from '../types';
import { DimensionBadge } from './DimensionBadge';
import { MissingEvidenceNotice } from './MissingEvidenceNotice';
import { TechnicalReference } from './TechnicalReference';

/** The first day of the reimbursement framework the engine's `from_2027_01_01` cell is run on. */
const FRAMEWORK_2027 = '2027-01-01';

/** i18n key of the short name of each dimension (also used by the safety banner and the follow-up panel). */
export const DIMENSION_LABEL_KEY: Record<Dimension, string> = {
  status: 'results.dimension.status',
  recommendation: 'results.dimension.recommendation',
  pharmacy: 'results.dimension.pharmacy',
  coverage_today: 'results.dimension.coverage_today',
  coverage_2027: 'results.dimension.coverage_2027',
  medical_order: 'results.dimension.medical_order',
};

/** The UI language as the engine names it, to tell whether an engine sentence needs its language label. */
export function uiApiLang(): ApiLang {
  return LOCALE_TO_API[currentLocale()];
}

/**
 * An engine sentence (reason, headline, question). Plain text, never HTML, marked with its own language; when it
 * differs from the UI language a label says so instead of pretending it was translated.
 */
export function EngineText({
  text,
  lang,
  className,
  id,
  as = 'p',
}: {
  text: string;
  lang: ApiLang;
  className?: string;
  id?: string;
  as?: 'p' | 'span';
}): JSX.Element {
  const { t } = useTranslation();
  const Tag = as;
  const other = lang !== uiApiLang();
  return (
    <Tag id={id} className={className}>
      <span lang={lang}>{text}</span>
      {other && <span className="ml-1 text-[15px] italic text-ink-muted">({t(`results.engineLanguage.${lang}`)})</span>}
    </Tag>
  );
}

/** "Next vaccination" exactly as supplied: a date, a window, or "not determinable". Never computed here. */
export function NextDueText({ nextDue }: { nextDue: NextDue }): JSX.Element {
  const { t, i18n } = useTranslation();
  const date = (value: string) => formatIsoDate(value, i18n.language);
  let text: string;
  if (nextDue.date) text = date(nextDue.date);
  else if (nextDue.earliest && nextDue.latest) {
    text = t('results.nextDueView.window', { earliest: date(nextDue.earliest), latest: date(nextDue.latest) });
  } else if (nextDue.earliest) text = t('results.nextDueView.earliest', { date: date(nextDue.earliest) });
  else if (nextDue.latest) text = t('results.nextDueView.latest', { date: date(nextDue.latest) });
  else text = t('results.nextDueView.notDeterminable');
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {nextDue.date ? <time dateTime={nextDue.date}>{text}</time> : <span>{text}</span>}
      {/* Only when the engine itself says so: a past date is never relabelled as overdue here. */}
      {nextDue.overdue === true && <StatusBadge tone="warning">{t('results.nextDueView.overdue')}</StatusBadge>}
    </span>
  );
}

interface DimensionItemProps {
  letter?: string;
  label: string;
  /** Extra line under the label (the coverage date the cell applies to). */
  sublabel?: ReactNode;
  result: DimensionResult | null;
  emptyLabel?: string;
  onShowSources: (dimensionLabel: string, evidence: EvidenceRef[]) => void;
}

function DimensionItem({ letter, label, sublabel, result, emptyLabel, onShowSources }: DimensionItemProps): JSX.Element {
  const { t } = useTranslation();
  const valueLabel = result && result.value !== null ? t(result.labelKey, { defaultValue: result.value }) : null;
  const conclusion = valueLabel ? `${label}: ${valueLabel}` : label;
  return (
    <li className="space-y-2 border-t border-line py-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="font-semibold leading-snug text-ink">
            {letter && (
              <span aria-hidden="true" className="mr-1.5 text-ink-muted">
                {letter}
              </span>
            )}
            {label}
          </p>
          {sublabel && <p className="text-[15px] leading-snug text-ink-muted">{sublabel}</p>}
        </div>
        <DimensionBadge result={result} emptyLabel={emptyLabel} />
      </div>

      {result?.open && (
        <p className="flex items-start gap-1.5 text-[15px] font-semibold leading-snug text-ink">
          <CircleQuestionMark aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-muted" />
          {t('results.open')}
        </p>
      )}

      {result?.reason && (
        <div className="text-[15px] leading-snug">
          <p className="text-ink-muted">{t('results.reasonLabel')}</p>
          <EngineText text={result.reason} lang={result.reasonLanguage} className="text-ink" />
        </div>
      )}

      {result?.evidenceMissing && (
        <>
          <p className="text-[15px] font-semibold text-ink-muted">{t('results.notAuthoritative')}</p>
          <MissingEvidenceNotice conclusion={conclusion} />
        </>
      )}

      {/* The sources first, then the rule id as a folded technical reference (it opens onto its own line). */}
      {result && (result.rule_id || result.evidence.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {result.evidence.length > 0 && (
            <Button
              variant="ghost"
              icon={<BookOpenText aria-hidden="true" className="size-5" />}
              aria-label={t('results.sourcesButtonFor', { n: result.evidence.length, conclusion: label })}
              onClick={() => onShowSources(conclusion, result.evidence)}
            >
              {t('results.sourcesButton', { n: result.evidence.length })}
            </Button>
          )}
          {result.rule_id && <TechnicalReference refs={[{ id: result.rule_id }]} className="open:basis-full" />}
        </div>
      )}
    </li>
  );
}

export interface DimensionListProps {
  vaccine: VaccineResult;
  /** The date the engine evaluated (Decision.today): the coverage "today" cell applies to it. */
  assessmentDate: string;
  onShowSources: (dimensionLabel: string, evidence: EvidenceRef[]) => void;
}

/**
 * The independent dimensions of one vaccine, each with its own value, engine reason, sources and rule reference:
 * A status, B recommendation, C pharmacy, D reimbursement on the assessment date and from 1 January 2027, then the
 * medical order line and the next vaccination. Nothing is combined or derived here.
 */
export function DimensionList({ vaccine, assessmentDate, onShowSources }: DimensionListProps): JSX.Element {
  const { t, i18n } = useTranslation();
  const date = (value: string) => formatIsoDate(value, i18n.language, 'long');
  // Presentation only: the 2027 cell is a preview when the assessment date lies before the new framework.
  const before2027 = assessmentDate < FRAMEWORK_2027;
  const common = { onShowSources };

  return (
    <div className="space-y-3">
      <ul className="space-y-0">
        <DimensionItem {...common} letter="A" label={t(DIMENSION_LABEL_KEY.status)} result={vaccine.status} />
        <DimensionItem
          {...common}
          letter="B"
          label={t(DIMENSION_LABEL_KEY.recommendation)}
          result={vaccine.recommendation}
        />
        <DimensionItem {...common} letter="C" label={t(DIMENSION_LABEL_KEY.pharmacy)} result={vaccine.pharmacy} />
        <DimensionItem
          {...common}
          letter="D"
          label={t('results.coverage.todayLabel', { date: date(assessmentDate) })}
          sublabel={t('results.coverage.insurer')}
          result={vaccine.coverage_today}
        />
        <DimensionItem
          {...common}
          letter="D"
          label={t('results.coverage.from2027Label')}
          sublabel={
            <>
              <span className="block">{t('results.coverage.insurer')}</span>
              {before2027 && (
                <span className="block font-semibold text-ink">
                  {t('results.coverage.from2027Note', { date: date(assessmentDate) })}
                </span>
              )}
            </>
          }
          result={vaccine.coverage_2027}
        />
        <DimensionItem
          {...common}
          label={t(DIMENSION_LABEL_KEY.medical_order)}
          result={vaccine.medical_order}
          emptyLabel={t('results.medicalOrder.notSupplied')}
        />
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <span className="font-semibold text-ink">{t('results.dimension.next_due')}</span>
        <span className="text-ink">
          <NextDueText nextDue={vaccine.next_due} />
        </span>
      </div>
    </div>
  );
}
