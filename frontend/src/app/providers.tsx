import { useState, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from './queryClient';
import { AssessmentSessionProvider } from './session';

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <AssessmentSessionProvider>{children}</AssessmentSessionProvider>
    </QueryClientProvider>
  );
}
