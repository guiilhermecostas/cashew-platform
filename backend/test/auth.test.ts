import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRIVACY_VERSION, TERMS_VERSION } from '@cashew/shared';
import { createHash } from 'node:crypto';
import {
  Client,
  ORIGIN,
  STRONG,
  lastMailLink,
  makeApp,
  signedUp,
  signupBody,
  signupCode,
  startSignup,
  tokenFrom,
  uniqueEmail,
  type TestCtx,
  tamper,
} from './helpers.js';

const sha = (v: string) => createHash('sha256').update(v).digest('hex');

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

describe('sign up (e-mail code)', () => {
  const count = async (sql: string, ...p: string[]) => (await t.db.one<{ n: number }>(sql, ...p))!.n;

  it('start: e-mails a 6-digit code and creates NO account yet', async () => {
    const email = uniqueEmail();
    const r = await startSignup(new Client(t.app), signupBody(email));
    expect(r.status).toBe(201);
    expect(Object.keys(r.body).sort()).toEqual(['codeLength', 'emailMasked', 'expiresAt', 'registrationId', 'resendAvailableAt']);
    expect(r.body.codeLength).toBe(6);
    expect(r.body.emailMasked).toBe(`${email[0]}***@example.com`);
    expect(r.setCookie).toHaveLength(0); // not signed in until the code is proven
    expect(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?', email)).toBe(0);
    const code = await signupCode(t, email);
    expect(JSON.stringify(r.body)).not.toContain(code); // the code only travels by e-mail
    const mail = (await t.db.one<{ subject: string; body: string; html: string }>(
      'SELECT subject, body, html FROM dev_outbox WHERE to_addr = ? ORDER BY seq DESC',
      email,
    ))!;
    expect(mail.subject).toBe(`${code} is your Cash.ew verification code`);
    expect(mail.html).toContain('/email-logo.png'); // Caju logo
    expect(mail.html).toContain('Cash<span'); // "Cash.ew" wordmark
    expect(mail.html).toContain(code);
    expect(mail.body).toContain('expires in 10 minutes');
  });

  it('verify: creates the account, marks the e-mail verified, records the legal versions and signs the user in', async () => {
    const c = new Client(t.app);
    const email = uniqueEmail();
    const s = await startSignup(c, signupBody(email));
    const r = await c.post('/api/auth/signup/verify', { registrationId: s.body.registrationId, code: await signupCode(t, email) });
    expect(r.status).toBe(201);
    expect(r.body.session.user.emailVerified).toBe(true);
    expect(r.body.session.account.kycStatus).toBe('not_started');
    expect(r.body.session.csrfToken).toHaveLength(43);
    const cookie = r.setCookie[0]!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\//);
    expect(JSON.stringify(r.body)).not.toMatch(/password|hash|secret_enc/i);
    expect((await c.get('/api/auth/session')).status).toBe(200);
    const u = (await t.db.one<{ terms_version: string; privacy_version: string; terms_accepted_at: string; password_hash: string }>(
      'SELECT terms_version, privacy_version, terms_accepted_at, password_hash FROM users WHERE email = ?',
      email,
    ))!;
    expect(u.terms_version).toBe(TERMS_VERSION);
    expect(u.privacy_version).toBe(PRIVACY_VERSION);
    expect(Date.parse(u.terms_accepted_at)).not.toBeNaN();
    expect(u.password_hash).toMatch(/^\$argon2id\$/);
    expect(await count('SELECT COUNT(*) AS n FROM pending_registrations WHERE email = ?', email)).toBe(0); // single use
    expect(await count("SELECT COUNT(*) AS n FROM audit_log WHERE type = 'user.signup' AND user_id = ?", r.body.session.user.id)).toBe(1);
    // the same registration cannot be replayed
    const again = await new Client(t.app).post('/api/auth/signup/verify', {
      registrationId: s.body.registrationId,
      code: await signupCode(t, email),
    });
    expect(again.status).toBe(410);
    expect(again.body.error.code).toBe('registration_expired');
  });

  it('never stores the plain password or the plain code', async () => {
    const email = uniqueEmail();
    const s = await startSignup(new Client(t.app), signupBody(email));
    const row = (await t.db.one<{ password_hash: string; code_hash: string; id: string }>(
      'SELECT id, password_hash, code_hash FROM pending_registrations WHERE email = ?',
      email,
    ))!;
    expect(row.password_hash).toMatch(/^\$argon2id\$/);
    expect(row.password_hash).not.toContain(STRONG);
    expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.code_hash).not.toContain(await signupCode(t, email));
    expect(row.id).not.toBe(s.body.registrationId); // only a hash of the handle is stored
  });

  it('rejects weak, common and personal passwords before sending anything', async () => {
    const c = new Client(t.app);
    const before = await count('SELECT COUNT(*) AS n FROM dev_outbox');
    expect((await startSignup(c, signupBody(undefined, { password: 'short' }))).status).toBe(400);
    const common = await startSignup(c, signupBody(undefined, { password: 'password1234' }));
    expect(common.body.error.code).toBe('weak_password');
    const personal = await startSignup(c, signupBody('lovelace.ada@example.com', { password: 'lovelace.ada-2026-xx' }));
    expect(personal.body.error.code).toBe('weak_password');
    expect(await count('SELECT COUNT(*) AS n FROM dev_outbox')).toBe(before);
  });

  it('rejects unknown fields (mass-assignment) and a missing consent', async () => {
    const c = new Client(t.app);
    expect((await startSignup(c, signupBody(undefined, { role: 'admin', kyc_status: 'approved' }))).status).toBe(400);
    expect((await startSignup(c, signupBody(undefined, { acceptTerms: false }))).status).toBe(400);
    expect((await startSignup(c, signupBody(undefined, { acceptTerms: undefined }))).status).toBe(400);
  });

  it('validates phone numbers per country and stores them as E.164', async () => {
    const ok: [string, string][] = [
      ['+1 (415) 555-0134', '+14155550134'],
      ['+49 30 123456', '+4930123456'],
      ['0033 1 23 45 67 89', '+33123456789'],
      ['+55 11 98765-4321', '+5511987654321'],
    ];
    for (const [input, e164] of ok) {
      const u = await signedUp(t, { phone: input });
      expect(u.session.user.phone, input).toBe(e164);
    }
    for (const bad of [
      '',
      '12345',
      '+1 123 456 7890',
      '+49',
      '+999 123',
      '+1 415 555 0134 ext 12',
      "+1'; DROP TABLE users;--",
      '+'.padEnd(60, '1'),
    ]) {
      const r = await startSignup(new Client(t.app), signupBody(undefined, { phone: bad }));
      expect(r.status, bad).toBe(400);
      expect(r.body.error.fields.phone, bad).toBeTruthy();
    }
  });

  it('a wrong code is refused; five wrong codes destroy the registration (even the right code is then dead)', async () => {
    const c = new Client(t.app);
    const email = uniqueEmail();
    const s = await startSignup(c, signupBody(email));
    const good = await signupCode(t, email);
    const wrong = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) {
      const r = await c.post('/api/auth/signup/verify', { registrationId: s.body.registrationId, code: wrong });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('code_invalid');
    }
    const last = await c.post('/api/auth/signup/verify', { registrationId: s.body.registrationId, code: wrong });
    expect(last.status).toBe(410);
    expect(last.body.error.code).toBe('registration_expired');
    expect((await c.post('/api/auth/signup/verify', { registrationId: s.body.registrationId, code: good })).status).toBe(410);
    expect(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?', email)).toBe(0);
  });

  it('validates the code format and the handle', async () => {
    const c = new Client(t.app);
    const s = await startSignup(c, signupBody());
    for (const code of ['12345', '1234567', 'abcdef', '12 3456', '']) {
      expect((await c.post('/api/auth/signup/verify', { registrationId: s.body.registrationId, code })).status, code).toBe(400);
    }
    expect((await c.post('/api/auth/signup/verify', { registrationId: 'x'.repeat(43), code: '123456' })).status).toBe(410); // unknown handle
    expect((await c.post('/api/auth/signup/verify', { registrationId: s.body.registrationId, code: '123456', admin: true })).status).toBe(
      400,
    );
  });

  it('a registration expires after 10 minutes', async () => {
    const c = new Client(t.app);
    const email = uniqueEmail();
    const s = await startSignup(c, signupBody(email));
    const code = await signupCode(t, email);
    await t.db.run('UPDATE pending_registrations SET expires_at = ? WHERE email = ?', new Date(Date.now() - 1000).toISOString(), email);
    const r = await c.post('/api/auth/signup/verify', { registrationId: s.body.registrationId, code });
    expect(r.status).toBe(410);
    expect(r.body.error.code).toBe('registration_expired');
    expect(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?', email)).toBe(0);
  });

  it('does not reveal whether an address is registered: same response, no code, the owner is told by e-mail', async () => {
    const { email } = await signedUp(t);
    const fresh = await startSignup(new Client(t.app), signupBody(uniqueEmail()));
    const before = await count('SELECT COUNT(*) AS n FROM dev_outbox WHERE to_addr = ?', email);
    const dup = await startSignup(new Client(t.app), signupBody(email.toUpperCase()));
    expect(dup.status).toBe(201);
    expect(Object.keys(dup.body).sort()).toEqual(Object.keys(fresh.body).sort());
    expect(dup.body.codeLength).toBe(fresh.body.codeLength);
    // the existing owner gets an informational mail, never a code
    const sent = await t.db.all<{ subject: string }>('SELECT subject FROM dev_outbox WHERE to_addr = ? ORDER BY seq DESC LIMIT 1', email);
    expect(await count('SELECT COUNT(*) AS n FROM dev_outbox WHERE to_addr = ?', email)).toBe(before + 1);
    expect(sent[0]!.subject).toBe('Someone tried to create a Cash.ew account with your email');
    // no code exists, so no guess can ever create or take over anything
    for (const code of ['000000', '123456', '999999']) {
      const r = await new Client(t.app).post('/api/auth/signup/verify', { registrationId: dup.body.registrationId, code });
      expect([400, 410]).toContain(r.status);
      expect(r.body.error.code).toMatch(/code_invalid|registration_expired/);
    }
    expect(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?', email)).toBe(1);
    // and a decoy can be resent without sending anything
    await t.db.run("UPDATE pending_registrations SET last_sent_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", sha(dup.body.registrationId));
    expect((await new Client(t.app).post('/api/auth/signup/resend', { registrationId: dup.body.registrationId })).status).toBe(200);
    expect(await count('SELECT COUNT(*) AS n FROM dev_outbox WHERE to_addr = ?', email)).toBe(before + 1);
  });

  it('losing a race for the same address is harmless: the second verify gets nothing', async () => {
    const email = uniqueEmail();
    const a = new Client(t.app),
      b = new Client(t.app);
    const sa = await startSignup(a, signupBody(email));
    const codeA = await signupCode(t, email);
    const sb = await startSignup(b, signupBody(email));
    const codeB = await signupCode(t, email);
    expect((await a.post('/api/auth/signup/verify', { registrationId: sa.body.registrationId, code: codeA })).status).toBe(201);
    const second = await b.post('/api/auth/signup/verify', { registrationId: sb.body.registrationId, code: codeB });
    expect(second.status).toBe(410);
    expect(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?', email)).toBe(1);
  });

  it('resend: 30 s cool-down, a fresh code replaces the old one, capped at 5 sends', async () => {
    const c = new Client(t.app);
    const email = uniqueEmail();
    const s = await startSignup(c, signupBody(email));
    const first = await signupCode(t, email);
    const tooSoon = await c.post('/api/auth/signup/resend', { registrationId: s.body.registrationId });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.headers['retry-after']).toBeTruthy();
    const id = sha(s.body.registrationId);
    const reset = () => t.db.run("UPDATE pending_registrations SET last_sent_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", id);
    await reset();
    const ok = await c.post('/api/auth/signup/resend', { registrationId: s.body.registrationId });
    expect(ok.status).toBe(200);
    expect(Date.parse(ok.body.resendAvailableAt)).toBeGreaterThan(Date.now());
    const second = await signupCode(t, email);
    if (second !== first) {
      expect((await c.post('/api/auth/signup/verify', { registrationId: s.body.registrationId, code: first })).status).toBe(400); // old code is dead
    }
    for (let i = 0; i < 3; i++) {
      await reset();
      expect((await c.post('/api/auth/signup/resend', { registrationId: s.body.registrationId })).status).toBe(200);
    }
    await reset();
    const capped = await c.post('/api/auth/signup/resend', { registrationId: s.body.registrationId });
    expect(capped.status).toBe(410);
    expect(capped.body.error.code).toBe('registration_expired');
  });

  it('a resent code works', async () => {
    const c = new Client(t.app);
    const email = uniqueEmail();
    const s = await startSignup(c, signupBody(email));
    await t.db.run("UPDATE pending_registrations SET last_sent_at = '2000-01-01T00:00:00.000Z' WHERE email = ?", email);
    await c.post('/api/auth/signup/resend', { registrationId: s.body.registrationId });
    const r = await c.post('/api/auth/signup/verify', { registrationId: s.body.registrationId, code: await signupCode(t, email) });
    expect(r.status).toBe(201);
  });

  it('throttles starts per address: after 5 in an hour no more mail is sent (same response)', async () => {
    const email = uniqueEmail();
    for (let i = 0; i < 5; i++) expect((await startSignup(new Client(t.app), signupBody(email))).status).toBe(201);
    const before = await count('SELECT COUNT(*) AS n FROM dev_outbox WHERE to_addr = ?', email);
    const sixth = await startSignup(new Client(t.app), signupBody(email));
    expect(sixth.status).toBe(201);
    expect(await count('SELECT COUNT(*) AS n FROM dev_outbox WHERE to_addr = ?', email)).toBe(before);
  });

  it('the one-step /signup endpoint no longer exists', async () => {
    expect((await new Client(t.app).post('/api/auth/signup', signupBody())).status).toBe(404);
  });

  it('requires the same-origin header like every state-changing auth call', async () => {
    const c = new Client(t.app, { origin: 'https://evil.example' });
    const r = await startSignup(c, signupBody());
    expect(r.status).toBe(403);
  });
});

describe('login', () => {
  it('logs in with correct credentials and issues a NEW session each time (no fixation)', async () => {
    const { email, password } = await signedUp(t);
    const a = new Client(t.app),
      b = new Client(t.app);
    const ra = await a.post('/api/auth/login', { email, password });
    const rb = await b.post('/api/auth/login', { email, password });
    expect(ra.status).toBe(200);
    expect(ra.body.status).toBe('ok');
    expect(a.cookie).not.toBe(b.cookie);
    expect(rb.body.session.csrfToken).not.toBe(ra.body.session.csrfToken);
  });

  it('gives the same generic error for wrong password and unknown email', async () => {
    const { email } = await signedUp(t);
    const wrong = await new Client(t.app).post('/api/auth/login', { email, password: 'definitely-wrong-password' });
    const unknown = await new Client(t.app).post('/api/auth/login', { email: uniqueEmail(), password: 'definitely-wrong-password' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toEqual({ ...unknown.body.error, requestId: wrong.body.error.requestId });
  });

  it('locks after 5 failures — identically for existing and non-existing accounts — and unlocks on success reset', async () => {
    const { email, password } = await signedUp(t);
    const ghost = uniqueEmail();
    for (const e of [email, ghost]) {
      const c = new Client(t.app);
      for (let i = 0; i < 5; i++) expect((await c.post('/api/auth/login', { email: e, password: 'nope-nope-nope-1' })).status).toBe(401);
      const locked = await c.post('/api/auth/login', { email: e, password });
      expect(locked.status).toBe(429);
      expect(locked.body.error.code).toBe('account_locked');
      expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    }
  });

  it('a successful login resets the failure counter', async () => {
    const { email, password } = await signedUp(t);
    const c = new Client(t.app);
    for (let i = 0; i < 4; i++) await c.post('/api/auth/login', { email, password: 'wrong-wrong-wrong' });
    expect((await c.post('/api/auth/login', { email, password })).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await c.post('/api/auth/login', { email, password: 'wrong-wrong-wrong' })).status).toBe(401);
  });

  it('rejects malformed bodies without leaking internals', async () => {
    const r = await new Client(t.app).post('/api/auth/login', { email: { $ne: null }, password: ['x'] });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('validation_error');
    expect(JSON.stringify(r.body)).not.toMatch(/stack|node_modules|at \w+/);
  });
});

describe('session, CSRF and origin protection', () => {
  it('returns the session only with a valid cookie; logout revokes it server-side', async () => {
    const { c } = await signedUp(t);
    expect((await c.get('/api/auth/session')).status).toBe(200);
    const stolen = c.cookie!;
    expect((await c.post('/api/auth/logout')).status).toBe(200);
    expect((await c.get('/api/auth/session')).status).toBe(401);
    const replay = new Client(t.app);
    replay.cookie = stolen; // attacker replays the old cookie
    expect((await replay.get('/api/auth/session')).status).toBe(401);
  });

  it('blocks state-changing requests without the CSRF token', async () => {
    const { c } = await signedUp(t);
    const noToken = await c.req(
      'PATCH',
      '/api/account/profile',
      { firstName: 'A', lastName: 'B', phone: '+14155550134' },
      { 'x-csrf-token': 'wrong' },
    );
    expect(noToken.status).toBe(403);
    expect(noToken.body.error.code).toBe('csrf_invalid');
    const ok = await c.req('PATCH', '/api/account/profile', { firstName: 'Grace', lastName: 'Hopper', phone: '+14155550134' });
    expect(ok.status).toBe(200);
    expect(ok.body.user.firstName).toBe('Grace');
  });

  it('blocks requests from a foreign Origin and requests with no Origin', async () => {
    const { c } = await signedUp(t);
    const evil = new Client(t.app, { origin: 'https://evil.example' });
    evil.cookie = c.cookie;
    evil.csrf = c.csrf;
    expect((await evil.post('/api/auth/logout')).body.error.code).toBe('origin_invalid');
    const none = new Client(t.app, { origin: null });
    none.cookie = c.cookie;
    none.csrf = c.csrf;
    expect((await none.post('/api/auth/logout')).body.error.code).toBe('origin_invalid');
    const loginCsrf = new Client(t.app, { origin: 'https://evil.example' });
    expect((await loginCsrf.post('/api/auth/login', { email: 'a@b.co', password: 'x' })).status).toBe(403);
  });

  it('expires idle and absolute sessions', async () => {
    const { c } = await signedUp(t);
    await t.db.run('UPDATE sessions SET last_seen_at = ? WHERE revoked_at IS NULL', new Date(Date.now() - 31 * 60_000).toISOString());
    expect((await c.get('/api/auth/session')).status).toBe(401);
    const { c: c2 } = await signedUp(t);
    await t.db.run('UPDATE sessions SET expires_at = ? WHERE revoked_at IS NULL', new Date(Date.now() - 1000).toISOString());
    expect((await c2.get('/api/auth/session')).status).toBe(401);
  });

  it('sends security headers and never caches API responses', async () => {
    const r = await new Client(t.app).get('/api/health');
    expect(r.headers['content-security-policy']).toContain("default-src 'self'");
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['referrer-policy']).toBe('no-referrer');
  });
});

describe('email verification', () => {
  /** Sign-up already proves the address; this flow remains for re-verification (e.g. after an e-mail change). */
  const unverified = async () => {
    const u = await signedUp(t);
    expect((await u.c.get('/api/auth/session')).body.user.emailVerified).toBe(true);
    await t.db.run('UPDATE users SET email_verified_at = NULL WHERE email = ?', u.email);
    expect((await u.c.post('/api/auth/verify-email/resend')).status).toBe(200);
    return u;
  };
  it('verifies once, then the link is dead', async () => {
    const { c, email } = await unverified();
    const token = tokenFrom(await lastMailLink(t, email));
    expect((await new Client(t.app).post('/api/auth/verify-email', { token })).status).toBe(200);
    expect((await c.get('/api/auth/session')).body.user.emailVerified).toBe(true);
    expect((await new Client(t.app).post('/api/auth/verify-email', { token })).body.error.code).toBe('token_invalid');
  });
  it('rejects garbage and expired tokens', async () => {
    const { email } = await unverified();
    expect((await new Client(t.app).post('/api/auth/verify-email', { token: 'x'.repeat(43) })).status).toBe(400);
    const token = tokenFrom(await lastMailLink(t, email));
    await t.db.run('UPDATE email_tokens SET expires_at = ?', new Date(Date.now() - 1000).toISOString());
    expect((await new Client(t.app).post('/api/auth/verify-email', { token })).status).toBe(400);
  });
});

describe('password reset', () => {
  it('answers 200 for unknown emails (no enumeration) and sends nothing', async () => {
    const before = (await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM dev_outbox'))!.n;
    const r = await new Client(t.app).post('/api/auth/forgot-password', { email: uniqueEmail() });
    expect(r.status).toBe(200);
    expect((await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM dev_outbox'))!.n).toBe(before);
  });

  it('resets the password, signs out all sessions, and the token is single-use', async () => {
    const { c, email } = await signedUp(t);
    await new Client(t.app).post('/api/auth/forgot-password', { email });
    const token = tokenFrom(await lastMailLink(t, email));
    const NEW = 'a-brand-new-passphrase-2026';
    expect((await new Client(t.app).post('/api/auth/reset-password', { token, password: NEW })).status).toBe(200);
    expect((await c.get('/api/auth/session')).status).toBe(401);
    expect((await new Client(t.app).post('/api/auth/reset-password', { token, password: NEW + 'x' })).status).toBe(400);
    expect((await new Client(t.app).post('/api/auth/login', { email, password: NEW })).body.status).toBe('ok');
    expect((await new Client(t.app).post('/api/auth/login', { email, password: STRONG })).status).toBe(401);
  });

  it('enforces the password policy on reset', async () => {
    const { email } = await signedUp(t);
    await new Client(t.app).post('/api/auth/forgot-password', { email });
    const token = tokenFrom(await lastMailLink(t, email));
    expect((await new Client(t.app).post('/api/auth/reset-password', { token, password: 'password1234' })).body.error.code).toBe(
      'weak_password',
    );
  });
});

describe('audit trail', () => {
  it('keeps a tamper-evident hash chain', async () => {
    expect((await t.app.ctx.audit.verifyChain()).ok).toBe(true);
    // the application role cannot edit history (see security-model.test.ts); a superuser who bypasses the triggers can, and the chain notices
    await tamper(t, "UPDATE audit_log SET type = 'tampered' WHERE id = (SELECT MIN(id) FROM audit_log)");
    expect((await t.app.ctx.audit.verifyChain()).ok).toBe(false);
  });
});

void ORIGIN;
