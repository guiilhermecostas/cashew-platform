import type { FastifyInstance, FastifyRequest } from 'fastify';
import { holdsPermission, type TeamPermission } from '@cashew/shared';
import { AppError } from '../lib/errors.js';

/**
 * What each person on a merchant account may call (ADR-0026). ONE table decides it for every route of the dashboard API, in ONE hook, so that adding a
 * route can never silently hand it to the whole team:
 *
 *  - The OWNER passes everything. A full-access member (`admin`) passes everything except what is `owner`-only. A `member` passes what their list covers.
 *  - A route that is not in the table is OWNER-ONLY (fail closed). `test/team-access.test.ts` lists every route the server registers and fails for any
 *    that is neither in the table nor under a public prefix: a developer has to decide, and the decision is written down here.
 *  - The permission is read from the database on every request (`SessionService.resolve`), so a change of access or a removal applies at once.
 *
 * Policies:
 *  - `self`        the signed-in person's own things (profile, password, two-step verification, sessions, notifications): every member.
 *  - `{ all }`     all of these permissions.
 *  - `{ any }`     at least one of these permissions.
 *  - `owner`       nobody but the owner.
 */
export type RoutePolicy = 'self' | 'owner' | { all: readonly TeamPermission[] } | { any: readonly TeamPermission[] };

const all = (...p: TeamPermission[]): RoutePolicy => ({ all: p });

/** Routes that do not belong to the signed-in team member's account at all (sign-in, the hosted checkout, unsubscribe links, the face-verification link, the dev mailbox). */
export const PUBLIC_PREFIXES = ['/api/auth/', '/api/checkout/', '/api/marketing/', '/api/dev/', '/api/face/', '/api/geo/'] as const;

/** `METHOD /full/route/pattern` → who may call it. The pattern is the one Fastify matched (`:id` placeholders), without a trailing slash. */
export const ROUTE_POLICY: Readonly<Record<string, RoutePolicy>> = {
  // ── the person's own things
  'GET /api/health': 'self',
  'GET /api/account/pricing': 'self',
  'PATCH /api/account/profile': 'self',
  'POST /api/account/password': 'self',
  'POST /api/account/mfa/setup': 'self',
  'POST /api/account/mfa/enable': 'self',
  'POST /api/account/mfa/disable': 'self',
  'POST /api/account/mfa/backup-codes': 'self',
  'GET /api/account/mfa/status': 'self',
  'GET /api/account/sessions': 'self',
  'DELETE /api/account/sessions/:id': 'self',
  'POST /api/account/sessions/revoke-others': 'self',
  'GET /api/account/activity': 'self',
  'GET /api/account/marketing': 'self',
  'PUT /api/account/marketing': 'self',
  'GET /api/notifications': 'self',
  'POST /api/notifications/read-all': 'self',
  'POST /api/notifications/:id/read': 'self',
  // sale notifications on the phone (ADR-0045): the message carries the amount of a sale, so only people who may read payments can turn it on
  'GET /api/push/config': all('payments:read'),
  'PUT /api/push/subscription': all('payments:read'),
  'POST /api/push/unsubscribe': 'self', // anyone can always turn it OFF (also after losing the access)
  'POST /api/push/test': all('payments:read'),

  // ── meetings a user was invited to (ADR-0039): joining is every member's own business; what they can do there is decided by the meeting
  'GET /api/meet/invitations': 'self',
  'POST /api/meet/join': 'self',
  'GET /api/meet/peers/:peerId/events': 'self',
  'POST /api/meet/peers/:peerId/signal': 'self',
  'POST /api/meet/peers/:peerId/state': 'self',
  'POST /api/meet/peers/:peerId/chat': 'self',
  // files in the chat (ADR-0043): the meeting decides who may upload; any participant may download what was shared
  'POST /api/meet/peers/:peerId/files': 'self',
  'GET /api/meet/peers/:peerId/files/:fileId': 'self',
  'POST /api/meet/peers/:peerId/heartbeat': 'self',
  'POST /api/meet/peers/:peerId/leave': 'self',

  // ── the team
  'GET /api/team': all('team:manage'),
  'POST /api/team/invites': all('team:manage'),
  'POST /api/team/invites/:id/resend': all('team:manage'),
  'DELETE /api/team/invites/:id': all('team:manage'),
  'PATCH /api/team/members/:id': all('team:manage'),
  'POST /api/team/members/:id/remove': all('team:manage'),

  // ── payments
  // The overview carries recent payments and volumes: it is a payments view, so it needs payments:read (balances have their own route).
  'GET /api/overview': all('payments:read'),
  'GET /api/payments': all('payments:read'),
  'GET /api/payments/:id': all('payments:read'),
  'GET /api/pix-charges': all('payments:read'),
  'POST /api/payments/test': all('payments:create'),
  'POST /api/payments/:id/refund': all('payments:refund'),
  'POST /api/payment-sessions': all('payments:create'),

  // ── chargebacks (ADR-0029)
  'GET /api/chargebacks': all('chargebacks:read'),
  'GET /api/chargebacks/summary': all('chargebacks:read'),
  'GET /api/chargebacks/:id': all('chargebacks:read'),
  'POST /api/chargebacks/:id/respond': all('chargebacks:respond'),
  'POST /api/payments/:id/simulate-chargeback': all('chargebacks:respond'),

  // ── money
  'GET /api/balances': all('balances:read'),
  'GET /api/payouts': all('balances:read'),
  'GET /api/payouts/readiness': all('balances:read'),
  'GET /api/payouts/terms': all('balances:read'),
  'GET /api/payouts/pix-terms': all('balances:read'),
  // PIX OUT (ADR-0034): anyone who sees balances sees its state; switching it is also a withdrawal permission AND, in the handler, the OWNER's alone.
  'GET /api/pix-out': all('balances:read'),
  'POST /api/pix-out/switch': all('payouts:request'),
  'POST /api/payouts': all('payouts:request'),
  'POST /api/payouts/:id/cancel': all('payouts:request'),
  'GET /api/payout-accounts': all('wallets:read'),
  'POST /api/payout-accounts/requests': all('wallets:manage'),
  'POST /api/payout-accounts/requests/:id/confirm': all('wallets:manage'),
  'POST /api/payout-accounts/requests/:id/resend': all('wallets:manage'),
  'POST /api/payout-accounts/:id/remove': all('wallets:manage'),

  'GET /api/reserves/summary': all('balances:read'),

  // ── reports
  'GET /api/kpi': all('reports:read'),
  'GET /api/kpi/compare': all('reports:read'),
  'GET /api/kpi/customers': all('reports:read'),
  'GET /api/kpi/fees': all('reports:read'),
  'GET /api/kpi/payments': all('reports:read'),
  'GET /api/kpi/payouts': all('reports:read'),
  'GET /api/kpi/refunds': all('reports:read'),
  'GET /api/kpi/sales': all('reports:read'),

  // ── identity verification (the legal identity of the business; the old wallet routes under /api/kyc are wallets)
  'GET /api/kyc': all('verification:manage'),
  'PUT /api/kyc/business': all('verification:manage'),
  'PUT /api/kyc/details': all('verification:manage'),
  'POST /api/kyc/documents': all('verification:manage'),
  'GET /api/kyc/documents/:id/download': all('verification:manage'),
  'DELETE /api/kyc/documents/:id': all('verification:manage'),
  'POST /api/kyc/submit': all('verification:manage'),
  'POST /api/kyc/face/resend': all('verification:manage'),
  'POST /api/kyc/payout-accounts': all('wallets:manage'),
  'DELETE /api/kyc/payout-accounts/:id': all('wallets:manage'),

  // ── developers
  'GET /api/developers/keys': all('api_keys:manage'),
  'POST /api/developers/keys': all('api_keys:manage'),
  'DELETE /api/developers/keys/:id': all('api_keys:manage'),
  'GET /api/developers/webhooks': all('webhooks:read'),
  'GET /api/developers/webhooks/:id/deliveries': all('webhooks:read'),
  'GET /api/developers/webhooks/:id/deliveries/:deliveryId': all('webhooks:read'),
  'GET /api/developers/webhooks/:id/events/:eventId': all('webhooks:read'),
  'POST /api/developers/webhooks': all('webhooks:manage'),
  'PATCH /api/developers/webhooks/:id': all('webhooks:manage'),
  'DELETE /api/developers/webhooks/:id': all('webhooks:manage'),
  'POST /api/developers/webhooks/:id/test': all('webhooks:manage'),
  'POST /api/developers/webhooks/:id/rotate-secret': all('webhooks:manage'),
  'POST /api/developers/webhooks/:id/deliveries/:deliveryId/resend': all('webhooks:manage'),
};

const normalise = (url: string) => (url.length > 1 ? url.replace(/\/+$/, '') : url);
export const isPublicApiPath = (url: string) => PUBLIC_PREFIXES.some((p) => url.startsWith(p));

/** The policy of a route as the hook sees it (HEAD is read like GET). Exported for the test that lists every route. */
export function policyOf(method: string, pattern: string): { policy: RoutePolicy; how: 'table' | 'public' | 'default' } {
  const url = normalise(pattern);
  const listed = ROUTE_POLICY[`${method === 'HEAD' ? 'GET' : method} ${url}`];
  if (listed) return { policy: listed, how: 'table' };
  if (isPublicApiPath(url)) return { policy: 'self', how: 'public' };
  return { policy: 'owner', how: 'default' };
}

const denied = () => new AppError('forbidden', 'Your role does not include this. Ask the account owner for access.', 403);

const registries = new WeakMap<FastifyInstance, { method: string; url: string }[]>();
/** Every route of the dashboard API the server registered (method + pattern): what the access test walks through. */
export const registeredApiRoutes = (app: FastifyInstance): readonly { method: string; url: string }[] => registries.get(app) ?? [];

export function registerTeamAccess(app: FastifyInstance): void {
  const seen: { method: string; url: string }[] = [];
  registries.set(app, seen);
  app.addHook('onRoute', (r) => {
    if (!r.url.startsWith('/api/') && r.url !== '/api') return;
    for (const m of Array.isArray(r.method) ? r.method : [r.method])
      if (m !== 'HEAD' && m !== 'OPTIONS') seen.push({ method: m, url: normalise(r.url) });
  });

  app.addHook('preHandler', async (req: FastifyRequest) => {
    const a = req.auth;
    if (!a || a.user.team_role === 'owner') return;
    const pattern = req.routeOptions?.url;
    if (!pattern || !pattern.startsWith('/api/')) return; // not an API route we know (a 404): nothing to protect
    if (req.routeOptions.config?.realm === 'staff') return;
    const url = normalise(pattern);
    const rule = policyOf(req.method, url).policy;
    if (rule === 'self') return;
    if (rule === 'owner') throw denied();
    if ('all' in rule ? rule.all.every((p) => holdsPermission(a.permissions, p)) : holdsPermission(a.permissions, rule.any)) return;
    throw denied();
  });
}
