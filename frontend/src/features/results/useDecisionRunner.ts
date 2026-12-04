import { useCallback, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useAssessmentSession } from '../../app/session';
import { currentLocale, LOCALE_TO_API, type Locale } from '../../i18n';
import { postDecide, toDecideRequest, type ExtraFacts } from '../../lib/api/decide';
import type { DecideRequest, Decision } from '../../types/api';
import type { AssessmentFormValues } from '../assessment/schema';
import { RECORDING } from '../replay/replay';

export interface DecisionRunner {
  /** Sends the facts to /api/decide (or, in offline replay, shows the recording). */
  run: (values: AssessmentFormValues, extraFacts: ExtraFacts, locale?: Locale) => void;
  /** Same facts again (after an error). */
  retry: () => void;
  /** Switches to the recorded engine output (#23). */
  showReplay: () => void;
  /** Leaves the recording; re-runs the last submitted facts live, if there are any. */
  exitReplay: () => void;
  isPending: boolean;
  error: Error | null;
}

/**
 * Runs an assessment. Only the latest request may set the result: a slower, older answer (for example after a
 * language switch or a quick second click) is dropped. Nothing is cached: the mutation is gone once it settles.
 */
export function useDecisionRunner(): DecisionRunner {
  const { submit, setDecision, clearDecision, setReplayMode, replayMode, submitted, extraFacts } =
    useAssessmentSession();
  const latest = useRef(0);
  const mutation = useMutation<Decision, Error, DecideRequest>({
    mutationKey: ['assessment', 'decide'],
    mutationFn: (request) => postDecide(request),
    gcTime: 0,
  });
  const { mutate, reset } = mutation;

  const runLive = useCallback(
    (values: AssessmentFormValues, facts: ExtraFacts, locale: Locale = currentLocale()) => {
      const id = ++latest.current;
      submit(values);
      mutate(toDecideRequest(values, facts, LOCALE_TO_API[locale]), {
        onSuccess: (decision) => {
          if (id === latest.current) setDecision(decision, 'live');
        },
        onError: () => {
          // Never leave a result for other facts on screen next to an error.
          if (id === latest.current) clearDecision();
        },
      });
    },
    [submit, mutate, setDecision, clearDecision],
  );

  const showReplay = useCallback(() => {
    latest.current += 1; // drops any answer still on its way
    reset();
    setReplayMode(true);
    setDecision(RECORDING.decision, 'replay');
  }, [reset, setReplayMode, setDecision]);

  const run = useCallback(
    (values: AssessmentFormValues, facts: ExtraFacts, locale?: Locale) => {
      if (replayMode) {
        submit(values);
        showReplay();
        return;
      }
      runLive(values, facts, locale);
    },
    [replayMode, submit, showReplay, runLive],
  );

  const retry = useCallback(() => {
    if (submitted) runLive(submitted, extraFacts);
  }, [submitted, extraFacts, runLive]);

  const exitReplay = useCallback(() => {
    latest.current += 1;
    setReplayMode(false);
    clearDecision();
    if (submitted) runLive(submitted, extraFacts);
  }, [setReplayMode, clearDecision, submitted, extraFacts, runLive]);

  return { run, retry, showReplay, exitReplay, isPending: mutation.isPending, error: mutation.error };
}
