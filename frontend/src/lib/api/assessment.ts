import { apiClient } from './client';
import { parseDecision } from './schemas';
import type { DecideRequest, Decision } from '../../types/api';

/**
 * POST /api/decide (contract v0.5), validated: the answer must match the contract's Decision or the call fails with
 * MalformedResponseError. Times out after API_TIMEOUTS.timeoutMs with TimeoutError; aborting `signal` rejects with
 * an AbortError. Never retried automatically. The frontend only sends facts; every verdict comes from the engine.
 */
export function postAssessment(request: DecideRequest, signal: AbortSignal): Promise<Decision> {
  return apiClient.post<Decision>('/decide', request, signal, { validate: parseDecision });
}
