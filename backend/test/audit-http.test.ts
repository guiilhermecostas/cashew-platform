import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptField, sha256 } from '../src/lib/crypto.js';
import { resetStaff } from '../src/modules/admin/provision.js';
import { makeStaff } from './admin-helpers.js';
import { Client, enableMfa, freshTotp, makeApp, prodEnv, signedUp, type TestCtx } from './helpers.js';

/**
 * Independent HTTP-surface audit (read-only review of every route family).
 *
 * Every test asserts the SAFE behaviour of a weakness that was CONFIRMED against the code. They were `it.fails` markers (passing while the weakness
 * existed); each one that has been FIXED is now a normal regression test (`it`). AUDIT-HTTP-06 (recovery codes at rest) was fixed by the data-layer
 * hardening (keyed hash of the recovery codes) and flipped here once that landed.
 *
 *   AUDIT-HTTP-01  per-IP rate limits are keyed on the full IPv6 address (a /64 gives an attacker 2^64 identities)
 *   AUDIT-HTTP-02  forgot-password does very different work for an existing and an unknown e-mail (timing oracle for enumeration)
 *   AUDIT-HTTP-03  a NUL byte in a few free-text fields / path ids reaches PostgreSQL and answers 500
 *   AUDIT-HTTP-04  /readyz is unauthenticated, not rate limited, not cached and runs database queries on every call
 *   AUDIT-HTTP-05  the staff sign-in lockout can be triggered by anyone who knows an e-mail and `admin:reset` does not clear it
 *   AUDIT-HTTP-06  backup (recovery) codes are stored as a bare, unsalted SHA-256 of a 50-bit code
 *   AUDIT-HTTP-07  turning two-factor authentication OFF keeps every other session of the user alive
 *   AUDIT-HTTP-08  password guesses are not claimed before they are compared: parallel sign-ins slip past the 5-failure lockout
 */

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

/** Counts every statement the data layer runs while `fn` runs. */
async function countStatements(ctx: TestCtx, fn: () => Promise<unknown>): Promise<number> {
  let n = 0;
  const db = ctx.db as unknown as Record<string, (...a: unknown[]) => unknown>;
  const orig = { one: db.one!, all: db.all!, run: db.run! };
  for (const k of ['one', 'all', 'run'] as const)
    db[k] = (...a: unknown[]) => {
      n++;
      return orig[k].apply(ctx.db, a);
    };
  try {
    await fn();
  } finally {
    for (const k of ['one', 'all', 'run'] as const) db[k] = orig[k];
  }
  return n;
}

/** The authenticator secret of a user (decrypted with the test key), to generate codes the way the user's app would. */
async function secretOf(ctx: TestCtx, email: string): Promise<string> {
  const u = (await ctx.db.one<{ id: string; mfa_secret_enc: string }>(
    'SELECT id, mfa_secret_enc FROM users WHERE lower(email) = lower(?)',
    email,
  ))!;
  return decryptField(ctx.env.encryptionKey, u.mfa_secret_enc, `user:${u.id}:mfa`);
}

describe('rate limiting', () => {
  it('AUDIT-HTTP-01: addresses of one IPv6 /64 share one rate-limit bucket (an attacker with a /64 is limited like one IPv4 address)', async () => {
    const prod = await makeApp(prodEnv({ APP_ORIGIN: 'https://app.example.com' }), { mailer: { send: async () => undefined } });
    try {
      const codes: number[] = [];
      // /api/auth/forgot-password allows 5 requests per hour per client address. Nine different addresses of the same /64:
      for (let i = 1; i <= 9; i++) {
        const r = await prod.app.inject({
          method: 'POST',
          url: '/api/auth/forgot-password',
          headers: { origin: 'https://app.example.com', 'x-forwarded-for': `2001:db8:abcd:12::${i}` },
          payload: { email: 'nobody@example.com' },
        });
        codes.push(r.statusCode);
      }
      expect(codes).toContain(429); // SAFE: the sixth request from the same /64 is refused. Today all nine answer 200.
    } finally {
      await prod.app.close();
    }
  }, 60_000);
});

describe('enumeration', () => {
  it('AUDIT-HTTP-02: an existing and an unknown e-mail cost forgot-password the same work (same number of database statements)', async () => {
    const u = await signedUp(t); // the account exists in the shared database
    // a second server instance on the same data with a no-op mailer: production sends mail in the background, so it costs no database work either way
    const quiet = await makeApp({}, { mailer: { send: async () => undefined }, database: t.database });
    try {
      const c = new Client(quiet.app);
      const existing = await countStatements(quiet, () => c.post('/api/auth/forgot-password', { email: u.email }));
      const unknown = await countStatements(quiet, () =>
        c.post('/api/auth/forgot-password', { email: `nobody-${Date.now()}@example.com` }),
      );
      expect(existing).toBe(unknown); // today: about 9 statements (throttle transaction, token issue, audit-chain append) against 1
    } finally {
      await quiet.app.close();
    }
  }, 60_000);
});

describe('input validation', () => {
  it('AUDIT-HTTP-03: a NUL byte in a free-text field or an unvalidated path id is a 4xx, never a 500', async () => {
    const u = await signedUp(t);
    const statuses = {
      deleteSession: (await u.c.del('/api/account/sessions/%00')).status,
      apiKeyName: (await u.c.post('/api/developers/keys', { name: 'a\u0000b', mode: 'test' })).status,
      paymentLinkDescription: (
        await u.c.post('/api/payment-sessions', { mode: 'test', amount: 1000, currency: 'usd', description: 'a\u0000b' })
      ).status,
      testPaymentDescription: (
        await u.c.post('/api/payments/test', { amount: 1000, currency: 'USD', outcome: 'succeeded', description: 'a\u0000b' })
      ).status,
    };
    for (const [where, status] of Object.entries(statuses)) expect(status, where).toBeLessThan(500); // today: 500 for all four
  }, 60_000);
});

describe('health endpoints', () => {
  it('AUDIT-HTTP-04: repeated unauthenticated /readyz calls do not each hit the database (cached for a few seconds, or rate limited)', async () => {
    const statements = await countStatements(t, async () => {
      for (let i = 0; i < 20; i++) await t.app.inject({ method: 'GET', url: '/readyz' });
    });
    expect(statements).toBeLessThanOrEqual(6); // today: 40 (two statements per call, no limit, no cache)
  });
});

describe('staff console availability', () => {
  it('AUDIT-HTTP-05: `admin:reset` (the only recovery path) also clears a sign-in lockout that a stranger can trigger', async () => {
    const s = await makeStaff(t, 'admin');
    const stranger = new Client(t.app);
    for (let i = 0; i < 5; i++) await stranger.post('/api/admin/auth/login', { email: s.email, password: `wrong-password-${i}` });
    const locked = await new Client(t.app).post('/api/admin/auth/login', { email: s.email, password: s.password });
    expect(locked.status).toBe(429); // the lock itself works: whoever knows the address locks the member out for 15 minutes (doubling up to 24 h)
    const fresh = await resetStaff(t.app.ctx, s.email); // the operator re-issues the credentials
    const again = await new Client(t.app).post('/api/admin/auth/login', { email: s.email, password: fresh.temporaryPassword });
    expect(again.status).toBe(200); // SAFE: the operator's reset unlocks the member. Today: still 429.
  }, 90_000);
});

describe('credentials at rest', () => {
  it('AUDIT-HTTP-06: recovery codes are stored keyed (HMAC with the server pepper), not as a bare SHA-256 of a 50-bit code', async () => {
    const u = await signedUp(t);
    await enableMfa(u.c);
    await u.c.post('/api/auth/reauth', { password: u.password });
    const r = await u.c.post('/api/account/mfa/backup-codes', { code: await freshTotp(t, u.email, await secretOf(t, u.email)) });
    expect(r.status).toBe(200);
    const rows = await t.db.all<{ code_hash: string }>(
      'SELECT code_hash FROM mfa_backup_codes WHERE user_id = (SELECT id FROM users WHERE lower(email) = lower(?))',
      u.email,
    );
    expect(rows.length).toBe(10);
    for (const plain of r.body.backupCodes as string[]) expect(rows.map((x) => x.code_hash)).not.toContain(sha256(plain.toLowerCase())); // today: it IS the bare SHA-256
  }, 60_000);
});

describe('session lifecycle', () => {
  it('AUDIT-HTTP-07: turning two-factor authentication OFF signs the other devices out (turning it on already does)', async () => {
    const u = await signedUp(t);
    await enableMfa(u.c); // rotates this session and revokes every other one
    const secret = await secretOf(t, u.email);
    const other = new Client(t.app); // a second device signs in with password + code
    const l = await other.post('/api/auth/login', { email: u.email, password: u.password });
    expect(l.body.status).toBe('mfa_required');
    const m = await other.post('/api/auth/login/mfa', { challengeId: l.body.challengeId, code: await freshTotp(t, u.email, secret) });
    expect(m.status).toBe(200);
    await u.c.post('/api/auth/reauth', { password: u.password }); // the first device turns two-factor off
    const off = await u.c.post('/api/account/mfa/disable', { code: await freshTotp(t, u.email, secret) });
    expect(off.status).toBe(200);
    expect((await other.get('/api/auth/session')).status).toBe(401); // SAFE: the other device is signed out. Today: 200.
  }, 60_000);
});

describe('brute force', () => {
  it('AUDIT-HTTP-08: at most 5 password guesses are evaluated for one e-mail, however many requests arrive at the same time', async () => {
    const u = await signedUp(t);
    // The route limit is relaxed in the test app (x1000); in production the same burst only needs several client addresses (see AUDIT-HTTP-01).
    const burst = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        new Client(t.app).post('/api/auth/login', { email: u.email, password: `wrong-guess-number-${i}` }),
      ),
    );
    const evaluated = burst.filter((r) => r.status === 401).length; // 401 = the password was actually compared; 429 = refused by the lockout
    expect(evaluated).toBeLessThanOrEqual(5); // today: nearly all 30 are compared before the first failure is recorded (the attempt is counted AFTER the Argon2 check)
  }, 90_000);
});
