import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client, lastMailLink, makeApp, mailsTo, signedUp, tokenFrom, type TestCtx } from './helpers.js';
import { makeStaff, staffClient, staffLogin } from './admin-helpers.js';

/** "Send a password reset" from the staff console (ADR-0035): who may, the authenticator code, where the link goes, what is audited and what is NOT done. */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const NEW_PASSWORD = 'A-brand-new-horse-battery-9';
const merchant = async () => {
  const u = await signedUp(t);
  return { ...u, accountId: u.session.account.id as string, userId: u.session.user.id as string };
};
const reset = (c: Client, accountId: string, userId: string) =>
  c.post(`/api/admin/merchants/${accountId}/users/${userId}/password-reset`, {});
const audits = (type: string, accountId: string) =>
  t.db.all<{ meta: string | null }>('SELECT meta FROM audit_log WHERE type = ? AND account_id = ? ORDER BY id', type, accountId);

describe('permissions and the extra authenticator code', () => {
  it('administrators may; support and reviewers may not (the permission is not in their role)', async () => {
    const m = await merchant();
    for (const role of ['support', 'reviewer'] as const) {
      const s = await staffClient(t, role);
      const r = await reset(s.c, m.accountId, m.userId);
      expect(r.status, role).toBe(403);
      expect(r.body.error.code).toBe('forbidden');
    }
    expect(await mailsTo(t, m.email)).toHaveLength(1); // only the sign-up code
    const admin = await staffClient(t, 'admin');
    expect((await reset(admin.c, m.accountId, m.userId)).status).toBe(200);
  });

  it('signed out: 401, and a merchant session is no staff session', async () => {
    const m = await merchant();
    expect((await reset(new Client(t.app), m.accountId, m.userId)).status).toBe(401);
    expect((await reset(m.c, m.accountId, m.userId)).status).toBe(401);
    expect(await mailsTo(t, m.email)).toHaveLength(1);
  });

  it('needs a recent authenticator code: refused after the five minutes', async () => {
    const m = await merchant();
    const staff = await makeStaff(t, 'admin');
    const { c } = await staffLogin(t, staff);
    expect((await reset(c, m.accountId, m.userId)).status).toBe(200); // the code entered at sign-in counts
    await t.db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 10 * 60_000).toISOString(),
      staff.id,
    );
    const r = await reset(c, m.accountId, m.userId);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('recent_auth_required');
    expect(await mailsTo(t, m.email)).toHaveLength(2); // sign-up code + the one reset
  });
});

describe('what is sent, and to whom', () => {
  it('queues the usual reset e-mail to the address on file; the answer names the masked address and never carries the link', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    const r = await reset(c, m.accountId, m.userId);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ userId: m.userId, sentTo: expect.stringMatching(/^.\*\*\*@/), expiresInMinutes: 30 });
    expect(r.body.sentTo).not.toBe(m.email);
    expect(JSON.stringify(r.body)).not.toMatch(/token|reset-password|http/i);
    const mails = await mailsTo(t, m.email);
    expect(mails).toHaveLength(2);
    expect(mails[1]!.subject).toBe('Reset your Cash.ew password');
    expect(await lastMailLink(t, m.email)).toMatch(/\/reset-password#token=/);
  });

  it('the link works once, changes the password and signs the person out everywhere; nothing happens before it is opened', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    expect((await reset(c, m.accountId, m.userId)).status).toBe(200);
    // sending changed nothing: the old password still signs in, and the open session is still alive
    expect((await new Client(t.app).post('/api/auth/login', { email: m.email, password: m.password })).status).toBe(200);
    expect((await m.c.get('/api/auth/session')).status).toBe(200);
    const token = tokenFrom(await lastMailLink(t, m.email));
    expect((await new Client(t.app).post('/api/auth/reset-password', { token, password: NEW_PASSWORD })).status).toBe(200);
    expect((await new Client(t.app).post('/api/auth/login', { email: m.email, password: NEW_PASSWORD })).status).toBe(200);
    expect((await new Client(t.app).post('/api/auth/login', { email: m.email, password: m.password })).status).toBe(401);
    expect((await m.c.get('/api/auth/session')).status).toBe(401);
    expect((await new Client(t.app).post('/api/auth/reset-password', { token, password: NEW_PASSWORD + 'x' })).status).toBe(400); // single use
  });

  it('a second send replaces the first link', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    await reset(c, m.accountId, m.userId);
    const first = tokenFrom(await lastMailLink(t, m.email));
    await reset(c, m.accountId, m.userId);
    const second = tokenFrom(await lastMailLink(t, m.email));
    expect(second).not.toBe(first);
    expect((await new Client(t.app).post('/api/auth/reset-password', { token: first, password: NEW_PASSWORD })).status).toBe(400);
    expect((await new Client(t.app).post('/api/auth/reset-password', { token: second, password: NEW_PASSWORD })).status).toBe(200);
  });

  it('at most three a person per hour, so the button cannot flood an inbox', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    for (let i = 0; i < 3; i++) expect((await reset(c, m.accountId, m.userId)).status).toBe(200);
    const r = await reset(c, m.accountId, m.userId);
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe('rate_limited');
    expect(await mailsTo(t, m.email)).toHaveLength(4); // the sign-up code + three
  });
});

describe('who it can be sent to', () => {
  it('a person of ANOTHER account, a malformed id and an unknown id are all the same 404, and nothing is sent', async () => {
    const a = await merchant();
    const b = await merchant();
    const { c } = await staffClient(t, 'admin');
    for (const [acct, user] of [
      [a.accountId, b.userId],
      [b.accountId, a.userId],
      [a.accountId, 'usr_doesnotexistdoesnotexist'],
      [a.accountId, 'nope'],
      ['nope', a.userId],
    ] as const) {
      const r = await reset(c, acct, user);
      expect(r.status, `${acct} ${user}`).toBe(404);
      expect(r.body.error.code).toBe('not_found');
    }
    expect(await mailsTo(t, a.email)).toHaveLength(1);
    expect(await mailsTo(t, b.email)).toHaveLength(1);
  });

  it('someone removed from the team gets nothing: 409', async () => {
    const m = await merchant();
    await t.admin.run('UPDATE users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), m.userId);
    const { c } = await staffClient(t, 'admin');
    const r = await reset(c, m.accountId, m.userId);
    expect(r.status).toBe(409);
    expect(await mailsTo(t, m.email)).toHaveLength(1);
  });
});

describe('the audit trail and a refused e-mail', () => {
  it('records who did it and for whom, with no address and no token', async () => {
    const m = await merchant();
    const staff = await makeStaff(t, 'admin');
    const { c } = await staffLogin(t, staff);
    await reset(c, m.accountId, m.userId);
    const rows = await audits('admin.user.password_reset_sent', m.accountId);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.meta!)).toEqual({ staffId: staff.id, userId: m.userId });
    const token = tokenFrom(await lastMailLink(t, m.email));
    expect(rows[0]!.meta).not.toContain(m.email);
    expect(rows[0]!.meta).not.toContain(token);
  });

  it('when the mailer refuses the message: 503, a "failed" audit entry, and no "sent" one', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    const spy = vi.spyOn(t.app.ctx.mailer, 'send').mockRejectedValueOnce(new Error('queue full'));
    const r = await reset(c, m.accountId, m.userId);
    spy.mockRestore();
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('service_busy');
    expect(await audits('admin.user.password_reset_sent', m.accountId)).toHaveLength(0);
    expect(await audits('admin.user.password_reset_failed', m.accountId)).toHaveLength(1);
    expect((await reset(c, m.accountId, m.userId)).status).toBe(200); // and it works again afterwards
  });
});
