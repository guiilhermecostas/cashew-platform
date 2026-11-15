import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authenticator } from 'otplib';
import { Client, STRONG, makeApp, signedUp, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const reauth = (c: Client, password = STRONG) => c.post('/api/auth/reauth', { password });

describe('two-factor authentication', () => {
  async function enroll() {
    const u = await signedUp(t);
    await reauth(u.c);
    const setup = await u.c.post('/api/account/mfa/setup');
    expect(setup.status).toBe(200);
    const secret = setup.body.secret as string;
    const en = await u.c.post('/api/account/mfa/enable', { code: authenticator.generate(secret) });
    expect(en.status).toBe(200);
    return { ...u, secret, backupCodes: en.body.backupCodes as string[] };
  }

  it('requires a recent password confirmation to start enrolment', async () => {
    const { c } = await signedUp(t);
    await t.db.run('UPDATE sessions SET reauth_at = ?', new Date(Date.now() - 11 * 60_000).toISOString());
    const r = await c.post('/api/account/mfa/setup');
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('recent_auth_required');
  });

  it('stores the secret encrypted and never returns it again', async () => {
    const e = await enroll();
    const row = (await t.db.one<{ mfa_secret_enc: string }>('SELECT mfa_secret_enc FROM users WHERE email = ?', e.email))!;
    expect(row.mfa_secret_enc.startsWith('v2.')).toBe(true);
    expect(row.mfa_secret_enc).not.toContain(e.secret);
    expect(JSON.stringify((await e.c.get('/api/account/mfa/status')).body)).not.toContain(e.secret);
  });

  it('demands the second factor at login; wrong codes fail; TOTP codes cannot be replayed', async () => {
    const e = await enroll();
    const c = new Client(t.app);
    const first = await c.post('/api/auth/login', { email: e.email, password: e.password });
    expect(first.body.status).toBe('mfa_required');
    expect(c.cookie).toBeNull(); // no session before the second factor
    expect((await c.post('/api/auth/login/mfa', { challengeId: first.body.challengeId, code: '000000' })).body.error.code).toBe(
      'mfa_invalid',
    );
    const code = authenticator.clone({ epoch: Date.now() + 30_000, window: 0 }).generate(e.secret);
    const ok = await c.post('/api/auth/login/mfa', { challengeId: first.body.challengeId, code });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('ok');
    // same code again on a fresh challenge → replay rejected
    const c2 = new Client(t.app);
    const again = await c2.post('/api/auth/login', { email: e.email, password: e.password });
    expect((await c2.post('/api/auth/login/mfa', { challengeId: again.body.challengeId, code })).status).toBe(401);
  });

  it('backup codes work exactly once', async () => {
    const e = await enroll();
    const code = e.backupCodes[0]!;
    const c = new Client(t.app);
    const ch = await c.post('/api/auth/login', { email: e.email, password: e.password });
    expect((await c.post('/api/auth/login/mfa', { challengeId: ch.body.challengeId, code })).status).toBe(200);
    const c2 = new Client(t.app);
    const ch2 = await c2.post('/api/auth/login', { email: e.email, password: e.password });
    expect((await c2.post('/api/auth/login/mfa', { challengeId: ch2.body.challengeId, code })).status).toBe(401);
  });

  it('a challenge dies after 5 bad codes', async () => {
    const e = await enroll();
    const c = new Client(t.app);
    const ch = await c.post('/api/auth/login', { email: e.email, password: e.password });
    for (let i = 0; i < 5; i++) await c.post('/api/auth/login/mfa', { challengeId: ch.body.challengeId, code: '111111' });
    const code = authenticator.clone({ epoch: Date.now() + 30_000, window: 0 }).generate(e.secret);
    expect((await c.post('/api/auth/login/mfa', { challengeId: ch.body.challengeId, code })).status).toBeGreaterThanOrEqual(401);
  });

  it('disabling requires step-up and a valid code', async () => {
    const e = await enroll();
    await reauth(e.c);
    expect((await e.c.post('/api/account/mfa/disable', { code: '123456' })).status).toBe(400);
    const code = authenticator.clone({ epoch: Date.now() + 30_000, window: 0 }).generate(e.secret);
    expect((await e.c.post('/api/account/mfa/disable', { code })).status).toBe(200);
    expect((await new Client(t.app).post('/api/auth/login', { email: e.email, password: e.password })).body.status).toBe('ok');
  });
});

describe('password change & devices', () => {
  it('changes the password, rotates this session and signs out other devices', async () => {
    const { c, email } = await signedUp(t);
    const other = new Client(t.app);
    await other.post('/api/auth/login', { email, password: STRONG });
    const old = c.cookie;
    const r = await c.post('/api/account/password', { currentPassword: STRONG, newPassword: 'another-very-long-passphrase-9' });
    expect(r.status).toBe(200);
    expect(c.cookie).not.toBe(old);
    expect((await other.get('/api/auth/session')).status).toBe(401);
    expect((await c.get('/api/auth/session')).status).toBe(200);
  });
  it('rejects a wrong current password', async () => {
    const { c } = await signedUp(t);
    const r = await c.post('/api/account/password', {
      currentPassword: 'wrong-wrong-wrong-1',
      newPassword: 'another-very-long-passphrase-9',
    });
    expect(r.status).toBe(401);
  });
  it("lists only my sessions and cannot revoke someone else's (IDOR)", async () => {
    const a = await signedUp(t),
      b = await signedUp(t);
    const mine = (await a.c.get('/api/account/sessions')).body.data;
    expect(mine).toHaveLength(1);
    const victimId = (await b.c.get('/api/account/sessions')).body.data[0].id;
    expect((await a.c.req('DELETE', `/api/account/sessions/${victimId}`)).status).toBe(404);
    expect((await b.c.get('/api/auth/session')).status).toBe(200);
  });
  it('requires authentication on every account route', async () => {
    const c = new Client(t.app);
    for (const url of ['/api/account/sessions', '/api/account/activity', '/api/account/mfa/status'])
      expect((await c.get(url)).status).toBe(401);
  });
});
