import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { RotateCcw } from 'lucide-react';
import { useAssessmentSession, type AnsweredFact } from '../../app/session';
import { Alert, Button, DemoBadge, FormSection, LoadingState, Panel } from '../../components/ui';
import { ApiError, ServiceUnavailableError } from '../../lib/api/client';
import { formatIsoDate } from '../../lib/date';
import type { Decision, Question } from '../../types/api';
import type { AssessmentFormValues } from '../assessment/schema';
import { PatientExplainer } from '../patient-export/PatientExplainer';
import { RECORDING } from '../replay/replay';
import { QuestionPrompt } from './QuestionPrompt';
import type { DecisionRunner } from './useDecisionRunner';
import { VaccineResultCard } from './VaccineResultCard';
import { VerdictRow } from './VerdictRow';
import { idPart } from './presentation';

export const RESULTS_SECTION_ID = 'assessment-results';

interface ResultsSectionProps {
  runner: DecisionRunner;
  /** The form changed after the result on screen was produced. */
  stale: boolean;
  onAnswer: (question: Question, value: unknown, label: string) => void;
}

/** The assessment service is down or not wired (network error, non-JSON answer, 5xx such as table_missing). */
function isUnavailable(error: Error): boolean {
  return error instanceof ServiceUnavailableError || (error instanceof ApiError && error.status >= 500);
}

function listFormat(locale: string, items: string[]): string {
  try {
    return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(items);
  } catch {
    return items.join(', ');
  }
}

/** Step 3 (#20): status, the three verdicts with their own sources, the decisive question, and the explainer. */
export function ResultsSection({ runner, stale, onAnswer }: ResultsSectionProps) {
  const { t, i18n } = useTranslation();
  const { decision, decisionSource, replayMode, submitted, extraAnswers } = useAssessmentSession();
  const replay = decisionSource === 'replay';

  return (
    <FormSection id={RESULTS_SECTION_ID} title={t('results.title')}>
      <div className="space-y-4">
        {replayMode && <ReplayNotice t={t} locale={i18n.language} onExit={runner.exitReplay} />}

        {runner.isPending && <LoadingState label={t('results.loading')} />}

        {!runner.isPending && runner.error && (
          <ErrorAlert t={t} error={runner.error} onRetry={runner.retry} onReplay={runner.showReplay} canRetry={!!submitted} />
        )}

        {!runner.isPending && decision && (
          <DecisionView
            decision={decision}
            replay={replay}
            stale={stale && !replay}
            submitted={replay ? null : submitted}
            extraAnswers={replay ? {} : extraAnswers}
            onAnswer={onAnswer}
          />
        )}

        {!runner.isPending && !runner.error && !decision && <p className="text-ink-muted">{t('results.empty')}</p>}
      </div>
    </FormSection>
  );
}

function ReplayNotice({ t, locale, onExit }: { t: TFunction; locale: string; onExit: () => void }) {
  const patient = RECORDING.request.patient;
  const vaccines = (RECORDING.request.vaccines ?? []).map((id) => t(`vaccines.${id}`, { defaultValue: id }));
  return (
    <div className="space-y-2">
      <DemoBadge label={t('replay.badge')} />
      <Alert
        tone="warning"
        actions={
          <Button variant="secondary" onClick={onExit}>
            {t('replay.exit')}
          </Button>
        }
      >
        {t('replay.notice', {
          canton: t(`cantons.${patient.canton}`, { defaultValue: patient.canton }),
          birthDate: patient.birth_date ? formatIsoDate(patient.birth_date, locale) : '–',
          vaccines: vaccines.length > 0 ? listFormat(locale, vaccines) : t('results.allVaccines'),
          today: formatIsoDate(RECORDING.request.today ?? RECORDING.decision.today, locale),
        })}
      </Alert>
    </div>
  );
}

function ErrorAlert({
  t,
  error,
  onRetry,
  onReplay,
  canRetry,
}: {
  t: TFunction;
  error: Error;
  onRetry: () => void;
  onReplay: () => void;
  canRetry: boolean;
}) {
  const unavailable = isUnavailable(error);
  const actions = (
    <>
      {canRetry && (
        <Button variant="secondary" icon={<RotateCcw aria-hidden="true" className="size-5" />} onClick={onRetry}>
          {t('common.retry')}
        </Button>
      )}
      {unavailable && (
        <Button variant="secondary" onClick={onReplay}>
          {t('replay.show')}
        </Button>
      )}
    </>
  );
  if (unavailable) {
    return (
      <Alert tone="error" title={t('results.notConnectedTitle')} actions={actions}>
        <p>{t('results.notConnectedBody')}</p>
        {error instanceof ApiError && <p className="mt-1 text-[15px] text-ink-muted">{error.message}</p>}
      </Alert>
    );
  }
  // Engine messages (for example a 422 invalid_input) are shown as sent; the field is also marked in the form.
  return (
    <Alert tone="error" title={t('results.errorTitle')} actions={actions}>
      {error.message}
    </Alert>
  );
}

interface DecisionViewProps {
  decision: Decision;
  replay: boolean;
  stale: boolean;
  submitted: AssessmentFormValues | null;
  extraAnswers: Record<string, AnsweredFact>;
  onAnswer: (question: Question, value: unknown, label: string) => void;
}

function DecisionView({ decision, replay, stale, submitted, extraAnswers, onAnswer }: DecisionViewProps) {
  const { t } = useTranslation();
  const question = decision.question ?? null;
  const coadmin = decision.coadministration ?? null;

  return (
    <div className="space-y-4">
      {stale && <Alert tone="info">{t('results.stale')}</Alert>}

      <div>
        {decision.headline && <p className="text-lg font-semibold leading-snug text-ink">{decision.headline}</p>}
        <details className="mt-1 text-[15px] text-ink-muted">
          <summary className="cursor-pointer select-none hover:text-accent">{t('results.provenance')}</summary>
          <p className="mt-1 [overflow-wrap:anywhere]">
            {t('results.rulesVersion', { version: decision.rules_version })}
            <span aria-hidden="true"> · </span>
            {t('results.decisionId', { id: decision.decision_id })}
          </p>
          <p className="mt-1">{t('results.engineTexts')}</p>
        </details>
      </div>

      {question && (
        <QuestionPrompt
          // A new question (or a new decision) starts with an empty answer field.
          key={`${decision.decision_id}-${question.field}`}
          decision={decision}
          question={question}
          replay={replay}
          onAnswer={(value, label) => onAnswer(question, value, label)}
        />
      )}

      {decision.vaccines.length === 0 ? (
        <p className="text-ink-muted">{t('results.noVaccines')}</p>
      ) : (
        <div className="space-y-4">
          {decision.vaccines.map((v) => (
            <VaccineResultCard key={v.vaccine} decision={decision} vaccine={v} />
          ))}
        </div>
      )}

      {coadmin && (
        <Panel>
          <dl>
            <VerdictRow
              id={`${idPart(decision.decision_id)}-coadmin`}
              label={t('results.coadministration')}
              verdict={coadmin}
            />
          </dl>
        </Panel>
      )}

      {submitted && <EnteredFacts values={submitted} extraAnswers={extraAnswers} />}

      <PatientExplainer decision={decision} demo={replay} />

      {decision.disclaimer && <p className="border-t border-line pt-3 text-[15px] text-ink-muted">{decision.disclaimer}</p>}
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
