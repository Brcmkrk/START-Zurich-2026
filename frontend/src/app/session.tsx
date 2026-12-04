import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AssessmentFormValues } from '../features/assessment/schema';

/**
 * The temporary assessment session. Everything lives in React memory and is gone when the tab closes.
 * Nothing here is written to localStorage, sessionStorage, IndexedDB, the URL or a persistent cache.
 *
 * `sessionId` changes on every clear: the assessment page is keyed by it, so the form remounts empty.
 */
export interface AssessmentSession {
  sessionId: number;
  /** The last submitted, validated form values (in memory). */
  submitted: AssessmentFormValues | null;
  /** Whether the labelled demonstration result is shown. */
  demoVisible: boolean;
  /** True right after a clear, to announce it; false again after the next submit. */
  justCleared: boolean;
  submit: (values: AssessmentFormValues) => void;
  setDemoVisible: (visible: boolean) => void;
  clear: () => void;
}

const SessionContext = createContext<AssessmentSession | null>(null);

export function AssessmentSessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [sessionId, setSessionId] = useState(0);
  const [submitted, setSubmitted] = useState<AssessmentFormValues | null>(null);
  const [demoVisible, setDemoVisible] = useState(false);
  const [justCleared, setJustCleared] = useState(false);

  const submit = useCallback((values: AssessmentFormValues) => {
    setSubmitted(values);
    setJustCleared(false);
  }, []);

  const clear = useCallback(() => {
    setSubmitted(null);
    setDemoVisible(false);
    setJustCleared(true);
    setSessionId((id) => id + 1);
    queryClient.getMutationCache().clear();
    queryClient.removeQueries({ queryKey: ['assessment'] });
  }, [queryClient]);

  const value = useMemo<AssessmentSession>(
    () => ({ sessionId, submitted, demoVisible, justCleared, submit, setDemoVisible, clear }),
    [sessionId, submitted, demoVisible, justCleared, submit, clear],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useAssessmentSession(): AssessmentSession {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useAssessmentSession must be used inside AssessmentSessionProvider');
  return ctx;
}
