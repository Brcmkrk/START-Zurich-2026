/**
 * useAssessment lifecycle (STEP 3): slow notice at 30 s and timeout at 60 s (fake timers), late answers discarded,
 * no duplicate submissions, no automatic retry, sanitized errors, stale results, demo data never after a failure.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { AppProviders } from '../app/providers';
import { useAssessmentSession } from '../app/session';
import { useAssessment } from '../features/results/hooks/useAssessment';
import { useDecisionRunner } from '../features/results/useDecisionRunner';
import { emptyAssessment, type AssessmentFormValues } from '../features/assessment/schema';
import { errorFieldToFormPath } from '../features/assessment/factMapping';
import { ApiError, MalformedResponseError, ServiceUnavailableError } from '../lib/api/client';
import { parseDecision } from '../lib/api/schemas';
import { postAssessment } from '../lib/api/assessment';
import { API_TIMEOUTS } from '../lib/config';
import type { Decision } from '../types/api';
import zosterDe from '../features/results/fixtures/recorded/zoster-first-dose.de.decision.json';
import conflictTi from '../features/results/fixtures/recorded/conflict-ti.de.decision.json';
import recordedError from '../features/results/fixtures/recorded/date-2027.de.error.json';

vi.mock('../lib/api/assessment', () => ({ postAssessment: vi.fn() }));
vi.mock('../lib/api/meta', () => ({ fetchMeta: vi.fn(() => Promise.reject(new Error('offline'))) }));

const post = vi.mocked(postAssessment);
const zoster = parseDecision(zosterDe);
const complete = parseDecision(conflictTi);

const values: AssessmentFormValues = {
  ...emptyAssessment(),
  historyStatus: 'none_documented',
  canton: 'ZH',
  ageYears: '66',
  vaccines: ['herpes_zoster'],
};

interface Deferred {
  resolve: (d: Decision) => void;
  reject: (e: unknown) => void;
  signal: AbortSignal;
}

/** Each call to postAssessment returns a promise the test settles by hand (and that ignores aborts). */
function deferredCalls(): Deferred[] {
  const calls: Deferred[] = [];
  post.mockImplementation(
    (_request, signal) =>
      new Promise<Decision>((resolve, reject) => {
        calls.push({ resolve, reject, signal });
      }),
  );
  return calls;
}

function setup(options?: { stale?: boolean }) {
  const wrapper = ({ children }: { children: ReactNode }) => <AppProviders>{children}</AppProviders>;
  return renderHook(
    (props: { stale?: boolean } | undefined) => ({ assessment: useAssessment(props ?? {}), session: useAssessmentSession() }),
    { wrapper, initialProps: options },
  );
}

const flush = () => act(async () => {});

describe('useAssessment', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    post.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs idle -> submitting -> follow_up_required with a view model of the answer', async () => {
    const calls = deferredCalls();
    const { result } = setup();
    expect(result.current.assessment.state).toBe('idle');
    act(() => result.current.assessment.submit(values, {}, 'de-CH'));
    expect(result.current.assessment.state).toBe('submitting');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]![0]).toMatchObject({ language: 'de', vaccines: ['herpes_zoster'], patient: { canton: 'ZH', age_years: 66 } });

    await act(async () => calls[0]!.resolve(zoster));
    const a = result.current.assessment;
    expect(a.state).toBe('follow_up_required');
    expect(a.decision).toBe(zoster);
    expect(a.result?.vaccines.map((v) => v.vaccine_id)).toEqual(['herpes_zoster']);
    expect(a.result?.input).toEqual({ assessmentDate: '2026-12-05', canton: 'ZH', ageYears: 66, birthDate: null });
    expect(a.result?.demo).toBe(false);
    expect(a.error).toBeNull();
    expect(result.current.session.decisionSource).toBe('live');
  });

  it('a complete answer is completed', async () => {
    post.mockResolvedValueOnce(complete);
    const { result } = setup();
    act(() => result.current.assessment.submit({ ...values, vaccines: ['influenza', 'pneumococcal'] }, {}, 'de-CH'));
    await flush();
    expect(result.current.assessment.state).toBe('completed');
  });

  it('counts elapsed seconds and says "slow" at 30 s, not before', async () => {
    deferredCalls();
    const { result } = setup();
    act(() => result.current.assessment.submit(values, {}, 'de-CH'));
    await act(async () => vi.advanceTimersByTimeAsync(API_TIMEOUTS.slowNoticeMs - 1000));
    expect(result.current.assessment.slow).toBe(false);
    expect(result.current.assessment.elapsedMs).toBe(29_000);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(result.current.assessment.slow).toBe(true);
    expect(result.current.assessment.state).toBe('submitting');
  });

  it('times out at 60 s: aborts, shows timed_out, and discards the late answer', async () => {
    const calls = deferredCalls();
    const { result } = setup();
    act(() => result.current.assessment.submit(values, {}, 'de-CH'));
    await act(async () => vi.advanceTimersByTimeAsync(API_TIMEOUTS.timeoutMs - 1));
    expect(result.current.assessment.state).toBe('submitting');
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(result.current.assessment.state).toBe('timed_out');
    expect(result.current.assessment.error).toEqual({ kind: 'timeout' });
    expect(calls[0]!.signal.aborted).toBe(true);

    await act(async () => calls[0]!.resolve(zoster)); // arrives late
    expect(result.current.assessment.state).toBe('timed_out');
    expect(result.current.assessment.result).toBeNull();
    expect(result.current.session.decision).toBeNull();
    // No automatic retry, even much later.
    await act(async () => vi.advanceTimersByTimeAsync(5 * API_TIMEOUTS.timeoutMs));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('ignores a second submit while one is running (no duplicate submissions)', async () => {
    const calls = deferredCalls();
    const { result } = setup();
    act(() => result.current.assessment.submit(values, {}, 'de-CH'));
    act(() => result.current.assessment.submit(values, {}, 'de-CH'));
    act(() => result.current.assessment.submit({ ...values, ageYears: '70' }, {}, 'fr-CH'));
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => calls[0]!.resolve(zoster));
    act(() => result.current.assessment.submit(values, {}, 'de-CH'));
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('cancel aborts and discards the answer that still arrives', async () => {
    const calls = deferredCalls();
    const { result } = setup();
    act(() => result.current.assessment.submit(values, {}, 'de-CH'));
    act(() => result.current.assessment.cancel());
    expect(result.current.assessment.state).toBe('cancelled');
    expect(calls[0]!.signal.aborted).toBe(true);
    await act(async () => calls[0]!.resolve(zoster));
    expect(result.current.assessment.state).toBe('cancelled');
    expect(result.current.session.decision).toBeNull();
  });

  it('an answer for a cleared session never comes back', async () => {
    const calls = deferredCalls();
    const { result } = setup();
    act(() => result.current.assessment.submit(values, {}, 'de-CH'));
    act(() => result.current.session.clear());
    await act(async () => calls[0]!.resolve(zoster));
    expect(result.current.session.decision).toBeNull();
    expect(result.current.assessment.result).toBeNull();
  });

  it('maps failures to sanitized kinds; retry only when asked, with the same facts', async () => {
    const cases: [unknown, { kind: string; field?: string | null }][] = [
      [new ServiceUnavailableError(), { kind: 'unavailable' }],
      [new MalformedResponseError(), { kind: 'malformed' }],
      [new ApiError(500, 'internal', 'Traceback ...'), { kind: 'server' }],
      [new ApiError(503, 'table_missing', 'Cantonal table not loaded'), { kind: 'unavailable' }],
      [new ApiError(422, recordedError.error.code, recordedError.error.message, recordedError.error.field), { kind: 'invalid_input', field: 'today' }],
    ];
    for (const [err, expected] of cases) {
      post.mockReset();
      post.mockRejectedValueOnce(err);
      const { result, unmount } = setup();
      act(() => result.current.assessment.submit(values, {}, 'de-CH'));
      await flush();
      expect(result.current.assessment.state).toBe('failed');
      expect(result.current.assessment.error).toEqual(expected);
      expect(JSON.stringify(result.current.assessment.error)).not.toMatch(/Traceback|prototype|Cantonal table/);
      // Never demo data after a failed real request.
      expect(result.current.assessment.result).toBeNull();
      expect(result.current.assessment.demo).toBe(false);
      await act(async () => vi.advanceTimersByTimeAsync(2 * API_TIMEOUTS.timeoutMs));
      expect(post).toHaveBeenCalledTimes(1);
      unmount();
    }
    expect(errorFieldToFormPath('today')).toBe('assessmentDate');

    post.mockReset();
    post.mockRejectedValueOnce(new ServiceUnavailableError()).mockResolvedValueOnce(zoster);
    const { result } = setup();
    act(() => result.current.assessment.submit(values, {}, 'de-CH'));
    await flush();
    act(() => result.current.assessment.retry());
    await flush();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1]![0]).toEqual(post.mock.calls[0]![0]);
    expect(result.current.assessment.state).toBe('follow_up_required');
  });

  it('marks a result stale (markStale or the stale option) until the next answer', async () => {
    post.mockResolvedValue(complete);
    const both: AssessmentFormValues = { ...values, vaccines: ['influenza', 'pneumococcal'] };
    const { result, rerender } = setup();
    act(() => result.current.assessment.submit(both, {}, 'de-CH'));
    await flush();
    expect(result.current.assessment.state).toBe('completed');
    act(() => result.current.assessment.markStale());
    expect(result.current.assessment.state).toBe('stale');
    act(() => result.current.assessment.submit(both, {}, 'de-CH'));
    await flush();
    expect(result.current.assessment.state).toBe('completed');
    rerender({ stale: true });
    expect(result.current.assessment.state).toBe('stale');
    expect(result.current.assessment.result).not.toBeNull(); // still visible, marked outdated
  });

  it('useDecisionRunner (STEP 2 wrapper): showReplay cancels the running request and shows the recording', async () => {
    const calls = deferredCalls();
    const wrapper = ({ children }: { children: ReactNode }) => <AppProviders>{children}</AppProviders>;
    const { result } = renderHook(() => ({ runner: useDecisionRunner(), session: useAssessmentSession() }), { wrapper });
    act(() => result.current.runner.run(values, {}, 'de-CH'));
    expect(result.current.runner.isPending).toBe(true);
    act(() => result.current.runner.showReplay());
    expect(result.current.runner.isPending).toBe(false);
    expect(result.current.session.decisionSource).toBe('replay');
    expect(result.current.session.replayMode).toBe(true);
    expect(calls[0]!.signal.aborted).toBe(true);
  });
});

describe('useAssessment result for the replay recording', () => {
  it('is flagged demo', async () => {
    const wrapper = ({ children }: { children: ReactNode }) => <AppProviders>{children}</AppProviders>;
    const { result } = renderHook(() => ({ assessment: useAssessment(), session: useAssessmentSession() }), { wrapper });
    const { RECORDING } = await import('../features/replay/replay');
    act(() => result.current.session.setDecision(RECORDING.decision, 'replay'));
    expect(result.current.assessment.result?.demo).toBe(true);
    expect(result.current.assessment.demo).toBe(true);
    expect(result.current.assessment.result?.input.canton).toBe(RECORDING.request.patient.canton);
  });
});
