/**
 * Staff session state. Same shape of protection as the merchant one (lib/session.tsx), but a SEPARATE realm (ADR-0014):
 * its own cookie (httpOnly, never visible here), its own CSRF token (memory only), its own 401 handler and its own cross-tab
 * channel, so a merchant sign-out never ends a staff session or the other way round.
 *
 * - Signing in is two steps: password → authenticator code. There is no "remember me" and nothing is written to web storage.
 * - Decisions need a fresh authenticator code (step-up, `stepUpUntil`); `useStaff().hasStepUp()` tells whether the window is open.
 * - Sign-out, a server-ended session (401) and a sign-out in another tab all drop the user, the CSRF token and EVERYTHING the console
 *   loaded (query keys starting with `admin`).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { forgetPushOnSignOut } from '../push/forget';
import {
  StaffLoginResponseSchema,
  StaffSessionSchema,
  type StaffDto,
  type StaffLoginRequest,
  type StaffLoginResponse,
  type StaffMfaRequest,
  type StaffPasswordChange,
  type StaffPermission,
  type StaffSessionDto,
} from '@cashew/shared';
import { ADMIN_NAMES, openAuthSync, type AuthSync } from '../../lib/authSync';
import { isApiError, setAdminCsrfToken, setAdminUnauthorizedHandler } from '../../lib/api';
import { ADMIN_KEY, adminGet, adminPost } from './api';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface StaffContextValue {
  status: Status;
  session: StaffSessionDto | null;
  staff: StaffDto | null;
  /** True when a previously valid session was ended by the server (idle / absolute expiry, revoked elsewhere). */
  expired: boolean;
  can: (p: StaffPermission) => boolean;
  /** Is the "fresh authenticator code" window open right now? */
  hasStepUp: () => boolean;
  login: (body: StaffLoginRequest) => Promise<StaffLoginResponse>;
  verifyMfa: (body: StaffMfaRequest) => Promise<void>;
  /** Confirms an authenticator code and re-reads the session (the server decides how long the window stays open). */
  reauth: (code: string) => Promise<void>;
  changePassword: (body: StaffPasswordChange) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<StaffContextValue | null>(null);

export function StaffSessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<Status>('loading');
  const [session, setSession] = useState<StaffSessionDto | null>(null);
  const [expired, setExpired] = useState(false);
  const wasAuthed = useRef(false);
  const sync = useRef<AuthSync | null>(null);

  const dropData = useCallback(() => {
    void qc.cancelQueries({ queryKey: [ADMIN_KEY] });
    qc.removeQueries({ queryKey: [ADMIN_KEY] });
  }, [qc]);

  const apply = useCallback((s: StaffSessionDto | null) => {
    setAdminCsrfToken(s?.csrfToken ?? null);
    setSession(s);
    setStatus(s ? 'authenticated' : 'anonymous');
    wasAuthed.current = !!s;
    if (s) setExpired(false);
  }, []);

  const clear = useCallback(
    (markExpired: boolean) => {
      if (markExpired && wasAuthed.current) setExpired(true);
      apply(null);
      dropData();
    },
    [apply, dropData],
  );

  useEffect(() => {
    setAdminUnauthorizedHandler(() => {
      const was = wasAuthed.current;
      clear(true);
      if (was) sync.current?.post('logout');
    });
    return () => setAdminUnauthorizedHandler(null);
  }, [clear]);

  const refresh = useCallback(async () => {
    try {
      apply(await adminGet('/auth/session', { schema: StaffSessionSchema, expect401: true }));
    } catch (e) {
      if (isApiError(e) && e.code === 'network_error' && wasAuthed.current) return; // keep the session on a connection blip
      apply(null);
    }
  }, [apply]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const channel = openAuthSync((type) => {
      if (type === 'logout') clear(false);
      else void refresh();
    }, ADMIN_NAMES);
    sync.current = channel;
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) void refresh(); // a page restored from the back/forward cache must not keep showing data after sign-out
    };
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      channel.close();
      sync.current = null;
    };
  }, [clear, refresh]);

  const value = useMemo<StaffContextValue>(
    () => ({
      status,
      session,
      staff: session?.staff ?? null,
      expired,
      refresh,
      can: (p) => !!session && session.permissions.includes(p),
      hasStepUp: () => !!session?.stepUpUntil && Date.parse(session.stepUpUntil) > Date.now(),
      login: (body) => adminPost('/auth/login', body, { schema: StaffLoginResponseSchema, expect401: true }),
      verifyMfa: async (body) => {
        const res = await adminPost('/auth/mfa', body, { expect401: true });
        dropData(); // nothing of an earlier session may linger
        const parsed = StaffSessionSchema.safeParse(res);
        if (parsed.success) apply(parsed.data);
        else await refresh();
        sync.current?.post('login');
      },
      reauth: async (code) => {
        await adminPost('/auth/reauth', { code }, { expect401: true });
        await refresh();
      },
      changePassword: async (body) => {
        await adminPost('/auth/password', body, { expect401: true });
        await refresh();
      },
      logout: async () => {
        await forgetPushOnSignOut('admin');
        try {
          await adminPost('/auth/logout', {}, { expect401: true });
        } catch {
          /* cleared locally regardless */
        }
        setExpired(false);
        clear(false);
        sync.current?.post('logout');
      },
    }),
    [status, session, expired, refresh, apply, clear, dropData],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStaff(): StaffContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStaff must be used inside <StaffSessionProvider>');
  return v;
}

/** For pages inside the protected shell, where the staff member is guaranteed. */
export function useAuthedStaff() {
  const s = useStaff();
  if (!s.session || !s.staff) throw new Error('useAuthedStaff used while signed out');
  return { ...s, session: s.session, staff: s.staff };
}
