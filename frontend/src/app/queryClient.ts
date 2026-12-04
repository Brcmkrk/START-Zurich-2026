import { QueryClient } from '@tanstack/react-query';

/**
 * In-memory only: no persister, so nothing from a query or mutation reaches browser storage.
 * Assessment mutations keep no cache after they settle (gcTime 0); "Clear assessment" also empties the caches.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 60_000, gcTime: 5 * 60_000 },
      mutations: { retry: 0, gcTime: 0 },
    },
  });
}
