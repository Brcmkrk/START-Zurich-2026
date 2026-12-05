import { useCallback } from 'react';
import { useAssessmentSession } from '../../app/session';
import type { Locale } from '../../i18n';
import type { ExtraFacts } from '../../lib/api/decide';
import type { AssessmentFormValues } from '../assessment/schema';
import { RECORDING } from '../replay/replay';
import { useAssessment } from './hooks/useAssessment';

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
 * STEP 2 interface, kept for existing callers. STEP 3 code uses useAssessment (hooks/useAssessment.ts), which this
 * wraps: same guards (latest request of the current session only, abort on clear), plus the timeout lifecycle.
 * One difference: a run while a request is on its way is ignored instead of replacing it (no duplicate submissions).
 */
export function useDecisionRunner(): DecisionRunner {
  const assessment = useAssessment();
  const { submit: sessionSubmit, setDecision, clearDecision, setReplayMode, replayMode, submitted, extraFacts } =
    useAssessmentSession();
  const { submit, cancel, retry, state, rawError } = assessment;

  const showReplay = useCallback(() => {
    cancel(); // drops any answer still on its way
    setReplayMode(true);
    setDecision(RECORDING.decision, 'replay');
  }, [cancel, setReplayMode, setDecision]);

  const run = useCallback(
    (values: AssessmentFormValues, facts: ExtraFacts, locale?: Locale) => {
      if (replayMode) {
        sessionSubmit(values);
        showReplay();
        return;
      }
      submit(values, facts, locale);
    },
    [replayMode, sessionSubmit, showReplay, submit],
  );

  const exitReplay = useCallback(() => {
    setReplayMode(false);
    clearDecision();
    if (submitted) submit(submitted, extraFacts);
  }, [setReplayMode, clearDecision, submitted, extraFacts, submit]);

  return {
    run,
    retry,
    showReplay,
    exitReplay,
    isPending: state === 'submitting' || state === 'validating',
    error: rawError,
  };
}
