import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { Ctx } from '../lib/context.js';
import { AppError, Errors } from '../lib/errors.js';
import { safeEqual } from '../lib/crypto.js';
import { assertNotBlocked } from '../lib/account-block.js';
import { assertNoFaceHold } from '../lib/face-hold.js';
import { REAUTH_WINDOW_MS, type AuthContext, type SessionService } from '../lib/session.js';
import type { WebhookDispatcher } from '../modules/webhooks/dispatcher.js';

declare module 'fastify' {
  interface FastifyInstance {
    ctx: Ctx;
    sessions: SessionService;
    /** Outbound webhook dispatcher (modules/webhooks). */
    webhooks: WebhookDispatcher;
  }
  interface FastifyRequest {
    auth: AuthContext | null;
  }
  interface FastifyContextConfig {
    /** 'origin-only' = unauthenticated endpoints (login, signup…): Origin is checked, no CSRF token needed. */
    csrf?: 'origin-only';
    /** Set on every route of the staff console (modules/admin): the merchant session / CSRF machinery stays out of it. */
    realm?: 'staff';
    /** Staff routes that stay usable while the staff member still has to replace a temporary password. */
    mustChangeOk?: boolean;
    /** Staff routes that count their own calls (a call's signalling is many small requests): the general per-member write ceiling leaves them alone. */
    staffRate?: 'own';
    /** The same for a signed-in platform user's routes (a guest's call): the general per-account write ceiling leaves them alone. */
    accountRate?: 'own';
  }
}

export const cookieName = (isProd: boolean) => (isProd ? '__Host-cw_sid' : 'cw_sid');

export function setSessionCookie(reply: FastifyReply, ctx: Ctx, token: string, expiresAt: string) {
  reply.setCookie(cookieName(ctx.env.isProd), token, {
    httpOnly: true,
    secure: ctx.env.cookieSecure,
    sameSite: 'strict',
    path: '/',
    expires: new Date(expiresAt),
  });
}
export const clearSessionCookie = (reply: FastifyReply, ctx: Ctx) =>
  reply.clearCookie(cookieName(ctx.env.isProd), { httpOnly: true, secure: ctx.env.cookieSecure, sameSite: 'strict', path: '/' });

export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const SAFE = SAFE_METHODS;
const STAFF_PATH = /^\/api\/admin(\/|\?|$)/;
const API_ROUTE = /^\/api(\/|$)/;

/**
 * Whether the request is served by an `/api` route. Decided by the route that MATCHED, not only by the text of the request line: the router decodes
 * percent escapes (`/%61pi/auth/login` is `/api/auth/login`) and accepts an absolute-form target (`POST http://host/api/...`), neither of which
 * starts with "/api/" as written. Judging by the raw text alone would let those spellings skip the Origin and CSRF checks below.
 */
export const isApiRequest = (req: Pick<FastifyRequest, 'url' | 'routeOptions'>): boolean =>
  API_ROUTE.test(req.routeOptions?.url ?? '') || req.url.startsWith('/api/');

/** Origin allow-list for state-changing requests (defends login CSRF and anything cookie-authenticated). Browsers always send Origin on POST. */
export function assertAllowedOrigin(req: FastifyRequest, ctx: Ctx): void {
  const origin = req.headers.origin;
  if (origin) {
    if (!ctx.env.origins.includes(origin.replace(/\/$/, ''))) throw new AppError('origin_invalid', 'Request origin is not allowed.', 403);
  } else if (req.headers['sec-fetch-site'] !== 'same-origin') {
    throw new AppError('origin_invalid', 'Missing Origin header.', 403);
  }
}

/** Global onRequest hook: resolves the session cookie, then enforces Origin + CSRF on state-changing requests. */
export async function authenticateRequest(req: FastifyRequest, _reply: FastifyReply, ctx: Ctx, sessions: SessionService) {
  req.auth = null;
  if (!isApiRequest(req)) return;
  // The staff console is a separate realm with its own cookie, session and CSRF secret (modules/admin): a merchant cookie must neither
  // authenticate there nor make a staff request demand a merchant CSRF token. Decided by the URL AND by the matched route.
  if (STAFF_PATH.test(req.url) || req.routeOptions?.config?.realm === 'staff') return;
  const token = req.cookies[cookieName(ctx.env.isProd)];
  if (token) req.auth = await sessions.resolve(token);

  if (SAFE.has(req.method)) return;
  // 1) Origin allow-list.
  assertAllowedOrigin(req, ctx);
  // 2) Synchroniser CSRF token for authenticated requests.
  if (req.auth && req.routeOptions.config.csrf !== 'origin-only') {
    const sent = req.headers['x-csrf-token'];
    if (typeof sent !== 'string' || !safeEqual(sent, req.auth.session.csrf_secret))
      throw new AppError('csrf_invalid', 'Your session needs to be refreshed. Reload the page and try again.', 403);
  }
}

/** Route guards (use as `preHandler`). */
export const requireAuth: preHandlerAsyncHookHandler = async (req) => {
  if (!req.auth) throw Errors.unauthorized();
};

export const requireVerifiedEmail: preHandlerAsyncHookHandler = async (req) => {
  if (!req.auth) throw Errors.unauthorized();
  if (!req.auth.user.email_verified_at) throw new AppError('email_not_verified', 'Verify your email address to continue.', 403);
};

/** Step-up: the user must have confirmed their password within the last 10 minutes. */
export const requireRecentAuth: preHandlerAsyncHookHandler = async (req) => {
  if (!req.auth) throw Errors.unauthorized();
  const at = req.auth.session.reauth_at ? Date.parse(req.auth.session.reauth_at) : 0;
  if (Date.now() - at > REAUTH_WINDOW_MS) throw new AppError('recent_auth_required', 'Confirm your password to continue.', 403);
};

/** The account is not blocked by staff (ADR-0016). The signed-in account row is read on every request, so a block applies at once. */
export const requireNotBlocked: preHandlerAsyncHookHandler = async (req) => {
  if (!req.auth) throw Errors.unauthorized();
  assertNotBlocked(req.auth.account);
};

/** No face verification is owed (ADR-0036): money may leave the account. Read from the signed-in account row on every request, so a hold applies at once. */
export const requireNoFaceHold: preHandlerAsyncHookHandler = async (req) => {
  if (!req.auth) throw Errors.unauthorized();
  assertNoFaceHold(req.auth.account);
};

/** Live mode, live API keys and live payouts need an approved KYC. */
export const requireKycApproved: preHandlerAsyncHookHandler = async (req) => {
  if (!req.auth) throw Errors.unauthorized();
  if (req.auth.account.kyc_status !== 'approved')
    throw new AppError('kyc_required', 'Complete identity verification to use live mode.', 403);
};

export const actorOf = (req: FastifyRequest) => ({
  accountId: req.auth?.account.id ?? null,
  userId: req.auth?.user.id ?? null,
  ip: req.ip,
  userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
});
