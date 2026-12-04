import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormProvider, useForm, useWatch, type FieldErrors } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { CirclePlay, Eraser } from 'lucide-react';
import { useAssessmentSession } from '../../app/session';
import { viewHeadingId } from '../../app/views';
import { Alert, Button, Dialog } from '../../components/ui';
import { ApiError } from '../../lib/api/client';
import type { ExtraFacts } from '../../lib/api/decide';
import { REFERENCE_DATE } from '../../lib/config';
import { formatIsoDate } from '../../lib/date';
import type { Question } from '../../types/api';
import { RESULTS_SECTION_ID, ResultsSection } from '../results/ResultsSection';
import { useDecisionRunner } from '../results/useDecisionRunner';
import { collectErrors } from './errors';
import { errorFieldToFormPath, focusField, isFormBackedField, questionFormPath, toFormValue } from './factMapping';
import { HistorySection } from './HistorySection';
import { PatientSection } from './PatientSection';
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

/**
 * The assessment workflow: 1 person, 2 vaccination history, 3 result. Form on the left, result on the right
 * (sticky) on wide screens; stacked on small ones. Everything stays in memory; "Clear" empties it.
 */
export function AssessmentPage() {
  const { t, i18n } = useTranslation();
  const session = useAssessmentSession();
  const runner = useDecisionRunner();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [clearOpen, setClearOpen] = useState(false);

  const form = useForm<AssessmentFormValues>({
    resolver: zodResolver(assessmentSchema),
    defaultValues: emptyAssessment(),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    shouldFocusError: false, // focus is moved below, in screen order, including choice groups
  });
  const { control, handleSubmit, setError, setValue, formState } = form;
  const watched = useWatch({ control });
  const historyLength = watched.history?.length ?? 0;

  // After "Clear", the page remounts empty: announce it and put focus on the page heading.
  useEffect(() => {
    if (session.justCleared) headingRef.current?.focus();
    // Mount only.
  }, []);

  const onInvalid = useCallback(
    (errors: FieldErrors<AssessmentFormValues>) => {
      const first = collectErrors(t, errors, form.getValues('history').length)[0];
      if (first) requestAnimationFrame(() => focusField(first.path));
    },
    [t, form],
  );

  const submitWith = useCallback(
    (facts: ExtraFacts) => handleSubmit((values) => runner.run(values, facts), onInvalid)(),
    [handleSubmit, runner, onInvalid],
  );

  // Language switch: the same submitted facts are assessed again in the new language; the form is untouched.
  const lang = i18n.language;
  const lastLang = useRef(lang);
  const latest = useRef({ session, run: runner.run });
  latest.current = { session, run: runner.run };
  useEffect(() => {
    if (lastLang.current === lang) return;
    lastLang.current = lang;
    const { session: s, run } = latest.current;
    if (s.replayMode || !s.submitted) return;
    run(s.submitted, s.extraFacts);
  }, [lang]);

  // 422 invalid_input: mark the field the engine named (the message is also shown with the results).
  useEffect(() => {
    const err = runner.error;
    if (!(err instanceof ApiError) || err.status !== 422) return;
    const path = errorFieldToFormPath(err.field);
    if (!path) return;
    setError(path, { type: 'server', message: err.message });
    requestAnimationFrame(() => focusField(path));
  }, [runner.error, setError]);

  const onAnswer = useCallback(
    (question: Question, value: unknown, label: string) => {
      const path = questionFormPath(question.field);
      const formValue = !path
        ? null
        : isFormBackedField(question.field)
          ? toFormValue(question.field, value)
          : typeof value === 'string'
            ? value
            : null;
      const historyMissing = path?.startsWith('history.') && Number(path.split('.')[1]) >= historyLength;
      if (path && formValue !== null && !historyMissing) {
        setValue(path, formValue as never, { shouldDirty: true, shouldTouch: true, shouldValidate: true });
        void submitWith(session.extraFacts);
        return;
      }
      // A dose that is no longer in the form: nothing to set (Patient rejects unknown keys with 422).
      if (question.field.startsWith('history[')) return;
      const next = session.setExtraFact(question.field, value, { question: question.text, answer: label });
      void submitWith(next);
    },
    [historyLength, setValue, submitWith, session],
  );

  const stale = useMemo(
    () => session.submitted !== null && !sameValues(watched, session.submitted),
    [watched, session.submitted],
  );

  const errorItems = formState.isSubmitted ? collectErrors(t, formState.errors, historyLength) : [];

  function confirmClear() {
    setClearOpen(false);
    session.clear(); // remounts this page with an empty form
  }

  return (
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
          <p className="mt-1 text-ink">
            <span className="font-semibold">
              {t('assessment.referenceDate', { date: formatIsoDate(REFERENCE_DATE, i18n.language, 'long') })}
            </span>{' '}
            <span className="text-ink-muted">({t('assessment.referenceDateHint')})</span>
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <div className="flex max-w-xs flex-col gap-1">
            <Button
              variant={session.replayMode ? 'primary' : 'secondary'}
              aria-pressed={session.replayMode}
              aria-describedby="assessment-replay-hint"
              icon={<CirclePlay aria-hidden="true" className="size-5" />}
              onClick={session.replayMode ? runner.exitReplay : runner.showReplay}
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

      {errorItems.length > 0 && (
        <Alert tone="error" live="polite" title={t('assessment.errorSummary', { count: errorItems.length })}>
          <ul className="space-y-1">
            {errorItems.map((item) => (
              <li key={item.path}>
                {/* The label only: the message itself stands next to the field (focus lands there). */}
                <button
                  type="button"
                  onClick={() => focusField(item.path)}
                  className="min-h-11 text-left font-semibold text-error underline underline-offset-2 hover:text-ink"
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
        <FormProvider {...form}>
          <form
            noValidate
            aria-labelledby={viewHeadingId('assessment')}
            onSubmit={(e) => {
              e.preventDefault();
              void submitWith(session.extraFacts);
            }}
            className="min-w-0 space-y-6"
          >
            <PatientSection />
            <HistorySection />
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="primary" loading={runner.isPending}>
                {runner.isPending ? t('assessment.submitting') : t('assessment.submit')}
              </Button>
            </div>
          </form>
        </FormProvider>

        {/* Scrolls on its own on wide screens, so it must be reachable by keyboard (tabIndex 0). */}
        <div
          tabIndex={0}
          role="group"
          aria-labelledby={`${RESULTS_SECTION_ID}-heading`}
          className="min-w-0 rounded-md lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto"
        >
          <ResultsSection runner={runner} stale={stale} onAnswer={onAnswer} />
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
  );
}
