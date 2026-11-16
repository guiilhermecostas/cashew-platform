import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StaleBuildNotice } from '../components/StaleBuildNotice';
import { ToastProvider } from '../components/ui';
import { I18nProvider, type LocaleCode } from '../i18n';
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

/**
 * QueryClient → Toasts → Session → Language. (ModeProvider lives inside RequireAuth.) Router goes inside.
 * The language is the innermost provider on purpose: changing it re-creates only what is below, so the data cache, the session and the address stay.
 */
export function Providers({ children, client, language }: { children: ReactNode; client?: QueryClient; language?: LocaleCode }) {
  const [qc] = useState(() => client ?? makeQueryClient());
  return (
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <SessionProvider>
          <I18nProvider {...(language ? { initial: language } : {})}>
            {children}
            <StaleBuildNotice />
          </I18nProvider>
        </SessionProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
