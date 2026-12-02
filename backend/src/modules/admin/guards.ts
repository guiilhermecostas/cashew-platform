import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { StaffPermission } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { safeEqual } from '../../lib/crypto.js';
import { buildIpAllowList } from '../../lib/ip-allowlist.js';
import { AppError, Errors } from '../../lib/errors.js';
import { assertAllowedOrigin, SAFE_METHODS } from '../../plugins/guards.js';
import { holdsPermission } from './access.js';
import { staffCookieName, stepUpUntil, type StaffAuth, type StaffSessionService } from './session.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in staff member (staff console only; always null on the merchant API). */
    staff: StaffAuth | null;
  }
}

/**
 * Everything that happens BEFORE a staff route runs, in this order: (1) the network allow-list (a stranger gets the same 404 as for a route that
 * does not exist, before any work is done), (2) the staff session cookie, (3) the Origin check on every state-changing request, (4) the CSRF
 * token of the staff session on every authenticated state-changing request except the origin-only ones (sign-in, sign-out).
 * It is registered inside the admin plugin, so it covers exactly the staff routes and nothing else.
 */
export function registerStaffRealm(app: FastifyInstance, ctx: Ctx, sessions: StaffSessionService): void {
  const allowed = buildIpAllowList(ctx.env.adminAllowedIps);
  // Every route of this scope is marked as staff: the merchant hook (plugins/guards.ts) leaves it alone.
  app.addHook('onRoute', (route) => {
    route.config = { ...(route.config as object), realm: 'staff' } as typeof route.config;
  });
  // A ceiling per staff MEMBER on top of the per-network limits: one stolen staff session used from many networks gets one allowance, not many.
  const staffReads = app.createRateLimit({
    max: ctx.env.ACCOUNT_READS_PER_MIN ?? (ctx.env.isTest ? 600_000 : 600),
    timeWindow: '1 minute',
    keyGenerator: (req) => `staff:${req.staff?.staff.id}:read`,
  });
  const staffWrites = app.createRateLimit({
    max: ctx.env.ACCOUNT_WRITES_PER_MIN ?? (ctx.env.isTest ? 120_000 : 120),
    timeWindow: '1 minute',
    keyGenerator: (req) => `staff:${req.staff?.staff.id}:write`,
  });
  app.addHook('onRequest', async (req) => {
    req.staff = null;
    if (!allowed(req.ip)) throw Errors.notFound();
    const token = req.cookies[staffCookieName(ctx.env.isProd)];
    if (token) req.staff = await sessions.resolve(token);
    if (req.staff && !(req.routeOptions.config.staffRate === 'own' && !SAFE_METHODS.has(req.method))) {
      const r = await (SAFE_METHODS.has(req.method) ? staffReads : staffWrites)(req);
      if (!r.isAllowed && r.isExceeded)
        throw new AppError('rate_limited', 'Too many requests. Please wait a moment and try again.', 429, undefined, {
          'retry-after': String(r.ttlInSeconds),
        });
    }
    if (SAFE_METHODS.has(req.method)) return;
    assertAllowedOrigin(req, ctx);
    if (req.staff && req.routeOptions.config.csrf !== 'origin-only') {
      const sent = req.headers['x-csrf-token'];
      if (typeof sent !== 'string' || !safeEqual(sent, req.staff.session.csrf_secret))
        throw new AppError('csrf_invalid', 'Your session needs to be refreshed. Reload the page and try again.', 403);
    }
  });
}

/** Signed in as staff, and (unless the route says otherwise) with no temporary password left to replace. */
export const requireStaff: preHandlerAsyncHookHandler = async (req) => {
  if (!req.staff) throw Errors.unauthorized();
  if (req.staff.staff.must_change_password === 1 && !req.routeOptions.config.mustChangeOk)
    throw new AppError('password_change_required', 'Replace your temporary password to continue.', 403);
};

/** The member must hold the permission (read from the database on every request; the catalogue lives in @cashew/shared, so the web app hides what the server would refuse). */
export const requirePermission =
  (permission: StaffPermission): preHandlerAsyncHookHandler =>
  async (req) => {
    if (!req.staff) throw Errors.unauthorized();
    if (!holdsPermission(req.staff.staff, permission)) throw Errors.forbidden('Your access does not include this.');
  };

/** Step-up: an authenticator code was entered in this session within the last few minutes. Required by every decision. */
export const requireStepUp: preHandlerAsyncHookHandler = async (req) => {
  if (!req.staff) throw Errors.unauthorized();
  if (!stepUpUntil(req.staff.session)) throw new AppError('recent_auth_required', 'Enter a new authenticator code to continue.', 403);
};

/** `[requireStaff, requirePermission(p)]`, plus the step-up for decisions. */
export const guard = (permission: StaffPermission, opts: { stepUp?: boolean } = {}): preHandlerAsyncHookHandler[] => [
  requireStaff,
  requirePermission(permission),
  ...(opts.stepUp ? [requireStepUp] : []),
];

/** Who did it, for the audit trail. Never an e-mail address or a name: the staff id is enough to find the person. */
export const staffActor = (req: FastifyRequest) => ({
  ip: req.ip,
  userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
});
export const staffId = (req: FastifyRequest): string => req.staff!.staff.id;
