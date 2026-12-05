import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormProvider, useForm, useWatch, type FieldErrors } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { CirclePlay, Eraser } from 'lucide-react';
import { useAssessmentSession } from '../../app/session';
import { viewHeadingId } from '../../app/views';
import { Alert, Button, DemoBadge, Dialog } from '../../components/ui';
import type { ExtraFacts } from '../../lib/api/decide';
import { DEMO_ASSESSMENT_DATE } from '../../lib/config';
import { formatIsoDate, isIsoDate } from '../../lib/date';
import type { Question } from '../../types/api';
import { BookletImagesProvider } from '../booklet/imageStore';
import { applyIncomingCallToForm } from '../calls/callBridge';
import { IncomingCallsPanel } from '../calls/IncomingCallsPanel';
import { useOnCallOpened, useOpenCallGuard, useOptionalVoiceDesk } from '../voice-agent/VoiceDeskProvider';
import { DemoLoader } from '../evidence-lens/DemoLoader';
import { EvidenceLensProvider } from '../evidence-lens/EvidenceStore';
import { HistoryEntrySection } from '../history/HistoryEntrySection';
import { RecordsTable } from '../records/RecordsTable';
import type { IncomingCallEntry } from '../../lib/api/voiceDesk';
import { useAssessment } from '../results/hooks/useAssessment';
import { RESULTS_SECTION_ID, ResultsSection } from '../results/ResultsSection';
import { RECORDING } from '../replay/replay';
import { SafetySection } from '../safety/SafetySection';
import { AssessmentStep, type StepStatus } from './AssessmentStep';
import { AssessmentControlsContext, applyPatch, type AssessmentControls } from './controls';
import { collectErrors } from './errors';
import {
  engineQuestionToDynamic,
  errorFieldToFormPath,
  focusField,
  isFormBackedField,
  sentRecordIndex,
  toFormPatch,
} from './factMapping';
import { ESSENTIAL_SAFETY_QUESTIONS, type DynamicQuestion } from './model';
import { PatientSection } from './PatientSection';
import { missingRequired, ReviewSection } from './ReviewSection';
import { assessmentSchema, emptyAssessment, type AssessmentFormValues } from './schema';

/** Key-order independent comparison of form values (undefined = absent), to tell if the result is stale. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .map((k) => [k, canonical((value as Record<string, unknown>)[k])]);
  }
  return value;
}

function sameValues(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

const STEPS = [1, 2, 3, 4, 5] as const;
type Step = (typeof STEPS)[number];
const stepId = (step: number) => `assessment-step-${step}`;

/** The discreet completion state of each section, from the current values only. */
function stepStatuses(v: AssessmentFormValues): Record<Step, StepStatus> {
  const records = v.records ?? [];
  const history: StepStatus =
    v.historyMode && v.historyStatus ? 'complete' : v.historyMode || v.historyStatus ? 'attention' : 'not_started';
  const open = records.some(
    (r) =>
      r.verification_status === 'needs_review' ||
      r.verification_status === 'unreadable' ||
      r.verification_status === 'information_missing' ||
      (r.meta?.possible_duplicate_of != null && r.verification_status !== 'excluded'),
  );
  const review: StepStatus = records.length === 0 ? 'optional' : open ? 'attention' : 'complete';
  const patientMissing = missingRequired(v).filter((m) => m.step === 3);
  const patientTouched = Boolean(v.canton || v.birthDate || v.ageYears);
  const patient: StepStatus = patientMissing.length === 0 ? 'complete' : patientTouched ? 'attention' : 'not_started';
  const safetyMissing = missingRequired(v).filter((m) => m.step === 4);
  const safetyTouched = ESSENTIAL_SAFETY_QUESTIONS.some((id) => v.safety[id]);
  const safety: StepStatus = safetyMissing.length === 0 ? 'complete' : safetyTouched ? 'attention' : 'not_started';
  const final: StepStatus = missingRequired(v).length === 0 ? 'complete' : 'attention';
  return { 1: history, 2: review, 3: patient, 4: safety, 5: final };
}

/**
 * The assessment workflow (STEP 2): one page, five numbered sections that can be collapsed and revisited:
 * 1 vaccination history, 2 review extracted information, 3 patient, 4 health and safety, 5 review and assess.
 * Results (STEP 3: useAssessment lifecycle, ResultsSection) stand next to the form on wide screens and below it on
 * small ones. Everything stays in memory; "Clear assessment" remounts this page empty (images, object URLs and
 * requests are released with it).
 */
export function AssessmentPage() {
  const { t, i18n } = useTranslation();
  const session = useAssessmentSession();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [openSteps, setOpenSteps] = useState<Record<Step, boolean>>({ 1: true, 2: true, 3: true, 4: true, 5: true });

  const form = useForm<AssessmentFormValues>({
    resolver: zodResolver(assessmentSchema),
    defaultValues: emptyAssessment(),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    shouldFocusError: false, // focus is moved below, in screen order, after opening the section
  });
  const { control, handleSubmit, setError, setValue, formState } = form;
  const watched = useWatch({ control }) as AssessmentFormValues;
  const stale = useMemo(
    () => session.submitted !== null && !sameValues(watched, session.submitted),
    [watched, session.submitted],
  );
  const assessment = useAssessment({ stale });
  const recordsLength = watched.records?.length ?? 0;
  const statuses = stepStatuses(watched);

  // After "Clear", the page remounts empty: announce it and put focus on the page heading.
  useEffect(() => {
    if (session.justCleared) headingRef.current?.focus();
    // Mount only.
  }, []);

  const toggle = useCallback((step: Step) => setOpenSteps((s) => ({ ...s, [step]: !s[step] })), []);

  /** Opens the section of a field, then moves focus to it. */
  const goTo = useCallback((path: string, step: number) => {
    setOpenSteps((s) => ({ ...s, [step as Step]: true }));
    requestAnimationFrame(() => {
      if (path === 'records') {
        document.querySelector<HTMLButtonElement>(`#${stepId(2)}-heading button`)?.focus();
        return;
      }
      focusField(path);
    });
  }, []);

  const onInvalid = useCallback(
    (errors: FieldErrors<AssessmentFormValues>) => {
      const items = collectErrors(t, errors, form.getValues('records').length);
      setOpenSteps((s) => {
        const next = { ...s };
        for (const item of items) next[item.step as Step] = true;
        return next;
      });
      const first = items[0];
      if (first) requestAnimationFrame(() => focusField(first.path));
    },
    [t, form],
  );

  /** Offline replay (#23): the recorded engine answer replaces the live one; a request on its way is cancelled. */
  const showReplay = useCallback(() => {
    assessment.cancel(); // no-op unless a request is on its way
    session.setReplayMode(true);
    session.setDecision(RECORDING.decision, 'replay');
  }, [assessment, session]);

  /** Leaves the recording; the last submitted facts are assessed live again, if there are any. */
  const exitReplay = useCallback(() => {
    session.setReplayMode(false);
    session.clearDecision();
    if (session.submitted) assessment.submit(session.submitted, session.extraFacts);
  }, [assessment, session]);

  const submitWith = useCallback(
    (facts: ExtraFacts) =>
      handleSubmit((values) => {
        if (session.replayMode) {
          session.submit(values); // live: useAssessment records the facts when the request really goes out
          showReplay();
        } else {
          assessment.submit(values, facts);
        }
      }, onInvalid)(),
    [handleSubmit, session, showReplay, assessment, onInvalid],
  );

  // Language switch: the same submitted facts are assessed again in the new language; the form is untouched.
  const lang = i18n.language;
  const lastLang = useRef(lang);
  const latest = useRef({ session, submit: assessment.submit, cancel: assessment.cancel });
  latest.current = { session, submit: assessment.submit, cancel: assessment.cancel };
  useEffect(() => {
    if (lastLang.current === lang) return;
    lastLang.current = lang;
    const { session: s, submit, cancel } = latest.current;
    if (s.replayMode || !s.submitted) return;
    cancel(); // a request still in the old language is dropped (useAssessment ignores a second submit)
    submit(s.submitted, s.extraFacts);
  }, [lang]);

  // 422 invalid_input: mark the field the engine named. The text is ours (i18n key, translated when shown), never
  // the server's message. An unsupported assessment date marks section 3's date and shows no result.
  const { error: assessmentError } = assessment;
  useEffect(() => {
    if (assessmentError?.kind !== 'invalid_input') return;
    const path = errorFieldToFormPath(assessmentError.field ?? null, form.getValues());
    if (!path) return;
    const message = path === 'assessmentDate' ? 'results.lifecycle.unsupportedDateField' : 'results.lifecycle.invalidField';
    setError(path, { type: 'invalid_input', message });
    const step = path.startsWith('records.') ? 2 : path.startsWith('safety.') ? 4 : path === 'historyStatus' ? 1 : 3;
    goTo(path, step);
  }, [assessmentError, setError, form, goTo]);

  /** An answer to the engine's follow-up question: into the form when it has the field, else an extra fact. */
  const onAnswer = useCallback(
    (question: Question, value: unknown, label: string) => {
      const values = form.getValues();
      const options = { shouldDirty: true, shouldTouch: true, shouldValidate: true };
      if (isFormBackedField(question.field)) {
        const patch = toFormPatch(question.field, value, values);
        if (patch) {
          for (const [path, v] of patch) setValue(path, v as never, options);
          void submitWith(session.extraFacts);
          return;
        }
      }
      const dateOf = /^history\[(\d+)\]\.date$/.exec(question.field);
      if (dateOf) {
        const index = sentRecordIndex(values, Number(dateOf[1]));
        if (index !== null && typeof value === 'string' && isIsoDate(value)) {
          setValue(`records.${index}.administration_date`, value, options);
          setValue(`records.${index}.date_precision`, 'exact', options);
          void submitWith(session.extraFacts);
        }
        return;
      }
      // A dose that is no longer sent: nothing to set (Patient rejects unknown keys with 422).
      if (question.field.startsWith('history[')) return;
      const next = session.setExtraFact(question.field, value, { question: question.text, answer: label });
      void submitWith(next);
    },
    [form, setValue, submitWith, session],
  );

  /** The engine's follow-up question, when it is one of the safety questions, is also asked in section 4. */
  const liveQuestion = session.replayMode ? null : (assessment.result?.follow_up ?? null);
  const requested = useMemo<DynamicQuestion[]>(() => {
    const q = engineQuestionToDynamic(liveQuestion);
    return q ? [q] : [];
  }, [liveQuestion]);

  const { state: assessmentState } = assessment;

  /** "Beurteilung bearbeiten": back to the form, at section 1 (history); section 3 (patient) is opened as well. */
  const editAssessment = useCallback(() => {
    setOpenSteps((s) => ({ ...s, 1: true, 3: true }));
    requestAnimationFrame(() => {
      const target = document.querySelector<HTMLButtonElement>(`#${stepId(1)}-heading button`);
      target?.scrollIntoView({ block: 'start' });
      target?.focus();
    });
  }, []);

  // The form as it was when it was empty or when a call was last opened into it: different = input an open would lose.
  const formSnapshot = useRef<string | null>(null);
  if (formSnapshot.current === null) formSnapshot.current = JSON.stringify(form.getValues());
  useOpenCallGuard(() => JSON.stringify(form.getValues()) !== formSnapshot.current);

  const handleOpenCall = useCallback(
    (entry: IncomingCallEntry) => {
      session.setReplayMode(false);
      applyIncomingCallToForm(entry, setValue);
      formSnapshot.current = JSON.stringify(form.getValues());
      setOpenSteps((s) => ({ ...s, 3: true, 4: true }));
      void submitWith({});
    },
    [session, setValue, submitWith, form],
  );

  // "Open" on any callback queue (counter, Voice agent, this page): the call becomes this form's case as well.
  const desk = useOptionalVoiceDesk();
  useOnCallOpened(handleOpenCall);

  const controls = useMemo<AssessmentControls>(
    () => ({
      getValues: () => form.getValues(),
      patch: (p) => applyPatch(p, setValue, formState.isSubmitted),
      resubmit: () => void submitWith(session.extraFacts),
    }),
    [form, setValue, formState.isSubmitted, submitWith, session.extraFacts],
  );

  const errorItems = formState.isSubmitted ? collectErrors(t, formState.errors, recordsLength) : [];

  function confirmClear() {
    setClearOpen(false);
    session.clear(); // remounts this page with an empty form
  }

  const stepProps = (step: Step) => ({
    id: stepId(step),
    step,
    status: statuses[step],
    open: openSteps[step],
    onToggle: () => toggle(step),
  });

  const assessmentDate = watched.assessmentDate ?? '';

  return (
    <BookletImagesProvider>
      <EvidenceLensProvider>
        <AssessmentControlsContext.Provider value={controls}>
          <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <h1
                  id={viewHeadingId('assessment')}
                  ref={headingRef}
                  tabIndex={-1}
                  className="text-3xl font-bold leading-tight text-ink focus:outline-none"
                >
                  {t('assessment.title')}
                </h1>
                <p className="mt-2 text-ink-muted">{t('assessment.intro')}</p>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-ink">
                  <span className="font-semibold">
                    {t('assessment.assessmentDateLine', {
                      date: isIsoDate(assessmentDate) ? formatIsoDate(assessmentDate, i18n.language, 'long') : '–',
                    })}
                  </span>
                  {assessmentDate === DEMO_ASSESSMENT_DATE && <DemoBadge label={t('patient.assessmentDate.demoBadge')} />}
                  <button
                    type="button"
                    onClick={() => goTo('assessmentDate', 3)}
                    className="min-h-11 text-[15px] text-primary underline underline-offset-2 hover:text-primary-hover"
                  >
                    {t('assessment.changeDate')}
                  </button>
                </p>
              </div>
              <div className="flex flex-wrap items-start gap-2">
                <div className="flex max-w-xs flex-col gap-1">
                  <Button
                    variant={session.replayMode ? 'primary' : 'secondary'}
                    aria-pressed={session.replayMode}
                    aria-describedby="assessment-replay-hint"
                    icon={<CirclePlay aria-hidden="true" className="size-5" />}
                    onClick={session.replayMode ? exitReplay : showReplay}
                  >
                    {t('replay.toggle')}
                  </Button>
                  <p id="assessment-replay-hint" className="text-[15px] leading-snug text-ink-muted">
                    {t('replay.toggleHint')}
                  </p>
                </div>
                <Button variant="danger" icon={<Eraser aria-hidden="true" className="size-5" />} onClick={() => setClearOpen(true)}>
                  {t('assessment.clear')}
                </Button>
              </div>
            </div>

            {session.justCleared && <Alert tone="success">{t('assessment.cleared')}</Alert>}

            <IncomingCallsPanel onOpenCall={desk ? (entry) => desk.openCall(entry, { stay: true }) : handleOpenCall} />

            {errorItems.length > 0 && (
              <Alert tone="error" live="polite" title={t('assessment.errorSummary', { count: errorItems.length })}>
                <ul className="space-y-1">
                  {errorItems.map((item) => (
                    <li key={item.path}>
                      {/* The label only: the message itself stands next to the field (focus lands there). */}
                      <button
                        type="button"
                        onClick={() => goTo(item.path, item.step)}
                        className="min-h-11 text-left font-semibold text-error underline underline-offset-2 hover:text-ink"
                      >
                        {item.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </Alert>
            )}

            <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:items-start">
              <FormProvider {...form}>
                <form
                  noValidate
                  aria-labelledby={viewHeadingId('assessment')}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitWith(session.extraFacts);
                  }}
                  className="min-w-0 space-y-4"
                >
                  <AssessmentStep {...stepProps(1)} title={t('steps.history.title')} description={t('steps.history.description')}>
                    <HistoryEntrySection />
                  </AssessmentStep>
                  <AssessmentStep {...stepProps(2)} title={t('steps.review.title')} description={t('steps.review.description')}>
                    {recordsLength === 0 ? (
                      <div className="space-y-3">
                        <p className="text-ink-muted">{t('steps.review.nothing')}</p>
                        <DemoLoader />
                      </div>
                    ) : (
                      <RecordsTable variant="review" />
                    )}
                  </AssessmentStep>
                  <AssessmentStep {...stepProps(3)} title={t('steps.patient.title')} description={t('steps.patient.description')}>
                    <PatientSection />
                  </AssessmentStep>
                  <AssessmentStep {...stepProps(4)} title={t('steps.safety.title')} description={t('steps.safety.description')}>
                    <SafetySection requested={requested} />
                  </AssessmentStep>
                  <AssessmentStep {...stepProps(5)} title={t('steps.final.title')} description={t('steps.final.description')}>
                    <ReviewSection
                      pending={assessmentState === 'submitting' || assessmentState === 'validating'}
                      serviceUnavailable={assessmentState === 'failed' && assessmentError?.kind === 'unavailable'}
                      onGoTo={goTo}
                    />
                  </AssessmentStep>
                </form>
              </FormProvider>

              {/* Scrolls on its own on wide screens, so it must be reachable by keyboard (tabIndex 0). */}
              <div
                tabIndex={0}
                role="group"
                aria-labelledby={`${RESULTS_SECTION_ID}-heading`}
                className="min-w-0 rounded-md xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto"
              >
                <ResultsSection
                  assessment={assessment}
                  stale={stale}
                  onAnswer={onAnswer}
                  onRetry={assessment.retry}
                  onCancel={assessment.cancel}
                  onReassess={() => void submitWith(session.extraFacts)}
                  onEdit={editAssessment}
                  onNew={() => setClearOpen(true)}
                  onShowReplay={showReplay}
                  onExitReplay={exitReplay}
                  onChangeDate={() => goTo('assessmentDate', 3)}
                />
              </div>
            </div>

            <Dialog
              open={clearOpen}
              onClose={() => setClearOpen(false)}
              title={t('assessment.clearDialog.title')}
              description={t('assessment.clearDialog.body')}
              footer={
                <>
                  <Button variant="secondary" onClick={() => setClearOpen(false)}>
                    {t('assessment.clearDialog.cancel')}
                  </Button>
                  <Button variant="danger" onClick={confirmClear}>
                    {t('assessment.clearDialog.confirm')}
                  </Button>
                </>
              }
            />
          </div>
        </AssessmentControlsContext.Provider>
      </EvidenceLensProvider>
    </BookletImagesProvider>
  );
}
