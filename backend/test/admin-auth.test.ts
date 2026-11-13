import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, ORIGIN, makeApp, prodEnv, type TestCtx } from './helpers.js';
import { STAFF_PASSWORD, makeStaff, staffCode, staffLogin, stepUp } from './admin-helpers.js';
import { verifyPassword } from '../src/lib/password.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const loginBody = (s: { email: string; password: string }) => ({ email: s.email, password: s.password });
const audits = (type: string) => t.db.all<{ meta: string | null }>('SELECT meta FROM audit_log WHERE type = ? ORDER BY id', type);

describe('staff sign-in (password, then an authenticator code, always)', () => {
  it('a correct password only yields a challenge; the session exists after the code', async () => {
    const s = await makeStaff(t, 'reviewer');
    const c = new Client(t.app);
    const l = await c.post('/api/admin/auth/login', loginBody(s));
    expect(l.status).toBe(200);
    expect(l.body).toMatchObject({ status: 'mfa_required' });
    expect(l.body.challengeId.length).toBeGreaterThan(30);
    expect(l.setCookie).toEqual([]); // no cookie yet
    expect((await c.get('/api/admin/auth/session')).status).toBe(401);

    const m = await c.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: await staffCode(t, s) });
    expect(m.status).toBe(200);
    expect(m.body).toMatchObject({
      staff: { id: s.id, email: s.email, role: 'reviewer' },
      mustChangePassword: false,
      permissions: expect.arrayContaining(['kyc:review', 'merchants:read']),
    });
    expect(m.body.permissions).not.toContain('staff:manage');
    expect(m.body.csrfToken.length).toBeGreaterThan(30);
    expect(m.body.stepUpUntil).toBeTruthy(); // the code entered at sign-in counts as the first step-up
    const me = await c.get('/api/admin/auth/session');
    expect(me.status).toBe(200);
    expect(me.body.staff.id).toBe(s.id);
    expect((await audits('admin.login.success')).length).toBeGreaterThan(0);
    expect(await t.db.one('SELECT 1 FROM staff_users WHERE id = ? AND last_login_at IS NOT NULL', s.id)).toBeTruthy();
  });

  it('a challenge is single use, and a used code cannot be replayed', async () => {
    const s = await makeStaff(t);
    const c = new Client(t.app);
    const l = await c.post('/api/admin/auth/login', loginBody(s));
    const code = await staffCode(t, s);
    expect((await c.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code })).status).toBe(200);
    const again = await c.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code });
    expect(again.status).toBe(401);
    expect(again.body.error.code).toBe('token_invalid');
    // a new challenge with the SAME code (same 30 s step) is a replay
    const c2 = new Client(t.app);
    const l2 = await c2.post('/api/admin/auth/login', loginBody(s));
    const replay = await c2.post('/api/admin/auth/mfa', { challengeId: l2.body.challengeId, code });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('mfa_invalid');
  });

  it('parallel requests with one code: only one wins (the time step is claimed atomically)', async () => {
    const s = await makeStaff(t);
    const code = await staffCode(t, s);
    const attempts = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const c = new Client(t.app);
        const l = await c.post('/api/admin/auth/login', loginBody(s));
        return c.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code });
      }),
    );
    expect(attempts.filter((a) => a.status === 200)).toHaveLength(1);
  });

  it('a wrong password, an unknown e-mail and a disabled member answer exactly alike', async () => {
    const s = await makeStaff(t);
    const off = await makeStaff(t);
    await t.db.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), off.id);
    const answers = [
      await new Client(t.app).post('/api/admin/auth/login', { email: s.email, password: 'wrong-password-123456' }),
      await new Client(t.app).post('/api/admin/auth/login', { email: 'nobody@example.com', password: 'wrong-password-123456' }),
      await new Client(t.app).post('/api/admin/auth/login', loginBody(off)), // right password, disabled
    ];
    for (const a of answers) {
      expect(a.status).toBe(401);
      expect(a.body.error).toMatchObject({ code: 'invalid_credentials', message: 'Incorrect email or password.' });
    }
  });

  it('a merchant e-mail/password never signs in as staff', async () => {
    const r = await new Client(t.app).post('/api/admin/auth/login', { email: 'ada@example.com', password: STAFF_PASSWORD });
    expect(r.status).toBe(401);
  });

  it('five wrong passwords lock the member out (even with the right one), and the answer is the same for an unknown address', async () => {
    const s = await makeStaff(t);
    for (let i = 0; i < 5; i++)
      expect((await new Client(t.app).post('/api/admin/auth/login', { email: s.email, password: `wrong-password-${i}-xxxx` })).status).toBe(
        401,
      );
    const locked = await new Client(t.app).post('/api/admin/auth/login', loginBody(s));
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('account_locked');
    for (let i = 0; i < 5; i++)
      await new Client(t.app).post('/api/admin/auth/login', { email: 'ghost@example.com', password: `wrong-password-${i}-xxxx` });
    const ghost = await new Client(t.app).post('/api/admin/auth/login', { email: 'ghost@example.com', password: 'x'.repeat(14) });
    expect(ghost.status).toBe(429);
    expect(ghost.body.error.code).toBe('account_locked');
  });

  it('five wrong codes burn the challenge; the failures also count towards the lockout', async () => {
    const s = await makeStaff(t);
    const c = new Client(t.app);
    const l = await c.post('/api/admin/auth/login', loginBody(s));
    const bad = (await staffCode(t, s)) === '000000' ? '000001' : '000000';
    const res: number[] = [];
    for (let i = 0; i < 5; i++) res.push((await c.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: bad })).status);
    expect(res).toEqual([401, 401, 401, 401, 401]);
    // the challenge is gone: even the RIGHT code no longer works
    const late = await c.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: await staffCode(t, s) });
    expect(late.status).toBeGreaterThanOrEqual(401);
    expect((await new Client(t.app).post('/api/admin/auth/login', loginBody(s))).status).toBe(429); // 5 failures = locked
  });

  it('parallel wrong guesses on one challenge never exceed five attempts', async () => {
    const s = await makeStaff(t);
    const c = new Client(t.app);
    const l = await c.post('/api/admin/auth/login', loginBody(s));
    await Promise.all(
      Array.from({ length: 12 }, () => new Client(t.app).post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: '123456' })),
    );
    const row = await t.db.one<{ attempts: number }>('SELECT attempts FROM staff_login_challenges WHERE staff_id = ?', s.id);
    expect(row === undefined || row.attempts <= 5).toBe(true);
  });

  it('an expired challenge is refused', async () => {
    const s = await makeStaff(t);
    const c = new Client(t.app);
    const l = await c.post('/api/admin/auth/login', loginBody(s));
    await t.db.run('UPDATE staff_login_challenges SET expires_at = ? WHERE staff_id = ?', new Date(Date.now() - 1000).toISOString(), s.id);
    const m = await c.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: await staffCode(t, s) });
    expect(m.status).toBe(401);
    expect(m.body.error.code).toBe('token_invalid');
  });

  it('a challenge of a member who was disabled in the meantime is refused', async () => {
    const s = await makeStaff(t);
    const c = new Client(t.app);
    const l = await c.post('/api/admin/auth/login', loginBody(s));
    await t.db.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), s.id);
    expect((await c.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: await staffCode(t, s) })).status).toBe(401);
  });

  it('refuses a malformed body, extra keys and a non-6-digit code', async () => {
    const c = new Client(t.app);
    expect((await c.post('/api/admin/auth/login', { email: 'not-an-email', password: 'x' })).status).toBe(400);
    expect((await c.post('/api/admin/auth/login', { email: 'a@b.co', password: 'x', admin: true })).status).toBe(400);
    expect((await c.post('/api/admin/auth/mfa', { challengeId: 'x'.repeat(30), code: 'abcdef' })).status).toBe(400);
    expect((await c.post('/api/admin/auth/mfa', { challengeId: 'x'.repeat(30), code: 'a1b2c-d3e4f' })).status).toBe(400); // backup codes do not exist here
  });

  it('records failures and successes in the audit trail without e-mail addresses or secrets', async () => {
    const s = await makeStaff(t);
    await new Client(t.app).post('/api/admin/auth/login', { email: s.email, password: 'wrong-password-123456' });
    await staffLogin(t, s);
    const rows = await t.db.all<{ type: string; meta: string | null }>(
      "SELECT type, meta FROM audit_log WHERE type LIKE 'admin.login.%' OR type LIKE 'admin.mfa.%'",
    );
    expect(rows.map((r) => r.type)).toEqual(expect.arrayContaining(['admin.login.failed', 'admin.login.challenge', 'admin.login.success']));
    for (const r of rows) {
      expect(r.meta ?? '').not.toContain('@');
      expect(r.meta ?? '').not.toContain(s.password);
    }
  });
});

describe('the staff session', () => {
  it('sets a __Host- cookie in production: HttpOnly, Secure, SameSite=Strict, Path=/, no Domain; a development one otherwise', async () => {
    const prod = await makeApp(prodEnv({ APP_ORIGIN: 'https://app.example.com' }), { mailer: { send: async () => undefined } });
    try {
      const s = await makeStaff(prod);
      const c = new Client(prod.app, { origin: 'https://app.example.com' });
      const l = await c.post('/api/admin/auth/login', loginBody(s));
      const m = await c.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: await staffCode(prod, s) });
      expect(m.status).toBe(200);
      const cookie = m.setCookie.find((x) => x.startsWith('__Host-cw_admin='))!;
      expect(cookie).toBeTruthy();
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/Secure/i);
      expect(cookie).toMatch(/SameSite=Strict/i);
      expect(cookie).toMatch(/Path=\//);
      expect(cookie).not.toMatch(/Domain=/i);
    } finally {
      await prod.app.close();
    }
    const s = await makeStaff(t);
    const dev = await staffLogin(t, s);
    expect(dev.c.cookie).toMatch(/^cw_admin=/);
  });

  it('stores only the hash of the token, and a new sign-in always gets a new token', async () => {
    const s = await makeStaff(t);
    const a = await staffLogin(t, s);
    const b = await staffLogin(t, s);
    expect(a.c.cookie).not.toBe(b.c.cookie);
    const token = a.c.cookie!.split('=')[1]!;
    expect(await t.db.one('SELECT 1 FROM staff_sessions WHERE id = ?', token)).toBeFalsy();
    const rows = await t.db.all<{ id: string }>('SELECT id FROM staff_sessions WHERE staff_id = ?', s.id);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.id))).toBe(true);
  });

  it('expires after 15 minutes idle and after 8 hours in absolute terms', async () => {
    const s = await makeStaff(t);
    const idle = await staffLogin(t, s);
    await t.db.run('UPDATE staff_sessions SET last_seen_at = ? WHERE staff_id = ?', new Date(Date.now() - 16 * 60_000).toISOString(), s.id);
    expect((await idle.c.get('/api/admin/auth/session')).status).toBe(401);
    const old = await staffLogin(t, s);
    await t.db.run(
      'UPDATE staff_sessions SET expires_at = ? WHERE revoked_at IS NULL AND staff_id = ?',
      new Date(Date.now() - 1000).toISOString(),
      s.id,
    );
    expect((await old.c.get('/api/admin/auth/session')).status).toBe(401);
    const fresh = await staffLogin(t, s);
    const row = (await t.db.one<{ created_at: string; expires_at: string }>(
      'SELECT created_at, expires_at FROM staff_sessions WHERE revoked_at IS NULL AND staff_id = ?',
      s.id,
    ))!;
    expect(Date.parse(row.expires_at) - Date.parse(row.created_at)).toBe(8 * 3_600_000);
    expect((await fresh.c.get('/api/admin/auth/session')).status).toBe(200);
  });

  it('logout revokes the session on the server (a copied cookie stops working) and works without a session too', async () => {
    const s = await makeStaff(t);
    const { c } = await staffLogin(t, s);
    const copy = c.cookie!;
    expect((await c.post('/api/admin/auth/logout')).body).toEqual({ ok: true });
    const stolen = await t.app.inject({ method: 'GET', url: '/api/admin/auth/session', headers: { cookie: copy } });
    expect(stolen.statusCode).toBe(401);
    expect((await new Client(t.app).post('/api/admin/auth/logout')).status).toBe(200);
  });

  it('a disabled member is signed out at once', async () => {
    const s = await makeStaff(t);
    const { c } = await staffLogin(t, s);
    await t.db.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), s.id);
    expect((await c.get('/api/admin/auth/session')).status).toBe(401);
  });

  it('requires Origin on every POST, refuses a foreign one, and demands the CSRF token once signed in', async () => {
    const s = await makeStaff(t);
    const foreign = await new Client(t.app, { origin: 'https://evil.example' }).post('/api/admin/auth/login', loginBody(s));
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe('origin_invalid');
    const none = await new Client(t.app, { origin: null }).post('/api/admin/auth/login', loginBody(s));
    expect(none.status).toBe(403);

    const { c, session } = await staffLogin(t, s);
    const noCsrf = await c.post('/api/admin/auth/reauth', { code: '123456' }, { 'x-csrf-token': 'wrong' });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe('csrf_invalid');
    // the merchant CSRF machinery plays no part: the token comes from the staff session
    expect(session.csrfToken).toBeTruthy();
    const ok = await c.post('/api/admin/auth/reauth', { code: await staffCode(t, s) });
    expect(ok.status).toBe(200);
    // sign-out is origin-only by design (a forged sign-out cannot do harm), like the merchants'
    const bare = await t.app.inject({ method: 'POST', url: '/api/admin/auth/logout', headers: { origin: ORIGIN, cookie: c.cookie! } });
    expect(bare.statusCode).toBe(200);
  });
});

describe('step-up (a fresh authenticator code)', () => {
  it('reauth with a valid new code opens the window; a wrong or reused code does not', async () => {
    const s = await makeStaff(t);
    const { c } = await staffLogin(t, s);
    const wrong = await c.post('/api/admin/auth/reauth', { code: '000000' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('mfa_invalid');
    const r = await stepUp(t, c, s);
    expect(new Date(r.stepUpUntil).getTime()).toBeGreaterThan(Date.now());
    expect(new Date(r.stepUpUntil).getTime()).toBeLessThanOrEqual(Date.now() + 5 * 60_000 + 1000);
    expect((await c.get('/api/admin/auth/session')).body.stepUpUntil).toBe(r.stepUpUntil);
  });

  it('the window closes five minutes after the last code', async () => {
    const s = await makeStaff(t);
    const { c } = await staffLogin(t, s);
    await t.db.run('UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?', new Date(Date.now() - 6 * 60_000).toISOString(), s.id);
    expect((await c.get('/api/admin/auth/session')).body.stepUpUntil).toBeNull();
  });
});

describe('temporary passwords and password changes', () => {
  it('a temporary password allows nothing but changing it (and signing out)', async () => {
    const s = await makeStaff(t, 'admin', { temporary: true });
    const { c, session } = await staffLogin(t, s);
    expect(session.mustChangePassword).toBe(true);
    expect((await c.get('/api/admin/auth/session')).status).toBe(200);
    for (const url of ['/api/admin/overview', '/api/admin/merchants', '/api/admin/payments', '/api/admin/staff']) {
      const r = await c.get(url);
      expect(r.status, url).toBe(403);
      expect(r.body.error.code).toBe('password_change_required');
    }
    expect((await c.post('/api/admin/auth/reauth', { code: await staffCode(t, s) })).body.error.code).toBe('password_change_required');
    expect((await c.post('/api/admin/auth/logout')).status).toBe(200);
  });

  it('the change needs the current password AND a fresh code, rejects weak/reused passwords, signs the other devices out, and clears the flag', async () => {
    const s = await makeStaff(t, 'admin', { temporary: true });
    const a = await staffLogin(t, s);
    const other = await staffLogin(t, s);
    const next = 'a-brand-new-passphrase-2026';
    const body = async (over: Record<string, unknown> = {}) => ({
      currentPassword: s.password,
      newPassword: next,
      code: await staffCode(t, s),
      ...over,
    });

    const wrongPw = await a.c.post('/api/admin/auth/password', await body({ currentPassword: 'nope-nope-nope-nope' }));
    expect(wrongPw.status).toBe(401);
    const wrongCode = await a.c.post('/api/admin/auth/password', await body({ code: '000000' }));
    expect(wrongCode.status).toBe(401);
    expect(wrongCode.body.error.code).toBe('mfa_invalid');
    const weak = await a.c.post('/api/admin/auth/password', await body({ newPassword: 'password1234' }));
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('weak_password');
    const same = await a.c.post('/api/admin/auth/password', await body({ newPassword: s.password }));
    expect(same.status).toBe(400);
    expect((await a.c.get('/api/admin/auth/session')).body.mustChangePassword).toBe(true); // nothing changed yet

    const done = await a.c.post('/api/admin/auth/password', await body());
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.mustChangePassword).toBe(false);
    expect((await a.c.get('/api/admin/overview')).status).toBe(200);
    expect((await other.c.get('/api/admin/auth/session')).status).toBe(401); // the other device is out
    const row = (await t.db.one<{ password_hash: string }>('SELECT password_hash FROM staff_users WHERE id = ?', s.id))!;
    expect(await verifyPassword(t.env.PASSWORD_PEPPER, row.password_hash, next)).toBe(true);
    expect(await verifyPassword(t.env.PASSWORD_PEPPER, row.password_hash, s.password)).toBe(false);
    expect((await new Client(t.app).post('/api/admin/auth/login', { email: s.email, password: s.password })).status).toBe(401);
    expect((await new Client(t.app).post('/api/admin/auth/login', { email: s.email, password: next })).status).toBe(200);
    const meta = (await audits('admin.password.changed')).map((r) => r.meta).join('');
    expect(meta).toContain(s.id);
    expect(meta).not.toContain(next);
  });
});
