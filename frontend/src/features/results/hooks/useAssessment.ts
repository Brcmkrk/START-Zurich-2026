import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAssessmentSession } from '../../../app/session';
import { currentLocale, LOCALE_TO_API, type Locale } from '../../../i18n';
import { toAssessmentResult } from '../../../lib/api/adapters';
import { postAssessment } from '../../../lib/api/assessment';
import { ApiError, MalformedResponseError, ServiceUnavailableError, TimeoutError, isAbortError } from '../../../lib/api/client';
import { toDecideRequest, type ExtraFacts } from '../../../lib/api/decide';
import { fetchMeta } from '../../../lib/api/meta';
import { demoModeFromEnv, inputSummaryFromRequest, postDemoAssessment } from '../../../lib/api/mockAssessment';
import { API_TIMEOUTS } from '../../../lib/config';
import { VACCINE_IDS, type Decision, type VaccineId } from '../../../types/api';
import type { AssessmentFormValues } from '../../assessment/schema';
import { RECORDING } from '../../replay/replay';
import { mergeCatalogue, SOURCE_CATALOGUE } from '../../sources/catalogue';
import type { AssessmentInputSummary, AssessmentResult } from '../types';

export type AssessmentState =
  | 'idle'
  | 'validating'
  | 'submitting'
  | 'follow_up_required'
  | 'completed'
  | 'incomplete'
  | 'failed'
  | 'timed_out'
  | 'cancelled'
  | 'stale';

export type AssessmentErrorKind = 'unavailable' | 'timeout' | 'malformed' | 'invalid_input' | 'server';

export interface AssessmentError {
  kind: AssessmentErrorKind;
  /** The contract field the engine named on 422 (e.g. "patient.canton", "today"). */
  field?: string | null;
}

export interface UseAssessmentOptions {
  /** The form changed after the result on screen was produced (AssessmentPage computes it). */
  stale?: boolean;
}

export interface AssessmentLifecycle {
  state: AssessmentState;
  /** Client clock since the request was sent; 0 when nothing is running. */
  elapsedMs: number;
  /** The request has run longer than API_TIMEOUTS.slowNoticeMs. */
  slow: boolean;
  result: AssessmentResult | null;
  decision: Decision | null;
  /** Sanitized: a kind (and the field on 422), never the server's text. */
  error: AssessmentError | null;
  /** Sends the facts. Ignored while a request is running (no duplicate submissions). */
  submit: (values: AssessmentFormValues, extraFacts: ExtraFacts, locale?: Locale) => void;
  /** Sends the last submitted facts again. Only on request: nothing is ever retried automatically. */
  retry: () => void;
  /** Stops the running request; its answer is discarded. */
  cancel: () => void;
  /** The facts changed after the result on screen was produced. Cleared by the next successful answer. */
  markStale: () => void;
  /** The result comes from recorded engine output (replay toggle or VITE_DEMO_MODE in development). */
  demo: boolean;
  /** The error object itself, for code that still needs `instanceof` (useDecisionRunner). Never rendered. */
  rawError: Error | null;
}

type Phase = 'idle' | 'validating' | 'submitting' | 'failed' | 'timed_out' | 'cancelled' | 'settled';

interface ResultContext {
  requested: readonly VaccineId[];
  input: AssessmentInputSummary;
  evaluatedAt: string;
  demo: boolean;
}

export function classifyError(err: unknown): AssessmentError {
  if (err instanceof TimeoutError) return { kind: 'timeout' };
  if (err instanceof MalformedResponseError) return { kind: 'malformed' };
  if (err instanceof ServiceUnavailableError) return { kind: 'unavailable' };
  if (err instanceof ApiError) {
    if (err.status === 422) return { kind: 'invalid_input', field: err.field };
    if (err.status === 502 || err.status === 503 || err.status === 504) return { kind: 'unavailable' };
    return { kind: 'server' };
  }
  return { kind: 'server' };
}

function inputFromValues(values: AssessmentFormValues): AssessmentInputSummary {
  const age = values.ageYears.trim();
  return {
    assessmentDate: values.assessmentDate,
    canton: values.canton,
    ageYears: age && /^\d+$/.test(age) ? Number(age) : null,
    birthDate: values.birthDate.trim() || null,
  };
}

/**
 * The STEP 3 assessment lifecycle. Only the latest request of the current session may set a result: an answer that
 * arrives after a cancel, a timeout, a clear or a newer request is discarded (request id + session generation).
 * After API_TIMEOUTS.slowNoticeMs the state says so; after API_TIMEOUTS.timeoutMs the request is aborted and the state
 * is timed_out. Nothing is cached or stored: the decision lives in the in-memory session only.
 */
export function useAssessment(options: UseAssessmentOptions = {}): AssessmentLifecycle {
  const session = useAssessmentSession();
  const { submit: sessionSubmit, setDecision, clearDecision, isCurrentSession, sessionId, decision, decisionSource } = session;

  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<AssessmentError | null>(null);
  const [rawError, setRawError] = useState<Error | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [slow, setSlow] = useState(false);
  const [staleMark, setStaleMark] = useState(false);
  const [context, setContext] = useState<ResultContext | null>(null);

  const latest = useRef(0);
  const inFlight = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const timers = useRef<{ tick?: ReturnType<typeof setInterval>; slow?: ReturnType<typeof setTimeout>; timeout?: ReturnType<typeof setTimeout> }>({});
  const ownDecision = useRef<Decision | null>(null);

  const meta = useQuery({ queryKey: ['meta'], queryFn: ({ signal }) => fetchMeta(signal), retry: false, staleTime: Infinity });
  const catalogue = useMemo(() => (meta.data ? mergeCatalogue(meta.data) : SOURCE_CATALOGUE), [meta.data]);

  const stopTimers = useCallback(() => {
    const t = timers.current;
    if (t.tick) clearInterval(t.tick);
    if (t.slow) clearTimeout(t.slow);
    if (t.timeout) clearTimeout(t.timeout);
    timers.current = {};
  }, []);

  const finish = useCallback(() => {
    stopTimers();
    inFlight.current = false;
    controller.current = null;
  }, [stopTimers]);

  // Clear remounts the assessment page: the request still on its way is cancelled and its timers stopped.
  useEffect(
    () => () => {
      latest.current += 1;
      controller.current?.abort();
      stopTimers();
      inFlight.current = false;
    },
    [stopTimers],
  );

  // A decision set from outside (the replay toggle) ends a failed, timed-out or cancelled state.
  useEffect(() => {
    if (decision && decision !== ownDecision.current && !inFlight.current) {
      setPhase('settled');
      setError(null);
      setRawError(null);
    }
  }, [decision]);

  const submit = useCallback(
    (values: AssessmentFormValues, extraFacts: ExtraFacts, locale: Locale = currentLocale()) => {
      if (inFlight.current) return; // no duplicate submissions
      setPhase('validating');
      setError(null);
      setRawError(null);

      let request;
      try {
        request = toDecideRequest(values, extraFacts, LOCALE_TO_API[locale]).request;
      } catch {
        setPhase('failed');
        setError({ kind: 'invalid_input' });
        return;
      }

      sessionSubmit(values);
      const id = ++latest.current;
      const ac = new AbortController();
      controller.current = ac;
      inFlight.current = true;
      const generation = sessionId;
      const started = Date.now();
      const current = () => id === latest.current && isCurrentSession(generation) && !ac.signal.aborted;

      setElapsedMs(0);
      setSlow(false);
      setPhase('submitting');
      timers.current.tick = setInterval(() => setElapsedMs(Date.now() - started), 1000);
      timers.current.slow = setTimeout(() => {
        if (current()) setSlow(true);
      }, API_TIMEOUTS.slowNoticeMs);
      timers.current.timeout = setTimeout(() => {
        if (!current()) return;
        latest.current += 1; // a late answer is discarded
        ac.abort();
        finish();
        clearDecision();
        setElapsedMs(Date.now() - started);
        setRawError(new TimeoutError(API_TIMEOUTS.timeoutMs));
        setError({ kind: 'timeout' });
        setPhase('timed_out');
      }, API_TIMEOUTS.timeoutMs);

      const demo = demoModeFromEnv();
      const answer: Promise<{ decision: Decision; context: Omit<ResultContext, 'evaluatedAt'> }> = demo
        ? postDemoAssessment(request, { trigger: 'env', signal: ac.signal }).then((s) => ({
            decision: s.decision,
            context: {
              requested: s.request.vaccines ?? [...VACCINE_IDS],
              input: inputSummaryFromRequest(s.request, s.decision),
              demo: true,
            },
          }))
        : postAssessment(request, ac.signal).then((d) => ({
            decision: d,
            context: { requested: request.vaccines ?? [...VACCINE_IDS], input: inputFromValues(values), demo: false },
          }));

      answer.then(
        ({ decision: next, context: ctx }) => {
          if (!current()) return;
          finish();
          ownDecision.current = next;
          setContext({ ...ctx, evaluatedAt: new Date().toISOString() });
          setDecision(next, 'live');
          setStaleMark(false);
          setPhase('settled');
        },
        (err: unknown) => {
          if (!current()) return; // cancelled, timed out, cleared or superseded: already handled
          finish();
          if (isAbortError(err)) return;
          clearDecision(); // never leave a result for other facts next to an error
          setRawError(err instanceof Error ? err : new Error('apiError.server'));
          const classified = classifyError(err);
          setError(classified);
          setPhase(classified.kind === 'timeout' ? 'timed_out' : 'failed');
        },
      );
    },
    [sessionSubmit, sessionId, isCurrentSession, setDecision, clearDecision, finish],
  );

  const cancel = useCallback(() => {
    if (!inFlight.current) return;
    latest.current += 1;
    controller.current?.abort();
    finish();
    clearDecision();
    setError(null);
    setRawError(null);
    setPhase('cancelled');
  }, [finish, clearDecision]);

  const retry = useCallback(() => {
    if (session.submitted) submit(session.submitted, session.extraFacts);
  }, [session.submitted, session.extraFacts, submit]);

  const markStale = useCallback(() => setStaleMark(true), []);

  const result = useMemo<AssessmentResult | null>(() => {
    if (!decision) return null;
    if (decisionSource === 'replay') {
      return toAssessmentResult(decision, {
        requested: RECORDING.request.vaccines ?? [...VACCINE_IDS],
        catalogue,
        input: inputSummaryFromRequest(RECORDING.request, decision),
        demo: true,
      });
    }
    const ctx: ResultContext = context ?? {
      requested: session.submitted?.vaccines.length ? session.submitted.vaccines : [...VACCINE_IDS],
      input: session.submitted ? inputFromValues(session.submitted) : { assessmentDate: decision.today, canton: '', ageYears: null, birthDate: null },
      evaluatedAt: new Date().toISOString(),
      demo: false,
    };
    return toAssessmentResult(decision, { ...ctx, catalogue });
  }, [decision, decisionSource, context, catalogue, session.submitted]);

  let state: AssessmentState;
  if (phase === 'validating' || phase === 'submitting' || phase === 'failed' || phase === 'timed_out' || phase === 'cancelled') {
    state = phase;
  } else if (result) {
    state = options.stale || staleMark ? 'stale' : result.completeness;
  } else {
    state = 'idle';
  }

  return {
    state,
    elapsedMs: phase === 'submitting' || phase === 'timed_out' ? elapsedMs : 0,
    slow: phase === 'submitting' && slow,
    result,
    decision,
    error,
    submit,
    retry,
    cancel,
    markStale,
    demo: result?.demo ?? false,
    rawError,
  };
}
