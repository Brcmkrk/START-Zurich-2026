import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays, CirclePlay, RotateCcw, X } from 'lucide-react';
import { Alert, Button, Spinner } from '../../../components/ui';
import { API_TIMEOUTS } from '../../../lib/config';

/** The lifecycle states of useAssessment (STEP 3 brief, fork A). */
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

export interface AssessmentErrorView {
  kind: AssessmentErrorKind;
  field?: string | null;
}

/** The part of useAssessment's return value the results area reads. */
export interface LifecycleView {
  state: AssessmentState;
  elapsedMs: number;
  slow: boolean;
  error: AssessmentErrorView | null;
}

export interface LifecycleStatusProps {
  lifecycle: LifecycleView;
  /** The form changed after the result on screen was produced. */
  stale: boolean;
  /** A result is on screen (the stale banner only makes sense next to one). */
  hasResult: boolean;
  /** There are submitted facts to send again. */
  canRetry: boolean;
  onRetry: () => void;
  onCancel: () => void;
  /** Assess the current form values (after a change). */
  onReassess: () => void;
  onShowReplay: () => void;
  /** Opens section 3 at the assessment date (unsupported date). */
  onChangeDate: () => void;
}

const seconds = (ms: number) => Math.round(ms / 1000);

/** True when the engine refused the assessment date itself (422 invalid_input on `today`). */
export function isUnsupportedDate(error: AssessmentErrorView | null): boolean {
  return error?.kind === 'invalid_input' && (error.field === 'today' || error.field === 'patient.today');
}

/**
 * Where the request stands: elapsed seconds while it runs (no fake percentage), a notice after the slow threshold,
 * timeout, failure (sanitized text from i18n, never the server's own message), cancellation, and stale results.
 */
export function LifecycleStatus({
  lifecycle,
  stale,
  hasResult,
  canRetry,
  onRetry,
  onCancel,
  onReassess,
  onShowReplay,
  onChangeDate,
}: LifecycleStatusProps): JSX.Element | null {
  const { t } = useTranslation();
  const { state, elapsedMs, slow, error } = lifecycle;
  const limit = seconds(API_TIMEOUTS.timeoutMs);
  const retry = canRetry ? (
    <Button variant="secondary" icon={<RotateCcw aria-hidden="true" className="size-5" />} onClick={onRetry}>
      {t('common.retry')}
    </Button>
  ) : null;

  if (state === 'validating' || state === 'submitting') {
    return (
      <div className="space-y-3 rounded-md border border-line bg-page p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Spinner label={state === 'validating' ? t('results.lifecycle.validating') : t('results.lifecycle.submitting')} />
          <p aria-hidden="true" className="font-semibold text-ink">
            {state === 'validating' ? t('results.lifecycle.validating') : t('results.lifecycle.submitting')}
          </p>
          {state === 'submitting' && (
            // Not a live region: the count would be read out every second.
            <p className="text-ink-muted tabular-nums">{t('results.lifecycle.elapsed', { seconds: seconds(elapsedMs) })}</p>
          )}
          {state === 'submitting' && (
            <Button variant="secondary" icon={<X aria-hidden="true" className="size-5" />} onClick={onCancel} className="ml-auto">
              {t('results.lifecycle.cancel')}
            </Button>
          )}
        </div>
        {slow && (
          <Alert tone="warning" title={t('results.lifecycle.slowTitle')}>
            {t('results.lifecycle.slowBody', { seconds: seconds(API_TIMEOUTS.slowNoticeMs), limit })}
          </Alert>
        )}
      </div>
    );
  }

  if (state === 'timed_out' || (state === 'failed' && error?.kind === 'timeout')) {
    return (
      <Alert tone="error" title={t('results.lifecycle.timeoutTitle')} actions={retry}>
        {t('results.lifecycle.timeoutBody', { limit })}
      </Alert>
    );
  }

  if (state === 'failed') {
    if (isUnsupportedDate(error)) {
      return (
        <Alert
          tone="error"
          title={t('results.lifecycle.unsupportedDateTitle')}
          actions={
            <Button variant="secondary" icon={<CalendarDays aria-hidden="true" className="size-5" />} onClick={onChangeDate}>
              {t('results.lifecycle.changeDate')}
            </Button>
          }
        >
          {t('results.lifecycle.unsupportedDateBody')}
        </Alert>
      );
    }
    if (!error || error.kind === 'unavailable') {
      return (
        <Alert
          tone="error"
          title={t('results.notConnectedTitle')}
          actions={
            <>
              {retry}
              <Button variant="secondary" icon={<CirclePlay aria-hidden="true" className="size-5" />} onClick={onShowReplay}>
                {t('replay.show')}
              </Button>
            </>
          }
        >
          {t('results.notConnectedBody')}
        </Alert>
      );
    }
    const kind = error.kind === 'invalid_input' ? 'invalidInput' : error.kind; // malformed | server
    return (
      <Alert tone="error" title={t(`results.lifecycle.${kind}Title`)} actions={error.kind === 'invalid_input' ? null : retry}>
        {t(`results.lifecycle.${kind}Body`)}
      </Alert>
    );
  }

  if (state === 'cancelled') {
    return (
      <Alert tone="info" title={t('results.lifecycle.cancelledTitle')} actions={retry}>
        {t('results.lifecycle.cancelledBody')}
      </Alert>
    );
  }

  if (hasResult && (stale || state === 'stale')) {
    return (
      <Alert
        tone="warning"
        title={t('results.lifecycle.staleTitle')}
        actions={
          <Button variant="primary" icon={<RotateCcw aria-hidden="true" className="size-5" />} onClick={onReassess}>
            {t('results.actions.reassess')}
          </Button>
        }
      >
        {t('results.lifecycle.staleBody')}
      </Alert>
    );
  }

  return null;
}
