/**
 * Session state (in memory only; the credential is an httpOnly cookie, the CSRF token lives in api.ts memory).
 *
 * Hardening:
 * - Multi-tab sync (`authSync.ts`): signing out here (or the server ending the session on a 401) broadcasts 'logout' on a
 *   BroadcastChannel named 'cw-auth' (fallback: a throw-away `storage` event key). The payload is ONLY the event type, never
 *   user data or tokens. Other tabs drop their user, CSRF token and query cache at once, so the route guard sends them to
 *   /login. A 'login' event in another tab just re-reads the session. Received events are never re-broadcast (no loops).
 * - Back/forward cache: a page restored with `pageshow.persisted` re-validates the session, so private data shown before a
 *   sign-out is replaced by the /login redirect instead of staying on screen.
 * - Sign-up: the account only exists after the e-mailed code is verified; `verifySignup` signs the user in.
 * - qc.clear() runs on login, logout and 401; nothing credential-like is ever written to web storage.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { forgetPushOnSignOut } from '../features/push/forget';
import {
  LoginResponseSchema,
  SessionSchema,
  type AccessDto,
  type AccountDto,
  type LoginRequest,
  type LoginResponse,
  type MfaLoginRequest,
  type SessionDto,
  SignupStartResponseSchema,
  type SignupRequest,
  type SignupStartResponse,
  type UserDto,
} from '@cashew/shared';
import { openAuthSync, type AuthSync } from './authSync';
import { get, isApiError, post, setCsrfToken, setUnauthorizedHandler } from './api';

type Status = 'loading' | 'authenticated' | 'anonymous';

/** The public pages that never read the session: the documentation (`/docs`) and the landing page (`/welcome`), with or without a trailing slash. */
const isSessionlessPath = (path: string) => /^\/(docs|welcome)\/?$/.test(path);

interface SessionContextValue {
  status: Status;
  user: UserDto | null;
  account: AccountDto | null;
  /** What THIS person may do on the account (ADR-0026). Read from the server on every session refresh: the UI follows it, the server enforces it. */
  access: AccessDto | null;
  expiresAt: string | null;
  /** True when a previously valid session was ended by the server (idle/absolute expiry, revoked elsewhere). */
  expired: boolean;
  login: (body: LoginRequest) => Promise<LoginResponse>;
  loginMfa: (body: MfaLoginRequest) => Promise<LoginResponse>;
  /** Step 1 of sign-up: e-mails a 6-digit code. No account exists yet. */
  startSignup: (body: SignupRequest) => Promise<SignupStartResponse>;
  /** Step 2: verifies the code, creates the account and signs the user in. */
  verifySignup: (body: { registrationId: string; code: string }) => Promise<LoginResponse>;
  /** Asks for a fresh code (cool-down + hourly cap apply). */
  resendSignup: (registrationId: string) => Promise<SignupStartResponse>;
  logout: () => Promise<void>;
  /** Re-reads GET /api/auth/session (e.g. after email verification or KYC status changes). */
  refresh: () => Promise<void>;
}

const Ctx = createContext<SessionContextValue | null>(null);

/**
 * Holds the signed-in user in memory. The credential itself is an httpOnly cookie the browser manages;
 * the CSRF token returned by the API is kept in api.ts memory only.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<Status>('loading');
  const [session, setSession] = useState<SessionDto | null>(null);
  const [expired, setExpired] = useState(false);
  const wasAuthed = useRef(false);
  const sync = useRef<AuthSync | null>(null);

  const apply = useCallback((s: SessionDto | null) => {
    setCsrfToken(s?.csrfToken ?? null);
    setSession(s);
    setStatus(s ? 'authenticated' : 'anonymous');
    wasAuthed.current = !!s;
    if (s) setExpired(false);
  }, []);

  const clear = useCallback(
    (markExpired: boolean) => {
      if (markExpired && wasAuthed.current) setExpired(true);
      apply(null);
      qc.clear();
    },
    [apply, qc],
  );

  useEffect(() => {
    setUnauthorizedHandler(() => {
      const was = wasAuthed.current;
      clear(true);
      if (was) sync.current?.post('logout'); // the server ended the session: tell the other tabs
    });
    return () => setUnauthorizedHandler(null);
  }, [clear]);

  const refresh = useCallback(async () => {
    // The public documentation (/docs) and the landing page (/welcome) are for people who are not signed in: they make no authenticated call at all (no 401
    // in the console). Every link that leaves them is a full page load, which starts this provider again and reads the session then.
    if (isSessionlessPath(window.location.pathname)) return;
    try {
      apply(await get('/api/auth/session', { schema: SessionSchema, expect401: true }));
    } catch (e) {
      if (isApiError(e) && e.status === 401) apply(null);
      else if (isApiError(e) && e.code === 'network_error' && wasAuthed.current)
        return; // keep the current session on a blip
      else apply(null);
    }
  }, [apply]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Multi-tab sync + bfcache re-validation (see the header comment).
  useEffect(() => {
    const channel = openAuthSync((type) => {
      if (type === 'logout') clear(false);
      else void refresh();
    });
    sync.current = channel;
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) void refresh();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      channel.close();
      sync.current = null;
    };
  }, [clear, refresh]);

  const finish = useCallback(
    (res: LoginResponse) => {
      if (res.status === 'ok') {
        qc.clear();
        apply(res.session);
        sync.current?.post('login');
      }
      return res;
    },
    [apply, qc],
  );

  const value = useMemo<SessionContextValue>(
    () => ({
      status,
      user: session?.user ?? null,
      account: session?.account ?? null,
      access: session?.access ?? null,
      expiresAt: session?.expiresAt ?? null,
      expired,
      refresh,
      login: async (body) => finish(await post('/api/auth/login', body, { schema: LoginResponseSchema, expect401: true })),
      loginMfa: async (body) => finish(await post('/api/auth/login/mfa', body, { schema: LoginResponseSchema, expect401: true })),
      startSignup: (body) => post('/api/auth/signup/start', body, { schema: SignupStartResponseSchema, expect401: true }),
      verifySignup: async (body) => finish(await post('/api/auth/signup/verify', body, { schema: LoginResponseSchema, expect401: true })),
      resendSignup: (registrationId) =>
        post('/api/auth/signup/resend', { registrationId }, { schema: SignupStartResponseSchema, expect401: true }),
      logout: async () => {
        await forgetPushOnSignOut('merchant'); // a phone that signs out stops getting this account's sale alerts
        try {
          await post('/api/auth/logout', {}, { expect401: true });
        } catch {
          /* clear locally regardless */
        }
        setExpired(false);
        clear(false);
        sync.current?.post('logout');
      },
    }),
    [status, session, expired, refresh, finish, clear],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession must be used inside <SessionProvider>');
  return v;
}

/** For pages inside the protected layout, where user/account are guaranteed. */
export function useAuthedSession() {
  const s = useSession();
  if (!s.user || !s.account || !s.access) throw new Error('useAuthedSession used while signed out');
  return { ...s, user: s.user, account: s.account, access: s.access };
}
