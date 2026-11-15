import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasPermission, ROLE_PERMISSIONS, STAFF_PERMISSIONS, STAFF_ROLES, type StaffRole } from '@cashew/shared';
import { Client, ORIGIN, approvedUser, makeApp, signedUp, type TestCtx } from './helpers.js';
import { livePayment, makeStaff, pendingMerchant, staffClient, staffLogin } from './admin-helpers.js';
import { buildIpAllowList, parseIpAllowList } from '../src/lib/ip-allowlist.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

describe('roles and permissions (the table everybody shares)', () => {
  it('support reads, reviewer also decides, admin does everything; nothing is granted by accident', () => {
    expect([...ROLE_PERMISSIONS.support].sort()).toEqual([
      'fees:read',
      'merchants:read',
      'payments:read',
      'payout_accounts:read',
      'payouts:read',
    ]);
    // the withdrawal desk (ADR-0017): everyone reads, reviewers and admins move money out, only admins change the terms
    expect(hasPermission('support', 'payouts:process')).toBe(false);
    expect(hasPermission('reviewer', 'payouts:read')).toBe(true);
    expect(hasPermission('reviewer', 'payouts:process')).toBe(true);
    expect(hasPermission('reviewer', 'payout_settings:manage')).toBe(false);
    expect(hasPermission('support', 'payout_settings:manage')).toBe(false);
    expect(hasPermission('reviewer', 'fees:read')).toBe(true);
    expect(hasPermission('reviewer', 'fees:manage')).toBe(false); // only admins change what merchants are charged
    expect(hasPermission('support', 'fees:manage')).toBe(false);
    expect(hasPermission('reviewer', 'kyc:review')).toBe(true);
    expect(hasPermission('reviewer', 'payout_accounts:review')).toBe(true);
    expect(hasPermission('reviewer', 'merchants:block')).toBe(true); // blocking is a review decision (ADR-0016)
    expect(hasPermission('support', 'merchants:block')).toBe(false);
    expect(hasPermission('reviewer', 'audit:read')).toBe(false);
    expect(hasPermission('reviewer', 'staff:manage')).toBe(false);
    expect(hasPermission('support', 'kyc:review')).toBe(false);
    expect([...ROLE_PERMISSIONS.admin].sort()).toEqual([...STAFF_PERMISSIONS].sort());
  });
});

describe('every route × every role', () => {
  // [method, url template, permission]. `:acct`, `:doc`, `:bank`, `:stf` are valid-looking ids of records that do not exist: an allowed role then
  // gets past the guards and ends at a 404/400 of its own, a refused role gets 403 `forbidden` before anything is looked up.
  const ROUTES: [string, string, (typeof STAFF_PERMISSIONS)[number]][] = [
    ['GET', '/api/admin/overview', 'merchants:read'],
    ['GET', '/api/admin/merchants', 'merchants:read'],
    ['GET', '/api/admin/merchants/:acct', 'merchants:read'],
    ['POST', '/api/admin/merchants/:acct/block', 'merchants:block'],
    ['POST', '/api/admin/merchants/:acct/unblock', 'merchants:block'],
    ['GET', '/api/admin/payments', 'payments:read'],
    ['GET', '/api/admin/verifications', 'kyc:review'],
    ['GET', '/api/admin/verifications/:acct', 'kyc:review'],
    ['GET', '/api/admin/verifications/:acct/documents/:doc/download', 'kyc:review'],
    ['POST', '/api/admin/verifications/:acct/approve', 'kyc:review'],
    ['POST', '/api/admin/verifications/:acct/reject', 'kyc:review'],
    ['GET', '/api/admin/payout-accounts', 'payout_accounts:read'],
    ['POST', '/api/admin/payout-accounts/:bank/approve', 'payout_accounts:review'],
    ['POST', '/api/admin/payout-accounts/:bank/reject', 'payout_accounts:review'],
    ['GET', '/api/admin/audit', 'audit:read'],
    ['GET', '/api/admin/staff', 'staff:manage'],
    ['POST', '/api/admin/staff/:stf/disable', 'staff:manage'],
    ['POST', '/api/admin/staff/:stf/enable', 'staff:manage'],
    ['GET', '/api/admin/fees/defaults', 'fees:read'],
    ['GET', '/api/admin/merchants/:acct/fees', 'fees:read'],
    ['GET', '/api/admin/fees/preview?method=card&currency=USD&amount=10000', 'fees:read'],
    ['PUT', '/api/admin/fees/rules', 'fees:manage'],
    ['DELETE', '/api/admin/fees/rules/fee_AAAAAAAAAAAAAAAAAAAAAA', 'fees:manage'],
    ['GET', '/api/admin/withdrawals', 'payouts:read'],
    ['GET', '/api/admin/withdrawals/:po', 'payouts:read'],
    ['POST', '/api/admin/withdrawals/:po/start', 'payouts:process'],
    ['POST', '/api/admin/withdrawals/:po/paid', 'payouts:process'],
    ['POST', '/api/admin/withdrawals/:po/failed', 'payouts:process'],
    ['POST', '/api/admin/withdrawals/:po/address', 'payouts:process'],
    ['GET', '/api/admin/payout-settings', 'payouts:read'],
    ['PUT', '/api/admin/payout-settings', 'payout_settings:manage'],
    ['GET', '/api/admin/merchants/:acct/payout-terms', 'payouts:read'],
    ['PUT', '/api/admin/merchants/:acct/payout-terms', 'payout_settings:manage'],
    // the payment provider's keys (ADR-0019): administrators only, nobody else sees even the status
    ['GET', '/api/admin/acquirer', 'acquirer:read'],
    ['PUT', '/api/admin/acquirer/stripe/test', 'acquirer:manage'],
    ['POST', '/api/admin/acquirer/stripe/test/verify', 'acquirer:manage'],
    ['DELETE', '/api/admin/acquirer/stripe/test', 'acquirer:manage'],
  ];
  const fill = (u: string) =>
    u
      .replace(':acct', 'acct_AAAAAAAAAAAAAAAAAAAAAA')
      .replace(':doc', 'doc_AAAAAAAAAAAAAAAAAAAAAA')
      .replace(':bank', 'bank_AAAAAAAAAAAAAAAAAAAAAA')
      .replace(':stf', 'stf_AAAAAAAAAAAAAAAAAAAAAA')
      .replace(':po', 'po_AAAAAAAAAAAAAAAAAAAAAA');
  type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
  const body = (url: string) =>
    url.endsWith('/reject') || url.endsWith('/block') || url.endsWith('/failed')
      ? { reason: 'Not enough information.' }
      : url.endsWith('/paid')
        ? { txHash: 'ab'.repeat(32) }
        : url.endsWith('/payout-settings')
          ? {
              feeUsd: 500,
              minUsd: 10_000,
              minEur: 10_000,
              maxWithdrawalUsd: 5_000_000,
              maxDailyUsd: 10_000_000,
              walletCooloffHours: 0,
              securityPauseHours: 0,
            }
          : url.endsWith('/payout-terms')
            ? { feeUsd: null, maxWithdrawalUsd: null, maxDailyUsd: null }
            : {};

  it('signed out: 401 everywhere', async () => {
    const c = new Client(t.app);
    for (const [m, url] of ROUTES) {
      const r = await c.req(m as Method, fill(url), m === 'POST' || m === 'PUT' ? body(url) : undefined);
      expect(r.status, `${m} ${url}`).toBe(401);
    }
  });

  for (const role of STAFF_ROLES) {
    it(`${role}: allowed exactly where the permission table says`, async () => {
      const { c } = await staffClient(t, role);
      for (const [m, url, perm] of ROUTES) {
        const r = await c.req(m as Method, fill(url), m === 'POST' || m === 'PUT' ? body(url) : undefined);
        const allowed = hasPermission(role as StaffRole, perm);
        if (allowed) expect([401, 403], `${role} ${m} ${url}`).not.toContain(r.status);
        else {
          expect(r.status, `${role} ${m} ${url}`).toBe(403);
          expect(r.body.error.code).toBe('forbidden');
        }
      }
    });
  }

  it('a decision also needs a recent authenticator code, even for a role that may decide', async () => {
    const s = await makeStaff(t, 'reviewer');
    const { c } = await staffLogin(t, s);
    await t.db.run('UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?', new Date(Date.now() - 10 * 60_000).toISOString(), s.id);
    for (const url of [
      '/api/admin/verifications/acct_AAAAAAAAAAAAAAAAAAAAAA/approve',
      '/api/admin/verifications/acct_AAAAAAAAAAAAAAAAAAAAAA/reject',
      '/api/admin/payout-accounts/bank_AAAAAAAAAAAAAAAAAAAAAA/approve',
      '/api/admin/payout-accounts/bank_AAAAAAAAAAAAAAAAAAAAAA/reject',
      '/api/admin/merchants/acct_AAAAAAAAAAAAAAAAAAAAAA/block',
      '/api/admin/merchants/acct_AAAAAAAAAAAAAAAAAAAAAA/unblock',
      '/api/admin/withdrawals/po_AAAAAAAAAAAAAAAAAAAAAA/start',
      '/api/admin/withdrawals/po_AAAAAAAAAAAAAAAAAAAAAA/paid',
      '/api/admin/withdrawals/po_AAAAAAAAAAAAAAAAAAAAAA/failed',
      '/api/admin/withdrawals/po_AAAAAAAAAAAAAAAAAAAAAA/address',
    ]) {
      const r = await c.post(url, { reason: 'No.' });
      expect(r.status, url).toBe(403);
      expect(r.body.error.code).toBe('recent_auth_required');
    }
  });

  it('refuses ids of the wrong shape with a plain 404 (nothing reaches the database)', async () => {
    const { c } = await staffClient(t, 'admin');
    for (const id of [
      'x',
      "acct_'; DROP TABLE accounts;--",
      'acct_../../etc/passwd',
      'acct_%00',
      'ACCT_AAAAAAAAAAAAAAAAAAAAAA',
      'a'.repeat(80),
    ]) {
      const e = encodeURIComponent(id);
      for (const url of [
        `/api/admin/merchants/${e}`,
        `/api/admin/verifications/${e}`,
        `/api/admin/verifications/${e}/documents/doc_AAAAAAAAAAAAAAAAAAAAAA/download`,
      ]) {
        const r = await c.get(url);
        expect(r.status, url).toBe(404);
      }
    }
    expect(Number((await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM accounts'))!.n)).toBeGreaterThanOrEqual(0);
  });
});

describe('two realms, no crossing', () => {
  it('a merchant session does not authenticate on the staff API, and does not demand its CSRF token from staff requests', async () => {
    const m = await signedUp(t);
    const merchantCookie = m.c.cookie!;
    const r = await t.app.inject({ method: 'GET', url: '/api/admin/auth/session', headers: { cookie: merchantCookie } });
    expect(r.statusCode).toBe(401);
    // a staff POST made with a merchant cookie is judged as an anonymous one: Origin only, no merchant CSRF (403 csrf_invalid) in the way
    const out = await t.app.inject({
      method: 'POST',
      url: '/api/admin/auth/logout',
      headers: { cookie: merchantCookie, origin: ORIGIN },
      payload: {},
    });
    expect(out.statusCode).toBe(200);
    // the merchant session itself is untouched by a staff call
    expect((await m.c.get('/api/auth/session')).status).toBe(200);
    for (const url of ['/api/admin/overview', '/api/admin/merchants', '/api/admin/audit', '/api/admin/staff']) {
      expect((await t.app.inject({ method: 'GET', url, headers: { cookie: merchantCookie } })).statusCode, url).toBe(401);
    }
    // even if the merchant token is presented under the staff cookie name
    const token = merchantCookie.split('=')[1];
    expect((await t.app.inject({ method: 'GET', url: '/api/admin/overview', headers: { cookie: `cw_admin=${token}` } })).statusCode).toBe(
      401,
    );
  });

  it('a staff session does not authenticate on the merchant API (under either cookie name)', async () => {
    const { c, session } = await staffClient(t, 'admin');
    const token = c.cookie!.split('=')[1];
    for (const url of ['/api/auth/session', '/api/kyc', '/api/payments', '/api/developers/keys']) {
      for (const cookie of [c.cookie!, `cw_sid=${token}`]) {
        const r = await t.app.inject({ method: 'GET', url, headers: { cookie } });
        expect(r.statusCode, `${url} ${cookie.split('=')[0]}`).toBe(401);
      }
    }
    // the staff CSRF token is worthless on the merchant API
    const post = await t.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: `cw_sid=${token}`, origin: ORIGIN, 'x-csrf-token': session.csrfToken },
      payload: {},
    });
    expect(post.statusCode).toBe(200); // origin-only and anonymous: nothing was revoked, nobody was signed in
    expect((await c.get('/api/admin/auth/session')).status).toBe(200); // and the staff session survived
  });

  it('both cookies in one browser: each API sees only its own', async () => {
    const m = await signedUp(t);
    const { c } = await staffClient(t, 'support');
    const both = `${m.c.cookie}; ${c.cookie}`;
    const a = await t.app.inject({ method: 'GET', url: '/api/auth/session', headers: { cookie: both } });
    const b = await t.app.inject({ method: 'GET', url: '/api/admin/auth/session', headers: { cookie: both } });
    expect(a.statusCode).toBe(200);
    expect(JSON.parse(a.body).user.email).toBe(m.email);
    expect(b.statusCode).toBe(200);
    expect(JSON.parse(b.body).staff.role).toBe('support');
    // a staff POST with BOTH cookies and only the staff CSRF token works (the merchant CSRF is not consulted)
    const staffCsrf = JSON.parse(b.body).csrfToken as string;
    const ok = await t.app.inject({
      method: 'POST',
      url: '/api/admin/auth/logout',
      headers: { cookie: both, origin: ORIGIN, 'x-csrf-token': staffCsrf },
      payload: {},
    });
    expect(ok.statusCode).toBe(200);
    // and a merchant POST with both cookies and only the merchant token works
    const mc = await t.app.inject({
      method: 'POST',
      url: '/api/auth/reauth',
      headers: { cookie: both, origin: ORIGIN, 'x-csrf-token': m.session.csrfToken },
      payload: { password: m.password },
    });
    expect(mc.statusCode).toBe(200);
  });

  it('staff are never merchants: a staff e-mail cannot sign in on the merchant API, and merchant users have no staff row', async () => {
    const s = await makeStaff(t);
    const r = await new Client(t.app).post('/api/auth/login', { email: s.email, password: s.password });
    expect(r.status).toBe(401);
    const m = await approvedUser(t);
    expect(await t.db.one('SELECT 1 FROM staff_users WHERE lower(email) = lower(?)', m.email)).toBeFalsy();
  });
});

describe('response headers', () => {
  it('every staff response is uncacheable and tells search engines to stay away; so does the /admin page', async () => {
    const { c } = await staffClient(t, 'admin');
    for (const url of ['/api/admin/overview', '/api/admin/auth/session', '/api/admin/merchants', '/api/admin/nothing-here']) {
      const r = await c.get(url);
      expect(r.headers['cache-control'], url).toBe('no-store');
      expect(r.headers['x-robots-tag'], url).toBe('noindex, nofollow');
    }
    const unauth = await t.app.inject({ method: 'GET', url: '/api/admin/overview' });
    expect(unauth.headers['x-robots-tag']).toBe('noindex, nofollow');
    for (const url of ['/admin', '/admin/payments']) {
      const page = await t.app.inject({ method: 'GET', url });
      expect(page.headers['x-robots-tag'], url).toBe('noindex, nofollow');
    }
    const other = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(other.headers['x-robots-tag']).toBeUndefined();
  });
});

describe('ADMIN_ALLOWED_IPS', () => {
  it('parses IPs and CIDR ranges and refuses anything else (without echoing it)', () => {
    expect(parseIpAllowList(undefined)).toEqual({ entries: [] });
    expect(parseIpAllowList('  ')).toEqual({ entries: [] });
    expect(parseIpAllowList('203.0.113.7, 198.51.100.0/24 ,2001:db8::/32')).toEqual({
      entries: ['203.0.113.7', '198.51.100.0/24', '2001:db8::/32'],
    });
    for (const bad of ['nope', '1.2.3.4/33', '1.2.3.4/x', '::1/129', '1.2.3.4/8/9', '1.2.3.4,', '999.1.1.1', '*', '0.0.0.0/-1'])
      expect(parseIpAllowList(bad), bad).toHaveProperty('problem');
    expect(JSON.stringify(parseIpAllowList('secret-value-here'))).not.toContain('secret-value-here');
    expect(parseIpAllowList(Array.from({ length: 51 }, (_, i) => `10.0.0.${i}`).join(','))).toHaveProperty('problem');
  });

  it('matches addresses, ranges, IPv6 and IPv4-mapped IPv6; an empty list allows everyone', () => {
    const ok = buildIpAllowList(['203.0.113.7', '198.51.100.0/24', '2001:db8::/32']);
    for (const ip of ['203.0.113.7', '198.51.100.200', '::ffff:203.0.113.7', '2001:db8:1::5']) expect(ok(ip), ip).toBe(true);
    for (const ip of ['203.0.113.8', '198.51.101.1', '2001:db9::1', 'not-an-ip', '', '::1']) expect(ok(ip), ip).toBe(false);
    expect(buildIpAllowList([])('anything')).toBe(true);
  });

  it('a stranger gets the very same 404 as for a route that does not exist, before any authentication; the allowed address works', async () => {
    const guarded = await makeApp({ ADMIN_ALLOWED_IPS: '203.0.113.0/24' });
    try {
      const s = await makeStaff(guarded);
      const ok = await staffLogin(guarded, s, { ip: '203.0.113.9' });
      expect((await ok.c.get('/api/admin/overview')).status).toBe(200);

      const stranger = new Client(guarded.app, { ip: '198.51.100.1' });
      const spoof = await guarded.app.inject({
        method: 'GET',
        url: '/api/admin/overview',
        remoteAddress: '198.51.100.1',
        headers: { 'x-forwarded-for': '203.0.113.9' }, // TRUST_PROXY is off: the header changes nothing
      });
      expect(spoof.statusCode).toBe(404);
      const answers = [
        await stranger.post('/api/admin/auth/login', { email: s.email, password: s.password }),
        await stranger.get('/api/admin/overview'),
        await stranger.get('/api/admin/auth/session'),
      ];
      const nowhere = await new Client(guarded.app, { ip: '198.51.100.1' }).get('/api/admin/does-not-exist');
      for (const a of answers) {
        expect(a.status).toBe(404);
        expect(a.body.error).toMatchObject({ code: 'not_found', message: 'Not found.' });
        expect(a.setCookie).toEqual([]);
      }
      expect(nowhere.status).toBe(404);
      expect(Object.keys(answers[0]!.body.error).sort()).toEqual(Object.keys(nowhere.body.error).sort());
      // even a valid staff session cookie is useless from the wrong address
      const hijack = await guarded.app.inject({
        method: 'GET',
        url: '/api/admin/overview',
        remoteAddress: '198.51.100.1',
        headers: { cookie: ok.c.cookie! },
      });
      expect(hijack.statusCode).toBe(404);
      // the merchant API is not affected
      expect((await stranger.get('/api/health')).status).toBe(200);
      // nothing was written for the stranger (no failed-login row, no audit)
      expect(await guarded.db.one("SELECT 1 FROM audit_log WHERE type = 'admin.login.failed'")).toBeFalsy();
    } finally {
      await guarded.app.close();
    }
  });

  it('an invalid value stops the server from starting', async () => {
    await expect(makeApp({ ADMIN_ALLOWED_IPS: 'not an ip' })).rejects.toThrow(/ADMIN_ALLOWED_IPS/);
  });
});

describe('nothing secret ever leaves the API', () => {
  it('no password hash, authenticator secret, bank detail, session token or CSRF secret in any staff response', async () => {
    const m = await pendingMerchant(t);
    await livePayment(t, m.accountId);
    const admin = await makeStaff(t, 'admin');
    const other = await makeStaff(t, 'support');
    const { c, session } = await staffLogin(t, admin);
    await staffLogin(t, other); // a second staff member with a live session

    const secrets = [
      ...(await t.db.all<{ v: string }>('SELECT password_hash AS v FROM staff_users UNION SELECT mfa_secret_enc FROM staff_users')).map(
        (r) => r.v,
      ),
      ...(await t.db.all<{ v: string }>('SELECT password_hash AS v FROM users UNION SELECT details_enc FROM bank_accounts')).map(
        (r) => r.v,
      ),
      ...(await t.db.all<{ v: string }>('SELECT id AS v FROM staff_sessions UNION SELECT csrf_secret FROM staff_sessions')).map((r) => r.v),
      admin.secret,
      other.secret,
      admin.password,
      c.cookie!.split('=')[1]!,
      'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', // the merchant's wallet address
      'argon2',
    ];
    const urls = [
      '/api/admin/overview',
      '/api/admin/merchants',
      `/api/admin/merchants/${m.accountId}`,
      '/api/admin/payments',
      '/api/admin/verifications',
      '/api/admin/payout-accounts',
      '/api/admin/withdrawals',
      '/api/admin/payout-settings',
      '/api/admin/audit?limit=100',
      '/api/admin/staff',
    ];
    const { stepUp } = await import('./admin-helpers.js');
    await stepUp(t, c, admin);
    const detail = await c.get(`/api/admin/verifications/${m.accountId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.payoutAccounts[0].label).toBe('Tron (TRC20) · TR7NHq…Lj6t');
    const bodies = [JSON.stringify(detail.body)];
    for (const url of urls) {
      const r = await c.get(url);
      expect(r.status, url).toBe(200);
      bodies.push(JSON.stringify(r.body));
    }
    const all = bodies.join('\n');
    for (const s of secrets) expect(all.includes(s), `leaked: ${s.slice(0, 6)}…`).toBe(false);
    expect(all).not.toMatch(/password_hash|mfa_secret|details_enc|csrf_secret|passwordHash/);
    // the session's own CSRF token is delivered on the session endpoints only
    expect(all.includes(session.csrfToken)).toBe(false);
  });
});
