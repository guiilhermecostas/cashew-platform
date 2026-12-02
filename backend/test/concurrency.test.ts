import { authenticator } from 'otplib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LoginGuard } from '../src/modules/auth/service.js';
import {
  ApiClient,
  Client,
  addLedger,
  approvedUser,
  createApiKey,
  enableMfa,
  freshTotp,
  makeApp,
  signedUp,
  signupBody,
  startSignup,
  verifyEmail,
  type TestCtx,
} from './helpers.js';

/**
 * Race tests on REAL concurrent connections: two API "instances" (two pools, two Fastify apps) on ONE database, requests fired together.
 * A single-writer database would hide these races; PostgreSQL does not, so each critical section has an explicit lock or a conditional write
 * (ADR-0013). The invariants below must hold whatever the interleaving.
 */
let a: TestCtx;
let b: TestCtx;
beforeAll(async () => {
  a = await makeApp();
  b = await makeApp({}, { database: a.database }); // a second server process on the same data
});
afterAll(async () => {
  await a.app.close();
  await b.app.close();
});

/** The same signed-in browser talking to instance A and instance B (sessions live in the database, so both accept the cookie). */
const twin = (c: Client): [Client, Client] => {
  const other = new Client(b.app);
  other.cookie = c.cookie;
  other.csrf = c.csrf;
  return [c, other];
};
const alternate = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));

describe('money', () => {
  it('20 parallel payout requests against a balance that allows 3: exactly 3 succeed and the ledger balances', async () => {
    const u = await signedUp(a);
    const acct = u.session.account.id as string;
    await addLedger(a, acct, 'test', 'USD', 35_000);
    const [c1, c2] = twin(u.c);
    const rs = await Promise.all(
      alternate(20, (i) => (i % 2 ? c1 : c2).post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 })),
    );
    const ok = rs.filter((r) => r.status === 201);
    const refused = rs.filter((r) => r.status === 409);
    expect(ok).toHaveLength(3);
    expect(refused).toHaveLength(17);
    expect(new Set(refused.map((r) => r.body.error.code))).toEqual(new Set(['insufficient_funds']));
    // the ledger: 35,000 credited, three debits of 10,000, nothing negative, every debit points at a payout
    const sum = (await a.admin.one<{ s: number; n: number }>(
      'SELECT SUM(amount) AS s, COUNT(*) AS n FROM ledger_entries WHERE account_id = ?',
      acct,
    ))!;
    expect(sum.s).toBe(5_000);
    expect(sum.n).toBe(4);
    expect(await a.admin.all('SELECT 1 FROM payouts WHERE account_id = ?', acct)).toHaveLength(3);
    expect(
      await a.admin.all(
        "SELECT 1 FROM ledger_entries l WHERE account_id = ? AND type = 'payout' AND NOT EXISTS (SELECT 1 FROM payouts p WHERE p.id = l.ref_id)",
        acct,
      ),
    ).toHaveLength(0);
  });

  it('two parallel refunds of one simulated payment: one wins, the money leaves exactly once', async () => {
    const u = await signedUp(a);
    const acct = u.session.account.id as string;
    const pay = await u.c.post('/api/payments/test', { amount: 10_000, currency: 'USD', outcome: 'succeeded' });
    expect(pay.status).toBe(201);
    const [c1, c2] = twin(u.c);
    const rs = await Promise.all([c1, c2, c1, c2, c1, c2].map((c) => c.post(`/api/payments/${pay.body.id}/refund`, {})));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(5);
    const refunds = await a.admin.all<{ amount: number }>(
      "SELECT amount FROM ledger_entries WHERE account_id = ? AND type = 'refund'",
      acct,
    );
    expect(refunds.map((r) => r.amount)).toEqual([-10_000]);
  });

  it('parallel requests with one Idempotency-Key create ONE payment session, whichever instance they hit', async () => {
    const m = await approvedUser(a);
    const secret = await createApiKey(m.c, 'test');
    const apis = [new ApiClient(a.app, secret), new ApiClient(b.app, secret)];
    const headers = { 'idempotency-key': 'order-4711' };
    const rs = await Promise.all(
      alternate(12, (i) => apis[i % 2]!.post('/v1/payment-sessions', { amount: 5_000, currency: 'usd' }, headers)),
    );
    for (const r of rs) expect([201, 409]).toContain(r.status); // 409 = "still being processed" for a loser that came in too early
    const created = rs.filter((r) => r.status === 201);
    expect(created.length).toBeGreaterThanOrEqual(1);
    expect(new Set(created.map((r) => r.body.id)).size).toBe(1); // replays return the SAME session
    expect(await a.admin.all('SELECT 1 FROM checkout_sessions WHERE account_id = ?', m.session.account.id)).toHaveLength(1);
  });
});

describe('audit trail', () => {
  it('concurrent appends from two instances never fork the hash chain', async () => {
    const before = (await a.admin.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM audit_log'))!.n;
    await Promise.all(
      alternate(60, (i) => {
        const inst = i % 2 ? a : b; // a transaction and the audit writer of the SAME instance (one pool): see the pool-starvation note in ADR-0013
        return i % 3 === 0
          ? // a few inside a transaction (deferred to just before COMMIT), the rest on their own
            inst.db.tx(async () => {
              await inst.app.ctx.audit.record('race.in_tx', { ip: '203.0.113.9' }, { i });
            })
          : inst.app.ctx.audit.record('race.alone', { ip: '203.0.113.9' }, { i });
      }),
    );
    expect((await a.admin.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM audit_log'))!.n).toBe(before + 60);
    expect((await a.app.ctx.audit.verifyChain()).ok).toBe(true);
    const fork = (await a.admin.one<{ forks: number }>('SELECT COUNT(*)::int - COUNT(DISTINCT prev_hash)::int AS forks FROM audit_log'))!
      .forks;
    expect(fork).toBe(0); // no two rows chain to the same predecessor
  });

  it('an audit entry exists if and only if its transaction committed', async () => {
    const marker = `race.rolled_back.${Date.now()}`;
    await expect(
      a.db.tx(async () => {
        await a.app.ctx.audit.record(marker, {}, null);
        throw new Error('nope');
      }),
    ).rejects.toThrow('nope');
    expect(await a.admin.all('SELECT 1 FROM audit_log WHERE type = ?', marker)).toHaveLength(0);
    await a.db.tx(async () => {
      await a.app.ctx.audit.record(`${marker}.ok`, {}, null);
    });
    expect(await a.admin.all('SELECT 1 FROM audit_log WHERE type = ?', `${marker}.ok`)).toHaveLength(1);
  });
});

describe('authentication', () => {
  it('a TOTP code can be used once even when two logins present it at the same moment', async () => {
    const u = await signedUp(a);
    await verifyEmail(a, u.email);
    const secret = await enableMfa(u.c, u.password);
    const code = await freshTotp(a, u.email, secret); // replay state reset to long ago: this code is valid exactly once
    const challenge = async (app: TestCtx) => {
      const c = new Client(app.app);
      const r = await c.post('/api/auth/login', { email: u.email, password: u.password });
      expect(r.body.status, JSON.stringify(r.body)).toBe('mfa_required');
      return { c, id: r.body.challengeId as string };
    };
    const [x, y] = await Promise.all([challenge(a), challenge(b)]);
    const rs = await Promise.all([
      x.c.post('/api/auth/login/mfa', { challengeId: x.id, code }),
      y.c.post('/api/auth/login/mfa', { challengeId: y.id, code }),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 401]);
    void authenticator;
  });

  it('a failure counted at the very moment a success clears the counter never crashes (the row can vanish between creating it and reading it)', async () => {
    const guards = [new LoginGuard(a.db), new LoginGuard(b.db)];
    const outcomes: Array<PromiseSettledResult<unknown>> = [];
    for (let i = 0; i < 150; i++) {
      const key = `race-${Date.now()}-${i}`;
      await guards[0]!.fail(key); // the counter exists, as it does for a person who has already tried
      outcomes.push(
        ...(await Promise.allSettled([
          guards[0]!.fail(key),
          guards[1]!.reset(key),
          guards[1]!.claim(key),
          guards[0]!.reset(key),
          guards[1]!.throttle('race', key, 5, 60_000),
        ])),
      );
    }
    expect(outcomes.filter((o) => o.status === 'rejected').map((o) => String((o as PromiseRejectedResult).reason))).toEqual([]);
  });

  it('parallel wrong sign-up codes can never exceed the 5 attempts: the registration dies and the right code no longer works', async () => {
    const c = new Client(a.app);
    const body = signupBody();
    const s = await startSignup(c, body);
    expect(s.status).toBe(201);
    const real = (await a.db.one<{ body: string }>(
      'SELECT body FROM dev_outbox WHERE to_addr = ? ORDER BY seq DESC LIMIT 1',
      body.email,
    ))!.body.match(/\b(\d{6})\b/)![1]!;
    const wrong = real === '000000' ? '000001' : '000000';
    const clients = [new Client(a.app), new Client(b.app)];
    const rs = await Promise.all(
      alternate(24, (i) => clients[i % 2]!.post('/api/auth/signup/verify', { registrationId: s.body.registrationId, code: wrong })),
    );
    expect(rs.filter((r) => r.status === 400)).toHaveLength(4); // attempts 1-4: "not correct"
    expect(rs.filter((r) => r.status === 410)).toHaveLength(20); // the 5th destroys it, the rest find nothing / are refused
    const late = await c.post('/api/auth/signup/verify', { registrationId: s.body.registrationId, code: real });
    expect(late.status).toBe(410);
    expect(await a.admin.all('SELECT 1 FROM users WHERE lower(email) = lower(?)', body.email)).toHaveLength(0);
  });

  it('parallel failed logins are all counted: the account locks, nothing answers 500', async () => {
    const u = await signedUp(a);
    const clients = [new Client(a.app), new Client(b.app)];
    const rs = await Promise.all(
      alternate(12, (i) => clients[i % 2]!.post('/api/auth/login', { email: u.email, password: 'definitely-wrong-password-1' })),
    );
    for (const r of rs) expect([401, 429]).toContain(r.status);
    const lock = await a.admin.one<{ lock_level: number; locked_until: string | null }>(
      'SELECT lock_level, locked_until FROM login_attempts ORDER BY lock_level DESC LIMIT 1',
    );
    expect(lock!.lock_level).toBeGreaterThanOrEqual(1);
    const good = await new Client(b.app).post('/api/auth/login', { email: u.email, password: u.password });
    expect(good.status).toBe(429); // locked, even with the right password
  });
});
