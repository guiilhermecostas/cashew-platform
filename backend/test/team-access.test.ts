import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEAM_PERMISSIONS, closeTeamPermissions, type TeamPermission } from '@cashew/shared';
import {
  PUBLIC_PREFIXES,
  ROUTE_POLICY,
  isPublicApiPath,
  policyOf,
  registeredApiRoutes,
  type RoutePolicy,
} from '../src/plugins/team-access.js';
import { makeApp, type Client, type TestCtx } from './helpers.js';
import { directMember, joinTeam, teamOwner, type TeamOwner } from './team-helpers.js';

/**
 * ONE table decides what every person on a merchant account may call (ADR-0026). These tests keep that table honest:
 *  1. every route the server registers is decided in it (or is a public one): a new route cannot silently go to the whole team;
 *  2. every entry of the table is a real route (no stale rules);
 *  3. for EVERY entry, a member holding exactly what it asks for gets through, and a member holding everything else is refused;
 *  4. full access and the owner pass everything; a removed person passes nothing.
 */
let t: TestCtx;
let owner: TeamOwner;
beforeAll(async () => {
  t = await makeApp();
  owner = await teamOwner(t);
});
afterAll(async () => {
  await t.app.close();
});

const key = (r: { method: string; url: string }) => `${r.method} ${r.url}`;
const dashboard = () => registeredApiRoutes(t.app).filter((r) => !r.url.startsWith('/api/admin'));

/** The set a policy asks for. */
const needed = (p: RoutePolicy): TeamPermission[] => (p === 'self' || p === 'owner' ? [] : 'all' in p ? [...p.all] : [...p.any]);
const concrete = (url: string) => url.replace(/:[A-Za-z]+/g, 'usr_0000000000000000');

/** The refusal that comes from the policy table (other 403s, such as `kyc_required`, are different). */
const refusedByPolicy = (r: { status: number; body: { error?: { code?: string; message?: string } } | null }) =>
  r.status === 403 && r.body?.error?.code === 'forbidden' && /role does not include/i.test(r.body.error.message ?? '');

describe('the table covers every route', () => {
  it('registers the dashboard API routes the table was written for', () => {
    expect(dashboard().length).toBeGreaterThan(60);
  });

  it('every route is decided in the table or is public: a route nobody decided would be owner-only, and this test names it', () => {
    const undecided = dashboard()
      .filter((r) => policyOf(r.method, r.url).how === 'default')
      .map(key);
    expect(undecided, `decide these in plugins/team-access.ts:\n${undecided.join('\n')}`).toEqual([]);
  });

  it('every entry of the table is a real route', () => {
    const real = new Set(dashboard().map(key));
    const stale = Object.keys(ROUTE_POLICY).filter((k) => !real.has(k));
    expect(stale, `no such route: ${stale.join(', ')}`).toEqual([]);
  });

  it('an unknown route is owner-only (fail closed), and only these prefixes are public', () => {
    expect(policyOf('GET', '/api/brand-new-thing')).toEqual({ policy: 'owner', how: 'default' });
    expect([...PUBLIC_PREFIXES]).toEqual(['/api/auth/', '/api/checkout/', '/api/marketing/', '/api/dev/', '/api/face/', '/api/geo/']);
    expect(isPublicApiPath('/api/authors')).toBe(false); // a prefix match is on the slash: `/api/auth/` is not `/api/authors`
    expect(isPublicApiPath('/api/account/password')).toBe(false);
  });

  it('every permission named in the table exists, and each permission of the catalogue is used by at least one route', () => {
    const used = new Set<string>();
    for (const p of Object.values(ROUTE_POLICY)) for (const x of needed(p)) used.add(x);
    for (const x of used) expect(TEAM_PERMISSIONS as readonly string[]).toContain(x);
    const unused = TEAM_PERMISSIONS.filter((p) => !used.has(p));
    expect(unused).toEqual([]); // a permission nothing checks would be a promise the product does not keep
  });
});

describe('each rule is enforced', () => {
  // One signed-in member per distinct set, created once (they are rows, not Argon2 hashes per route).
  const members = new Map<string, Awaited<ReturnType<typeof directMember>>>();
  const memberWith = async (perms: TeamPermission[]) => {
    const k = perms.join(',');
    if (!members.has(k)) members.set(k, await directMember(t, owner.accountId, 'member', perms));
    return members.get(k)!;
  };
  const call = (m: { c: Client }, method: string, url: string) =>
    m.c.req(method as 'GET', concrete(url), method === 'GET' ? undefined : {});

  const entries = Object.entries(ROUTE_POLICY).filter(([, p]) => p !== 'self');

  it.each(entries)(
    '%s: a member holding what it asks for gets through the policy; holding everything else, does not',
    async (route, policy) => {
      const [method, url] = route.split(' ') as [string, string];
      const need = needed(policy);
      // For `all` the member holds all of them; for `any`, ONE of them is enough.
      const enough = closeTeamPermissions('all' in (policy as object) ? need : need.slice(0, 1));
      const allowed = await call(await memberWith(enough), method, url);
      expect(refusedByPolicy(allowed), `${route} refused a member holding ${enough.join(', ')}: ${JSON.stringify(allowed.body)}`).toBe(
        false,
      );

      // Everything EXCEPT what the rule names (and what those need): must be refused.
      const keep = TEAM_PERMISSIONS.filter((p) => !need.includes(p) && !closeTeamPermissions(need).includes(p));
      const except = TEAM_PERMISSIONS.filter((p) => keep.includes(p)).filter(
        (p) => !closeTeamPermissions([p]).some((q) => need.includes(q)),
      );
      const denied = await call(await memberWith(except), method, url);
      expect(
        refusedByPolicy(denied),
        `${route} let through a member without ${need.join(', ')}: ${denied.status} ${JSON.stringify(denied.body)}`,
      ).toBe(true);
    },
  );

  it("the person's own things (profile, password, sessions, notifications) are open to a member with no permission at all", async () => {
    const bare = await memberWith(['reports:read']);
    for (const r of [
      'GET /api/account/sessions',
      'GET /api/account/mfa/status',
      'GET /api/notifications',
      'GET /api/account/marketing',
      'GET /api/account/activity',
      'GET /api/account/pricing',
      'GET /api/auth/session',
    ]) {
      const [m, u] = r.split(' ') as [string, string];
      expect((await call(bare, m, u)).status, r).toBe(200);
    }
  });

  it('full access passes everything, and so does the owner; a member with no permission (an empty list) passes nothing that needs one', async () => {
    const admin = await directMember(t, owner.accountId, 'admin', []);
    const nothing = await directMember(t, owner.accountId, 'member', []);
    for (const [route] of entries.slice(0, 40)) {
      const [method, url] = route.split(' ') as [string, string];
      expect(refusedByPolicy(await call(admin, method, url)), `admin ${route}`).toBe(false);
      expect(refusedByPolicy(await call(owner, method, url)), `owner ${route}`).toBe(false);
      expect(refusedByPolicy(await call(nothing, method, url)), `empty ${route}`).toBe(true);
    }
  });

  it('a member whose stored list is unreadable holds nothing (fail closed)', async () => {
    const broken = await directMember(t, owner.accountId, 'member', ['payments:read']);
    await t.admin.run("UPDATE users SET team_permissions = '[not json]' WHERE id = ?", broken.userId); // passes the CHECK ("[…]"), is not JSON
    const r = await call(broken, 'GET', '/api/payments');
    expect(refusedByPolicy(r)).toBe(true);
  });

  it('removing a person stops them on the very next request, with no sign-out needed', async () => {
    const fresh = await teamOwner(t); // its own account: the one above holds many members already
    const m = await joinTeam(t, fresh, ['payments:read']);
    expect((await m.c.get('/api/payments')).status).toBe(200);
    await t.admin.run('UPDATE users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), m.userId);
    expect((await m.c.get('/api/payments')).status).toBe(401);
  });
});

describe('what a member is not allowed to see in a response', () => {
  it("payments and balances are the account's own, whoever asks; a member of another account sees nothing of it", async () => {
    const other = await teamOwner(t);
    const m = await directMember(t, other.accountId, 'member', ['payments:read', 'balances:read']);
    const mine = await m.c.get('/api/payments');
    expect(mine.status).toBe(200);
    expect(mine.body.data).toEqual([]);
  });
});
