import { apiClient } from './client';
import type { Meta } from '../../types/api';

/** GET /api/meta from the contract: lists for the form and the reference sources. */
export function fetchMeta(signal?: AbortSignal): Promise<Meta> {
  return apiClient.get<Meta>('/meta', signal);
}
