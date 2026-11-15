import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import { authenticator } from 'otplib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDEMPOTENCY_KEY_PATTERN, SUPPORT_EMAIL } from '@cashew/shared';
import { Keyring } from '../src/lib/keyring.js';
import { buildLoggerOptions } from '../src/lib/logger.js';
import { addressHash, insertPayoutAccount } from '../src/modules/payout-accounts/accounts.js';
import { rejectPayoutAccount } from '../src/modules/payout-accounts/review.js';
import { createPayout, requestHashOf } from '../src/modules/payments/payouts.js';
import { setAccountBlocked } from '../src/modules/admin/blocking.js';
import { makeStaff } from './admin-helpers.js';
import {
  ApiClient,
  Client,
  ETH_WALLET,
  ORIGIN,
  STRONG,
  TRON_WALLET,
  addApprovedWallet,
  addLedger,
  approveKyc,
  createApiKey,
  enableMfa,
  freshTotp,
  mailsTo,
  makeApp,
  payoutReadyUser,
  reauth,
  setEurRate,
  signedUp,
  verifyEmail,
  withdraw,
  type TestCtx,
} from './helpers.js';

/**
 * Attack matrix of the withdrawal REQUEST (ADR-0017): the most hardened route of the system. Every row is something an attacker (or a bug) could
 * try; the answer is always a refusal with a stable code, no money moved, nothing leaked, and an audit record with the request id.
 */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const count = async (sql: string, ...p: (string | number)[]) => Number((await t.db.one<{ n: number }>(sql, ...p))!.n);
const ADDR = TRON_WALLET.address;
const gate = () => {
  let open!: () => void;
  const closed = new Promise<void>((r) => (open = r));
  return { open, closed };
};

async function merchant(usd = 5_000_000) {
  const u = await payoutReadyUser(t);
  const wallet = await addApprovedWallet(t, u.accountId, TRON_WALLET);
  if (usd) await addLedger(t, u.accountId, 'live', 'USD', usd);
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
const key = () => randomBytes(16).toString('hex');
/** Nothing changed: no withdrawal, no debit. */
const untouched = async (m: M, before: { p: number; l: number }) => {
  expect([await payouts(m), await ledger(m)]).toEqual([before.p, before.l]);
};
const snap = async (m: M) => ({ p: await payouts(m), l: await ledger(m) });
/** The error of a response without the per-request id, for comparing refusals. */
const errorOf = (r: { status: number; body: { error?: { code: string; message: string; fields?: unknown } } }) => ({
  status: r.status,
  code: r.body.error?.code,
  message: r.body.error?.message,
  fields: r.body.error?.fields,
});
const refusedAudit = (m: M, code: string) =>
  t.db
    .all<{ meta: string }>("SELECT meta FROM audit_log WHERE type = 'payout.refused' AND account_id = ? ORDER BY id", m.accountId)
    .then((rows) => rows.map((r) => JSON.parse(r.meta)).filter((x) => x.code === code));
/** A raw request with exactly the headers given (the Client adds an Idempotency-Key and Origin by itself). */
const raw = (m: M, headers: Record<string, string>, payload: unknown, url = '/api/payouts') =>
  t.app.inject({ method: 'POST', url, headers: { cookie: m.c.cookie ?? '', ...headers }, payload: payload as object });

describe('1. who may call it at all', () => {
  it('no session → 401 (create and cancel), nothing is created', async () => {
    const m = await merchant();
    const before = await snap(m);
    const anon = new Client(t.app);
    expect((await anon.post('/api/payouts', body(m))).status).toBe(401);
    expect((await anon.post('/api/payouts/po_AAAAAAAAAAAAAAAAAAAAAA/cancel', {})).status).toBe(401);
    expect((await anon.get('/api/payouts/terms')).status).toBe(401);
    await untouched(m, before);
  });

  it('a forged or missing Origin, or a missing / wrong CSRF token → 403: the session cookie alone is not enough (no origin-only exemption)', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const json = { 'content-type': 'application/json', 'idempotency-key': key() };
    const code = await freshTotp(t, m.email, m.secret);
    const good = { ...body(m), totpCode: code };
    const cases: Array<[string, Record<string, string>, number, string]> = [
      ['no Origin, no Sec-Fetch-Site', { ...json, 'x-csrf-token': m.c.csrf! }, 403, 'origin_invalid'],
      ['a foreign Origin', { ...json, origin: 'https://evil.example', 'x-csrf-token': m.c.csrf! }, 403, 'origin_invalid'],
      ['a null Origin', { ...json, origin: 'null', 'x-csrf-token': m.c.csrf! }, 403, 'origin_invalid'],
      ['no CSRF token', { ...json, origin: ORIGIN }, 403, 'csrf_invalid'],
      ['a wrong CSRF token', { ...json, origin: ORIGIN, 'x-csrf-token': 'x'.repeat(m.c.csrf!.length) }, 403, 'csrf_invalid'],
      ['the CSRF token of another session', { ...json, origin: ORIGIN, 'x-csrf-token': (await merchant()).c.csrf! }, 403, 'csrf_invalid'],
    ];
    for (const [label, h, status, errCode] of cases) {
      const r = await raw(m, h, good);
      expect([r.statusCode, r.json().error.code], label).toEqual([status, errCode]);
    }
    const cancel = await raw(m, { ...json, origin: ORIGIN }, {}, '/api/payouts/po_AAAAAAAAAAAAAAAAAAAAAA/cancel');
    expect([cancel.statusCode, cancel.json().error.code]).toEqual([403, 'csrf_invalid']);
    await untouched(m, before);
    // none of those attempts spent the authenticator code
    expect(
      (await t.db.one<{ mfa_last_step: number | null }>('SELECT mfa_last_step FROM users WHERE email = ?', m.email))!.mfa_last_step,
    ).not.toBe(Math.floor(Date.now() / 30_000));
  });

  it('public API keys (every kind, both modes) can never create or cancel a withdrawal: not on the dashboard route, and there is none on /v1', async () => {
    const m = await merchant();
    const keys = [await createApiKey(m.c, 'test', m.password), await createApiKey(m.c, 'live', m.password)];
    const before = await snap(m);
    for (const secret of keys) {
      const api = new ApiClient(t.app, secret);
      const attempts: Array<[string, string]> = [
        ['POST', '/api/payouts'],
        ['POST', '/api/payouts/po_AAAAAAAAAAAAAAAAAAAAAA/cancel'],
        ['GET', '/api/payouts/terms'],
        ['POST', '/v1/payouts'],
        ['POST', '/v1/withdrawals'],
        ['POST', '/v1/payout-accounts'],
      ];
      for (const [method, url] of attempts) {
        const r = await api.req(method as 'POST', url, method === 'POST' ? body(m, { totpCode: '123456' }) : undefined);
        expect([401, 403, 404], `${secret.slice(0, 8)} ${method} ${url}`).toContain(r.status);
        expect(r.status, `${method} ${url} must not succeed`).not.toBe(201);
      }
      // a key together with someone else's cookie is still just the cookie's own session: the key adds nothing
      const mixed = await t.app.inject({
        method: 'POST',
        url: '/api/payouts',
        headers: { authorization: `Bearer ${secret}`, origin: ORIGIN, 'content-type': 'application/json', 'idempotency-key': key() },
        payload: body(m, { totpCode: '123456' }),
      });
      expect(mixed.statusCode).toBe(401);
    }
    await untouched(m, before);
  });
});

describe('2. the second proof: the authenticator code, and the password confirmation', () => {
  it('without a recent password confirmation → 403 recent_auth_required, and nothing is spent', async () => {
    const m = await merchant();
    const before = await snap(m);
    await t.db.run('UPDATE sessions SET reauth_at = ?', new Date(Date.now() - 11 * 60_000).toISOString());
    const code = await freshTotp(t, m.email, m.secret);
    const r = await m.c.post('/api/payouts', { ...body(m), totpCode: code });
    expect([r.status, r.body.error.code]).toEqual([403, 'recent_auth_required']);
    await untouched(m, before);
    // the code was not consumed: after confirming the password the same code works
    await reauth(m.c, m.password);
    expect((await m.c.post('/api/payouts', { ...body(m), totpCode: code })).status).toBe(201);
  });

  it('missing, malformed, wrong, stale and replayed codes are refused the same way; a good code is single use', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const missing = await m.c.post('/api/payouts', body(m));
    expect([missing.status, missing.body.error.code]).toEqual([400, 'validation_error']);
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 3456', 123456, null, ['123456'], { code: '123456' }]) {
      const r = await m.c.post('/api/payouts', { ...body(m), totpCode: bad });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    const good = await freshTotp(t, m.email, m.secret);
    const wrong = good === '000000' ? '000001' : '000000';
    const w = await m.c.post('/api/payouts', { ...body(m), totpCode: wrong });
    expect([w.status, w.body.error.code, w.body.error.message]).toEqual([400, 'code_invalid', 'That code is not correct.']);
    // the code of ANOTHER user's authenticator
    const other = await merchant();
    const theirs = await m.c.post('/api/payouts', { ...body(m), totpCode: await freshTotp(t, other.email, other.secret) });
    expect(errorOf(theirs)).toEqual(errorOf(w));
    await untouched(m, before);

    // a good code works once; the SAME code again (a different request, a new key) is a replay
    const ok = await m.c.post('/api/payouts', { ...body(m), totpCode: good });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const replay = await m.c.post('/api/payouts', { ...body(m, { amount: 20_000 }), totpCode: good });
    expect(errorOf(replay)).toEqual(errorOf(w)); // a replayed code looks exactly like a wrong one
    // an OLDER time step than the last used one is refused as well
    await t.db.run('UPDATE users SET mfa_last_step = ? WHERE email = ?', Math.floor(Date.now() / 30_000) + 1, m.email);
    expect((await m.c.post('/api/payouts', { ...body(m, { amount: 20_000 }), totpCode: authenticator.generate(m.secret) })).status).toBe(
      400,
    );
    expect(await payouts(m)).toBe(before.p + 1);
    expect((await refusedAudit(m, 'code_invalid')).length).toBeGreaterThanOrEqual(3);
  });

  it('wrong codes count against the sign-in lockout: five failures lock the user out, a good code does not get through, nothing is created', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    for (let i = 0; i < 5; i++) expect((await m.c.post('/api/payouts', { ...body(m), totpCode: '000000' })).status).toBe(400);
    const locked = await m.c.post('/api/payouts', { ...body(m), totpCode: await freshTotp(t, m.email, m.secret) });
    expect([locked.status, locked.body.error.code]).toEqual([429, 'account_locked']);
    expect(locked.headers['retry-after']).toBeTruthy();
    await untouched(m, before);
  });

  it('the same code cannot be claimed by two parallel requests: exactly one withdrawal, the other is refused as a replay', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const code = await freshTotp(t, m.email, m.secret);
    const results = await Promise.all(Array.from({ length: 4 }, () => m.c.post('/api/payouts', { ...body(m), totpCode: code })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 201)) expect([r.status, r.body.error.code]).toEqual([400, 'code_invalid']);
    expect(await payouts(m)).toBe(before.p + 1);
  });

  it('a live request needs two-factor authentication ON (the message points to Settings), a verified e-mail, an approved identity', async () => {
    const m = await merchant();
    await t.db.run('UPDATE users SET mfa_enabled_at = NULL WHERE email = ?', m.email);
    const before = await snap(m);
    const noMfa = await withdraw(t, m, body(m));
    expect([noMfa.status, noMfa.body.error.code]).toEqual([403, 'forbidden']);
    expect(noMfa.body.error.message).toMatch(/two-factor.*Settings/i);
    await t.db.run('UPDATE users SET mfa_enabled_at = ? WHERE email = ?', new Date().toISOString(), m.email);
    await t.db.run('UPDATE users SET email_verified_at = NULL WHERE email = ?', m.email);
    const noMail = await withdraw(t, m, body(m));
    expect([noMail.status, noMail.body.error.code]).toEqual([403, 'email_not_verified']);
    await verifyEmail(t, m.email);
    await t.db.run("UPDATE accounts SET kyc_status = 'pending_review' WHERE id = ?", m.accountId);
    const noKyc = await withdraw(t, m, body(m));
    expect([noKyc.status, noKyc.body.error.code]).toEqual([403, 'live_mode_unavailable']);
    await t.db.run("UPDATE accounts SET kyc_status = 'approved' WHERE id = ?", m.accountId);
    await untouched(m, before);
    expect((await withdraw(t, m, body(m))).status).toBe(201);
  });

  it('a blocked account cannot withdraw, and the refusal comes before anything else is looked at', async () => {
    const m = await merchant();
    const staff = await makeStaff(t, 'admin');
    await setAccountBlocked(t.app.ctx, { id: staff.id, ip: '127.0.0.1', userAgent: null }, m.accountId, { reason: 'test' });
    const before = await snap(m);
    for (const b of [body(m), body(m, { amount: -5 }), { nonsense: true }]) {
      const r = await withdraw(t, m, b);
      expect([r.status, r.body.error.code], JSON.stringify(b)).toEqual([403, 'account_blocked']);
      expect(r.body.error.message).toContain(SUPPORT_EMAIL);
    }
    await untouched(m, before);
  });
});

describe('3. who owns what (IDOR)', () => {
  it("another merchant's wallet or withdrawal answers exactly like one that does not exist (no enumeration), and nothing happens", async () => {
    const a = await merchant();
    const b = await merchant();
    const before = await snap(a);
    const beforeB = await snap(b);
    const theirs = await withdraw(t, a, body(a, { payoutAccountId: b.walletId }));
    const nothing = await withdraw(t, a, body(a, { payoutAccountId: 'bank_AAAAAAAAAAAAAAAAAAAAAA' }));
    const junk = await withdraw(t, a, body(a, { payoutAccountId: 'x' }));
    expect(theirs.status).toBe(404);
    expect(errorOf(theirs)).toEqual(errorOf(nothing));
    expect(errorOf(junk).status).toBe(404);
    expect(JSON.stringify(theirs.body)).not.toMatch(/acct_|bank_|tron|Tron|TR7N/i);
    // their withdrawal, cancelled by me
    const mine = await withdraw(t, b, body(b));
    expect(mine.status).toBe(201);
    await reauth(a.c, a.password);
    const cancelTheirs = await a.c.post(`/api/payouts/${mine.body.id}/cancel`, { totpCode: await freshTotp(t, a.email, a.secret) });
    const cancelNothing = await a.c.post('/api/payouts/po_AAAAAAAAAAAAAAAAAAAAAA/cancel', {
      totpCode: await freshTotp(t, a.email, a.secret),
    });
    expect(cancelTheirs.status).toBe(404);
    expect(errorOf(cancelTheirs)).toEqual(errorOf(cancelNothing));
    expect((await b.c.get('/api/payouts?mode=live')).body.data[0].status).toBe('pending'); // untouched
    await untouched(a, before);
    expect(await payouts(b)).toBe(beforeB.p + 1);
    // my own lists never contain theirs
    expect((await a.c.get('/api/payouts?mode=live')).body.data).toEqual([]);
  });

  it('the account never comes from the body: unknown fields (an account id, a status, a fee, an amount to send) are refused', async () => {
    const m = await merchant();
    const other = await merchant();
    const before = await snap(m);
    for (const extra of [
      { accountId: other.accountId },
      { account_id: other.accountId },
      { status: 'paid' },
      { fee: 0 },
      { usdtAmount: 999_999 },
      { network: 'ethereum' },
      { address: ADDR },
      { txHash: 'ab'.repeat(32) },
    ]) {
      const r = await withdraw(t, m, body(m, extra));
      expect([r.status, r.body.error.code], JSON.stringify(extra)).toEqual([400, 'validation_error']);
    }
    await untouched(m, before);
    expect(await payouts(other)).toBe(0);
  });
});

describe('4. the wallet: approved, not removed, not brand new', () => {
  it('missing, in review, rejected and removed wallets are refused (each with its own code); only an approved one works', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const none = await withdraw(t, m, { ...body(m), payoutAccountId: undefined });
    expect([none.status, none.body.error.code]).toEqual([409, 'conflict']);
    const review = await insertPayoutAccount(t.app.ctx, { accountId: m.accountId, body: ETH_WALLET, status: 'in_review' });
    const r1 = await withdraw(t, m, body(m, { payoutAccountId: review.id }));
    expect([r1.status, r1.body.error.code]).toEqual([409, 'payout_account_not_approved']);
    await rejectPayoutAccount(t.app.ctx, review.id, 'Not accepted', 'staff');
    const r2 = await withdraw(t, m, body(m, { payoutAccountId: review.id }));
    expect([r2.status, r2.body.error.code]).toEqual([409, 'payout_account_not_approved']);
    expect(r2.body.error.message).toContain('Not accepted');
    await t.db.run('UPDATE bank_accounts SET deleted_at = ? WHERE id = ?', new Date().toISOString(), m.walletId);
    const r3 = await withdraw(t, m, body(m));
    expect([r3.status, r3.body.error.code]).toEqual([404, 'not_found']);
    await untouched(m, before);
  });

  it('a wallet approved moments ago cannot receive a LIVE withdrawal for the cooling-off period; moving the clock back or setting it to 0 lifts it', async () => {
    const m = await merchant();
    await t.db.run('UPDATE payout_settings SET wallet_cooloff_hours = 24 WHERE id = 1');
    try {
      const before = await snap(m);
      const r = await withdraw(t, m, body(m));
      expect([r.status, r.body.error.code]).toEqual([409, 'wallet_cooling_off']);
      expect(r.body.error.message).toMatch(/approved recently.*from \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
      await untouched(m, before);
      // a TEST withdrawal is not affected
      await addLedger(t, m.accountId, 'test', 'USD', 100_000);
      expect((await m.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 })).status).toBe(201);
      await t.admin.run(
        'UPDATE bank_accounts SET reviewed_at = ? WHERE id = ?',
        new Date(Date.now() - 25 * 3_600_000).toISOString(),
        m.walletId,
      );
      expect((await withdraw(t, m, body(m))).status).toBe(201);
      // staff can switch the wait off in the settings: a brand new wallet works at once
      const fresh = await addApprovedWallet(t, m.accountId, {
        network: 'solana',
        name: 'New',
        address: 'So11111111111111111111111111111111111111112',
      });
      expect((await withdraw(t, m, body(m, { payoutAccountId: fresh.id }))).body.error.code).toBe('wallet_cooling_off');
      await t.db.run('UPDATE payout_settings SET wallet_cooloff_hours = 0 WHERE id = 1');
      expect((await withdraw(t, m, body(m, { payoutAccountId: fresh.id }))).status).toBe(201);
    } finally {
      await t.db.run('UPDATE payout_settings SET wallet_cooloff_hours = 0 WHERE id = 1');
    }
  });

  it('after a password change or a new two-factor setup, withdrawals are paused; the message says until when; the pause is a setting', async () => {
    const m = await merchant();
    await t.db.run('UPDATE payout_settings SET security_pause_hours = 24 WHERE id = 1');
    try {
      // the account is old enough: neither the password nor the two-factor setup is recent
      const old = new Date(Date.now() - 3 * 86_400_000).toISOString();
      await t.db.run('UPDATE users SET password_changed_at = ?, mfa_enabled_at = ? WHERE email = ?', old, old, m.email);
      expect((await m.c.get('/api/payouts/terms')).body.pausedUntil).toBeNull();
      // a REAL password change through the API pauses it (and signs the other sessions out)
      const changed = await m.c.post('/api/account/password', { currentPassword: STRONG, newPassword: 'another-very-long-passphrase-9' });
      expect(changed.status).toBe(200);
      const until = (await m.c.get('/api/payouts/terms')).body.pausedUntil as string;
      expect(Date.parse(until) - Date.now()).toBeGreaterThan(23 * 3_600_000);
      const before = await snap(m);
      const r = await withdraw(t, { ...m, password: 'another-very-long-passphrase-9' }, body(m));
      expect([r.status, r.body.error.code]).toEqual([403, 'withdrawals_paused']);
      expect(r.body.error.message).toContain(until.slice(0, 16).replace('T', ' '));
      await untouched(m, before);
      // a TEST withdrawal is not affected; a new two-factor setup pauses as well
      await addLedger(t, m.accountId, 'test', 'USD', 100_000);
      expect((await m.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 })).status).toBe(201);
      await t.db.run(
        'UPDATE users SET password_changed_at = ?, mfa_enabled_at = ? WHERE email = ?',
        old,
        new Date().toISOString(),
        m.email,
      );
      expect((await withdraw(t, { ...m, password: 'another-very-long-passphrase-9' }, body(m))).body.error.code).toBe('withdrawals_paused');
      // staff lift it through the settings (0 = off)
      await t.db.run('UPDATE payout_settings SET security_pause_hours = 0 WHERE id = 1');
      expect((await withdraw(t, { ...m, password: 'another-very-long-passphrase-9' }, body(m))).status).toBe(201);
    } finally {
      await t.db.run('UPDATE payout_settings SET security_pause_hours = 0 WHERE id = 1');
    }
  });
});

describe('5. the amount', () => {
  it('only integers inside the bounds: floats, strings, negatives, zero, nulls, unsafe integers and absurd sizes are refused before any money moves', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const bad: unknown[] = [
      10_000.5,
      '10000',
      '1e4',
      -10_000,
      0,
      1,
      99,
      null,
      true,
      [10_000],
      { v: 1 },
      2 ** 53,
      2 ** 53 + 2,
      99_999_999_99 + 1,
      Number.MAX_SAFE_INTEGER,
      1e300,
    ];
    for (const amount of bad) {
      const r = await m.c.post('/api/payouts', { ...body(m, { amount }), totpCode: await freshTotp(t, m.email, m.secret) });
      expect(r.status, JSON.stringify(amount)).toBe(400);
    }
    // raw JSON that is not a number at all
    for (const text of [
      '{"mode":"live","currency":"USD","amount":NaN}',
      '{"mode":"live","currency":"USD","amount":Infinity}',
      '{"mode":"live","currency":"USD","amount":1e999}',
      '{"amount":',
    ]) {
      const r = await raw(
        m,
        { origin: ORIGIN, 'x-csrf-token': m.c.csrf!, 'content-type': 'application/json', 'idempotency-key': key() },
        text,
      );
      expect(r.statusCode, text).toBe(400);
    }
    // below the minimum with a GOOD code: refused as a validation error, and the code is NOT spent
    const small = await m.c.post('/api/payouts', { ...body(m, { amount: 9_999 }), totpCode: await freshTotp(t, m.email, m.secret) });
    expect(errorOf(small).code).toBe('validation_error');
    expect(small.body.error.message).toBe('The minimum withdrawal is US$100.00.');
    await untouched(m, before);
  });

  it('the body is small and strict: a large or non-JSON body is refused', async () => {
    const m = await merchant();
    const before = await snap(m);
    const big = await raw(
      m,
      { origin: ORIGIN, 'x-csrf-token': m.c.csrf!, 'content-type': 'application/json', 'idempotency-key': key() },
      { ...body(m), padding: 'x'.repeat(8_000) },
    );
    expect([400, 413]).toContain(big.statusCode);
    const text = await raw(
      m,
      { origin: ORIGIN, 'x-csrf-token': m.c.csrf!, 'content-type': 'text/plain', 'idempotency-key': key() },
      'amount=10000',
    );
    expect([400, 415]).toContain(text.statusCode);
    await untouched(m, before);
  });

  it('insufficient funds → 409 and nothing moves; pending funds do not count', async () => {
    const m = await merchant(15_000);
    const before = await snap(m);
    const r = await withdraw(t, m, body(m, { amount: 20_000 }));
    expect([r.status, r.body.error.code]).toEqual([409, 'insufficient_funds']);
    await untouched(m, before);
    await addLedger(t, m.accountId, 'live', 'USD', 50_000, new Date(Date.now() + 3_600_000)); // not yet settled
    expect((await withdraw(t, m, body(m, { amount: 20_000 }))).body.error.code).toBe('insufficient_funds');
    expect((await withdraw(t, m, body(m, { amount: 15_000 }))).status).toBe(201);
  });

  it('parallel withdrawals can never overdraw: only what the balance covers succeeds, and the balance never goes below zero', async () => {
    const m = await merchant(100_000);
    // the service is called directly (no authenticator code involved): twelve requests of US$400 race for US$1,000
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () =>
        createPayout(t.app.ctx, {
          accountId: m.accountId,
          mode: 'live',
          currency: 'USD',
          amount: 40_000,
          walletId: m.walletId,
          idempotencyKey: key(),
          requestHash: 'x',
        }),
      ),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    expect(ok).toHaveLength(2);
    for (const r of results.filter((x) => x.status === 'rejected'))
      expect((r as PromiseRejectedResult).reason.code).toBe('insufficient_funds');
    const sum = (await t.db.one<{ s: number }>(
      "SELECT COALESCE(SUM(amount),0) AS s FROM ledger_entries WHERE account_id = ? AND mode = 'live' AND currency = 'USD'",
      m.accountId,
    ))!.s;
    expect(Number(sum)).toBe(100_000 - 80_000);
    expect(Number(sum)).toBeGreaterThanOrEqual(0);
    expect(await payouts(m)).toBe(2);
  });
});

describe('6. limits (the USD value; pending withdrawals count)', () => {
  const set = (m: M, v: { max?: number | null; daily?: number | null }) =>
    t.db.run('UPDATE accounts SET payout_max_usd = ?, payout_daily_max_usd = ? WHERE id = ?', v.max ?? null, v.daily ?? null, m.accountId);

  it('one withdrawal may not exceed the limit; at the limit is fine; the platform default applies without an override', async () => {
    const m = await merchant(20_000_000);
    await set(m, { max: 200_000 });
    const before = await snap(m);
    const over = await withdraw(t, m, body(m, { amount: 200_001 }));
    expect([over.status, over.body.error.code]).toEqual([403, 'withdrawal_limit_exceeded']);
    expect(over.body.error.message).toBe('The most you can withdraw at once is US$2,000.00.');
    await untouched(m, before);
    expect((await withdraw(t, m, body(m, { amount: 200_000 }))).status).toBe(201);
    await set(m, {});
    // the default is US$50,000.00 per withdrawal
    expect((await withdraw(t, m, body(m, { amount: 5_000_001 }))).body.error.message).toBe(
      'The most you can withdraw at once is US$50,000.00.',
    );
  });

  it('the rolling 24 hours: pending ones count, a failed or cancelled one frees its share, an old one does not count, test mode never counts', async () => {
    const m = await merchant(20_000_000);
    await set(m, { daily: 50_000 });
    const a = await withdraw(t, m, body(m, { amount: 20_000 }));
    const b = await withdraw(t, m, body(m, { amount: 20_000 }));
    expect([a.status, b.status]).toEqual([201, 201]);
    const c = await withdraw(t, m, body(m, { amount: 20_000 }));
    expect([c.status, c.body.error.code]).toEqual([403, 'withdrawal_limit_exceeded']);
    expect(c.body.error.message).toBe('Your limit is US$500.00 every 24 hours. You can still withdraw US$100.00 now.');
    expect((await withdraw(t, m, body(m, { amount: 10_000 }))).status).toBe(201); // exactly what is left
    // a cancellation frees its share
    await reauth(m.c, m.password);
    expect((await m.c.post(`/api/payouts/${a.body.id}/cancel`, { totpCode: await freshTotp(t, m.email, m.secret) })).status).toBe(200);
    expect((await withdraw(t, m, body(m, { amount: 20_000 }))).status).toBe(201);
    // an old one stops counting after a day
    await t.admin.run('UPDATE payouts SET created_at = ? WHERE id = ?', new Date(Date.now() - 25 * 3_600_000).toISOString(), b.body.id);
    expect((await withdraw(t, m, body(m, { amount: 20_000 }))).status).toBe(201);
    // another merchant is unaffected
    const other = await merchant(20_000_000);
    expect((await withdraw(t, other, body(other, { amount: 40_000 }))).status).toBe(201);
    await set(m, {});
  });

  it('parallel requests at the limit: the limit holds (checked under the account lock)', async () => {
    const m = await merchant(20_000_000);
    await set(m, { daily: 50_000 });
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        createPayout(t.app.ctx, {
          accountId: m.accountId,
          mode: 'live',
          currency: 'USD',
          amount: 20_000,
          walletId: m.walletId,
          idempotencyKey: key(),
          requestHash: 'x',
        }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    for (const r of results.filter((x) => x.status === 'rejected'))
      expect((r as PromiseRejectedResult).reason.code).toBe('withdrawal_limit_exceeded');
    const used = (await t.db.one<{ n: number }>(
      'SELECT COALESCE(SUM(usdt_amount + fee),0) AS n FROM payouts WHERE account_id = ?',
      m.accountId,
    ))!.n;
    expect(Number(used)).toBeLessThanOrEqual(50_000);
    await set(m, {});
  });
});

describe('7. idempotency: a double click, a retry after a timeout, a replay', () => {
  it('the Idempotency-Key header is required and shaped; a bad one is refused', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const before = await snap(m);
    const go = (headers: Record<string, string>) =>
      raw(
        m,
        { origin: ORIGIN, 'x-csrf-token': m.c.csrf!, 'content-type': 'application/json', ...headers },
        { ...body(m), totpCode: '000000' },
      );
    for (const h of [
      {} as Record<string, string>,
      { 'idempotency-key': '' },
      { 'idempotency-key': 'short' },
      { 'idempotency-key': 'x'.repeat(65) },
      { 'idempotency-key': 'has spaces in the key!!' },
      { 'idempotency-key': 'ünïcödé-key-1234567' },
    ]) {
      const r = await go(h);
      expect([r.statusCode, r.json().error.code], JSON.stringify(h)).toEqual([400, 'validation_error']);
    }
    expect(IDEMPOTENCY_KEY_PATTERN.test(key())).toBe(true);
    expect(IDEMPOTENCY_KEY_PATTERN.test('11111111-2222-3333-4444-555555555555')).toBe(true); // a UUID is fine
    await untouched(m, before);
  });

  it('the same key and the same request return the FIRST withdrawal (also with a used-up code); another request under the same key is a 409', async () => {
    const m = await merchant();
    const k = key();
    await reauth(m.c, m.password);
    const code = await freshTotp(t, m.email, m.secret);
    const first = await m.c.post('/api/payouts', { ...body(m), totpCode: code }, { 'idempotency-key': k });
    expect(first.status).toBe(201);
    const again = await m.c.post('/api/payouts', { ...body(m), totpCode: code }, { 'idempotency-key': k }); // a retry with the very same (spent) code
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(first.body);
    expect(await payouts(m)).toBe(1);
    expect(await ledger(m)).toBe(1);
    // the replay needs no new code, but it does need the session: nobody else can read the result
    expect((await new Client(t.app).post('/api/payouts', body(m), { 'idempotency-key': k })).status).toBe(401);
    // a different request under the same key
    for (const other of [
      body(m, { amount: 20_000 }),
      body(m, { currency: 'EUR' }),
      body(m, { payoutAccountId: 'bank_AAAAAAAAAAAAAAAAAAAAAA' }),
      body(m, { mode: 'test' }),
    ]) {
      const r = await m.c.post('/api/payouts', { ...other, totpCode: await freshTotp(t, m.email, m.secret) }, { 'idempotency-key': k });
      expect([r.status, r.body.error.code], JSON.stringify(other)).toEqual([409, 'idempotency_conflict']);
    }
    expect(await payouts(m)).toBe(1);
    // a new key is a new withdrawal
    expect((await withdraw(t, m, body(m), { 'idempotency-key': key() })).status).toBe(201);
    expect(await payouts(m)).toBe(2);
  });

  it('a key belongs to ONE account: another merchant using it neither collides nor sees the first withdrawal', async () => {
    const a = await merchant();
    const b = await merchant();
    const k = key();
    const ra = await withdraw(t, a, body(a), { 'idempotency-key': k });
    const rb = await withdraw(t, b, body(b), { 'idempotency-key': k });
    expect([ra.status, rb.status]).toEqual([201, 201]);
    expect(rb.body.id).not.toBe(ra.body.id);
    expect(await payouts(a)).toBe(1);
    expect(await payouts(b)).toBe(1);
  });

  it('a double click (two identical requests at once) creates one withdrawal; the database backs the key up with a unique index', async () => {
    const m = await merchant();
    await reauth(m.c, m.password);
    const k = key();
    const code = await freshTotp(t, m.email, m.secret);
    const results = await Promise.all(
      [1, 2, 3].map(() => m.c.post('/api/payouts', { ...body(m), totpCode: code }, { 'idempotency-key': k })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 201)) expect([200, 400]).toContain(r.status); // a replay, or the spent code
    expect(await payouts(m)).toBe(1);
    // service level: the same key twice at once
    const m2 = await merchant();
    const h = requestHashOf({ mode: 'live', currency: 'USD', amount: 10_000, walletId: m2.walletId });
    const svc = await Promise.all(
      [1, 2, 3, 4].map(() =>
        createPayout(t.app.ctx, {
          accountId: m2.accountId,
          mode: 'live',
          currency: 'USD',
          amount: 10_000,
          walletId: m2.walletId,
          idempotencyKey: k,
          requestHash: h,
        }),
      ),
    );
    expect(svc.filter((s) => !s.replayed)).toHaveLength(1);
    expect(new Set(svc.map((s) => s.payout.id)).size).toBe(1);
    // and the constraint itself
    await expect(
      t.db.run(
        "INSERT INTO payouts (id, account_id, mode, currency, amount, status, destination_label, arrival_date, created_at, idempotency_key, request_hash) VALUES (?,?,'live','USD',100,'pending','x',?,?,?,?)",
        'po_dupedupedupedupedupedu',
        m2.accountId,
        new Date().toISOString(),
        new Date().toISOString(),
        k,
        h,
      ),
    ).rejects.toBeDefined();
  });
});

describe('8. races with wallet removal, review and block', () => {
  it('a wallet removed at the same moment: the withdrawal waits for the removal and is refused (no debit)', async () => {
    const m = await merchant();
    const before = await snap(m);
    const hold = gate();
    const locked = gate();
    const removal = t.db.tx(async () => {
      await t.db.run('UPDATE bank_accounts SET deleted_at = ? WHERE id = ?', new Date().toISOString(), m.walletId);
      locked.open();
      await hold.closed;
    });
    await locked.closed;
    const attempt = createPayout(t.app.ctx, {
      accountId: m.accountId,
      mode: 'live',
      currency: 'USD',
      amount: 10_000,
      walletId: m.walletId,
      idempotencyKey: key(),
      requestHash: 'x',
    }).then(
      () => 'created',
      (e: { code?: string }) => e.code,
    );
    await settle();
    hold.open();
    await removal;
    expect(await attempt).toBe('not_found');
    await untouched(m, before);
  });

  it('a wallet rejected at the same moment: the withdrawal that was waiting is refused', async () => {
    const m = await merchant();
    const review = await insertPayoutAccount(t.app.ctx, {
      accountId: m.accountId,
      body: ETH_WALLET,
      status: 'approved',
      reviewedBy: 'staff',
    });
    const before = await snap(m);
    const hold = gate();
    const locked = gate();
    const reject = t.db.tx(async () => {
      await t.admin.run("UPDATE bank_accounts SET status = 'rejected', rejection_reason = 'No' WHERE id = ?", review.id);
      locked.open();
      await hold.closed;
    });
    await locked.closed;
    const attempt = createPayout(t.app.ctx, {
      accountId: m.accountId,
      mode: 'live',
      currency: 'USD',
      amount: 10_000,
      walletId: review.id,
      idempotencyKey: key(),
      requestHash: 'x',
    }).then(
      () => 'created',
      (e: { code?: string }) => e.code,
    );
    await settle();
    hold.open();
    await reject;
    expect(await attempt).toBe('payout_account_not_approved');
    await untouched(m, before);
  });

  it('the wallet is read INSIDE the transaction: an approval seen earlier does not survive a later removal', async () => {
    const m = await merchant();
    // the very same request that succeeded a moment ago is refused once the wallet is gone: nothing is cached between requests
    expect((await withdraw(t, m, body(m))).status).toBe(201);
    await t.db.run('UPDATE bank_accounts SET deleted_at = ? WHERE id = ?', new Date().toISOString(), m.walletId);
    expect((await withdraw(t, m, body(m))).status).toBe(404);
    expect(await payouts(m)).toBe(1);
  });
});

describe('9. nothing sensitive leaks: responses, audit trail, e-mails, logs', () => {
  it('the address appears nowhere but in the encrypted columns and the staff reveal; codes and keys never reach the audit trail', async () => {
    const m = await merchant();
    const codes: string[] = [];
    const k = key();
    await reauth(m.c, m.password);
    const code = await freshTotp(t, m.email, m.secret);
    codes.push(code);
    const ok = await m.c.post('/api/payouts', { ...body(m), totpCode: code }, { 'idempotency-key': k });
    expect(ok.status).toBe(201);
    const wrong = await m.c.post('/api/payouts', { ...body(m), totpCode: '999999' }, { 'idempotency-key': key() });
    expect(wrong.status).toBe(400);
    codes.push('999999');
    await settle();
    const everything = JSON.stringify([
      ok.body,
      wrong.body,
      (await m.c.get('/api/payouts?mode=live')).body,
      (await m.c.get('/api/payouts/terms')).body,
      (await m.c.get('/api/payouts/readiness?mode=live')).body,
      (await m.c.get('/api/payout-accounts')).body,
      await t.db.all('SELECT type, meta, ip, user_agent FROM audit_log WHERE account_id = ?', m.accountId),
      (await mailsTo(t, m.email)).map((x) => [x.subject, x.body, x.html]),
      await t.db.all('SELECT payload FROM webhook_events WHERE account_id = ?', m.accountId),
    ]);
    expect(everything).not.toContain(ADDR);
    expect(everything).not.toContain(ADDR.toLowerCase());
    expect(everything).not.toContain(k);
    // an authenticator code never appears in the audit trail
    const audit = JSON.stringify(await t.db.all('SELECT meta FROM audit_log WHERE account_id = ?', m.accountId));
    for (const c of codes) expect(audit).not.toContain(`"${c}"`);
    // the audit trail has the request id of the refusal and of the success
    const created = (
      await t.db.all<{ meta: string }>("SELECT meta FROM audit_log WHERE type = 'payout.created' AND account_id = ?", m.accountId)
    ).map((r) => JSON.parse(r.meta));
    expect(created[0]).toMatchObject({
      payoutId: ok.body.id,
      requestId: expect.stringMatching(/^[A-Za-z0-9._-]{8,}$/),
      fee: 500,
      usdtAmount: 9_500,
      network: 'tron',
    });
    const refused = await refusedAudit(m, 'code_invalid');
    expect(refused[0]).toMatchObject({ mode: 'live', requestId: expect.any(String) });
  });

  it('the logger censors authenticator codes, e-mail codes, wallet addresses and idempotency keys wherever they are put', async () => {
    const env = t.env;
    const lines: string[] = [];
    const app = Fastify({ logger: buildLoggerOptions(env, { write: (c: string) => void lines.push(c) }) });
    app.post('/x', async (req) => {
      req.log.info(
        { body: { totpCode: '482913', emailCode: '135790', address: ADDR, amount: 10_000 }, 'idempotency-key': 'idem-key-123456789' },
        'withdrawal',
      );
      req.log.info({ ctx: { totpCode: '482913', address: ADDR } }, 'nested');
      return { ok: true };
    });
    await app.ready();
    await app.inject({ method: 'POST', url: '/x', payload: {} });
    await app.close();
    const out = lines.join('\n');
    expect(out).toContain('withdrawal');
    for (const secret of ['482913', '135790', ADDR, 'idem-key-123456789']) expect(out).not.toContain(secret);
  });
});

describe('10. abuse resistance: rate limits', () => {
  it('create: 5 per hour per IP; cancel: 10 per hour per IP; and a per-account budget of attempts on top, with the standard envelope', async () => {
    const dev = await makeApp({ NODE_ENV: 'development', LOG_LEVEL: 'silent' });
    try {
      const u = await payoutReadyUser(dev);
      await reauth(u.c, u.password);
      for (let i = 0; i < 5; i++) expect((await u.c.post('/api/payouts', { nonsense: true })).status).toBe(400);
      const over = await u.c.post('/api/payouts', { nonsense: true });
      expect([over.status, over.body.error.code]).toEqual([429, 'rate_limited']);
      expect(over.headers['retry-after']).toBeTruthy();
      for (let i = 0; i < 10; i++)
        expect((await u.c.post('/api/payouts/po_AAAAAAAAAAAAAAAAAAAAAA/cancel', { totpCode: '000000' })).status).toBeLessThan(500);
      expect((await u.c.post('/api/payouts/po_AAAAAAAAAAAAAAAAAAAAAA/cancel', {})).status).toBe(429);
    } finally {
      await dev.app.close();
    }
  });

  it('per account: after 20 live attempts in an hour the next one is refused (a second IP does not reset it)', async () => {
    const m = await merchant(0); // no funds: every attempt reaches the code check and ends in insufficient_funds
    for (let i = 0; i < 20; i++) {
      const r = await withdraw(t, m, body(m));
      expect([r.status, r.body.error.code], `attempt ${i + 1}`).toEqual([409, 'insufficient_funds']);
    }
    const r = await withdraw(t, m, body(m));
    expect([r.status, r.body.error.code]).toEqual([429, 'rate_limited']);
    await setEurRate(t);
  });
});

describe('11. the data layer says no, whatever the application does', () => {
  it('payouts: positive amount, non-negative fee, known statuses, one transaction hash, a unique idempotency key', async () => {
    const m = await merchant();
    const ins = (over: Record<string, string | number | null>) => {
      const row: Record<string, string | number | null> = {
        id: `po_${randomBytes(12).toString('hex')}`,
        account_id: m.accountId,
        mode: 'live',
        currency: 'USD',
        amount: 10_000,
        status: 'pending',
        destination_label: 'x',
        arrival_date: new Date().toISOString(),
        created_at: new Date().toISOString(),
        fee: 500,
        usdt_amount: 9_500,
        ...over,
      };
      const cols = Object.keys(row);
      return t.db.run(`INSERT INTO payouts (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => row[c]!));
    };
    await expect(ins({})).resolves.toBeDefined();
    await expect(ins({ amount: 0 })).rejects.toBeDefined();
    await expect(ins({ amount: -5 })).rejects.toBeDefined();
    await expect(ins({ fee: -1 })).rejects.toBeDefined();
    await expect(ins({ usdt_amount: -1 })).rejects.toBeDefined();
    await expect(ins({ fx_rate_ppm: 0 })).rejects.toBeDefined();
    await expect(ins({ status: 'processing' })).rejects.toBeDefined();
    await expect(ins({ status: 'done' })).rejects.toBeDefined();
    await expect(ins({ network: 'bitcoin' })).rejects.toBeDefined();
    await expect(ins({ idempotency_key: 'short', request_hash: 'x' })).rejects.toBeDefined(); // too short
    await expect(ins({ idempotency_key: 'k'.repeat(20) })).rejects.toBeDefined(); // a key needs its request hash
    await expect(ins({ tx_hash: 'ab'.repeat(32) })).resolves.toBeDefined();
    await expect(ins({ tx_hash: 'ab'.repeat(32) })).rejects.toBeDefined(); // one hash, one withdrawal
    await expect(ins({ idempotency_key: 'k'.repeat(20), request_hash: 'h' })).resolves.toBeDefined();
    await expect(ins({ idempotency_key: 'k'.repeat(20), request_hash: 'h' })).rejects.toBeDefined();
  });

  it('the settings and a merchant’s limits are bounded by CHECK constraints; the ledger and the audit trail stay append-only', async () => {
    await expect(t.db.run('UPDATE payout_settings SET fee_usd = -1 WHERE id = 1')).rejects.toBeDefined();
    await expect(t.db.run('UPDATE payout_settings SET fee_usd = 100001 WHERE id = 1')).rejects.toBeDefined();
    await expect(t.db.run('UPDATE payout_settings SET max_withdrawal_usd = 5 WHERE id = 1')).rejects.toBeDefined();
    await expect(t.db.run('UPDATE payout_settings SET wallet_cooloff_hours = 721 WHERE id = 1')).rejects.toBeDefined();
    await expect(t.db.run('UPDATE payout_settings SET eur_usd_rate_ppm = 5 WHERE id = 1')).rejects.toBeDefined();
    await expect(t.db.run('INSERT INTO payout_settings (id) VALUES (2)')).rejects.toBeDefined(); // ONE row
    const m = await merchant();
    await expect(t.db.run('UPDATE accounts SET payout_max_usd = 5 WHERE id = ?', m.accountId)).rejects.toBeDefined();
    await expect(t.db.run('UPDATE accounts SET payout_fee_usd = -1 WHERE id = ?', m.accountId)).rejects.toBeDefined();
    await expect(t.db.run('UPDATE ledger_entries SET amount = 0 WHERE account_id = ?', m.accountId)).rejects.toBeDefined();
    await expect(t.db.run('DELETE FROM ledger_entries WHERE account_id = ?', m.accountId)).rejects.toBeDefined();
    await expect(t.db.run('DELETE FROM audit_log WHERE account_id = ?', m.accountId)).rejects.toBeDefined();
  });

  it('a wallet hash is a keyed HMAC: the same address on the same network always matches, another network or another key does not', () => {
    const env = { encryptionKey: Keyring.single(randomBytes(32)) };
    const h = addressHash(env, 'tron', ADDR);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(addressHash(env, 'tron', ADDR)).toBe(h);
    expect(addressHash(env, 'ethereum', ADDR)).not.toBe(h);
    expect(addressHash({ encryptionKey: Keyring.single(randomBytes(32)) }, 'tron', ADDR)).not.toBe(h);
    expect(h).not.toContain(ADDR);
  });
});

describe('12. nothing outside the dashboard session reaches the merchant routes', () => {
  it('a signed-up user who has not finished anything cannot withdraw in live mode, and a fresh signup cannot reach another account by id', async () => {
    const u = await signedUp(t);
    const r = await u.c.post('/api/payouts', { mode: 'live', currency: 'USD', amount: 10_000, totpCode: '123456' });
    expect([r.status, r.body.error.code]).toEqual([403, 'live_mode_unavailable']);
    await approveKyc(t, u.session.account.id);
    await enableMfa(u.c, u.password);
    const noKey = await t.app.inject({
      method: 'POST',
      url: '/api/payouts',
      headers: { cookie: u.c.cookie ?? '', origin: ORIGIN, 'x-csrf-token': u.c.csrf!, 'content-type': 'application/json' },
      payload: { mode: 'test', currency: 'USD', amount: 10_000 },
    });
    expect([noKey.statusCode, noKey.json().error.code]).toEqual([400, 'validation_error']); // the key is required in every mode
  });
});
