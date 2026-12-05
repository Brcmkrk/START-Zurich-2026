import { useMemo, useState, type JSX, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AnsweredFact } from '../../../app/session';
import { Panel, VisuallyHidden } from '../../../components/ui';
import { formatIsoDate } from '../../../lib/date';
import type { Question } from '../../../types/api';
import type { AssessmentFormValues } from '../../assessment/schema';
import type { AssessmentControls } from '../../assessment/controls';
import { PatientExplainer } from '../../patient-export/PatientExplainer';
import type { AssessmentResult, EvidenceRef } from '../types';
import { DimensionBadge } from './DimensionBadge';
import { EngineText } from './DimensionList';
import { EvidenceDrawer } from './EvidenceDrawer';
import { FollowUpPanel } from './FollowUpPanel';
import { LifecycleStatus, type LifecycleView } from './LifecycleStatus';
import { LiveFlipControl } from './LiveFlipControl';
import { ResultsHeader, resultValidity } from './ResultsHeader';
import { ResultsSummary } from './ResultsSummary';
import { SafetyBanner } from './SafetyBanner';
import { changedVaccineIds, VaccineAccordion } from './VaccineAccordion';

/** States in which the result on screen belongs to the facts last submitted. */
const RESULT_STATES = new Set<LifecycleView['state']>(['completed', 'incomplete', 'follow_up_required', 'stale']);

export interface ResultsPanelProps {
  lifecycle: LifecycleView;
  /** The live result (or, in the offline recording, the recorded one). */
  result: AssessmentResult | null;
  /** The form changed after the result on screen was produced. */
  stale: boolean;
  /** The offline recording is on screen: lifecycle states do not apply, answers are disabled. */
  replay: boolean;
  /** Shown above everything in replay mode (what the recording is). */
  replayNotice?: ReactNode;
  /** What the result is based on, as entered (null in replay: the recording is not the pharmacist's input). */
  submitted: AssessmentFormValues | null;
  extraAnswers: Record<string, AnsweredFact>;
  canRetry: boolean;
  onRetry: () => void;
  onCancel: () => void;
  onReassess: () => void;
  onEdit: () => void;
  onNew: () => void;
  onShowReplay: () => void;
  onChangeDate: () => void;
  /** Supplied by AssessmentPage; optional so the presentational test can render in isolation. */
  controls?: AssessmentControls;
  onAnswer: (question: Question, value: unknown, label: string) => void;
}

function listFormat(locale: string, items: string[]): string {
  try {
    return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(items);
  } catch {
    return items.join(', ');
  }
}

/**
 * STEP 3 results: lifecycle, header (what and how valid), summary counts, restrictions and open information, the
 * follow-up question, one row per vaccine with every dimension and its evidence, then the entered facts and the
 * patient explanation. Presentational: the page owns the request lifecycle and passes it in.
 */
export function ResultsPanel(props: ResultsPanelProps): JSX.Element {
  const { lifecycle, result, stale, replay, replayNotice, submitted, extraAnswers, onAnswer } = props;
  const { t } = useTranslation();
  const [flipBaseline, setFlipBaseline] = useState<AssessmentResult | null>(null);
  const showResult = result !== null && (replay || RESULT_STATES.has(lifecycle.state));
  const isStale = !replay && (stale || lifecycle.state === 'stale');
  const demo = replay || (result?.demo ?? false);
  const busy = !replay && (lifecycle.state === 'validating' || lifecycle.state === 'submitting');
  const changed = useMemo(
    () => (result ? changedVaccineIds(flipBaseline, result) : new Set<string>()),
    [flipBaseline, result],
  );

  return (
    <div className="space-y-4" aria-busy={busy || undefined}>
      {replay && replayNotice}

      {!replay && (
        <LifecycleStatus
          lifecycle={lifecycle}
          stale={stale}
          hasResult={showResult}
          canRetry={props.canRetry}
          onRetry={props.onRetry}
          onCancel={props.onCancel}
          onReassess={props.onReassess}
          onShowReplay={props.onShowReplay}
          onChangeDate={props.onChangeDate}
        />
      )}

      {showResult && result ? (
        <ResultBody
          result={result}
          stale={isStale}
          demo={demo}
          replay={replay}
          submitted={submitted}
          extraAnswers={extraAnswers}
          controls={props.controls}
          changed={changed}
          onBeforeFlip={setFlipBaseline}
          disabled={busy}
          onEdit={props.onEdit}
          onNew={props.onNew}
          onAnswer={onAnswer}
        />
      ) : (
        !busy &&
        lifecycle.state === 'idle' &&
        !replay && <p className="text-ink-muted">{t('results.empty')}</p>
      )}
    </div>
  );
}

interface ResultBodyProps {
  result: AssessmentResult;
  stale: boolean;
  demo: boolean;
  replay: boolean;
  submitted: AssessmentFormValues | null;
  extraAnswers: Record<string, AnsweredFact>;
  controls?: AssessmentControls;
  changed: ReadonlySet<string>;
  onBeforeFlip: (result: AssessmentResult) => void;
  disabled: boolean;
  onEdit: () => void;
  onNew: () => void;
  onAnswer: (question: Question, value: unknown, label: string) => void;
}

function ResultBody({
  result,
  stale,
  demo,
  replay,
  submitted,
  extraAnswers,
  controls,
  changed,
  onBeforeFlip,
  disabled,
  onEdit,
  onNew,
  onAnswer,
}: ResultBodyProps) {
  const { t } = useTranslation();
  const [coadminSources, setCoadminSources] = useState<EvidenceRef[] | null>(null);
  const coadmin = result.coadministration;

  return (
    <div className="space-y-5">
      <VisuallyHidden>
        <span role="status">{t('results.lifecycle.ready')}</span>
      </VisuallyHidden>
      <ResultsHeader result={result} validity={resultValidity(result, stale, demo)} onEdit={onEdit} onNew={onNew} />

      {!replay && !stale && controls && (
        <LiveFlipControl result={result} controls={controls} disabled={disabled} onBeforeFlip={onBeforeFlip} />
      )}

      {/* A stale result stays readable, visibly set back, until it is assessed again. */}
      <div className={stale ? 'space-y-5 opacity-70' : 'space-y-5'}>
        <ResultsSummary counts={result.counts} />
        <SafetyBanner vaccines={result.vaccines} />
        <FollowUpPanel result={result} replay={replay || stale} onAnswer={onAnswer} />
        <VaccineAccordion vaccines={result.vaccines} assessmentDate={result.assessment_date} changed={changed} />

        {coadmin && (
          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-ink">{t('results.dimension.coadministration')}</span>
              <DimensionBadge result={coadmin} />
            </div>
            {coadmin.reason && <EngineText text={coadmin.reason} lang={coadmin.reasonLanguage} className="mt-2 text-[15px] text-ink" />}
            {coadmin.evidence.length > 0 && (
              <button
                type="button"
                onClick={() => setCoadminSources(coadmin.evidence)}
                className="mt-2 min-h-11 text-[15px] font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
              >
                {t('results.sourcesButton', { n: coadmin.evidence.length })}
              </button>
            )}
            <EvidenceDrawer
              open={coadminSources !== null}
              onClose={() => setCoadminSources(null)}
              title={t('results.dimension.coadministration')}
              dimensionLabel={`${t('results.dimension.coadministration')}: ${t(coadmin.labelKey, { defaultValue: coadmin.value ?? '' })}`}
              evidence={coadminSources ?? []}
            />
          </Panel>
        )}
      </div>

      {submitted && <EnteredFacts values={submitted} extraAnswers={extraAnswers} />}

      <PatientExplainer result={result} stale={stale} demo={demo} />

      {result.disclaimer && (
        <EngineText text={result.disclaimer} lang={result.language} className="border-t border-line pt-3 text-[15px] text-ink-muted" />
      )}
    </div>
  );
}

/** What this result is based on, as entered (in memory only). */
function EnteredFacts({ values, extraAnswers }: { values: AssessmentFormValues; extraAnswers: Record<string, AnsweredFact> }) {
  const { t, i18n } = useTranslation();
  const answer = (v: string | undefined) => (v ? t(`common.${v}`) : t('review.notAnswered'));
  const immuno = values.safety.immunodeficiency;
  const rows: [string, string][] = [
    [t('patient.canton.label'), values.canton ? `${t(`cantons.${values.canton}`)} (${values.canton})` : '–'],
    values.birthDate.trim()
      ? [t('patient.birthDate.label'), formatIsoDate(values.birthDate.trim(), i18n.language)]
      : [t('patient.ageYears.label'), values.ageYears.trim()],
    [t('patient.assessmentDate.label'), formatIsoDate(values.assessmentDate, i18n.language)],
    [t('patient.pregnant.legend'), answer(values.safety.pregnancy)],
    [
      t('patient.immunodeficiency.legend'),
      immuno === 'no'
        ? t('patient.immunodeficiency.none')
        : immuno === 'yes' && (values.immunodeficiencySeverity === 'moderate' || values.immunodeficiencySeverity === 'severe')
          ? t(`patient.immunodeficiency.${values.immunodeficiencySeverity}`)
          : answer(immuno),
    ],
    [
      t('review.label.historyStatus'),
      values.historyStatus ? t(`review.historyStatus.${values.historyStatus}`) : t('review.notAnswered'),
    ],
    [
      t('patient.vaccines.legend'),
      values.vaccines.length > 0
        ? listFormat(
            i18n.language,
            values.vaccines.map((v) => t(`vaccines.${v}`)),
          )
        : t('results.allVaccines'),
    ],
    [t('review.label.records'), t('results.historyCount', { count: values.records.length })],
  ];
  const answers = Object.entries(extraAnswers);

  return (
    <Panel title={t('results.summaryTitle')} headingLevel={3}>
      <dl className="grid gap-x-4 gap-y-1.5 text-[15px] sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="font-semibold text-ink-muted">{label}</dt>
            <dd className="text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {answers.length > 0 && (
        <>
          <h4 className="mt-3 font-semibold text-ink">{t('results.answeredFacts')}</h4>
          <dl className="mt-1 space-y-1.5 text-[15px]">
            {answers.map(([field, a]) => (
              <div key={field}>
                <dt className="text-ink-muted">{a.question}</dt>
                <dd className="font-semibold text-ink">{a.answer}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </Panel>
  );
}
