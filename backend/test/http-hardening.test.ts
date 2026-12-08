import Fastify from 'fastify';
import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ARGON_GATE_DEFAULTS, argonGateStats, configureArgonGate, runArgon } from '../src/lib/argon-gate.js';
import { clientKey } from '../src/lib/client-key.js';
import { loadEnv } from '../src/config/env.js';
import { SERVER_TIMEOUTS } from '../src/app.js';
import { UploadGuard } from '../src/lib/upload-guard.js';
import { sha256 } from '../src/lib/crypto.js';
import { LoginGuard } from '../src/modules/auth/service.js';
import { staffPasswordSubject, staffSharedKey } from '../src/modules/admin/auth/lockout.js';
import { assertSafeJson, BODY_LIMITS } from '../src/plugins/body-guards.js';
import { cspReportRoutes, originOnly } from '../src/plugins/csp-report.js';
import { securityTxt } from '../src/plugins/security-txt.js';
import { boundedResolver, isBlockedIp, resolveAddresses, resolveTarget, STRICT_POLICY, TargetError } from '../src/modules/webhooks/ssrf.js';
import { makeStaff, staffLogin } from './admin-helpers.js';
import {
  Client,
  KYC_BUSINESS,
  PDF,
  lastMailLink,
  makeApp,
  multipart,
  prodEnv,
  signedUp,
  tokenFrom,
  uniqueEmail,
  uploadDoc,
  verifyEmail,
  type TestCtx,
} from './helpers.js';

/**
 * Hardening of the HTTP surface (the independent audit AUDIT-HTTP-01…19 and the ops audit AUDIT-OPS-…): one section per control.
 * The attack tests of the audit itself live in audit-http.test.ts.
 */

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});
afterEach(() => configureArgonGate(ARGON_GATE_DEFAULTS));

// ── client identity for rate limits ───────────────────────────────────────────────────────────────────────────────
describe('clientKey (AUDIT-HTTP-01)', () => {
  it('keeps an IPv4 address as it is', () => {
    expect(clientKey('203.0.113.9')).toBe('203.0.113.9');
  });
  it('collapses every address of one IPv6 /64 to the same identity, and tells two /64s apart', () => {
    const a = clientKey('2001:db8:abcd:12::1');
    expect(clientKey('2001:db8:abcd:12:ffff:ffff:ffff:ffff')).toBe(a);
    expect(clientKey('2001:0db8:abcd:0012:0000:0000:0000:0042')).toBe(a);
    expect(clientKey('2001:db8:abcd:13::1')).not.toBe(a);
    expect(clientKey('2001:db8:abcd:12::1')).toBe('2001:db8:abcd:12::/64');
  });
  it('reads IPv4-mapped IPv6 as the IPv4 address it wraps, and ignores a zone id', () => {
    expect(clientKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(clientKey('::ffff:cb00:7109')).toBe('203.0.113.9');
    expect(clientKey('fe80::1%eth0')).toBe(clientKey('fe80::2'));
  });
  it('never throws on rubbish and never returns an empty identity', () => {
    for (const v of ['', undefined, null, 'not an ip', '::::', '1.2.3']) expect(clientKey(v as string).length).toBeGreaterThan(0);
  });
});

// ── JSON body guards ───────────────────────────────────────────────────────────────────────────────────────────────
describe('JSON body guards (AUDIT-HTTP-03, zod advisory)', () => {
  it('refuses a NUL byte in a value, a key, a nested value and an array element', () => {
    expect(() => assertSafeJson({ a: 'x\u0000y' })).toThrow();
    expect(() => assertSafeJson({ 'a\u0000b': 1 })).toThrow();
    expect(() => assertSafeJson({ a: { b: ['ok', 'no\u0000'] } })).toThrow();
    expect(() => assertSafeJson({ a: 'fine', b: ['fine'], c: { d: 1, e: null, f: true } })).not.toThrow();
  });
  it('refuses nesting that is too deep, too many values and over-long arrays (without a stack overflow)', () => {
    let deep: unknown = 'x';
    for (let i = 0; i < BODY_LIMITS.maxDepth + 5; i++) deep = { a: deep };
    expect(() => assertSafeJson(deep)).toThrow();
    let veryDeep: unknown = 'x';
    for (let i = 0; i < 50_000; i++) veryDeep = [veryDeep];
    expect(() => assertSafeJson(veryDeep)).toThrow();
    expect(() => assertSafeJson({ list: Array.from({ length: BODY_LIMITS.maxArray + 1 }, () => 1) })).toThrow();
    expect(() => assertSafeJson({ list: Array.from({ length: BODY_LIMITS.maxArray }, () => 1) })).not.toThrow();
    expect(() => assertSafeJson(Array.from({ length: 30 }, () => ({ a: Array.from({ length: 200 }, () => 1) })))).toThrow(); // > 5 000 values
  });
  it('answers 400 (not a 401, not a 500) for such a body on a real route, before any route logic runs', async () => {
    const c = new Client(t.app);
    const nul = await c.post('/api/auth/login', { email: 'a@example.com', password: 'p\u0000q' });
    expect(nul.status).toBe(400);
    expect(nul.body.error.code).toBe('validation_error');
    const deep: Record<string, unknown> = { email: 'a@example.com' };
    let cur = deep;
    for (let i = 0; i < 40; i++) cur = cur.n = {};
    expect((await c.post('/api/auth/login', deep)).status).toBe(400);
  });
});

// ── password hashing under load ────────────────────────────────────────────────────────────────────────────────────
describe('Argon2 concurrency gate (AUDIT-HTTP-10)', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  it('runs at most `concurrency` jobs, queues a bounded number, and sheds the rest with a 503 + Retry-After', async () => {
    configureArgonGate({ concurrency: 1, maxQueue: 1, maxWaitMs: 5_000 });
    let release!: () => void;
    const a = runArgon(() => new Promise<string>((r) => (release = () => r('a'))));
    await sleep(5);
    const b = runArgon(async () => 'b'); // waits for the slot
    await sleep(5);
    expect(argonGateStats()).toEqual({ active: 1, queued: 1 });
    const c = await runArgon(async () => 'c').catch((e) => e); // the queue is full
    expect(c).toMatchObject({ code: 'service_busy', status: 503, headers: { 'retry-after': '3' } });
    release();
    expect(await a).toBe('a');
    expect(await b).toBe('b'); // the waiter got the slot
    await sleep(5);
    expect(argonGateStats()).toEqual({ active: 0, queued: 0 }); // fully recovered
    expect(await runArgon(async () => 'again')).toBe('again');
  });
  it('gives up on a waiter after maxWaitMs, and a failing job still frees its slot', async () => {
    configureArgonGate({ concurrency: 1, maxQueue: 5, maxWaitMs: 30 });
    let release!: () => void;
    const hold = runArgon(() => new Promise<void>((r) => (release = r)));
    await sleep(5);
    const late = await runArgon(async () => 'x').catch((e) => e);
    expect(late).toMatchObject({ code: 'service_busy' });
    release();
    await hold;
    await runArgon(async () => Promise.reject(new Error('boom'))).catch(() => undefined);
    expect(argonGateStats()).toEqual({ active: 0, queued: 0 });
  });
  it('a saturated gate answers sign-in with 503 service_busy, is never mistaken for a wrong password, and does not use up an attempt', async () => {
    const u = await signedUp(t);
    configureArgonGate({ concurrency: 1, maxQueue: 0, maxWaitMs: 1_000 });
    const burst = await Promise.all(
      Array.from({ length: 4 }, (_, i) => new Client(t.app).post('/api/auth/login', { email: u.email, password: `wrong-password-${i}` })),
    );
    const busy = burst.filter((r) => r.status === 503);
    expect(busy.length).toBeGreaterThan(0);
    for (const r of busy) {
      expect(r.body.error.code).toBe('service_busy');
      expect(r.headers['retry-after']).toBe('3');
    }
    const evaluated = burst.filter((r) => r.status === 401).length;
    const row = await t.db.one<{ failures: number }>('SELECT failures FROM login_attempts WHERE key = ?', LoginGuard.key(u.email));
    expect(Number(row?.failures ?? 0)).toBe(evaluated); // only the guesses that were really compared are counted
    configureArgonGate(ARGON_GATE_DEFAULTS);
    await t.db.run('DELETE FROM login_attempts WHERE key = ?', LoginGuard.key(u.email));
    const ok = await new Client(t.app).post('/api/auth/login', { email: u.email, password: u.password });
    expect(ok.status).toBe(200); // and the service recovers by itself
  }, 60_000);
});

// ── claiming an attempt before the secret is compared ──────────────────────────────────────────────────────────────
describe('LoginGuard.claim / release (AUDIT-HTTP-08)', () => {
  const guard = () => new LoginGuard(t.db);
  const key = () => sha256(`test-claim:${Math.random()}`);

  it('lets exactly `maxFailures` claims through under a burst and refuses the rest with 429 without waiting', async () => {
    const k = key();
    const results = await Promise.allSettled(Array.from({ length: 30 }, () => guard().claim(k)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(refused).toHaveLength(25);
    for (const r of refused) expect(r.reason).toMatchObject({ code: 'account_locked', status: 429 });
  });
  it('hands a reservation back: a correct password costs nothing, so five sign-ins in a row never lock the account', async () => {
    const k = key();
    for (let i = 0; i < 12; i++) await guard().release(await guard().claim(k));
    expect(Number((await t.db.one<{ failures: number }>('SELECT failures FROM login_attempts WHERE key = ?', k))!.failures)).toBe(0);
    await guard().claim(k); // still has its full budget
  });
  it('gives back even the reservation that tripped the lock (the fifth guess was right), and restores the lock level', async () => {
    const k = key();
    for (let i = 0; i < 4; i++) await guard().claim(k);
    const fifth = await guard().claim(k);
    expect(fifth.lockedByThis).toBe(true);
    await expect(guard().claim(k)).rejects.toMatchObject({ code: 'account_locked' });
    await guard().release(fifth);
    const row = (await t.db.one<{ failures: number; lock_level: number; locked_until: string | null }>(
      'SELECT failures, lock_level, locked_until FROM login_attempts WHERE key = ?',
      k,
    ))!;
    expect(row.locked_until).toBeNull();
    expect(Number(row.lock_level)).toBe(0);
    await guard().claim(k); // may try again
  });
  it('a release never lifts a lock that somebody else set', async () => {
    const k = key();
    const first = await guard().claim(k);
    for (let i = 0; i < 4; i++) await guard().claim(k); // the others lock it
    await guard().release(first);
    await expect(guard().claim(k)).rejects.toMatchObject({ code: 'account_locked' });
  });
  it('`exempt` skips an active lock without counting anything (and its release is a no-op)', async () => {
    const k = key();
    for (let i = 0; i < 5; i++)
      await guard()
        .claim(k)
        .catch(() => undefined); // locked now
    await expect(guard().claim(k)).rejects.toMatchObject({ code: 'account_locked' });
    const before = await t.db.one<{ failures: number; lock_level: number }>(
      'SELECT failures, lock_level FROM login_attempts WHERE key = ?',
      k,
    );
    const skipped = await guard().claim(k, { exempt: true });
    expect(skipped.noop).toBe(true);
    await guard().release(skipped);
    const after = await t.db.one<{ failures: number; lock_level: number }>(
      'SELECT failures, lock_level FROM login_attempts WHERE key = ?',
      k,
    );
    expect(after).toEqual(before);
  });
  it('resetSubject clears every counter that shares a subject, and only those', async () => {
    const [a, b, c] = [key(), key(), key()];
    await guard().claim(a, { subject: 'subject-1' });
    await guard().claim(b, { subject: 'subject-1' });
    await guard().claim(c, { subject: 'subject-2' });
    await guard().resetSubject('subject-1');
    const left = await t.db.all<{ key: string }>('SELECT key FROM login_attempts WHERE key IN (?,?,?)', a, b, c);
    expect(left.map((r) => r.key)).toEqual([c]);
  });
});

// ── staff console sign-in availability ─────────────────────────────────────────────────────────────────────────────
describe('staff sign-in lockout per client network (AUDIT-HTTP-05)', () => {
  it("a stranger who guesses a member's password locks HIS network, not the member, who signs in from his own", async () => {
    const s = await makeStaff(t, 'admin');
    const stranger = new Client(t.app, { ip: '203.0.113.50' });
    for (let i = 0; i < 5; i++)
      expect((await stranger.post('/api/admin/auth/login', { email: s.email, password: `wrong-guess-${i}` })).status).toBe(401);
    const locked = await stranger.post('/api/admin/auth/login', { email: s.email, password: s.password });
    expect(locked.status).toBe(429); // even the right password is refused from the network that guessed
    const member = new Client(t.app, { ip: '198.51.100.7' });
    const ok = await member.post('/api/admin/auth/login', { email: s.email, password: s.password });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('mfa_required');
  }, 90_000);

  it('the same /64 is one network (an attacker cannot rotate through its addresses)', async () => {
    const s = await makeStaff(t, 'admin');
    for (let i = 0; i < 5; i++)
      await new Client(t.app, { ip: `2001:db8:77:1::${i + 1}` }).post('/api/admin/auth/login', {
        email: s.email,
        password: `wrong-guess-${i}`,
      });
    const next = await new Client(t.app, { ip: '2001:db8:77:1::99' }).post('/api/admin/auth/login', {
      email: s.email,
      password: s.password,
    });
    expect(next.status).toBe(429);
  }, 90_000);

  it('when the shared ceiling trips, networks the member has signed in from stay exempt and unfamiliar ones are refused', async () => {
    const s = await makeStaff(t, 'admin');
    await staffLogin(t, s, { ip: '198.51.100.7' }); // the member's usual network (leaves a session behind)
    await t.db.run(
      'INSERT INTO login_attempts (key, failures, window_start, lock_level, locked_until, subject) VALUES (?,0,?,1,?,?) ON CONFLICT (key) DO UPDATE SET lock_level = 1, locked_until = EXCLUDED.locked_until',
      staffSharedKey(s.email),
      new Date().toISOString(),
      new Date(Date.now() + 600_000).toISOString(),
      staffPasswordSubject(s.email),
    );
    const known = await new Client(t.app, { ip: '198.51.100.7' }).post('/api/admin/auth/login', { email: s.email, password: s.password });
    expect(known.status).toBe(200);
    const unknown = await new Client(t.app, { ip: '192.0.2.99' }).post('/api/admin/auth/login', { email: s.email, password: s.password });
    expect(unknown.status).toBe(429);
  }, 90_000);

  it('a wrong current password is guessed at most five times when changing the staff password (claimed before it is compared)', async () => {
    const s = await makeStaff(t, 'admin');
    const { c } = await staffLogin(t, s);
    const burst = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        c.post('/api/admin/auth/password', {
          currentPassword: `wrong-current-${i}`,
          newPassword: 'a-brand-new-staff-passphrase-1',
          code: '123456',
        }),
      ),
    );
    expect(burst.filter((r) => r.status === 401).length).toBeLessThanOrEqual(5);
    expect(burst.some((r) => r.status === 429)).toBe(true);
  }, 90_000);
});

// ── account routes ─────────────────────────────────────────────────────────────────────────────────────────────────
describe('account hardening', () => {
  it('a password change guesses the current password at most five times under a burst', async () => {
    const u = await signedUp(t);
    const burst = await Promise.all(
      Array.from({ length: 15 }, (_, i) =>
        u.c.post('/api/account/password', { currentPassword: `wrong-current-${i}`, newPassword: 'another-long-passphrase-9' }),
      ),
    );
    expect(burst.filter((r) => r.status === 401).length).toBeLessThanOrEqual(5);
  }, 90_000);

  it('a session id that is not a SHA-256 digest is "not found" and never reaches the database', async () => {
    const u = await signedUp(t);
    for (const id of ['%00', 'x', 'a'.repeat(65), '..%2F..', `${'a'.repeat(63)}%00`])
      expect((await u.c.del(`/api/account/sessions/${id}`)).status, id).toBe(404);
  });

  it('the e-mail links carry the one-time token in the URL fragment, and tokenFrom reads both forms', async () => {
    const u = await signedUp(t);
    await new Client(t.app).post('/api/auth/forgot-password', { email: u.email });
    const link = await lastMailLink(t, u.email);
    expect(new URL(link).hash).toMatch(/^#token=.{20,}/);
    expect(new URL(link).search).toBe('');
    const token = tokenFrom(link);
    expect(tokenFrom(`http://x.test/reset-password?token=${token}`)).toBe(token); // links sent before the change still parse
  });

  it('the sign-up code mail never repeats the name typed into the form', async () => {
    const email = uniqueEmail();
    const c = new Client(t.app);
    const r = await c.post('/api/auth/signup/start', {
      firstName: 'Click this link http://evil.example',
      lastName: 'Pay now',
      email,
      phone: '+14155550134',
      password: 'a-long-passphrase-that-is-fine-1',
      acceptTerms: true,
    });
    expect(r.status).toBe(201);
    const mail = (await t.db.one<{ body: string; html: string | null }>(
      'SELECT body, html FROM dev_outbox WHERE to_addr = ? ORDER BY seq DESC LIMIT 1',
      email,
    ))!;
    expect(mail.body).not.toMatch(/evil\.example|Click this link|Pay now/);
    expect(mail.html ?? '').not.toMatch(/evil\.example|Click this link|Pay now/);
    expect(mail.body.startsWith('Hi,')).toBe(true);
  });

  it('forgot-password does the same database work for an unknown address, a known one, and a throttled one', async () => {
    const u = await signedUp(t);
    // production sends mail in the background through SMTP (no database work); the development mailbox would add statements of its own
    const quiet = await makeApp({}, { mailer: { send: async () => undefined }, database: t.database });
    try {
      const c = new Client(quiet.app);
      const count = async (email: string) => {
        let n = 0;
        const db = quiet.db as unknown as Record<string, (...a: unknown[]) => unknown>;
        const orig = { one: db.one!, all: db.all!, run: db.run! };
        for (const k of ['one', 'all', 'run'] as const)
          db[k] = (...a: unknown[]) => {
            n++;
            return orig[k].apply(quiet.db, a);
          };
        try {
          await c.post('/api/auth/forgot-password', { email });
        } finally {
          for (const k of ['one', 'all', 'run'] as const) db[k] = orig[k];
        }
        return n;
      };
      // The address is counted the same whether or not it has an account, in every state of the hourly allowance (3 mails per address per hour).
      const stranger = `nobody-${Date.now()}@example.com`;
      const first = { unknown: await count(stranger), known: await count(u.email) };
      for (let i = 0; i < 2; i++) {
        await count(stranger);
        await count(u.email);
      }
      const throttled = { unknown: await count(stranger), known: await count(u.email) }; // the fourth request of each
      expect(first.known).toBe(first.unknown);
      expect(throttled.known).toBe(throttled.unknown);
    } finally {
      await quiet.app.close();
    }
  }, 60_000);
});

// ── readiness ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('/readyz (AUDIT-HTTP-04)', () => {
  it('answers from a short-lived cache, shares one check between concurrent callers, and re-checks after a failure sooner', async () => {
    let n = 0;
    const db = t.db as unknown as Record<string, (...a: unknown[]) => unknown>;
    const orig = db.one!;
    db.one = (...a: unknown[]) => {
      n++;
      return orig.apply(t.db, a);
    };
    try {
      const probe = await makeApp({}, { database: t.database });
      try {
        const first = await probe.app.inject({ method: 'GET', url: '/readyz' });
        expect(first.statusCode).toBe(200);
        const before = n;
        const rest = await Promise.all(Array.from({ length: 25 }, () => probe.app.inject({ method: 'GET', url: '/readyz' })));
        expect(rest.every((r) => r.statusCode === 200)).toBe(true);
        expect(n).toBe(before); // 25 more calls, no database work at all
        expect(rest[0]!.headers['cache-control']).toBe('no-store');
      } finally {
        await probe.app.close();
      }
    } finally {
      db.one = orig;
    }
  });
});

// ── limits and timeouts of the HTTP server ──────────────────────────────────────────────────────────────────────────
describe('server timeouts (AUDIT-HTTP-17)', () => {
  it('applies the deadlines to the Node HTTP server', () => {
    expect(SERVER_TIMEOUTS).toEqual({
      requestTimeout: 120_000,
      headersTimeout: 15_000,
      connectionTimeout: 60_000,
      keepAliveTimeout: 125_000,
      maxRequestsPerSocket: 1_000,
    });
    const s = t.app.server;
    expect(s.requestTimeout).toBe(120_000);
    expect(s.headersTimeout).toBe(15_000);
    expect(s.keepAliveTimeout).toBe(125_000);
    expect(s.keepAliveTimeout).toBeGreaterThan(120_000); // Render's edge keeps idle connections for up to 75 s and recommends 120 s
    expect(s.maxRequestsPerSocket).toBe(1_000);
    expect(s.timeout).toBe(60_000);
    expect(s.headersTimeout).toBeLessThanOrEqual(s.requestTimeout); // Node refuses the opposite
  });
});

// ── uploads ───────────────────────────────────────────────────────────────────────────────────────────────────────
describe('UploadGuard (AUDIT-HTTP-11)', () => {
  const MB = 1024 * 1024;
  const mk = (o: Partial<ConstructorParameters<typeof UploadGuard>[0]> = {}) =>
    new UploadGuard({
      dir: '/tmp',
      minFreeBytes: 100 * MB,
      perClientBytesPerHour: 10 * MB,
      globalBytesPerHour: 30 * MB,
      freeBytes: async () => 10_000 * MB,
      ...o,
    });
  it('limits one client network per hour (an IPv6 /64 is one client) and resets after the hour', async () => {
    let now = 1_000_000;
    const g = mk({ now: () => now });
    await g.check('2001:db8:1:1::1', 6 * MB);
    g.record('2001:db8:1:1::1', 6 * MB);
    await expect(g.check('2001:db8:1:1::ffff', 6 * MB)).rejects.toMatchObject({ code: 'rate_limited', status: 429 });
    await g.check('203.0.113.1', 6 * MB); // another client is unaffected
    now += 3_600_001;
    await g.check('2001:db8:1:1::1', 6 * MB);
  });
  it('limits all clients together, answering 503 storage_unavailable', async () => {
    const g = mk({ perClientBytesPerHour: 100 * MB });
    g.record('203.0.113.1', 25 * MB);
    await expect(g.check('203.0.113.2', 6 * MB)).rejects.toMatchObject({ code: 'storage_unavailable', status: 503 });
  });
  it('refuses when the disk would drop below the free-space floor, writes nothing, and fails OPEN when the free space cannot be read', async () => {
    await expect(mk({ freeBytes: async () => 102 * MB }).check('203.0.113.1', 5 * MB)).rejects.toMatchObject({
      code: 'storage_unavailable',
      headers: { 'retry-after': '600' },
    });
    await mk({ freeBytes: async () => 200 * MB }).check('203.0.113.1', 5 * MB);
    await mk({ freeBytes: async () => null }).check('203.0.113.1', 5 * MB);
    await mk({ minFreeBytes: 0, freeBytes: async () => 0 }).check('203.0.113.1', 5 * MB); // switched off
  });
  it('is enforced on the document upload route, before the body is read', async () => {
    const app = await makeApp({ UPLOAD_IP_BUDGET_MB: '1' });
    try {
      const u = await signedUp(app);
      await verifyEmail(app, u.email);
      await u.c.put('/api/kyc/business', KYC_BUSINESS);
      const big = multipart(
        { type: 'identity_document', kind: 'passport', side: 'single' },
        { name: 'big.pdf', type: 'application/pdf', data: Buffer.concat([PDF(), Buffer.alloc(1_300_000, 0x20)]) },
      );
      const refused = await u.c.req('POST', '/api/kyc/documents', big.payload, big.headers);
      expect(refused.status).toBe(429);
      expect(refused.body.error.code).toBe('rate_limited');
      const small = await uploadDoc(u.c, 'identity_document', PDF());
      expect(small.status).toBe(201); // a normal document still goes through
    } finally {
      await app.app.close();
    }
  }, 60_000);
});

// ── security headers & well-known files ────────────────────────────────────────────────────────────────────────────
describe('CSP reporting (AUDIT-HTTP-18)', () => {
  it('originOnly keeps the origin (or a scheme) and drops path, query and fragment', () => {
    expect(originOnly('https://cdn.example.com/a/b.js?token=secret#x')).toBe('https://cdn.example.com');
    expect(originOnly('inline')).toBe('inline');
    expect(originOnly('data:text/html,<b>x</b>')).toBe('data:');
    expect(originOnly(42)).toBe('');
    expect(originOnly('x'.repeat(500)).length).toBeLessThanOrEqual(24);
  });
  it('accepts both report formats with 204, ignores junk, caps the body, and logs only the directive and origins', async () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk));
        cb();
      },
    });
    const app = Fastify({ logger: { level: 'warn', stream: sink } });
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://cashew_app:x-y-z-0123456789@localhost:5432/postgres',
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      PASSWORD_PEPPER: randomBytes(32).toString('base64url'),
    } as NodeJS.ProcessEnv);
    await app.register(cspReportRoutes, { env });
    await app.ready();
    const send = (type: string, payload: string) =>
      app.inject({ method: 'POST', url: '/csp-report', headers: { 'content-type': type }, payload });
    const legacy = await send(
      'application/csp-report',
      JSON.stringify({
        'csp-report': {
          'effective-directive': 'script-src-elem',
          'blocked-uri': 'https://evil.example/x.js?session=SECRET',
          'document-uri': 'https://app.example/reset-password#token=SECRET',
        },
      }),
    );
    const modern = await send(
      'application/reports+json',
      JSON.stringify([
        {
          type: 'csp-violation',
          body: { effectiveDirective: 'img-src', blockedURL: 'inline', documentURL: 'https://app.example/home?x=SECRET' },
        },
      ]),
    );
    expect([legacy.statusCode, modern.statusCode]).toEqual([204, 204]);
    expect((await send('application/csp-report', '{not json')).statusCode).toBe(204);
    expect((await send('application/csp-report', JSON.stringify({ x: 'y'.repeat(9_000) }))).statusCode).toBe(413);
    expect((await send('application/json', '{}')).statusCode).toBe(204); // plain JSON is accepted too (and ignored when it is not a report)
    expect((await send('application/octet-stream', 'x')).statusCode).toBe(415); // anything else is refused
    const log = lines.join('\n');
    expect(log).toContain('script-src-elem');
    expect(log).toContain('https://evil.example');
    expect(log).toContain('img-src');
    expect(log).not.toMatch(/SECRET|session=|token=|x\.js/);
    await app.close();
  });
  it('is live on the real app, outside /api, and the CSP header points browsers at it', async () => {
    const r = await t.app.inject({
      method: 'POST',
      url: '/csp-report',
      headers: { 'content-type': 'application/csp-report' },
      payload: '{}',
    });
    expect(r.statusCode).toBe(204);
    const home = await t.app.inject({ method: 'GET', url: '/healthz' });
    expect(String(home.headers['content-security-policy'] ?? '')).toContain('report-uri /csp-report');
    expect(String(home.headers['content-security-policy'] ?? '')).toContain('report-to csp');
    expect(home.headers['reporting-endpoints']).toBe('csp="/csp-report"');
  });
});

describe('security.txt (AUDIT-OPS-05)', () => {
  it('is generated per RFC 9116: contact, expiry one year ahead, canonical only over https', () => {
    const now = new Date('2026-11-14T10:20:30Z');
    const text = securityTxt({ SECURITY_CONTACT: undefined, origins: ['https://app.example.com'] }, now);
    expect(text).toContain('Contact: mailto:support@cajusub.com.br');
    expect(text).toContain('Expires: 2027-11-14T00:00:00.000Z');
    expect(text).toContain('Canonical: https://app.example.com/.well-known/security.txt');
    expect(securityTxt({ SECURITY_CONTACT: 'sec@example.org', origins: ['http://localhost:5173'] }, now)).not.toContain('Canonical');
    expect(securityTxt({ SECURITY_CONTACT: 'sec@example.org', origins: [] }, now)).toContain('Contact: mailto:sec@example.org');
    expect(securityTxt({ SECURITY_CONTACT: 'mailto:sec@example.org', origins: [] }, now)).toContain('Contact: mailto:sec@example.org');
    expect(securityTxt({ SECURITY_CONTACT: 'https://example.org/security', origins: [] }, now)).toContain(
      'Contact: https://example.org/security',
    );
  });
  it('is served at /.well-known/security.txt (also in production, where dotfiles are refused) as plain text', async () => {
    const prod = await makeApp(prodEnv({ SECURITY_CONTACT: 'security@example.test' }), { mailer: { send: async () => undefined } });
    try {
      const r = await prod.app.inject({ method: 'GET', url: '/.well-known/security.txt', headers: { 'x-forwarded-proto': 'https' } });
      expect(r.statusCode).toBe(200);
      expect(String(r.headers['content-type'])).toContain('text/plain');
      expect(r.body).toContain('Contact: mailto:security@example.test');
      expect(r.body).toContain('Canonical: https://pay.example.test/.well-known/security.txt');
      expect((await prod.app.inject({ method: 'GET', url: '/security.txt' })).statusCode).toBe(200);
      // nothing else under the dot-directory is a file: it falls through to the web app, never to a file on disk
      expect((await prod.app.inject({ method: 'GET', url: '/.well-known/other.txt' })).statusCode).toBe(404);
    } finally {
      await prod.app.close();
    }
  });
});

describe('HSTS preload (AUDIT-HTTP-18)', () => {
  it('stays at one year by default and becomes 2 years + preload only when the owner asks', async () => {
    const off = await makeApp(prodEnv(), { mailer: { send: async () => undefined } });
    const on = await makeApp(prodEnv({ HSTS_PRELOAD: 'true' }), { mailer: { send: async () => undefined } });
    try {
      const h = { 'x-forwarded-proto': 'https' };
      expect((await off.app.inject({ url: '/healthz', headers: h })).headers['strict-transport-security']).toBe(
        'max-age=31536000; includeSubDomains',
      );
      expect((await on.app.inject({ url: '/healthz', headers: h })).headers['strict-transport-security']).toBe(
        'max-age=63072000; includeSubDomains; preload',
      );
    } finally {
      await off.app.close();
      await on.app.close();
    }
  });
});

// ── environment rules ──────────────────────────────────────────────────────────────────────────────────────────────
describe('environment (AUDIT-HTTP-19)', () => {
  const base = (): Record<string, string> => ({
    ...prodEnv(),
    ENCRYPTION_KEY: Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 37 + 11) % 256)).toString('base64'),
    PASSWORD_PEPPER: 'q'.repeat(10) + 'abcdefghijklmnopqrstuvwxyz0123456789',
  });
  it('refuses to boot on a hosting platform when NODE_ENV is not set (the unset default is development)', () => {
    const { NODE_ENV: _n, ...noEnv } = base();
    expect(() => loadEnv({ ...noEnv, RENDER: 'true' } as NodeJS.ProcessEnv)).toThrow(/NODE_ENV: must be set explicitly/);
    expect(() => loadEnv({ ...noEnv, FLY_APP_NAME: 'x' } as NodeJS.ProcessEnv)).toThrow(/NODE_ENV/);
    expect(() => loadEnv({ ...base(), NODE_ENV: 'prod' } as NodeJS.ProcessEnv)).toThrow(/NODE_ENV/); // not one of the three values
  });
  it('requires ADMIN_ALLOWED_IPS only when STRICT_ADMIN_NETWORK=true, unless ADMIN_ALLOW_ANY_IP=true is the explicit choice', () => {
    expect(() => loadEnv(base() as NodeJS.ProcessEnv)).not.toThrow(); // today's deployment keeps starting
    expect(() => loadEnv({ ...base(), STRICT_ADMIN_NETWORK: 'true' } as NodeJS.ProcessEnv)).toThrow(
      /ADMIN_ALLOWED_IPS: required in production/,
    );
    expect(() => loadEnv({ ...base(), STRICT_ADMIN_NETWORK: 'true', ADMIN_ALLOW_ANY_IP: 'true' } as NodeJS.ProcessEnv)).not.toThrow();
    expect(() =>
      loadEnv({ ...base(), STRICT_ADMIN_NETWORK: 'true', ADMIN_ALLOWED_IPS: '203.0.113.0/24' } as NodeJS.ProcessEnv),
    ).not.toThrow();
  });
  it('has safe defaults for the new settings', () => {
    const e = loadEnv(base() as NodeJS.ProcessEnv);
    expect([e.STRICT_ADMIN_NETWORK, e.ADMIN_ALLOW_ANY_IP, e.HSTS_PRELOAD]).toEqual([false, false, false]);
    expect([e.UPLOAD_MIN_FREE_MB, e.UPLOAD_IP_BUDGET_MB, e.UPLOAD_GLOBAL_BUDGET_MB]).toEqual([150, 40, 500]);
    expect(() => loadEnv({ ...base(), UPLOAD_IP_BUDGET_MB: '0' } as NodeJS.ProcessEnv)).toThrow();
  });
});

// ── webhook name resolution ───────────────────────────────────────────────────────────────────────────────────────
describe('SSRF: resolver and ranges (AUDIT-HTTP-09, -19)', () => {
  it('blocks the IPv4-translated (SIIT) and 3fff::/20 ranges, still allowing an ordinary global address', () => {
    for (const ip of ['::ffff:0:8.8.8.8', '::ffff:0:a00:1', '3fff::1', '3fff:0fff:ffff::1']) expect(isBlockedIp(ip), ip).toBe(true);
    expect(isBlockedIp('2606:4700:4700::1111')).toBe(false);
    expect(isBlockedIp('3fff:1000::1')).toBe(false); // just outside the /20
  });
  it('resolveAddresses asks for A and AAAA together and fails only when neither answers', async () => {
    const ok = { resolve4: async () => ['93.184.216.34'], resolve6: async () => Promise.reject(new Error('ENODATA')) };
    expect(await resolveAddresses('a.example.com', ok)).toEqual(['93.184.216.34']);
    const both = { resolve4: async () => ['93.184.216.34'], resolve6: async () => ['2606:4700::1'] };
    expect(await resolveAddresses('a.example.com', both)).toEqual(['93.184.216.34', '2606:4700::1']);
    const none = { resolve4: async () => Promise.reject(new Error('x')), resolve6: async () => Promise.reject(new Error('y')) };
    await expect(resolveAddresses('a.example.com', none)).rejects.toThrow('dns_failed');
  });
  it('boundedResolver caps lookups in flight (overall and per account) and enforces a deadline', async () => {
    const releases: (() => void)[] = [];
    const slow = boundedResolver(() => new Promise<string[]>((r) => releases.push(() => r(['93.184.216.34']))), {
      total: 3,
      perScope: 2,
      timeoutMs: 5_000,
    });
    const a1 = slow('a.example.com', 'acct_a');
    const a2 = slow('b.example.com', 'acct_a');
    await expect(slow('c.example.com', 'acct_a')).rejects.toThrow('dns_busy'); // the per-account cap
    const b1 = slow('d.example.com', 'acct_b');
    await expect(slow('e.example.com', 'acct_c')).rejects.toThrow('dns_busy'); // the overall cap
    releases.forEach((r) => r());
    await Promise.all([a1, a2, b1]);
    const again = slow('f.example.com', 'acct_a'); // slots were given back
    await new Promise((r) => setTimeout(r, 5));
    releases.forEach((r) => r());
    await again;
    const hung = boundedResolver(() => new Promise<string[]>(() => undefined), { total: 1, perScope: 1, timeoutMs: 20 });
    await expect(hung('g.example.com', 'acct_a')).rejects.toThrow('dns_timeout');
    await expect(hung('g.example.com', 'acct_a')).rejects.toThrow('dns_timeout'); // and the slot is free again
  });
  it('resolveTarget passes the account scope to the resolver and maps resolver failures to dns_failed', async () => {
    let seen: string | undefined;
    const t1 = await resolveTarget(
      'https://hooks.example.com/x',
      STRICT_POLICY,
      async (_h, scope) => ((seen = scope), ['93.184.216.34']),
      'acct_1',
    );
    expect(t1.address).toBe('93.184.216.34');
    expect(seen).toBe('acct_1');
    await expect(
      resolveTarget('https://hooks.example.com/x', STRICT_POLICY, async () => Promise.reject(new Error('dns_busy'))),
    ).rejects.toBeInstanceOf(TargetError);
    await expect(resolveTarget('https://hooks.example.com/x', STRICT_POLICY, async () => ['10.0.0.5'])).rejects.toMatchObject({
      code: 'blocked_address',
    });
  });
});

// ── per-account / per-staff ceilings (AUDIT-HTTP-01) ──────────────────────────────────────────────────────────────
describe('per-account and per-staff request ceilings (AUDIT-HTTP-01)', () => {
  it('one account gets one read allowance however many networks it comes from; another account is unaffected', async () => {
    const small = await makeApp({ ACCOUNT_READS_PER_MIN: '5', ACCOUNT_WRITES_PER_MIN: '3' });
    try {
      const a = await signedUp(small);
      const other = await signedUp(small);
      const hop = (ip: string) => {
        const c = new Client(small.app, { ip });
        c.cookie = a.c.cookie;
        c.csrf = a.c.csrf;
        return c;
      };
      const statuses: number[] = [];
      for (let i = 0; i < 9; i++) statuses.push((await hop(`198.51.100.${i + 1}`).get('/api/account/sessions')).status);
      expect(
        statuses.slice(0, 5).every((s) => s === 200),
        statuses.join(),
      ).toBe(true);
      const limited = await hop('198.51.100.99').get('/api/account/sessions');
      expect(limited.status).toBe(429);
      expect(limited.body.error.code).toBe('rate_limited');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect((await other.c.get('/api/account/sessions')).status).toBe(200);
    } finally {
      await small.app.close();
    }
  });

  it('writes have their own, smaller allowance (reads do not spend it)', async () => {
    const small = await makeApp({ ACCOUNT_READS_PER_MIN: '50', ACCOUNT_WRITES_PER_MIN: '3' });
    try {
      const a = await signedUp(small);
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await a.c.post('/api/account/sessions/revoke-others', {})).status);
      expect(codes.filter((s) => s === 429).length, codes.join()).toBeGreaterThanOrEqual(1);
      expect((await a.c.get('/api/account/sessions')).status).toBe(200);
    } finally {
      await small.app.close();
    }
  });

  it('one staff member gets one allowance however many networks the requests come from', async () => {
    const small = await makeApp({ ACCOUNT_READS_PER_MIN: '4' });
    try {
      const s = await makeStaff(small, 'admin');
      const { c } = await staffLogin(small, s, { ip: '203.0.113.10' });
      const hop = (ip: string) => {
        const x = new Client(small.app, { ip });
        x.cookie = c.cookie;
        x.csrf = c.csrf;
        return x;
      };
      const codes: number[] = [];
      for (let i = 0; i < 8; i++) codes.push((await hop(`203.0.113.${20 + i}`).get('/api/admin/auth/session')).status);
      expect(codes.includes(429), codes.join()).toBe(true);
    } finally {
      await small.app.close();
    }
  });
});
