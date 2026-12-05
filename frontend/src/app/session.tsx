import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AssessmentFormValues } from '../features/assessment/schema';
import type { Decision } from '../types/api';
import type { ExtraFacts } from '../lib/api/decide';

/**
 * The temporary assessment session. Everything lives in React memory and is gone when the tab closes.
 * Nothing here is written to localStorage, sessionStorage, IndexedDB, the URL or a persistent cache.
 *
 * `sessionId` changes on every clear: the assessment page is keyed by it, so the form remounts empty (and its
 * booklet images, object URLs and in-flight requests are released). `isCurrentSession` lets an answer that arrives
 * after a clear see that its session is gone, so it can never repopulate the cleared assessment.
 */

/** live = answered by /api/decide for these facts; replay = recorded engine output for a fixed fictional person. */
export type DecisionSource = 'live' | 'replay';

/** How a follow-up answer is shown back: the engine's own question text and option label, unchanged. */
export interface AnsweredFact {
  question: string;
  answer: string;
}

export interface AssessmentSession {
  sessionId: number;
  /** False for a session that has been cleared since (late answers must be dropped). */
  isCurrentSession: (id: number) => boolean;
  /** The last submitted, validated form values (in memory). */
  submitted: AssessmentFormValues | null;
  /** Facts answered through the engine's follow-up question that have no form field (field -> value). */
  extraFacts: ExtraFacts;
  /** The engine's question text and chosen option label for those answers, to show what was answered. */
  extraAnswers: Record<string, AnsweredFact>;
  /** The decision on screen and where it came from. */
  decision: Decision | null;
  decisionSource: DecisionSource | null;
  /** Offline replay switch (#23): when on, no request is sent and the recording is shown. */
  replayMode: boolean;
  /** True right after a clear, to announce it; false again after the next submit. */
  justCleared: boolean;
  submit: (values: AssessmentFormValues) => void;
  setExtraFact: (field: string, value: unknown, answered: AnsweredFact) => ExtraFacts;
  setDecision: (decision: Decision, source: DecisionSource) => void;
  clearDecision: () => void;
  setReplayMode: (on: boolean) => void;
  clear: () => void;
}

const SessionContext = createContext<AssessmentSession | null>(null);

export function AssessmentSessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [sessionId, setSessionId] = useState(0);
  const currentId = useRef(0);
  const isCurrentSession = useCallback((id: number) => id === currentId.current, []);
  const [submitted, setSubmitted] = useState<AssessmentFormValues | null>(null);
  const [extraFacts, setExtraFacts] = useState<ExtraFacts>({});
  const [extraAnswers, setExtraAnswers] = useState<Record<string, AnsweredFact>>({});
  const [decision, setDecisionState] = useState<Decision | null>(null);
  const [decisionSource, setDecisionSource] = useState<DecisionSource | null>(null);
  const [replayMode, setReplayMode] = useState(false);
  const [justCleared, setJustCleared] = useState(false);

  const submit = useCallback((values: AssessmentFormValues) => {
    setSubmitted(values);
    setJustCleared(false);
  }, []);

  const setExtraFact = useCallback(
    (field: string, value: unknown, answered: AnsweredFact): ExtraFacts => {
      const next = { ...extraFacts, [field]: value };
      setExtraFacts(next);
      setExtraAnswers((prev) => ({ ...prev, [field]: answered }));
      return next;
    },
    [extraFacts],
  );

  const setDecision = useCallback((next: Decision, source: DecisionSource) => {
    setDecisionState(next);
    setDecisionSource(source);
  }, []);

  const clearDecision = useCallback(() => {
    setDecisionState(null);
    setDecisionSource(null);
  }, []);

  const clear = useCallback(() => {
    setSubmitted(null);
    setExtraFacts({});
    setExtraAnswers({});
    setDecisionState(null);
    setDecisionSource(null);
    setReplayMode(false);
    setJustCleared(true);
    currentId.current += 1;
    setSessionId(currentId.current);
    queryClient.getMutationCache().clear();
    queryClient.removeQueries({ queryKey: ['assessment'] });
  }, [queryClient]);

  const value = useMemo<AssessmentSession>(
    () => ({
      sessionId,
      isCurrentSession,
      submitted,
      extraFacts,
      extraAnswers,
      decision,
      decisionSource,
      replayMode,
      justCleared,
      submit,
      setExtraFact,
      setDecision,
      clearDecision,
      setReplayMode,
      clear,
    }),
    [
      sessionId,
      isCurrentSession,
      submitted,
      extraFacts,
      extraAnswers,
      decision,
      decisionSource,
      replayMode,
      justCleared,
      submit,
      setExtraFact,
      setDecision,
      clearDecision,
      clear,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useAssessmentSession(): AssessmentSession {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useAssessmentSession must be used inside AssessmentSessionProvider');
  return ctx;
}
