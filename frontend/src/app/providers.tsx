import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StaleBuildNotice } from '../components/StaleBuildNotice';
import { ToastProvider } from '../components/ui';
import { isApiError } from '../lib/api';
import { SessionProvider } from '../lib/session';

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        // Never retry client errors (401/403/404/422…); retry transient failures once.
        retry: (count, err) => (isApiError(err) && err.status >= 400 && err.status < 500 ? false : count < 1),
      },
      mutations: { retry: false },
    },
  });
}

/** QueryClient → Toasts → Session. (ModeProvider lives inside RequireAuth.) Router goes inside. */
export function Providers({ children, client }: { children: ReactNode; client?: QueryClient }) {
  const [qc] = useState(() => client ?? makeQueryClient());
  return (
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <SessionProvider>{children}</SessionProvider>
        <StaleBuildNotice />
      </ToastProvider>
    </QueryClientProvider>
  );
}
