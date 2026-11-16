import type { ErrorCode } from '@cashew/shared';
import type { ZodType, ZodTypeDef } from 'zod';
import { tServer } from '../i18n/runtime';
import { noteServerBuild } from './build';

/**
 * Typed fetch wrapper for the Cash.ew API.
 * - Same-origin only (Vite proxies /api in dev; the API serves the app in prod), cookies via `credentials: 'same-origin'`.
 * - The CSRF token lives in this module's memory only — never in web storage.
 * - Every failure becomes an `ApiError` (code/message/fields/retryAfter).
 * - A 401 on a normal call means the session ended: the registered handler clears the session and routes to /login.
 */
export class ApiError extends Error {
  /** The message exactly as the server sent it (English): for code that decides by its content; `message` is what the person reads. */
  readonly sourceMessage: string;
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode | 'network_error' | 'unknown',
    message: string,
    public readonly fields?: Record<string, string> | undefined,
    /** Seconds, from the Retry-After header (429 account_locked / rate_limited). */
    public readonly retryAfter?: number,
    public readonly requestId?: string,
  ) {
    super(tServer(message)); // what the server says is English; the person reads their language (an unknown text stays as it is)
    this.name = 'ApiError';
    this.sourceMessage = message;
    if (fields) this.fields = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tServer(v)]));
  }
  is(...codes: Array<ErrorCode | 'network_error' | 'unknown'>) {
    return codes.includes(this.code);
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

let csrfToken: string | null = null;
export const setCsrfToken = (t: string | null) => {
  csrfToken = t;
};
export const getCsrfToken = () => csrfToken;

let unauthorizedHandler: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: (() => void) | null) => {
  unauthorizedHandler = fn;
};

/**
 * The staff console is a separate realm (ADR-0014): its own CSRF token and its own "session ended" handler, so a merchant session and a
 * staff session in the same browser can never end, refresh or authorise each other. Calls opt in with `realm: 'admin'`.
 */
let adminCsrfToken: string | null = null;
export const setAdminCsrfToken = (t: string | null) => {
  adminCsrfToken = t;
};
export const getAdminCsrfToken = () => adminCsrfToken;
let adminUnauthorizedHandler: (() => void) | null = null;
export const setAdminUnauthorizedHandler = (fn: (() => void) | null) => {
  adminUnauthorizedHandler = fn;
};

export interface ApiOptions<T> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
  /** Validate (and type) the JSON response. */
  schema?: ZodType<T, ZodTypeDef, unknown>;
  /** For endpoints where 401 is an expected answer (login, reauth, initial session probe): do not trigger the sign-out flow. */
  expect401?: boolean;
  /** `'admin'` = the staff console realm (its own CSRF token and 401 handler). Default: the merchant realm. */
  realm?: 'admin';
  /** Extra request headers (e.g. `Idempotency-Key`). Never `x-csrf-token` / `content-type` / `accept`: those are set here. */
  headers?: Record<string, string>;
}

export async function api<T = unknown>(path: string, opts: ApiOptions<T> = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
  const url = new URL(path.startsWith('/') ? path : `/${path}`, window.location.origin);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));

  const headers: Record<string, string> = { ...opts.headers, accept: 'application/json' };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const csrf = opts.realm === 'admin' ? adminCsrfToken : csrfToken;
  if (method !== 'GET' && csrf) headers['x-csrf-token'] = csrf;

  let res: Response;
  try {
    res = await fetch(url.pathname + url.search, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: opts.signal ?? null,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : null,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiError(0, 'network_error', 'We could not reach Cash.ew. Check your connection and try again.');
  }

  noteServerBuild(res.headers.get('x-build-id'));
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const env = (data as { error?: { code?: ErrorCode; message?: string; fields?: Record<string, string>; requestId?: string } } | null)
      ?.error;
    const ra = Number(res.headers.get('retry-after'));
    const err = new ApiError(
      res.status,
      env?.code ?? 'unknown',
      env?.message ?? 'Something went wrong. Please try again.',
      env?.fields,
      Number.isFinite(ra) && ra > 0 ? ra : undefined,
      env?.requestId,
    );
    if (res.status === 401 && !opts.expect401) (opts.realm === 'admin' ? adminUnauthorizedHandler : unauthorizedHandler)?.();
    throw err;
  }
  if (opts.schema) {
    const parsed = opts.schema.safeParse(data);
    if (!parsed.success) throw new ApiError(res.status, 'unknown', 'Received an unexpected response from the server.');
    return parsed.data;
  }
  return data as T;
}

export const get = <T>(path: string, o: Omit<ApiOptions<T>, 'method' | 'body'> = {}) => api<T>(path, { ...o, method: 'GET' });
export const post = <T>(path: string, body?: unknown, o: Omit<ApiOptions<T>, 'method' | 'body'> = {}) =>
  api<T>(path, { ...o, method: 'POST', body: body ?? {} });
export const patch = <T>(path: string, body: unknown, o: Omit<ApiOptions<T>, 'method' | 'body'> = {}) =>
  api<T>(path, { ...o, method: 'PATCH', body });
export const del = <T>(path: string, o: Omit<ApiOptions<T>, 'method' | 'body'> = {}) => api<T>(path, { ...o, method: 'DELETE' });
