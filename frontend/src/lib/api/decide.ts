import { apiClient } from './client';
import type { DecideRequest, Decision } from '../../types/api';

/**
 * POST /api/decide (contract). The frontend only translates the form into the contract shape
 * (lib/api/assessmentAdapter.ts); every verdict, question and citation comes back from the engine.
 */
export function postDecide(request: DecideRequest, signal?: AbortSignal): Promise<Decision> {
  return apiClient.post<Decision>('/decide', request, signal);
}

/** Facts answered through the engine's follow-up question that have no field in the form (kept in memory). */
export type ExtraFacts = Record<string, unknown>;

/** 'yes' / 'no' / anything else (unknown or unanswered) -> true / false / null. */
export function triToBool(value: string): boolean | null {
  if (value === 'yes') return true;
  if (value === 'no') return false;
  return null;
}

/** Form -> { request, unsent }. Lives in the adapter; re-exported here for existing imports. */
export { toDecideRequest, previewUnsent, type UnsentItem, type UnsentReason } from './assessmentAdapter';
