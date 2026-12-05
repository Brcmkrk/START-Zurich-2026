import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useAssessmentSession } from '../../app/session';
import { useAssessmentControls } from '../assessment/controls';
import { Alert, Button, DemoBadge, FormSection } from '../../components/ui';
import { formatIsoDate } from '../../lib/date';
import type { Question } from '../../types/api';
import { RECORDING } from '../replay/replay';
import { ResultsPanel } from './components/ResultsPanel';
import type { LifecycleView } from './components/LifecycleStatus';
import type { AssessmentResult } from './types';

export const RESULTS_SECTION_ID = 'assessment-results';

/** What the results area needs from useAssessment (structurally its AssessmentLifecycle). */
export interface ResultsLifecycle extends LifecycleView {
  result: AssessmentResult | null;
}

export interface ResultsSectionProps {
  assessment: ResultsLifecycle;
  /** The form changed after the result on screen was produced. */
  stale: boolean;
  onAnswer: (question: Question, value: unknown, label: string) => void;
  onRetry: () => void;
  onCancel: () => void;
  onReassess: () => void;
  onEdit: () => void;
  onNew: () => void;
  onShowReplay: () => void;
  onExitReplay: () => void;
  onChangeDate: () => void;
}

function listFormat(locale: string, items: string[]): string {
  try {
    return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(items);
  } catch {
    return items.join(', ');
  }
}

/** The results column of the assessment page: a thin wrapper that feeds ResultsPanel. */
export function ResultsSection(props: ResultsSectionProps) {
  const { assessment, stale, onExitReplay, ...handlers } = props;
  const { t, i18n } = useTranslation();
  const { replayMode: replay, submitted, extraAnswers } = useAssessmentSession();
  const controls = useAssessmentControls();

  return (
    <FormSection id={RESULTS_SECTION_ID} title={t('results.title')}>
      <ResultsPanel
        {...handlers}
        lifecycle={assessment}
        // In replay, useAssessment derives the result from the recording (demo: true).
        result={assessment.result}
        stale={stale}
        replay={replay}
        replayNotice={<ReplayNotice t={t} locale={i18n.language} onExit={onExitReplay} />}
        submitted={replay ? null : submitted}
        extraAnswers={replay ? {} : extraAnswers}
        canRetry={submitted !== null}
        controls={controls}
      />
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
