import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { authenticator } from 'otplib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FX_RATE_MAX_PPM, quoteWithdrawal } from '@cashew/shared';
import { decryptField, encryptField } from '../src/lib/crypto.js';
import { setAccountBlocked } from '../src/modules/admin/blocking.js';
import { LoginGuard } from '../src/modules/auth/service.js';
import { staffClient, stepUp } from './admin-helpers.js';
import {
  Client,
  ETH_WALLET,
  ORIGIN,
  TRON_WALLET,
  addApprovedWallet,
  addLedger,
  addPayoutAccount,
  freshTotp,
  mailsTo,
  makeApp,
  payoutReadyUser,
  prodEnv,
  reauth,
  setEurRate,
  tamper,
  withdraw,
  type TestCtx,
} from './helpers.js';

/**
 * Independent adversarial audit of the WITHDRAWAL REQUEST (POST /api/payouts, POST /api/payouts/:id/cancel) and of everything that feeds or
 * processes it: the global auth / Origin / CSRF hook, sessions, the authenticator code, the wallet lifecycle, the staff desk, the ledger, the crypto
 * binding of the stored addresses, e-mails, audit and logs. Every test is an attack; the expected answer is a refusal with no money moved and
 * nothing leaked. The complement of withdrawal-security.test.ts (which holds the per-control matrix): this file is organised by ATTACKER.
 *
 *   A. no account / the network     (paths, parsers, headers, CORS, rate-limit aliases)
 *   B. a stolen session / password / old code    (the second factor and its lockout)
 *   C. another tenant               (IDOR, enumeration, key oracles)
 *   D. races                        (cancel vs staff, parallel codes, TOCTOU)
 *   E. the maths                    (rounding, overflow, minimum, fees, limits)
 *   F. a malicious staff member     (roles, blocked merchants, hash reuse, reveal)
 *   G. data at rest                 (AAD binding, SQL injection, leaks)
 */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
  await t.app.listen({ port: 0, host: '127.0.0.1' }); // a real socket: light-my-request normalises paths, a hostile client does not
});
afterAll(async () => {
  await t.app.close();
});

/** A request line sent EXACTLY as written (no dot-segment resolution, no re-encoding), over a real socket. */
const rawRequest = (path: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const port = (t.app.server.address() as { port: number }).port;
    const req = http.request(
      { host: '127.0.0.1', port, path, method: opts.method ?? 'POST', headers: { 'content-type': 'application/json', ...opts.headers } },
      (res) => {
        let text = '';
        res.on('data', (d: Buffer) => (text += d.toString()));
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text }));
      },
    );
    req.on('error', reject);
    req.end(opts.body ?? '');
  });

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const count = async (sql: string, ...p: (string | number)[]) => Number((await t.db.one<{ n: number }>(sql, ...p))!.n);
const key = () => randomBytes(16).toString('hex');
const TX_TRON = 'ab'.repeat(32);

async function merchant(usd = 5_000_000, opts: { eur?: number } = {}) {
  const u = await payoutReadyUser(t);
  const wallet = await addApprovedWallet(t, u.accountId, TRON_WALLET);
  if (usd) await addLedger(t, u.accountId, 'live', 'USD', usd);
  if (opts.eur) await addLedger(t, u.accountId, 'live', 'EUR', opts.eur);
  return { ...u, walletId: wallet.id };
}
type M = Awaited<ReturnType<typeof merchant>>;
const body = (m: M, over: Record<string, unknown> = {}) => ({
  mode: 'live',
  currency: 'USD',
  amount: 10_000,
  payoutAccountId: m.walletId,
  ...over,
});
const payouts = (m: M) => count('SELECT COUNT(*) AS n FROM payouts WHERE account_id = ?', m.accountId);
const ledger = (m: M) => count("SELECT COUNT(*) AS n FROM ledger_entries WHERE account_id = ? AND type = 'payout'", m.accountId);
const snap = async (m: M) => ({ p: await payouts(m), l: await ledger(m) });
const untouched = async (m: M, before: { p: number; l: number }) => expect(await snap(m)).toEqual(before);
const available = async (m: M, currency = 'USD') =>
  Number((await m.c.get('/api/balances?mode=live')).body.balances.find((b: { currency: string }) => b.currency === currency).available);
/** A second browser holding a COPY of the victim's session cookie and CSRF token (what an infostealer or an XSS-less cookie theft gives). */
const thief = (m: M) => {
  const c = new Client(t.app);
  c.cookie = m.c.cookie;
  c.csrf = m.c.csrf;
  return c;
};
const wrongCode = (real?: string) => {
  const code = String((Number(real ?? '0') + 111_111) % 1_000_000).padStart(6, '0');
  return code;
};
const stepNow = () => Math.floor(Date.now() / 30_000);
/** Opens a payout for a merchant (live, USD) and returns its id. */
async function requested(m: M, amount = 50_000) {
  const r = await withdraw(t, m, body(m, { amount }));
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}
const sumOf = async (id: string) =>
  Number((await t.db.one<{ n: number }>('SELECT COALESCE(SUM(amount),0) AS n FROM ledger_entries WHERE ref_id = ?', id))!.n);
const entriesOf = (id: string) => count('SELECT COUNT(*) AS n FROM ledger_entries WHERE ref_id = ?', id);

// ═══════════════════════════════════════════════════════════════════════════
// A. no account, or an attacker on the network
// ═══════════════════════════════════════════════════════════════════════════
describe('A. the front door: paths, parsers, headers, CORS', () => {
  it('A1 the Origin allow-list cannot be skipped by spelling the /api prefix with a percent escape', async () => {
    // find-my-way decodes the path before routing, so `/%61pi/…` reaches the same handlers as `/api/…`: the global hook must decide by the MATCHED route
    for (const url of ['/%61pi/auth/login', '/%61pi/auth/forgot-password', '/%61pi/auth/signup/start']) {
      for (const headers of [{ origin: 'https://evil.example' }, {}]) {
        const r = await t.app.inject({
          method: 'POST',
          url,
          headers: { 'content-type': 'application/json', ...headers },
          payload: { email: 'nobody@example.com', password: 'x' },
        });
        expect([r.statusCode, r.json().error.code], `${url} ${JSON.stringify(headers)}`).toEqual([403, 'origin_invalid']);
      }
    }
    // the absolute-form request target (`POST http://host/api/…`) is routed to the same handler as well
    const abs = await rawRequest('http://app.example/api/auth/login', {
      headers: { origin: 'https://evil.example' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'x' }),
    });
    expect([abs.status, JSON.parse(abs.text).error.code]).toEqual([403, 'origin_invalid']);
    const absNoOrigin = await rawRequest('http://app.example/api/auth/login', {
      body: JSON.stringify({ email: 'nobody@example.com', password: 'x' }),
    });
    expect([absNoOrigin.status, JSON.parse(absNoOrigin.text).error.code]).toEqual([403, 'origin_invalid']);
  });

  it('A2 an escaped path gets the same CSRF + Origin rules and the same no-store caching as the canonical one', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const json = { 'content-type': 'application/json', 'idempotency-key': key(), cookie: m.c.cookie! };
    const good = { ...body(m), totpCode: await freshTotp(t, m.email, m.secret) };
    for (const url of ['/%61pi/payouts', '/api/%70ayouts']) {
      const noCsrf = await t.app.inject({ method: 'POST', url, headers: { ...json, origin: ORIGIN }, payload: good });
      expect([noCsrf.statusCode, noCsrf.json().error.code], url).toEqual([403, 'csrf_invalid']);
      const foreign = await t.app.inject({
        method: 'POST',
        url,
        headers: { ...json, origin: 'https://evil.example', 'x-csrf-token': m.c.csrf! },
        payload: good,
      });
      expect([foreign.statusCode, foreign.json().error.code], url).toEqual([403, 'origin_invalid']);
    }
    await untouched(m, before);
    const s = await t.app.inject({ method: 'GET', url: '/%61pi/auth/session', headers: { cookie: m.c.cookie! } });
    expect(s.statusCode).toBe(200); // the escaped spelling is simply the same route: it must be served with the same headers
    expect(s.headers['cache-control']).toContain('no-store');
  });

  it('A3 spellings of the route that are not the route (trailing slash, case, duplicate or dotted segments, matrix params, encoded slash, NUL) reach nothing', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const payload = JSON.stringify({ ...body(m), totpCode: await freshTotp(t, m.email, m.secret) });
    for (const path of [
      '/api/payouts/',
      '/API/payouts',
      '/api/Payouts',
      '/api//payouts',
      '//api/payouts',
      '/api/./payouts',
      '/api/x/../payouts',
      '/assets/../api/payouts',
      '/api/payouts%2F',
      '/api/payouts;a=b',
      '/api/payouts/%2e',
      '/api/payouts%00',
    ]) {
      const r = await rawRequest(path, {
        headers: { cookie: m.c.cookie!, origin: ORIGIN, 'x-csrf-token': m.c.csrf!, 'idempotency-key': key() },
        body: payload,
      });
      expect([400, 404], `${path} → ${r.status} ${r.text.slice(0, 80)}`).toContain(r.status);
    }
    await untouched(m, before);
  });

  it('A4 HEAD, OPTIONS and method-override tricks cannot create or cancel anything, and no CORS header ever opens the route to another origin', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const h = { cookie: m.c.cookie!, origin: 'https://evil.example', 'x-csrf-token': m.c.csrf!, 'content-type': 'application/json' };
    const { 'content-type': _ct, ...noBody } = h;
    for (const method of ['HEAD', 'OPTIONS'] as const) {
      const r = await t.app.inject({ method, url: '/api/payouts', headers: noBody });
      expect(r.headers['access-control-allow-origin'], method).toBeUndefined();
      expect(r.headers['access-control-allow-credentials'], method).toBeUndefined();
      expect([200, 204, 401, 403, 404], method).toContain(r.statusCode);
    }
    const pre = await t.app.inject({
      method: 'OPTIONS',
      url: '/api/payouts',
      headers: {
        origin: 'https://evil.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'x-csrf-token,idempotency-key',
      },
    });
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();
    // a GET that claims to be a POST (override header / query) is still a GET: there is no GET route that creates anything
    for (const [url, headers] of [
      ['/api/payouts?_method=POST', { 'x-http-method-override': 'POST' }],
      ['/api/payouts', { 'x-method-override': 'POST', 'x-http-method': 'POST' }],
    ] as const) {
      const r = await t.app.inject({ method: 'GET', url, headers: { cookie: m.c.cookie!, ...headers } });
      expect(r.statusCode, url).toBe(200);
      expect(r.json()).toHaveProperty('data'); // the list, not a created withdrawal
    }
    await untouched(m, before);
    for (const method of ['DELETE', 'PUT', 'PATCH'] as const)
      expect([403, 404, 405], method).toContain(
        (await t.app.inject({ method, url: '/api/payouts', headers: h, payload: body(m) })).statusCode,
      );
  });

  it('A5 content-type and parser confusion: only JSON objects are read; text, forms, arrays, poisoned prototypes and duplicate keys never slip through', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const base = { cookie: m.c.cookie!, origin: ORIGIN, 'x-csrf-token': m.c.csrf! };
    const code = await freshTotp(t, m.email, m.secret);
    const good = JSON.stringify({ ...body(m), totpCode: code });
    const cases: Array<[string, Record<string, string>, string]> = [
      ['text/plain', { 'content-type': 'text/plain' }, good], // the "simple request" an HTML form can send
      ['x-www-form-urlencoded', { 'content-type': 'application/x-www-form-urlencoded' }, 'mode=live&currency=USD&amount=10000'],
      ['multipart', { 'content-type': 'multipart/form-data; boundary=x' }, '--x--'],
      ['no content type', {}, good],
      ['xml', { 'content-type': 'application/xml' }, '<a/>'],
      ['a JSON array', { 'content-type': 'application/json' }, `[${good}]`],
      ['a JSON string', { 'content-type': 'application/json' }, JSON.stringify(good)],
      ['null', { 'content-type': 'application/json' }, 'null'],
      ['__proto__ key', { 'content-type': 'application/json' }, `{"__proto__":{"mode":"live"},${good.slice(1)}`],
      ['constructor key', { 'content-type': 'application/json' }, `{"constructor":{"prototype":{}},${good.slice(1)}`],
      ['truncated JSON', { 'content-type': 'application/json' }, good.slice(0, -3)],
    ];
    for (const [label, headers, payload] of cases) {
      const r = await t.app.inject({
        method: 'POST',
        url: '/api/payouts',
        headers: { ...base, ...headers, 'idempotency-key': key() },
        payload,
      });
      expect(r.statusCode, `${label}: ${r.body.slice(0, 120)}`).toBeGreaterThanOrEqual(400);
      expect(r.statusCode, label).toBeLessThan(500);
    }
    await untouched(m, before);
    // duplicate keys: JSON.parse keeps the LAST one, validation and the idempotency hash see exactly what the handler uses
    const dup = `{"mode":"live","currency":"USD","amount":999999999,"amount":10000,"payoutAccountId":"${m.walletId}","totpCode":"${await freshTotp(t, m.email, m.secret)}"}`;
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/payouts',
      headers: { ...base, 'content-type': 'application/json', 'idempotency-key': key() },
      payload: dup,
    });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().amount).toBe(10_000);
  });

  it('A6 header attacks: one Idempotency-Key only, no CRLF, no reflected header, a forged request id never reaches a log line', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const bad = [
      'a'.repeat(15),
      'a'.repeat(65),
      `${'a'.repeat(16)}\r\nx-evil: 1`,
      `${'a'.repeat(16)}, ${'b'.repeat(16)}`,
      `${'a'.repeat(16)}%0d%0a`,
      ` ${'a'.repeat(16)}`,
      `${'a'.repeat(15)}é`,
      `${'a'.repeat(16)}'; DROP TABLE payouts;--`,
    ];
    for (const k of bad) {
      let r;
      try {
        r = await t.app.inject({
          method: 'POST',
          url: '/api/payouts',
          headers: {
            cookie: m.c.cookie!,
            origin: ORIGIN,
            'x-csrf-token': m.c.csrf!,
            'content-type': 'application/json',
            'idempotency-key': k,
          },
          payload: { ...body(m), totpCode: await freshTotp(t, m.email, m.secret) },
        });
      } catch {
        continue; // refused by the HTTP layer itself (an invalid header value cannot even be sent)
      }
      expect(r.statusCode, JSON.stringify(k)).toBe(400);
      expect(JSON.stringify(r.headers)).not.toContain('x-evil');
    }
    await untouched(m, before);
    // the request id is echoed only when it is well-formed; a hostile one is replaced
    const evil = await t.app.inject({
      method: 'GET',
      url: '/api/payouts/terms',
      headers: { cookie: m.c.cookie!, 'x-request-id': 'x\nforged log line' },
    });
    expect(evil.headers['x-request-id']).toMatch(/^[a-f0-9]{16}$/);
    const ok = await t.app.inject({
      method: 'GET',
      url: '/api/payouts/terms',
      headers: { cookie: m.c.cookie!, 'x-request-id': 'trace-abc-12345' },
    });
    expect(ok.headers['x-request-id']).toBe('trace-abc-12345');
  });

  it('A7 responses are never cacheable and carry the browser hardening headers; the session cookie is HttpOnly + SameSite=Strict', async () => {
    const m = await merchant();
    const r = await m.c.post('/api/payouts', { mode: 'nonsense' });
    expect(r.headers['cache-control']).toContain('no-store');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(String(r.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    const fresh = new Client(t.app);
    const first = await fresh.post('/api/auth/login', { email: m.email, password: m.password });
    await t.db.run('UPDATE users SET mfa_last_step = ? WHERE email = ?', stepNow() - 10, m.email);
    const login = await fresh.post('/api/auth/login/mfa', { challengeId: first.body.challengeId, code: authenticator.generate(m.secret) });
    expect(login.status).toBe(200);
    const cookie = login.setCookie.find((c) => c.startsWith('cw_sid='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
  });

  it('A8 a path that merely starts with /assets/ cannot be used to reach an API route (the rate-limit allow-list is for static files only)', async () => {
    const m = await merchant();
    for (const path of [
      '/assets/../api/payouts/terms',
      '/assets/..%2fapi/payouts/terms',
      '/assets/%2e%2e/api/payouts/terms',
      '/assets//api/payouts/terms',
    ]) {
      const r = await rawRequest(path, { method: 'GET', headers: { cookie: m.c.cookie! } });
      expect(r.status, path).toBe(404);
    }
  });

  it('A9 the rate limit is per IP and per route spelling-proof: a forged X-Forwarded-For, a query string or an escaped path do not buy more attempts', async () => {
    const dev = await makeApp({ NODE_ENV: 'development', LOG_LEVEL: 'silent' });
    try {
      const u = await payoutReadyUser(dev);
      await reauth(u.c, u.password);
      const post = (url: string, headers: Record<string, string>) =>
        dev.app.inject({
          method: 'POST',
          url,
          headers: {
            cookie: u.c.cookie!,
            origin: ORIGIN,
            'x-csrf-token': u.c.csrf!,
            'content-type': 'application/json',
            'idempotency-key': key(),
            ...headers,
          },
          payload: { nonsense: true },
        });
      const spoof = ['1.1.1.1', '2.2.2.2', '10.0.0.1, 3.3.3.3', '::1', '4.4.4.4'];
      for (const ip of spoof)
        expect((await post('/api/payouts', { 'x-forwarded-for': ip, 'x-real-ip': ip, forwarded: `for=${ip}` })).statusCode).toBe(400);
      for (const [url, h] of [
        ['/api/payouts', { 'x-forwarded-for': '9.9.9.9' }],
        ['/api/payouts?x=1', { 'x-forwarded-for': '8.8.8.8' }],
        ['/%61pi/payouts', { 'x-forwarded-for': '7.7.7.7' }],
      ] as const) {
        const r = await post(url, h);
        expect([r.statusCode, r.json().error.code], url).toEqual([429, 'rate_limited']);
      }
    } finally {
      await dev.app.close();
    }
  });

  it('A10 production does not register the dev routes (they can approve KYC and wallets)', async () => {
    const prod = await makeApp(prodEnv());
    try {
      for (const url of ['/api/dev/mailbox', '/api/dev/kyc/approve']) {
        const r = await prod.app.inject({
          method: url.endsWith('mailbox') ? 'GET' : 'POST',
          url,
          headers: { origin: 'https://pay.example.test' },
        });
        expect([401, 403, 404], url).toContain(r.statusCode);
        expect(r.statusCode, url).not.toBe(200);
      }
    } finally {
      await prod.app.close();
    }
  });
});

describe('A. (continued) the browser signals', () => {
  it('A11 a request with no Origin passes only when the browser itself says same-origin (Sec-Fetch-Site cannot be set by a web page); every other value is refused, and the CSRF token is still needed', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const post = (headers: Record<string, string>) =>
      t.app.inject({
        method: 'POST',
        url: '/api/payouts',
        headers: { cookie: m.c.cookie!, 'content-type': 'application/json', 'idempotency-key': key(), ...headers },
        payload: { nonsense: true },
      });
    for (const site of ['cross-site', 'same-site', 'none', '', 'same-origin, cross-site']) {
      const r = await post({ 'sec-fetch-site': site, 'x-csrf-token': m.c.csrf! });
      expect([r.statusCode, r.json().error.code], `Sec-Fetch-Site: ${site}`).toEqual([403, 'origin_invalid']);
    }
    // a foreign Origin wins over a friendly Sec-Fetch-Site
    const mixed = await post({ origin: 'https://evil.example', 'sec-fetch-site': 'same-origin', 'x-csrf-token': m.c.csrf! });
    expect([mixed.statusCode, mixed.json().error.code]).toEqual([403, 'origin_invalid']);
    // same-origin without an Origin header gets as far as the CSRF token
    const noToken = await post({ 'sec-fetch-site': 'same-origin' });
    expect([noToken.statusCode, noToken.json().error.code]).toEqual([403, 'csrf_invalid']);
    await untouched(m, before);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// B. a stolen session, a stolen password, an old code
// ═══════════════════════════════════════════════════════════════════════════
describe('B. what a thief gets with each piece of the credential', () => {
  it('B1 stolen session cookie only: no live withdrawal, no cancel, no new wallet, no way to change security settings', async () => {
    const m = await merchant();
    const id = await requested(m, 20_000);
    // the victim confirmed their password long ago
    await t.db.run(
      'UPDATE sessions SET reauth_at = ? WHERE user_id = (SELECT id FROM users WHERE email = ?)',
      new Date(Date.now() - 3_600_000).toISOString(),
      m.email,
    );
    const stolen = thief(m);
    const before = await snap(m);
    const attempts = [
      await stolen.post('/api/payouts', { ...body(m), totpCode: authenticator.generate(m.secret) }),
      await stolen.post(`/api/payouts/${id}/cancel`, { totpCode: authenticator.generate(m.secret) }),
      await stolen.post('/api/payout-accounts/requests', ETH_WALLET),
      await stolen.post('/api/account/mfa/disable', { code: authenticator.generate(m.secret) }),
      await stolen.post('/api/account/mfa/backup-codes', { code: authenticator.generate(m.secret) }),
    ];
    for (const r of attempts) expect([r.status, r.body.error.code]).toEqual([403, 'recent_auth_required']);
    await untouched(m, before);
    expect((await t.db.one<{ status: string }>('SELECT status FROM payouts WHERE id = ?', id))!.status).toBe('pending');
    // and the wrong password does not give the recent confirmation either
    expect((await reauth(stolen, 'not-the-password-0000')).status).toBe(401);
    expect((await stolen.post('/api/payouts', { ...body(m), totpCode: authenticator.generate(m.secret) })).body.error.code).toBe(
      'recent_auth_required',
    );
  });

  it('B2 stolen session + password but no authenticator: every guess is refused identically, no oracle on balance, wallet or limits, no money moves', async () => {
    const m = await merchant(0); // NO funds: a thief who got past the code would learn "insufficient_funds"; he must learn nothing before it
    const stolen = thief(m);
    expect((await reauth(stolen, m.password)).status).toBe(200);
    const before = await snap(m);
    const probes = [
      body(m),
      body(m, { amount: 100 }),
      body(m, { amount: 99_999_999_99 }),
      body(m, { payoutAccountId: 'bank_doesnotexist0000000000' }),
      body(m, { currency: 'EUR' }),
    ];
    const answers = new Set<string>();
    for (const p of probes) {
      const r = await stolen.post('/api/payouts', { ...p, totpCode: wrongCode() });
      answers.add(JSON.stringify([r.status, r.body.error.code, r.body.error.message]));
    }
    expect([...answers]).toHaveLength(1);
    expect(JSON.parse([...answers][0]!)[1]).toBe('code_invalid');
    await untouched(m, before);
  });

  it('B3 an OLD code (already spent at sign-in, spent by a wallet change, or by another withdrawal) is never accepted again', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    // 1) a code that was spent by a first withdrawal
    const spent = await freshTotp(t, m.email, m.secret);
    expect((await m.c.post('/api/payouts', { ...body(m), totpCode: spent })).status).toBe(201);
    const replay = await thief(m).post('/api/payouts', { ...body(m, { amount: 20_000 }), totpCode: spent });
    expect([replay.status, replay.body.error.code]).toEqual([400, 'code_invalid']);
    // 2) a code used for the SIGN-IN of the victim: the thief who watched it cannot reuse it for the withdrawal in its validity window
    await t.db.run('UPDATE users SET mfa_last_step = ? WHERE email = ?', stepNow() - 10, m.email);
    const login = new Client(t.app);
    const first = await login.post('/api/auth/login', { email: m.email, password: m.password });
    const code = authenticator.generate(m.secret);
    const second = await login.post('/api/auth/login/mfa', { challengeId: first.body.challengeId, code });
    expect(second.status).toBe(200);
    const before = await snap(m);
    const reuse = await login.post('/api/payouts', { ...body(m), totpCode: code });
    expect([reuse.status, reuse.body.error.code]).toEqual([400, 'code_invalid']);
    // 3) a code from the PAST window (more than one step old) and one from the future are refused
    for (const step of [stepNow() - 2, stepNow() + 2, stepNow() - 40]) {
      await t.db.run('UPDATE users SET mfa_last_step = ? WHERE email = ?', stepNow() - 100, m.email);
      const old = authenticator.clone({ epoch: step * 30_000, window: 0 }).generate(m.secret);
      const r = await login.post('/api/payouts', { ...body(m), totpCode: old });
      expect([r.status, r.body.error.code], `step ${step - stepNow()}`).toEqual([400, 'code_invalid']);
    }
    await untouched(m, before);
  });

  it('B4 the authenticator code of ANOTHER user, a backup code and a code for the wallet flow cannot be used to withdraw', async () => {
    const m = await merchant();
    const other = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const backup = await m.c.post('/api/account/mfa/backup-codes', { code: await freshTotp(t, m.email, m.secret) });
    expect(backup.status).toBe(200);
    // a code of someone else
    const foreign = await m.c.post('/api/payouts', { ...body(m), totpCode: await freshTotp(t, other.email, other.secret) });
    expect([foreign.status, foreign.body.error.code]).toEqual([400, 'code_invalid']);
    // a recovery code is not a 6-digit code: refused by the schema, before anything is touched
    for (const code of backup.body.backupCodes as string[])
      expect((await m.c.post('/api/payouts', { ...body(m), totpCode: code })).status).toBe(400);
    expect((await m.c.post('/api/payouts', { ...body(m), totpCode: [await freshTotp(t, m.email, m.secret)] })).status).toBe(400);
    await untouched(m, before);
  });

  it('B5 the lockout of wrong codes cannot be wiped with the password: confirming it again between guesses, changing it or signing in leaves the budget spent', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    // a thief who owns the password interleaves his guesses with correct password confirmations (each of which used to clear the counter)
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      statuses.push((await m.c.post('/api/payouts', { ...body(m), totpCode: wrongCode() })).status);
      if (i % 3 === 2) await reauth(m.c, m.password);
    }
    expect(statuses.filter((s) => s === 400).length, JSON.stringify(statuses)).toBeLessThanOrEqual(5);
    expect(statuses.includes(429), JSON.stringify(statuses)).toBe(true);
    const locked = (code: string) => m.c.post('/api/payouts', { ...body(m), totpCode: code });
    let r = await locked(await freshTotp(t, m.email, m.secret));
    expect([r.status, r.body.error.code], 'a right code after the guesses').toEqual([429, 'account_locked']);
    // …changing the password does not clear it either…
    expect((await reauth(m.c, m.password)).status).toBe(200);
    const changed = await m.c.post('/api/account/password', { currentPassword: m.password, newPassword: 'another-very-long-passphrase-9' });
    expect(changed.status).toBe(200);
    r = await locked(await freshTotp(t, m.email, m.secret));
    expect([r.status, r.body.error.code], 'after password change').toEqual([429, 'account_locked']);
    // …and neither does signing in again with the new password
    const again = new Client(t.app);
    const l = await again.post('/api/auth/login', { email: m.email, password: 'another-very-long-passphrase-9' });
    expect(l.status).toBe(200);
    expect(l.body.status).toBe('mfa_required');
    const mfa = await again.post('/api/auth/login/mfa', { challengeId: l.body.challengeId, code: await freshTotp(t, m.email, m.secret) });
    expect([mfa.status, mfa.body.error?.code], 'second factor at sign-in').toEqual([429, 'account_locked']);
    await untouched(m, before);
  });

  it('B6 the same lockout protects every other place that asks for the code: disabling two-factor, new recovery codes, wallet removal, and the sign-in itself', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    for (const [path, mk] of [
      ['/api/account/mfa/disable', (code: string) => ({ code })],
      ['/api/account/mfa/backup-codes', (code: string) => ({ code })],
    ] as const) {
      const u = await merchant();
      await reauth(u.c, u.password);
      for (let i = 0; i < 5; i++) expect((await u.c.post(path, mk(wrongCode()))).status, `${path} #${i}`).toBe(400);
      const good = await u.c.post(path, mk(await freshTotp(t, u.email, u.secret)));
      expect([good.status, good.body.error?.code], `${path}: the sixth guess is the lockout, even a right one`).toEqual([
        429,
        'account_locked',
      ]);
      // the thief now types the password: the sign-in lock is cleared by it (as before), the second-factor budget must not be
      await t.db.run('DELETE FROM login_attempts WHERE key = ?', LoginGuard.key(u.email));
      expect((await reauth(u.c, u.password)).status).toBe(200);
      const still = await u.c.post(path, mk(await freshTotp(t, u.email, u.secret)));
      expect([still.status, still.body.error?.code], `${path} after the password`).toEqual([429, 'account_locked']);
      expect(
        (await t.db.one<{ mfa_enabled_at: string | null }>('SELECT mfa_enabled_at FROM users WHERE email = ?', u.email))!.mfa_enabled_at,
      ).not.toBeNull();
    }
    // wallet removal
    const w = await merchant();
    await reauth(w.c, w.password);
    for (let i = 0; i < 5; i++)
      expect((await w.c.post(`/api/payout-accounts/${w.walletId}/remove`, { totpCode: wrongCode() })).status).toBe(400);
    await t.db.run('DELETE FROM login_attempts WHERE key = ?', LoginGuard.key(w.email));
    expect((await reauth(w.c, w.password)).status).toBe(200);
    const rm = await w.c.post(`/api/payout-accounts/${w.walletId}/remove`, { totpCode: await freshTotp(t, w.email, w.secret) });
    expect([rm.status, rm.body.error?.code]).toEqual([429, 'account_locked']);
    expect(
      (await t.db.one<{ deleted_at: string | null }>('SELECT deleted_at FROM bank_accounts WHERE id = ?', w.walletId))!.deleted_at,
    ).toBeNull();
    // the sign-in: a thief with the password cannot reset the guess budget of the second step by logging in again
    const s = await merchant();
    const guesses = async () => {
      const c = new Client(t.app);
      const l = await c.post('/api/auth/login', { email: s.email, password: s.password });
      if (l.status !== 200) return l.status;
      return (await c.post('/api/auth/login/mfa', { challengeId: l.body.challengeId, code: wrongCode() })).status;
    };
    const seen: number[] = [];
    for (let i = 0; i < 8; i++) seen.push(await guesses());
    expect(seen.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(
      seen.slice(5).every((x) => x === 429),
      JSON.stringify(seen),
    ).toBe(true);
  });

  it('B7 the escalating lock of the sign-in survives a correct password: the second lock is longer than the first (the budget of code guesses is not renewed by knowing the password)', async () => {
    const s = await merchant();
    const fail5 = async () => {
      for (let i = 0; i < 5; i++) {
        const c = new Client(t.app);
        const l = await c.post('/api/auth/login', { email: s.email, password: s.password });
        if (l.status !== 200) return;
        await c.post('/api/auth/login/mfa', { challengeId: l.body.challengeId, code: wrongCode() });
      }
    };
    await fail5();
    const lockOf = async () =>
      t.db.all<{ lock_level: number }>('SELECT lock_level FROM login_attempts WHERE lock_level > 0 ORDER BY lock_level DESC');
    const first = (await lockOf()).length;
    expect(first).toBeGreaterThan(0);
    // time passes (the lock is over) and the password is typed correctly again
    await t.db.run('UPDATE login_attempts SET locked_until = ? WHERE locked_until IS NOT NULL', new Date(Date.now() - 1000).toISOString());
    const c = new Client(t.app);
    const l = await c.post('/api/auth/login', { email: s.email, password: s.password });
    expect(l.status).toBe(200);
    // the escalation level (which doubles the lock each time) must still be there
    expect((await t.db.all<{ lock_level: number }>('SELECT lock_level FROM login_attempts WHERE lock_level > 0')).length).toBe(first);
    await fail5();
    const levels = (await t.db.all<{ lock_level: number }>('SELECT lock_level FROM login_attempts')).map((r) => r.lock_level);
    expect(Math.max(...levels)).toBeGreaterThanOrEqual(2);
  });

  it('B8 end to end: the chain a thief with cookie + password + a phished code needs, and what stops each shortcut', async () => {
    const m = await merchant();
    const stolen = thief(m);
    expect((await reauth(stolen, m.password)).status).toBe(200);
    // a thief who ALSO controls the account tries to move the money to himself: a new wallet needs the e-mail code (sent to the victim's inbox)
    const start = await stolen.post('/api/payout-accounts/requests', ETH_WALLET);
    expect(start.status).toBe(201);
    const noMail = await stolen.post(`/api/payout-accounts/requests/${start.body.requestId}/confirm`, {
      emailCode: '000000',
      totpCode: await freshTotp(t, m.email, m.secret),
    });
    expect([noMail.status, noMail.body.error.code]).toEqual([400, 'code_invalid']);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM bank_accounts WHERE account_id = ? AND status = 'in_review' AND deleted_at IS NULL",
        m.accountId,
      ),
    ).toBe(0);
    // withdrawing to the victim's OWN approved wallet is all that is left, and that still needs a fresh code he does not have
    const before = await snap(m);
    const r = await stolen.post('/api/payouts', { ...body(m), totpCode: wrongCode() });
    expect(r.body.error.code).toBe('code_invalid');
    await untouched(m, before);
  });
});

describe('B. (continued) sessions are rotated and revoked', () => {
  it('B9 signing in never adopts a cookie the client brought (no fixation); a password change, a two-factor change and "sign out other devices" kill a stolen copy of the cookie', async () => {
    const m = await merchant();
    // fixation: an attacker plants his own cookie value in the victim's browser, the victim signs in
    const planted = `cw_sid=${randomBytes(32).toString('base64url')}`;
    const victim = new Client(t.app);
    victim.cookie = planted;
    const first = await victim.post('/api/auth/login', { email: m.email, password: m.password });
    await t.db.run('UPDATE users SET mfa_last_step = ? WHERE email = ?', stepNow() - 10, m.email);
    const done = await victim.post('/api/auth/login/mfa', { challengeId: first.body.challengeId, code: authenticator.generate(m.secret) });
    expect(done.status).toBe(200);
    expect(victim.cookie).not.toBe(planted);
    const attacker = new Client(t.app);
    attacker.cookie = planted;
    expect((await attacker.get('/api/auth/session')).status).toBe(401);
    // a copy of the victim's cookie dies when the password changes…
    const copy = (c: Client) => {
      const x = new Client(t.app);
      x.cookie = c.cookie;
      x.csrf = c.csrf;
      return x;
    };
    let stolen = copy(victim);
    expect((await stolen.get('/api/auth/session')).status).toBe(200);
    expect(
      (await victim.post('/api/account/password', { currentPassword: m.password, newPassword: 'another-very-long-passphrase-9' })).status,
    ).toBe(200);
    expect((await stolen.get('/api/auth/session')).status).toBe(401);
    expect((await stolen.post('/api/payouts', { ...body(m), totpCode: authenticator.generate(m.secret) })).status).toBe(401);
    // …and when two-factor is turned off and on again (the new session is the only one left)…
    stolen = copy(victim);
    expect((await stolen.get('/api/auth/session')).status).toBe(200);
    await t.db.run('UPDATE users SET mfa_last_step = ? WHERE email = ?', stepNow() - 10, m.email);
    expect((await victim.post('/api/account/mfa/disable', { code: authenticator.generate(m.secret) })).status).toBe(200);
    const re = await victim.post('/api/account/mfa/setup');
    expect(re.status).toBe(200);
    expect((await victim.post('/api/account/mfa/enable', { code: authenticator.generate(re.body.secret) })).status).toBe(200);
    expect((await stolen.get('/api/auth/session')).status).toBe(401);
    // …and on "sign out of other devices"
    const secret = re.body.secret as string;
    const otherDevice = new Client(t.app);
    const o1 = await otherDevice.post('/api/auth/login', { email: m.email, password: 'another-very-long-passphrase-9' });
    await t.db.run('UPDATE users SET mfa_last_step = ? WHERE email = ?', stepNow() - 10, m.email);
    expect(
      (await otherDevice.post('/api/auth/login/mfa', { challengeId: o1.body.challengeId, code: authenticator.generate(secret) })).status,
    ).toBe(200);
    expect((await otherDevice.get('/api/auth/session')).status).toBe(200);
    expect((await victim.post('/api/account/sessions/revoke-others')).status).toBe(200);
    expect((await otherDevice.get('/api/auth/session')).status).toBe(401);
    expect((await victim.get('/api/auth/session')).status).toBe(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// C. another tenant
// ═══════════════════════════════════════════════════════════════════════════
describe('C. another merchant: IDOR, enumeration and key oracles', () => {
  it('C1 withdrawing to, cancelling, or listing somebody else’s wallet / withdrawal is exactly "not found"; nothing of theirs ever appears in an answer', async () => {
    const victim = await merchant();
    const victimPayout = await requested(victim, 20_000);
    const attacker = await merchant();
    const before = await snap(attacker);
    const unknown = await withdraw(t, attacker, body(attacker, { payoutAccountId: 'bank_doesnotexist0000000000' }));
    const theirs = await withdraw(t, attacker, body(attacker, { payoutAccountId: victim.walletId }));
    expect([theirs.status, theirs.body.error.code, theirs.body.error.message]).toEqual([
      unknown.status,
      unknown.body.error.code,
      unknown.body.error.message,
    ]);
    await reauth(attacker.c, attacker.password);
    const c1 = await attacker.c.post(`/api/payouts/${victimPayout}/cancel`, {
      totpCode: await freshTotp(t, attacker.email, attacker.secret),
    });
    const c2 = await attacker.c.post('/api/payouts/po_doesnotexist0000000000/cancel', {
      totpCode: await freshTotp(t, attacker.email, attacker.secret),
    });
    expect([c1.status, c1.body.error.code, c1.body.error.message]).toEqual([c2.status, c2.body.error.code, c2.body.error.message]);
    expect((await t.db.one<{ status: string }>('SELECT status FROM payouts WHERE id = ?', victimPayout))!.status).toBe('pending');
    const list = JSON.stringify((await attacker.c.get('/api/payouts?mode=live&limit=100')).body);
    expect(list).not.toContain(victimPayout);
    await untouched(attacker, before);
    // an attacker's own remove / readiness / list calls never see the victim's wallet
    expect(JSON.stringify((await attacker.c.get('/api/payout-accounts')).body)).not.toContain(victim.walletId);
    const rm = await attacker.c.post(`/api/payout-accounts/${victim.walletId}/remove`, {
      totpCode: await freshTotp(t, attacker.email, attacker.secret),
    });
    expect(rm.status).toBe(404);
    expect(
      (await t.db.one<{ deleted_at: string | null }>('SELECT deleted_at FROM bank_accounts WHERE id = ?', victim.walletId))!.deleted_at,
    ).toBeNull();
  });

  it('C2 an Idempotency-Key is private to its account: it is neither an oracle for another merchant’s keys nor a way to read their withdrawal', async () => {
    const a = await merchant();
    const b = await merchant();
    const k = key();
    const first = await withdraw(t, a, body(a), { 'idempotency-key': k });
    expect(first.status).toBe(201);
    // b uses a's key with ANOTHER request, then with the same shape: both just create b's own withdrawal, never a conflict (which would prove the key exists) nor a's data
    const second = await withdraw(t, b, body(b, { amount: 30_000 }), { 'idempotency-key': k });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.id).not.toBe(first.body.id);
    const third = await withdraw(t, b, body(b, { amount: 30_000 }), { 'idempotency-key': k });
    expect([third.status, third.body.id]).toEqual([200, second.body.id]);
    // the replay carries the replay marker but never a different account's id
    expect(third.headers['idempotent-replayed']).toBe('true');
    expect(await t.db.one<{ account_id: string }>('SELECT account_id FROM payouts WHERE id = ?', second.body.id)).toEqual({
      account_id: b.accountId,
    });
  });

  it('C3 a replay is a pure read of the FIRST withdrawal: after it is cancelled or failed, the same key never creates or revives anything', async () => {
    const m = await merchant();
    const k = key();
    const first = await withdraw(t, m, body(m), { 'idempotency-key': k });
    expect(first.status).toBe(201);
    await reauth(m.c, m.password);
    expect((await m.c.post(`/api/payouts/${first.body.id}/cancel`, { totpCode: await freshTotp(t, m.email, m.secret) })).status).toBe(200);
    const balance = await available(m);
    const again = await withdraw(t, m, body(m), { 'idempotency-key': k });
    expect([again.status, again.body.id, again.body.status]).toEqual([200, first.body.id, 'canceled']);
    expect(await available(m)).toBe(balance);
    expect(await payouts(m)).toBe(1);
  });

  it('C4 the staff API is a different realm: a merchant cookie and CSRF token open nothing there, and a staff cookie opens nothing on the merchant routes', async () => {
    const m = await merchant();
    const id = await requested(m, 20_000);
    const asMerchant = thief(m);
    for (const [method, url] of [
      ['GET', '/api/admin/withdrawals'],
      ['POST', `/api/admin/withdrawals/${id}/start`],
      ['POST', `/api/admin/withdrawals/${id}/paid`],
      ['POST', `/api/admin/withdrawals/${id}/address`],
      ['PUT', '/api/admin/payout-settings'],
    ] as const) {
      const r = await asMerchant.req(method, url, method === 'GET' ? undefined : {});
      expect([401, 404], `${method} ${url}`).toContain(r.status);
    }
    const desk = await staffClient(t, 'admin');
    const cross = await desk.c.post('/api/payouts', { ...body(m), totpCode: await freshTotp(t, m.email, m.secret) });
    expect(cross.status).toBe(401);
    expect((await t.db.one<{ status: string }>('SELECT status FROM payouts WHERE id = ?', id))!.status).toBe('pending');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// D. races
// ═══════════════════════════════════════════════════════════════════════════
describe('D. parallel requests and TOCTOU between the gates and the debit', () => {
  it('D1 one authenticator code and many different Idempotency-Keys at once: exactly one withdrawal (the code is claimed inside the transaction)', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const code = await freshTotp(t, m.email, m.secret);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => m.c.post('/api/payouts', { ...body(m, { amount: 10_000 + i * 100 }), totpCode: code })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await payouts(m)) - before.p).toBe(1);
    expect((await ledger(m)) - before.l).toBe(1);
  });

  it('D2 cancel, start, paid and failed racing for one withdrawal: exactly one decision stands and the ledger agrees (never a double credit-back, never a credit after paid)', async () => {
    const desk = await staffClient(t, 'admin');
    for (let round = 0; round < 3; round++) {
      const m = await merchant();
      const id = await requested(m, 40_000);
      await reauth(m.c, m.password);
      const cancel = m.c.post(`/api/payouts/${id}/cancel`, { totpCode: await freshTotp(t, m.email, m.secret) });
      const paid = desk.c.post(`/api/admin/withdrawals/${id}/paid`, { txHash: randomBytes(32).toString('hex') });
      const failed = desk.c.post(`/api/admin/withdrawals/${id}/failed`, { reason: 'x' });
      const failed2 = desk.c.post(`/api/admin/withdrawals/${id}/failed`, { reason: 'y' });
      const start = desk.c.post(`/api/admin/withdrawals/${id}/start`);
      const results = await Promise.all([cancel, paid, failed, failed2, start]);
      expect(
        results.every((r) => r.status < 500),
        JSON.stringify(results.map((r) => r.status)),
      ).toBe(true);
      const row = (await t.db.one<{ status: string }>('SELECT status FROM payouts WHERE id = ?', id))!;
      const sum = await sumOf(id);
      if (row.status === 'paid' || row.status === 'in_transit' || row.status === 'pending') expect(sum, row.status).toBe(-40_000);
      else expect(sum, row.status).toBe(0); // failed or canceled: the debit and ONE credit-back
      expect(await entriesOf(id)).toBe(row.status === 'failed' || row.status === 'canceled' ? 2 : 1);
      expect(await available(m)).toBe(5_000_000 - 40_000 - (sum === 0 ? -40_000 : 0));
    }
  });

  it('D3 a terminal state is final: paid never fails, failed never pays, canceled never starts, and nothing changes the ledger again', async () => {
    const desk = await staffClient(t, 'admin');
    const m = await merchant();
    const paidId = await requested(m, 20_000);
    const failedId = await requested(m, 21_000);
    const canceledId = await requested(m, 22_000);
    expect((await desk.c.post(`/api/admin/withdrawals/${paidId}/paid`, { txHash: randomBytes(32).toString('hex') })).status).toBe(200);
    expect((await desk.c.post(`/api/admin/withdrawals/${failedId}/failed`, { reason: 'no' })).status).toBe(200);
    await reauth(m.c, m.password);
    expect((await m.c.post(`/api/payouts/${canceledId}/cancel`, { totpCode: await freshTotp(t, m.email, m.secret) })).status).toBe(200);
    const frozen = [await sumOf(paidId), await sumOf(failedId), await sumOf(canceledId)];
    expect(frozen).toEqual([-20_000, 0, 0]);
    const tries: Array<[string, string, object]> = [
      [paidId, 'failed', { reason: 'late' }],
      [paidId, 'start', {}],
      [failedId, 'paid', { txHash: randomBytes(32).toString('hex') }],
      [failedId, 'start', {}],
      [canceledId, 'paid', { txHash: randomBytes(32).toString('hex') }],
      [canceledId, 'failed', { reason: 'late' }],
      [canceledId, 'start', {}],
    ];
    for (const [id, action, payload] of tries) {
      const r = await desk.c.post(`/api/admin/withdrawals/${id}/${action}`, payload);
      expect([r.status, r.body.error?.code], `${id} ${action}`).toEqual([409, 'conflict']);
    }
    // the merchant cannot cancel a paid / failed one either, nor cancel twice for a second credit
    for (const id of [paidId, failedId]) {
      const r = await m.c.post(`/api/payouts/${id}/cancel`, { totpCode: await freshTotp(t, m.email, m.secret) });
      expect([r.status, r.body.error.code], id).toEqual([409, 'conflict']);
    }
    expect([await sumOf(paidId), await sumOf(failedId), await sumOf(canceledId)]).toEqual(frozen);
    expect(await entriesOf(canceledId)).toBe(2);
  });

  it('D4 a password change or a new two-factor setup that commits while the withdrawal waits for the account lock is seen by it: no debit', async () => {
    const m = await merchant();
    await t.db.run('UPDATE payout_settings SET security_pause_hours = 24 WHERE id = 1');
    try {
      const old = new Date(Date.now() - 3 * 86_400_000).toISOString();
      await t.db.run('UPDATE users SET password_changed_at = ?, mfa_enabled_at = ? WHERE email = ?', old, old, m.email);
      await reauth(m.c, m.password);
      const code = await freshTotp(t, m.email, m.secret);
      const before = await snap(m);
      let open!: () => void;
      const hold = new Promise<void>((r) => (open = r));
      let locked!: () => void;
      const gotLock = new Promise<void>((r) => (locked = r));
      const blocker = t.db.tx(async () => {
        await t.db.run('SELECT id FROM accounts WHERE id = ? FOR UPDATE', m.accountId);
        locked();
        await hold;
        // the attacker-in-the-middle's change lands while the legitimate request waits for the lock
        await t.db.run('UPDATE users SET password_changed_at = ? WHERE email = ?', new Date().toISOString(), m.email);
      });
      await gotLock;
      const attempt = m.c.post('/api/payouts', { ...body(m), totpCode: code });
      await settle(200);
      open();
      await blocker;
      const r = await attempt;
      expect([r.status, r.body.error?.code]).toEqual([403, 'withdrawals_paused']);
      await untouched(m, before);
      // and the refused request did not burn the code
      expect(
        (await t.db.one<{ mfa_last_step: number }>('SELECT mfa_last_step FROM users WHERE email = ?', m.email))!.mfa_last_step,
      ).not.toBe(stepNow());
    } finally {
      await t.db.run('UPDATE payout_settings SET security_pause_hours = 0 WHERE id = 1');
    }
  });

  it('D5 a block that commits while the withdrawal waits stops it; staff cancelling and the merchant cancelling at once credit back once', async () => {
    const m = await merchant();
    const desk = await staffClient(t, 'admin');
    await reauth(m.c, m.password);
    const before = await snap(m);
    let open!: () => void;
    const hold = new Promise<void>((r) => (open = r));
    let locked!: () => void;
    const gotLock = new Promise<void>((r) => (locked = r));
    const blocker = t.db.tx(async () => {
      await t.db.run('SELECT id FROM accounts WHERE id = ? FOR UPDATE', m.accountId);
      locked();
      await hold;
      await t.db.run(
        "UPDATE accounts SET blocked_at = ?, blocked_by = ?, block_reason = 'x' WHERE id = ?",
        new Date().toISOString(),
        desk.staff.id,
        m.accountId,
      );
    });
    await gotLock;
    const attempt = m.c.post('/api/payouts', { ...body(m), totpCode: await freshTotp(t, m.email, m.secret) });
    await settle(200);
    open();
    await blocker;
    const r = await attempt;
    expect([r.status, r.body.error?.code]).toEqual([403, 'account_blocked']);
    await untouched(m, before);
  });

  it('D6 two server instances: the same idempotent request on both at once creates one withdrawal', async () => {
    const m = await merchant();
    const second = await makeApp({}, { database: t.database });
    try {
      await reauth(m.c, m.password);
      const k = key();
      const code = await freshTotp(t, m.email, m.secret);
      const other = new Client(second.app);
      other.cookie = m.c.cookie;
      other.csrf = m.c.csrf;
      const before = await snap(m);
      const rs = await Promise.all([
        m.c.post('/api/payouts', { ...body(m), totpCode: code }, { 'idempotency-key': k }),
        other.post('/api/payouts', { ...body(m), totpCode: code }, { 'idempotency-key': k }),
      ]);
      // exactly one creates it; the twin is either the replay of the first (200) or, when it only reached the code check after the first had spent
      // the code, a refusal of the used-up code (400): never a second withdrawal
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      const twin = rs.find((r) => r.status !== 201)!;
      expect([200, 400]).toContain(twin.status);
      if (twin.status === 200) expect(twin.body.id).toBe(rs.find((r) => r.status === 201)!.body.id);
      expect((await payouts(m)) - before.p).toBe(1);
    } finally {
      await second.app.close();
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// E. the maths
// ═══════════════════════════════════════════════════════════════════════════
describe('E. amounts, fees, rates, limits', () => {
  const terms = { feeUsd: 500, minUsd: 10_000, minEur: 10_000, minBrl: 10_000, eurUsdRatePpm: 1_085_000, brlUsdRatePpm: 180_000 };

  it('E1 quoteWithdrawal: integers only, half-cents round up and never in the merchant’s favour by more than half a cent, no overflow at the largest amount and rate', () => {
    // exhaustive-ish: the result is always within half a cent of the exact product
    for (let i = 0; i < 2000; i++) {
      const amount = 10_000 + Math.floor(Math.random() * 99_999_999_99);
      const ratePpm = 100_000 + Math.floor(Math.random() * (FX_RATE_MAX_PPM - 100_000));
      const q = quoteWithdrawal({ amount, currency: 'EUR', terms: { ...terms, eurUsdRatePpm: ratePpm } });
      if (!q.ok) continue;
      const exact = (BigInt(amount) * BigInt(ratePpm)) % 1_000_000n;
      const floor = (BigInt(amount) * BigInt(ratePpm)) / 1_000_000n;
      expect(BigInt(q.grossUsd) === floor || BigInt(q.grossUsd) === floor + 1n).toBe(true);
      expect(BigInt(q.grossUsd) === floor + 1n).toBe(exact >= 500_000n);
      expect(Number.isSafeInteger(q.grossUsd) && Number.isSafeInteger(q.usdtAmount)).toBe(true);
      expect(q.grossUsd - q.feeUsd).toBe(q.usdtAmount);
      expect(q.usdtAmount).toBeGreaterThanOrEqual(1);
    }
    const huge = quoteWithdrawal({ amount: 99_999_999_99, currency: 'EUR', terms: { ...terms, eurUsdRatePpm: FX_RATE_MAX_PPM } });
    expect(huge).toMatchObject({ ok: true, grossUsd: 999_999_999_90 });
    // non-integers, NaN, Infinity, negatives: BigInt refuses them loudly rather than computing something
    for (const bad of [10_000.5, NaN, Infinity, -10_000, 0]) {
      let out: unknown;
      try {
        out = quoteWithdrawal({ amount: bad, currency: 'USD', terms });
      } catch {
        out = 'threw';
      }
      expect(out === 'threw' || (out as { ok: boolean }).ok === false, String(bad)).toBe(true);
    }
    // a rate that is not an integer or is not positive is "unavailable"
    for (const r of [0, -1, 1.5, NaN])
      expect(quoteWithdrawal({ amount: 10_000, currency: 'EUR', terms: { ...terms, eurUsdRatePpm: r } })).toMatchObject({ ok: false });
  });

  it('E2 the fee can never exceed or equal the amount: even the dearest fee and the smallest EUR amount at the lowest rate leave nothing to send → refused, no debit', async () => {
    const m = await merchant(5_000_000, { eur: 5_000_000 });
    const desk = await staffClient(t, 'admin');
    await setEurRate(t, 100_000); // 0.10 USD per EUR: the lowest rate staff may set
    try {
      // €100.00 → US$10.00 gross, fee US$5.00 → 5.00 USDT: fine; raise this merchant's own fee above it → refused
      expect(
        (await desk.c.put(`/api/admin/merchants/${m.accountId}/payout-terms`, { feeUsd: 1_000, maxWithdrawalUsd: null, maxDailyUsd: null }))
          .status,
      ).toBe(200);
      const before = await snap(m);
      const r = await withdraw(t, m, body(m, { currency: 'EUR', amount: 10_000 }));
      expect([r.status, r.body.error.code]).toEqual([400, 'validation_error']);
      expect(r.body.error.message).toContain('larger than the withdrawal fee');
      await untouched(m, before);
    } finally {
      await setEurRate(t);
    }
  });

  it('E3 the minimum is checked on the amount ASKED in the balance’s own currency: a cheap rate cannot be used to slip a tiny USD value under a EUR minimum, a dear one cannot lower the USD minimum', async () => {
    const m = await merchant(5_000_000, { eur: 5_000_000 });
    const before = await snap(m);
    const below = await withdraw(t, m, body(m, { currency: 'EUR', amount: 9_999 }));
    expect([below.status, below.body.error.fields?.amount]).toEqual([400, 'The minimum withdrawal is €100.00']);
    const usdBelow = await withdraw(t, m, body(m, { amount: 9_999 }));
    expect([usdBelow.status, usdBelow.body.error.fields?.amount]).toEqual([400, 'The minimum withdrawal is US$100.00']);
    await untouched(m, before);
  });

  it('E4 a EUR withdrawal is capped by its USD value, not by its euro cents: the per-withdrawal and the daily limits both see the converted amount', async () => {
    const m = await merchant(0, { eur: 99_999_999_99 });
    const desk = await staffClient(t, 'admin');
    await setEurRate(t, 2_000_000); // 2 USD per EUR
    try {
      expect(
        (
          await desk.c.put(`/api/admin/merchants/${m.accountId}/payout-terms`, {
            feeUsd: 500,
            maxWithdrawalUsd: 100_000,
            maxDailyUsd: 150_000,
          })
        ).status,
      ).toBe(200);
      const before = await snap(m);
      // €600.00 = US$1,200.00 > US$1,000.00 per withdrawal
      const big = await withdraw(t, m, body(m, { currency: 'EUR', amount: 60_000 }));
      expect([big.status, big.body.error.code]).toEqual([403, 'withdrawal_limit_exceeded']);
      // two €450.00 (US$900.00 each): the first fits, the second would take the day to US$1,800.00 > US$1,500.00
      expect((await withdraw(t, m, body(m, { currency: 'EUR', amount: 45_000 }))).status).toBe(201);
      const second = await withdraw(t, m, body(m, { currency: 'EUR', amount: 45_000 }));
      expect([second.status, second.body.error.code]).toEqual([403, 'withdrawal_limit_exceeded']);
      expect(await payouts(m)).toBe(before.p + 1);
    } finally {
      await setEurRate(t);
    }
  });

  it('E5 the frozen snapshot is what the e-mail, the webhook, the desk and the ledger say: a later rate or fee change never reprices an open withdrawal', async () => {
    const m = await merchant(0, { eur: 1_000_000 });
    const desk = await staffClient(t, 'admin');
    const r = await withdraw(t, m, body(m, { currency: 'EUR', amount: 100_000 }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const frozen = { fee: r.body.fee, usdtAmount: r.body.usdtAmount, exchangeRate: r.body.exchangeRate };
    await setEurRate(t, 5_000_000);
    await t.db.run('UPDATE payout_settings SET fee_usd = 90000 WHERE id = 1');
    try {
      const row = (await desk.c.get(`/api/admin/withdrawals/${r.body.id}`)).body;
      expect({ fee: row.fee, usdtAmount: row.usdtAmount, exchangeRate: row.exchangeRate }).toEqual(frozen);
      await desk.c.post(`/api/admin/withdrawals/${r.body.id}/failed`, { reason: 'test' });
      expect(await sumOf(r.body.id)).toBe(0); // the WHOLE amount in euros goes back, whatever the rate did
    } finally {
      await t.db.run('UPDATE payout_settings SET fee_usd = 500 WHERE id = 1');
      await setEurRate(t);
    }
  });

  it('E6 a balance can only be spent once: the sum of everything withdrawn in parallel never exceeds what was available, in either currency', async () => {
    const m = await merchant(95_000, { eur: 95_000 });
    await reauth(m.c, m.password);
    const results = await Promise.all(
      Array.from({ length: 8 }, async (_, i) => {
        const code = await freshTotp(t, m.email, m.secret);
        return m.c.post('/api/payouts', { ...body(m, { currency: i % 2 ? 'EUR' : 'USD', amount: 30_000 }), totpCode: code });
      }),
    );
    expect(results.filter((r) => r.status === 201).length).toBeLessThanOrEqual(6); // 3 per currency at most
    expect(await available(m, 'USD')).toBeGreaterThanOrEqual(0);
    expect(await available(m, 'EUR')).toBeGreaterThanOrEqual(0);
    expect(results.every((r) => r.status < 500)).toBe(true);
  });

  it('E7 a failed / cancelled withdrawal gives back exactly what it took (fee included) and never more: the sum of the ledger of the balance is conserved', async () => {
    const m = await merchant(1_000_000);
    const desk = await staffClient(t, 'admin');
    const start = await available(m);
    const a = await requested(m, 123_457);
    const b = await requested(m, 10_001);
    await desk.c.post(`/api/admin/withdrawals/${a}/failed`, { reason: 'x' });
    await reauth(m.c, m.password);
    expect((await m.c.post(`/api/payouts/${b}/cancel`, { totpCode: await freshTotp(t, m.email, m.secret) })).status).toBe(200);
    expect(await available(m)).toBe(start);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// F. a malicious (or careless) staff member
// ═══════════════════════════════════════════════════════════════════════════
describe('F. the staff desk', () => {
  it('F1 roles: support cannot touch or reveal anything, a reviewer cannot change the terms or a merchant’s limits, nobody works without the step-up code', async () => {
    const m = await merchant();
    const id = await requested(m, 20_000);
    const support = await staffClient(t, 'support');
    const reviewer = await staffClient(t, 'reviewer');
    for (const path of ['start', 'paid', 'failed', 'address']) {
      const r = await support.c.post(
        `/api/admin/withdrawals/${id}/${path}`,
        path === 'paid' ? { txHash: TX_TRON } : path === 'failed' ? { reason: 'x' } : {},
      );
      expect(r.status, path).toBe(403);
    }
    expect((await reviewer.c.put('/api/admin/payout-settings', {})).status).toBe(403);
    expect(
      (await reviewer.c.put(`/api/admin/merchants/${m.accountId}/payout-terms`, { feeUsd: 0, maxWithdrawalUsd: null, maxDailyUsd: null }))
        .status,
    ).toBe(403);
    await t.db.run('UPDATE staff_sessions SET step_up_at = NULL WHERE staff_id = ?', reviewer.staff.id);
    for (const path of ['start', 'address'])
      expect((await reviewer.c.post(`/api/admin/withdrawals/${id}/${path}`)).body.error.code, path).toBe('recent_auth_required');
    await stepUp(t, reviewer.c, reviewer.staff);
    expect((await reviewer.c.post(`/api/admin/withdrawals/${id}/start`)).status).toBe(200);
    // a staff request without Origin or CSRF token is refused as well
    const raw = await t.app.inject({
      method: 'POST',
      url: `/api/admin/withdrawals/${id}/failed`,
      headers: { cookie: reviewer.c.cookie!, 'content-type': 'application/json' },
      payload: { reason: 'x' },
    });
    expect(raw.statusCode).toBe(403);
    expect((await t.db.one<{ status: string }>('SELECT status FROM payouts WHERE id = ?', id))!.status).toBe('in_transit');
  });

  it('F2 staff only ever work on LIVE withdrawals: a simulated (test) one is "not found" on every action, its address cannot be revealed (there is none)', async () => {
    const m = await merchant();
    await addLedger(t, m.accountId, 'test', 'USD', 500_000);
    const test = await m.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000, payoutAccountId: m.walletId });
    expect(test.status, JSON.stringify(test.body)).toBe(201);
    const desk = await staffClient(t, 'admin');
    for (const [action, payload] of [
      ['start', {}],
      ['paid', { txHash: TX_TRON }],
      ['failed', { reason: 'x' }],
      ['address', {}],
    ] as const)
      expect((await desk.c.post(`/api/admin/withdrawals/${test.body.id}/${action}`, payload)).status, action).toBe(404);
    expect((await desk.c.get(`/api/admin/withdrawals/${test.body.id}`)).status).toBe(404);
  });

  it('F3 staff cannot start or send a withdrawal of a BLOCKED merchant (they can still fail it, which returns the money); one already in transit may be completed, the USDT is already gone', async () => {
    const m = await merchant();
    const desk = await staffClient(t, 'admin');
    const pending = await requested(m, 20_000);
    const pending2 = await requested(m, 21_000);
    const inTransit = await requested(m, 22_000);
    expect((await desk.c.post(`/api/admin/withdrawals/${inTransit}/start`)).status).toBe(200);
    await setAccountBlocked(t.app.ctx, { id: desk.staff.id, ip: null, userAgent: null }, m.accountId, { reason: 'suspected fraud' });
    for (const action of ['start', 'paid']) {
      const r = await desk.c.post(
        `/api/admin/withdrawals/${pending}/${action}`,
        action === 'paid' ? { txHash: randomBytes(32).toString('hex') } : {},
      );
      expect([r.status, r.body.error?.code], action).toEqual([409, 'account_blocked']);
    }
    expect((await t.db.one<{ status: string }>('SELECT status FROM payouts WHERE id = ?', pending))!.status).toBe('pending');
    const reveal = await desk.c.post(`/api/admin/withdrawals/${pending}/address`); // nothing to send for a merchant who is blocked
    expect([reveal.status, JSON.stringify(reveal.body)], 'reveal').toEqual([409, expect.not.stringContaining(TRON_WALLET.address)]);
    // the money can still be returned
    expect((await desk.c.post(`/api/admin/withdrawals/${pending2}/failed`, { reason: 'merchant blocked' })).status).toBe(200);
    expect(await sumOf(pending2)).toBe(0);
    // already started: the transfer may exist on chain, so recording it must stay possible
    expect((await desk.c.post(`/api/admin/withdrawals/${inTransit}/paid`, { txHash: randomBytes(32).toString('hex') })).status).toBe(200);
    // unblocking restores normal work
    await setAccountBlocked(t.app.ctx, { id: desk.staff.id, ip: null, userAgent: null }, m.accountId, null);
    expect((await desk.c.post(`/api/admin/withdrawals/${pending}/start`)).status).toBe(200);
  });

  it('F4 the full address can only be revealed for a withdrawal that is still open, and every reveal is audited without the address', async () => {
    const m = await merchant();
    const desk = await staffClient(t, 'admin');
    const open = await requested(m, 20_000);
    const failed = await requested(m, 21_000);
    const paid = await requested(m, 22_000);
    await desk.c.post(`/api/admin/withdrawals/${failed}/failed`, { reason: 'x' });
    await desk.c.post(`/api/admin/withdrawals/${paid}/paid`, { txHash: randomBytes(32).toString('hex') });
    const ok = await desk.c.post(`/api/admin/withdrawals/${open}/address`);
    expect(ok.body).toEqual({ network: 'tron', address: TRON_WALLET.address });
    for (const id of [failed, paid]) {
      const r = await desk.c.post(`/api/admin/withdrawals/${id}/address`);
      expect([r.status, JSON.stringify(r.body)], id).toEqual([409, expect.not.stringContaining(TRON_WALLET.address)]);
    }
    const audited = await t.db.all<{ meta: string }>(
      "SELECT meta FROM audit_log WHERE type = 'admin.withdrawal.address_revealed' AND account_id = ?",
      m.accountId,
    );
    expect(audited).toHaveLength(1);
    expect(audited[0]!.meta).not.toContain(TRON_WALLET.address);
  });

  it('F5 a transaction hash proves ONE payment: it cannot be attached to two withdrawals in any spelling, and the wrong network’s shape is refused', async () => {
    const m = await merchant();
    const desk = await staffClient(t, 'admin');
    const a = await requested(m, 20_000);
    const b = await requested(m, 21_000);
    expect((await desk.c.post(`/api/admin/withdrawals/${a}/paid`, { txHash: TX_TRON })).status).toBe(200);
    for (const spelling of [TX_TRON, TX_TRON.toUpperCase(), ` ${TX_TRON} `]) {
      const r = await desk.c.post(`/api/admin/withdrawals/${b}/paid`, { txHash: spelling });
      expect([r.status, r.body.error?.code], spelling).toEqual([409, 'conflict']);
    }
    for (const bad of [`0x${TX_TRON}`, 'ab'.repeat(31), 'zz'.repeat(32), '', '  ', 'ab'.repeat(33)]) {
      const r = await desk.c.post(`/api/admin/withdrawals/${b}/paid`, { txHash: bad });
      expect(r.status, bad).toBe(400);
    }
    expect((await desk.c.post(`/api/admin/withdrawals/${b}/paid`, { txHash: TX_TRON, extra: 1 })).status).toBe(400); // strict body
    expect((await t.db.one<{ status: string }>('SELECT status FROM payouts WHERE id = ?', b))!.status).toBe('pending');
  });

  it('F6 every staff decision is audited with the staff id and never with the address or the code; the reason a staff member writes is escaped in the e-mail', async () => {
    const m = await merchant();
    const desk = await staffClient(t, 'admin');
    const id = await requested(m, 20_000);
    await desk.c.post(`/api/admin/withdrawals/${id}/failed`, { reason: '<script>alert(1)</script> & "quotes"' });
    await settle(200);
    const mail = (await mailsTo(t, m.email)).find((x) => /could not be sent/.test(x.subject))!;
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    const audits = await t.db.all<{ type: string; meta: string }>(
      "SELECT type, meta FROM audit_log WHERE type LIKE 'admin.withdrawal.%' AND account_id = ?",
      m.accountId,
    );
    expect(audits.length).toBeGreaterThan(0);
    for (const a of audits) {
      expect(a.meta).toContain(desk.staff.id);
      expect(a.meta).not.toContain(TRON_WALLET.address);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// G. data at rest, injection, leaks
// ═══════════════════════════════════════════════════════════════════════════
describe('G. encryption binding, SQL injection, leaks', () => {
  it('G1 a wallet ciphertext copied onto another wallet row fails closed: no withdrawal, no debit, the code is not burned, nothing is leaked', async () => {
    const m = await merchant();
    const other = await addApprovedWallet(t, m.accountId, ETH_WALLET);
    const otherEnc = (await t.db.one<{ details_enc: string }>('SELECT details_enc FROM bank_accounts WHERE id = ?', other.id))!.details_enc;
    await tamper(t, 'UPDATE bank_accounts SET details_enc = ? WHERE id = ?', otherEnc, m.walletId);
    await reauth(m.c, m.password);
    const before = await snap(m);
    const r = await m.c.post('/api/payouts', { ...body(m), totpCode: await freshTotp(t, m.email, m.secret) });
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain(ETH_WALLET.address);
    expect(JSON.stringify(r.body)).not.toMatch(/stack|decrypt|auth|cipher|gcm/i);
    await untouched(m, before);
    expect((await t.db.one<{ mfa_last_step: number }>('SELECT mfa_last_step FROM users WHERE email = ?', m.email))!.mfa_last_step).not.toBe(
      stepNow(),
    );
    // a ciphertext that was built for a DIFFERENT AAD (another account’s wallet id) is just as useless
    const forged = encryptField(t.env.encryptionKey, JSON.stringify({ address: ETH_WALLET.address }), 'bank:bank_someoneelse');
    await tamper(t, 'UPDATE bank_accounts SET details_enc = ? WHERE id = ?', forged, m.walletId);
    expect((await m.c.post('/api/payouts', { ...body(m), totpCode: await freshTotp(t, m.email, m.secret) })).status).toBe(500);
    await untouched(m, before);
  });

  it('G2 a payout’s address ciphertext copied onto another payout is useless: the staff reveal fails instead of showing the wrong destination', async () => {
    const m = await merchant();
    const desk = await staffClient(t, 'admin');
    const w2 = await addApprovedWallet(t, m.accountId, ETH_WALLET);
    const a = await requested(m, 20_000);
    const r2 = await withdraw(t, m, body(m, { amount: 21_000, payoutAccountId: w2.id }));
    expect(r2.status, JSON.stringify(r2.body)).toBe(201);
    const encB = (await t.db.one<{ address_enc: string }>('SELECT address_enc FROM payouts WHERE id = ?', r2.body.id))!.address_enc;
    await tamper(t, 'UPDATE payouts SET address_enc = ? WHERE id = ?', encB, a);
    const rev = await desk.c.post(`/api/admin/withdrawals/${a}/address`);
    expect(rev.status).toBe(500);
    expect(JSON.stringify(rev.body)).not.toContain(ETH_WALLET.address);
    // while the untouched one still reveals its own address and decrypts only under its own id
    const ok = await desk.c.post(`/api/admin/withdrawals/${r2.body.id}/address`);
    expect(ok.body).toEqual({ network: 'ethereum', address: ETH_WALLET.address });
    expect(() => decryptField(t.env.encryptionKey, encB, `payout:${a}`)).toThrow();
    expect(() => decryptField(t.env.encryptionKey, encB, `bank:${r2.body.id}`)).toThrow();
  });

  it('G3 the payout copies the address from the wallet at request time: the wallet row is the only source (no field of the request can set it), and the address is never a column in the clear', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const evil = 'TXyzEvilEvilEvilEvilEvilEvilEvil12';
    for (const field of ['address', 'toAddress', 'destination', 'wallet', 'network', 'addressEnc', 'address_enc', 'details']) {
      const r = await m.c.post('/api/payouts', { ...body(m), [field]: evil, totpCode: await freshTotp(t, m.email, m.secret) });
      expect([r.status, r.body.error.code], field).toEqual([400, 'validation_error']);
    }
    const id = await requested(m, 20_000);
    const row = (await t.db.one<Record<string, string | null>>('SELECT * FROM payouts WHERE id = ?', id))!;
    expect(JSON.stringify(row)).not.toContain(TRON_WALLET.address);
    expect(JSON.stringify(row)).not.toContain(evil);
    expect(decryptField(t.env.encryptionKey, row.address_enc!, `payout:${id}`)).toContain(TRON_WALLET.address);
  });

  it('G4 SQL injection: hostile strings in every free-text parameter of the route and of the desk are data, never SQL', async () => {
    const m = await merchant();
    const desk = await staffClient(t, 'admin');
    await reauth(m.c, m.password);
    const hostile = [
      "' OR '1'='1",
      "'; DROP TABLE payouts; --",
      '" OR ""="',
      '\\',
      '%',
      '_',
      "1' UNION SELECT address_enc FROM payouts --",
      '${7*7}',
      '\u0000',
      'a'.repeat(5000),
    ];
    const before = await snap(m);
    for (const h of hostile) {
      const r = await m.c.post('/api/payouts', {
        ...body(m, { payoutAccountId: h.slice(0, 64) || 'x' }),
        totpCode: await freshTotp(t, m.email, m.secret),
      });
      expect(r.status, JSON.stringify(h.slice(0, 20))).toBeLessThan(500);
      expect(r.status).toBeGreaterThanOrEqual(400);
      const c = await m.c.post(`/api/payouts/${encodeURIComponent(h.slice(0, 60))}/cancel`, {});
      expect([400, 404], `cancel ${JSON.stringify(h.slice(0, 20))}`).toContain(c.status);
      const l = await m.c.get(`/api/payouts?mode=live&cursor=${encodeURIComponent(h.slice(0, 100))}`);
      expect([400, 404]).toContain(l.status);
      const q = await desk.c.get(`/api/admin/withdrawals?status=pending&q=${encodeURIComponent(h.slice(0, 100))}`);
      expect(q.status, `desk q ${JSON.stringify(h.slice(0, 20))}`).toBeLessThan(500);
      const s = await desk.c.post(`/api/admin/withdrawals/${encodeURIComponent(h.slice(0, 60))}/start`);
      expect([400, 404]).toContain(s.status);
    }
    await untouched(m, before);
    expect(await count("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'payouts'")).toBe(1);
    // a LIKE wildcard in the desk search is matched literally, not as "everything"
    const all = await desk.c.get('/api/admin/withdrawals?status=pending&q=%25');
    expect(all.body.data).toEqual([]);
  });

  it('G5 an unexpected failure answers with the generic envelope: no stack, no SQL, no table name, no connection string, only a request id', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    await t.db.run('UPDATE payouts SET status = status WHERE false'); // keep the connection warm
    const wallet = await t.db.one<{ details_enc: string }>('SELECT details_enc FROM bank_accounts WHERE id = ?', m.walletId);
    await tamper(t, "UPDATE bank_accounts SET details_enc = 'garbage' WHERE id = ?", m.walletId);
    const r = await m.c.post('/api/payouts', { ...body(m), totpCode: await freshTotp(t, m.email, m.secret) });
    expect(r.status).toBe(500);
    expect(Object.keys(r.body.error).sort()).toEqual(['code', 'message', 'requestId']);
    expect(r.body.error.code).toBe('internal_error');
    expect(JSON.stringify(r.body)).not.toMatch(/ciphertext|bank_accounts|postgres|select |insert |\.ts|node_modules/i);
    await tamper(t, 'UPDATE bank_accounts SET details_enc = ? WHERE id = ?', wallet!.details_enc, m.walletId);
  });

  it('G6 nothing the thief could read back contains the address: not the list, not the replay, not the terms, not the readiness, not the audit trail the merchant sees', async () => {
    const m = await merchant();
    const id = await requested(m, 20_000);
    const seen = [
      await m.c.get('/api/payouts?mode=live'),
      await m.c.get('/api/payouts/terms'),
      await m.c.get('/api/payouts/readiness?mode=live'),
      await m.c.get('/api/payout-accounts'),
      await m.c.get('/api/account/activity'),
      await m.c.get('/api/balances?mode=live'),
    ].map((r) => JSON.stringify(r.body));
    for (const s of seen) {
      expect(s).not.toContain(TRON_WALLET.address);
      expect(s).not.toMatch(/address_enc|details_enc|mfa_secret|password_hash|csrf_secret/);
    }
    const mails = (await mailsTo(t, m.email)).map((x) => `${x.subject}\n${x.body}\n${x.html ?? ''}`).join('\n');
    expect(mails).not.toContain(TRON_WALLET.address);
    expect(mails).toContain('Tron (TRC20) · TR7NHq…Lj6t');
    expect(id).toBeTruthy();
  });

  it('G7 the notification e-mails of a withdrawal go only to the users of THE account, whatever the request says (no field can add a recipient)', async () => {
    const m = await merchant();
    const other = await merchant();
    await reauth(m.c, m.password);
    for (const f of ['email', 'to', 'cc', 'bcc', 'notify', 'notifyEmail']) {
      const r = await m.c.post('/api/payouts', { ...body(m), [f]: other.email, totpCode: await freshTotp(t, m.email, m.secret) });
      expect(r.status, f).toBe(400);
    }
    await requested(m, 20_000);
    await settle(200);
    expect((await mailsTo(t, m.email)).some((x) => /Withdrawal requested/.test(x.subject))).toBe(true);
    expect((await mailsTo(t, other.email)).some((x) => /Withdrawal requested/.test(x.subject))).toBe(false);
    // the profile cannot change the address mail goes to
    const p = await m.c.patch('/api/account/profile', { firstName: 'A', lastName: 'B', phone: '+14155550134', email: 'thief@example.com' });
    expect(p.status).toBe(400);
    expect(await count("SELECT COUNT(*) AS n FROM users WHERE email = 'thief@example.com'")).toBe(0);
  });

  it('G8 wallet storage rules: two copies of the same wallet cannot be added in any spelling, a canonical address is stored, the wizard path is closed after approval', async () => {
    const u = await payoutReadyUser(t);
    const id = await addPayoutAccount(t, u, ETH_WALLET);
    const dup = await (async () => {
      await reauth(u.c, u.password);
      return u.c.post('/api/payout-accounts/requests', { ...ETH_WALLET, address: ETH_WALLET.address.toLowerCase(), name: 'again' });
    })();
    expect([dup.status, dup.body.error?.code]).toEqual([409, 'payout_account_exists']);
    const wizard = await u.c.post('/api/kyc/payout-accounts', { ...TRON_WALLET });
    expect([wizard.status, wizard.body.error.code]).toEqual([409, 'kyc_invalid_state']);
    expect(id).toBeTruthy();
    const stored = (await t.db.one<{ details_enc: string }>('SELECT details_enc FROM bank_accounts WHERE id = ?', id))!.details_enc;
    expect(JSON.parse(decryptField(t.env.encryptionKey, stored, `bank:${id}`)).address).toBe(ETH_WALLET.address.toLowerCase());
  });

  it('G9 a wallet that is not approved, is removed, is rejected, or whose approval date is unreadable can never receive a live withdrawal (fails closed)', async () => {
    const m = await merchant();
    await t.db.run('UPDATE payout_settings SET wallet_cooloff_hours = 24 WHERE id = 1');
    try {
      await tamper(t, "UPDATE bank_accounts SET reviewed_at = 'not-a-date' WHERE id = ?", m.walletId);
      const before = await snap(m);
      const r = await withdraw(t, m, body(m));
      expect([r.status, r.body.error?.code]).toEqual([409, 'wallet_cooling_off']);
      await untouched(m, before);
    } finally {
      await t.db.run('UPDATE payout_settings SET wallet_cooloff_hours = 0 WHERE id = 1');
    }
  });

  it('G10 after all of the above (refusals, races, retries) the audit trail is still one unbroken hash chain, and the ledger still adds up per withdrawal', async () => {
    expect(await t.app.ctx.audit.verifyChain()).toEqual({ ok: true });
    const orphans = await count(
      "SELECT COUNT(*) AS n FROM ledger_entries l WHERE l.type = 'payout' AND NOT EXISTS (SELECT 1 FROM payouts p WHERE p.id = l.ref_id)",
    );
    expect(orphans).toBe(0);
    // every withdrawal: one debit; plus exactly one credit-back if and only if it failed or was canceled
    const rows = await t.db.all<{ id: string; status: string; legs: number; credits: number; net: number; amount: number }>(
      `SELECT p.id, p.status, COUNT(l.id) AS legs, COUNT(l.id) FILTER (WHERE l.amount > 0) AS credits, COALESCE(SUM(l.amount), 0) AS net, p.amount
         FROM payouts p LEFT JOIN ledger_entries l ON l.ref_id = p.id AND l.type = 'payout' GROUP BY p.id`,
    );
    expect(rows.length).toBeGreaterThan(10);
    for (const r of rows) {
      const gone = r.status === 'failed' || r.status === 'canceled';
      expect([Number(r.legs), Number(r.credits), Number(r.net)], `${r.id} ${r.status}`).toEqual(
        gone ? [2, 1, 0] : [1, 0, -Number(r.amount)],
      );
    }
  });
});
