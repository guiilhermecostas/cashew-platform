import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authenticator } from 'otplib';
import { RESET_MAX_CODE_ATTEMPTS, RESET_MAX_SENDS } from '@cashew/shared';
import { sha256 } from '../src/lib/crypto.js';
import { resetStaff } from '../src/modules/admin/provision.js';
import { Client, lastMailLink, makeApp, mailsTo, tokenFrom, type TestCtx } from './helpers.js';
import { makeStaff, STAFF_PASSWORD, staffCode, staffLogin, type TestStaff } from './admin-helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const BASE = '/api/admin';
const NEW_PASSWORD = 'reset-horse-battery-staple-3';
const anon = () => new Client(t.app);
const codeOf = (secret: string) => authenticator.generate(secret);
const rows = <T>(sql: string, ...p: (string | number)[]) => t.db.all<T>(sql, ...p);

/** A manager (may manage the team, and see payments), signed in. */
async function manager(perms = ['staff:manage', 'payments:read']) {
  const s = await makeStaff(t, 'admin', { permissions: perms });
  const { c } = await staffLogin(t, s);
  return { s, c };
}
/** The member who lost their sign-in: only what a manager may manage. */
const member = (perms = ['payments:read']) => makeStaff(t, 'admin', { permissions: perms });
const reset = async (c: Client, by: TestStaff, target: Pick<TestStaff, 'id'>, over: Record<string, unknown> = {}) =>
  c.post(`${BASE}/staff/${target.id}/reset`, { totpCode: await staffCode(t, by), ...over });
const tokenOf = async (email: string) => tokenFrom(await lastMailLink(t, email));
const startLink = (token: string) => anon().post(`${BASE}/resets/start`, { token });
const open = (id: string) =>
  t.db.one<{
    id: string;
    attempts: number;
    send_count: number;
    enrolment_secret_enc: string | null;
    completed_at: string | null;
    revoked_at: string | null;
  }>(
    'SELECT id, attempts, send_count, enrolment_secret_enc, completed_at, revoked_at FROM staff_resets WHERE staff_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
    id,
  );

/** Opens the link, enrols the new authenticator, completes: the whole member side. */
async function complete(token: string, over: { password?: string; code?: string } = {}) {
  const s = await startLink(token);
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const r = await anon().post(`${BASE}/resets/complete`, {
    token,
    password: over.password ?? NEW_PASSWORD,
    code: over.code ?? codeOf(s.body.enrolment.secret),
  });
  return { start: s, done: r, secret: s.body.enrolment.secret as string };
}
async function signInAttempt(email: string, password: string) {
  return anon().post(`${BASE}/auth/login`, { email, password });
}
async function waitFor<T>(read: () => Promise<T | undefined | null | false>): Promise<T> {
  for (let i = 0; i < 40; i++) {
    const v = await read();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('timed out');
}

describe('starting a reset', () => {
  it('a manager resets a member: the reset is pending, the link goes to the MEMBER by e-mail (in the fragment), and nobody else ever receives it', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    const r = await reset(c, boss, m);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.emailSent).toBe(true);
    expect(r.body.member).toMatchObject({ id: m.id, email: m.email, signInReset: { status: 'pending' } });
    expect(Date.parse(r.body.member.signInReset.expiresAt) - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect(Date.parse(r.body.member.signInReset.expiresAt) - Date.now()).toBeLessThanOrEqual(24 * 3_600_000);
    const link = await lastMailLink(t, m.email);
    expect(link).toMatch(/\/admin\/reset#token=[A-Za-z0-9_-]{43}$/);
    expect(new URL(link).search).toBe('');
    const mail = (await mailsTo(t, m.email)).at(-1)!;
    expect(mail.subject).toMatch(/sign-in again/i);
    expect(mail.body).toContain(boss.email ? 'Test admin' : ''); // names who asked for it
    expect(await mailsTo(t, boss.email)).toHaveLength(0);
  });

  it('never returns the link or the token: not on start, not in the list, not in the audit trail; only the hash is stored', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    const r = await reset(c, boss, m);
    const token = await tokenOf(m.email);
    const list = await c.get(`${BASE}/staff`);
    for (const body of [JSON.stringify(r.body), JSON.stringify(list.body)]) {
      expect(body).not.toContain(token);
      expect(body).not.toMatch(/token|enrolment|secret|hash/i);
    }
    const row = await t.db.one<{ token_hash: string }>('SELECT token_hash FROM staff_resets WHERE staff_id = ?', m.id);
    expect(row!.token_hash).toBe(sha256(token));
    for (const a of await rows<{ meta: string | null }>('SELECT meta FROM audit_log')) expect(a.meta ?? '').not.toContain(token);
    const carriers = await rows<{ to_addr: string }>(
      'SELECT to_addr FROM dev_outbox WHERE body LIKE ? OR links LIKE ?',
      `%${token}%`,
      `%${token}%`,
    );
    expect(carriers.map((x) => x.to_addr)).toEqual([m.email]);
  });

  it("locks the member's CURRENT credentials at once: no sign-in, no open session, no pending challenge", async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    const { c: theirs } = await staffLogin(t, m);
    expect((await theirs.get(`${BASE}/auth/session`)).status).toBe(200);
    const pending = await anon().post(`${BASE}/auth/login`, { email: m.email, password: m.password }); // a challenge, not yet answered
    expect(pending.status).toBe(200);

    expect((await reset(c, boss, m)).status).toBe(201);

    expect((await theirs.get(`${BASE}/auth/session`)).status).toBe(401); // their open session ended
    const again = await signInAttempt(m.email, m.password);
    expect(again.status).toBe(401);
    expect(again.body.error.code).toBe('invalid_credentials'); // the same answer as a wrong password: nothing says a reset is pending
    const stale = await anon().post(`${BASE}/auth/mfa`, { challengeId: pending.body.challengeId, code: await staffCode(t, m) });
    expect(stale.status).toBe(401);
    const left = await rows('SELECT 1 FROM staff_login_challenges WHERE staff_id = ?', m.id);
    expect(left).toHaveLength(0);
    const audit = await rows<{ meta: string }>("SELECT meta FROM audit_log WHERE type = 'admin.staff.reset_requested'");
    expect(audit.some((a) => a.meta.includes(m.id) && a.meta.includes(boss.id))).toBe(true);
  });

  it('needs a valid, fresh, single-use authenticator code: a wrong or replayed one changes nothing and counts against the lockout', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    const wrong = await reset(c, boss, m, { totpCode: '000000' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('mfa_invalid');
    expect((await c.post(`${BASE}/staff/${m.id}/reset`, {})).status).toBe(400);
    expect(await open(m.id)).toBeUndefined();
    expect((await signInAttempt(m.email, m.password)).status).toBe(200); // still able to sign in
    const code = await staffCode(t, boss);
    expect((await c.post(`${BASE}/staff/${m.id}/reset`, { totpCode: code })).status).toBe(201);
    const other = await member();
    expect((await c.post(`${BASE}/staff/${other.id}/reset`, { totpCode: code })).status).toBe(401); // spent
    expect(await open(other.id)).toBeUndefined();
    expect((await rows("SELECT 1 FROM audit_log WHERE type = 'admin.staff.code_failed'")).length).toBeGreaterThanOrEqual(1);
  });

  it('refuses what the manager may not do, WITHOUT spending the code: no permission, themselves, more access than theirs, a disabled member, an unknown or malformed id', async () => {
    const { s: boss, c } = await manager(['staff:manage', 'payments:read']);
    const code = await staffCode(t, boss);
    const viewer = await makeStaff(t, 'admin', { permissions: ['payments:read'] });
    const { c: weak } = await staffLogin(t, viewer);
    const target = await member();
    expect((await weak.post(`${BASE}/staff/${target.id}/reset`, { totpCode: await staffCode(t, viewer) })).status).toBe(403);

    expect((await c.post(`${BASE}/staff/${boss.id}/reset`, { totpCode: code })).status).toBe(409); // not their own
    const fullAdmin = await makeStaff(t, 'admin');
    const higher = await c.post(`${BASE}/staff/${fullAdmin.id}/reset`, { totpCode: code });
    expect(higher.status).toBe(403); // they hold less than that admin
    const off = await member();
    await t.db.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), off.id);
    expect((await c.post(`${BASE}/staff/${off.id}/reset`, { totpCode: code })).status).toBe(409);
    expect((await c.post(`${BASE}/staff/stf_doesnotexistdoesnotexist/reset`, { totpCode: code })).status).toBe(404);
    expect((await c.post(`${BASE}/staff/not-an-id/reset`, { totpCode: code })).status).toBe(404);

    // none of the refusals spent the code: it still works
    expect((await c.post(`${BASE}/staff/${target.id}/reset`, { totpCode: code })).status).toBe(201);
    for (const x of [boss, fullAdmin, off]) expect(await open(x.id)).toBeUndefined();
  });

  it('needs a signed-in member of staff and an Origin: an anonymous call is refused', async () => {
    const m = await member();
    expect((await anon().post(`${BASE}/staff/${m.id}/reset`, { totpCode: '123456' })).status).toBe(401);
  });

  it('starting again replaces the open reset: the earlier link stops working and only one stays open', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const first = await tokenOf(m.email);
    await reset(c, boss, m);
    const second = await tokenOf(m.email);
    expect(second).not.toBe(first);
    expect((await startLink(first)).status).toBe(400);
    expect((await startLink(second)).status).toBe(200);
    expect(await rows('SELECT 1 FROM staff_resets WHERE staff_id = ? AND completed_at IS NULL AND revoked_at IS NULL', m.id)).toHaveLength(
      1,
    );
  });

  it('the list shows the reset of a member: pending, then expired once the link ran out of time (and the member stays locked)', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const find = async () =>
      ((await c.get(`${BASE}/staff`)).body.data as Array<{ id: string; signInReset: { status: string } | null }>).find(
        (x) => x.id === m.id,
      )!;
    expect((await find()).signInReset?.status).toBe('pending');
    await t.db.run('UPDATE staff_resets SET expires_at = ? WHERE staff_id = ?', new Date(Date.now() - 1000).toISOString(), m.id);
    expect((await find()).signInReset?.status).toBe('expired');
    expect((await signInAttempt(m.email, m.password)).status).toBe(401);
    expect((await (await c.get(`${BASE}/staff`)).body.data.find((x: { id: string }) => x.id === boss.id)).signInReset).toBeNull();
  });
});

describe('sending the link again, and cancelling', () => {
  it('re-sending needs the step-up window, waits a minute, replaces the link, clears the enrolment and is capped', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const first = await tokenOf(m.email);
    const enrolled = (await startLink(first)).body.enrolment.secret;

    const tooSoon = await c.post(`${BASE}/staff/${m.id}/reset/resend`);
    expect(tooSoon.status).toBe(429);
    expect(Number(tooSoon.headers['retry-after'])).toBeGreaterThan(0);

    await t.db.run('UPDATE staff_resets SET last_sent_at = ? WHERE staff_id = ?', new Date(Date.now() - 120_000).toISOString(), m.id);
    await t.db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 10 * 60_000).toISOString(),
      boss.id,
    );
    const noWindow = await c.post(`${BASE}/staff/${m.id}/reset/resend`);
    expect(noWindow.status).toBe(403);
    expect(noWindow.body.error.code).toBe('recent_auth_required');
    await t.db.run('UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?', new Date().toISOString(), boss.id);

    const ok = await c.post(`${BASE}/staff/${m.id}/reset/resend`);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.emailSent).toBe(true);
    const second = await tokenOf(m.email);
    expect(second).not.toBe(first);
    expect((await startLink(first)).status).toBe(400);
    const fresh = (await startLink(second)).body.enrolment.secret;
    expect(fresh).not.toBe(enrolled); // whoever saw the old link does not hold the new authenticator

    for (let i = 0; i < RESET_MAX_SENDS; i++) {
      await t.db.run('UPDATE staff_resets SET last_sent_at = ? WHERE staff_id = ?', new Date(Date.now() - 120_000).toISOString(), m.id);
      const r = await c.post(`${BASE}/staff/${m.id}/reset/resend`);
      if (r.status === 409) break;
    }
    await t.db.run('UPDATE staff_resets SET last_sent_at = ? WHERE staff_id = ?', new Date(Date.now() - 120_000).toISOString(), m.id);
    expect((await c.post(`${BASE}/staff/${m.id}/reset/resend`)).status).toBe(409);
    expect((await open(m.id))!.send_count).toBe(RESET_MAX_SENDS);
  });

  it('re-sending with no reset open, and for a member the manager may not manage, is refused', async () => {
    const { c } = await manager();
    const m = await member();
    expect((await c.post(`${BASE}/staff/${m.id}/reset/resend`)).status).toBe(409);
    const admin = await makeStaff(t, 'admin');
    expect((await c.post(`${BASE}/staff/${admin.id}/reset/resend`)).status).toBe(403);
  });

  it('cancelling gives the member their own password and authenticator back, kills the link, and is idempotent', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const token = await tokenOf(m.email);
    expect((await signInAttempt(m.email, m.password)).status).toBe(401);

    const gone = await c.del(`${BASE}/staff/${m.id}/reset`);
    expect(gone.status, JSON.stringify(gone.body)).toBe(200);
    expect(gone.body.signInReset).toBeNull();
    expect((await startLink(token)).status).toBe(400);
    expect((await open(m.id))!.revoked_at).not.toBeNull();
    expect((await open(m.id))!.enrolment_secret_enc).toBeNull();
    const back = await staffLogin(t, m); // the old password and authenticator work again
    expect((await back.c.get(`${BASE}/auth/session`)).status).toBe(200);

    expect((await c.del(`${BASE}/staff/${m.id}/reset`)).status).toBe(200); // again: nothing to do
    expect(await rows("SELECT 1 FROM audit_log WHERE type = 'admin.staff.reset_cancelled'")).toHaveLength(1);
  });

  it('cancelling needs the step-up window and the right to manage the member', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    await t.db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 10 * 60_000).toISOString(),
      boss.id,
    );
    expect((await c.del(`${BASE}/staff/${m.id}/reset`)).status).toBe(403);
    expect((await open(m.id))!.revoked_at).toBeNull();
    const admin = await makeStaff(t, 'admin');
    await t.db.run('UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?', new Date().toISOString(), boss.id);
    expect((await c.del(`${BASE}/staff/${admin.id}/reset`)).status).toBe(403);
  });
});

describe('the member opens the link', () => {
  it('shows who is signing in again and a NEW authenticator, the same on every call until the reset ends; the answer says nothing else', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const token = await tokenOf(m.email);
    const a = await startLink(token);
    const b = await startLink(token);
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ email: m.email, enrolment: { otpauthUri: expect.stringContaining('otpauth://totp/') } });
    expect(a.body.enrolment.qr).toMatch(/^data:image\/png;base64,/);
    expect(b.body.enrolment.secret).toBe(a.body.enrolment.secret);
    expect(a.body.enrolment.secret).not.toBe(m.secret); // never the old one
    const stored = await open(m.id);
    expect(stored!.enrolment_secret_enc).not.toContain(a.body.enrolment.secret); // kept encrypted
  });

  it('answers the same for a link that is unknown, replaced, cancelled or expired', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    const same = (r: { status: number; body: { error?: { code: string; message: string } } }) => [
      r.status,
      r.body.error?.code,
      r.body.error?.message,
    ]; // the request id differs on purpose
    const unknown = same(await startLink('A'.repeat(43)));
    expect(unknown[0]).toBe(400);
    expect(same(await startLink('short'))[0]).toBe(400);

    await reset(c, boss, m);
    const replaced = await tokenOf(m.email);
    await reset(c, boss, m);
    expect(same(await startLink(replaced))).toEqual(unknown);

    const live = await tokenOf(m.email);
    await t.db.run(
      'UPDATE staff_resets SET expires_at = ? WHERE staff_id = ? AND revoked_at IS NULL',
      new Date(Date.now() - 1000).toISOString(),
      m.id,
    );
    expect(same(await startLink(live))).toEqual(unknown);

    await c.del(`${BASE}/staff/${m.id}/reset`);
    expect(same(await startLink(live))).toEqual(unknown);
  });

  it('refuses a link whose member was disabled meanwhile', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const token = await tokenOf(m.email);
    await t.db.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), m.id);
    expect((await startLink(token)).status).toBe(400);
  });
});

describe('completing the reset', () => {
  it('replaces the password AND the authenticator: only the new ones sign in, the member must not change the password again, sessions are gone, the old credentials are dead', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const { done, secret } = await complete(await tokenOf(m.email));
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toEqual({ ok: true, email: m.email });

    expect((await signInAttempt(m.email, m.password)).status).toBe(401); // the old password
    const login = await signInAttempt(m.email, NEW_PASSWORD);
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const oldCode = await anon().post(`${BASE}/auth/mfa`, { challengeId: login.body.challengeId, code: codeOf(m.secret) });
    expect(oldCode.status).toBe(401); // the old authenticator
    const row = await t.db.one<{ must_change_password: number; reset_pending_at: string | null }>(
      'SELECT must_change_password, reset_pending_at FROM staff_users WHERE id = ?',
      m.id,
    );
    expect(row).toEqual({ must_change_password: 0, reset_pending_at: null });

    await t.db.run('UPDATE staff_users SET mfa_last_step = NULL WHERE id = ?', m.id);
    const next = await signInAttempt(m.email, NEW_PASSWORD);
    const ok = await anon().post(`${BASE}/auth/mfa`, { challengeId: next.body.challengeId, code: codeOf(secret) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.mustChangePassword).toBe(false);
  });

  it('is single use: the closed reset keeps no secret, and the same link cannot be used again', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const token = await tokenOf(m.email);
    const first = await complete(token);
    expect(first.done.status).toBe(200);
    const after = await open(m.id);
    expect(after!.completed_at).not.toBeNull();
    expect(after!.enrolment_secret_enc).toBeNull();
    expect((await startLink(token)).status).toBe(400);
    const again = await anon().post(`${BASE}/resets/complete`, {
      token,
      password: 'another-horse-battery-staple-4',
      code: codeOf(first.secret),
    });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('token_invalid');
    expect((await signInAttempt(m.email, 'another-horse-battery-staple-4')).status).toBe(401);
  });

  it('the code that proved the new authenticator is spent: it cannot be replayed to sign in right after', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const token = await tokenOf(m.email);
    const s = await startLink(token);
    const code = codeOf(s.body.enrolment.secret);
    expect((await anon().post(`${BASE}/resets/complete`, { token, password: NEW_PASSWORD, code })).status).toBe(200);
    const login = await signInAttempt(m.email, NEW_PASSWORD);
    expect((await anon().post(`${BASE}/auth/mfa`, { challengeId: login.body.challengeId, code })).status).toBe(401);
  });

  it('a weak password is refused first and uses no attempt; a wrong code is refused and counted; the link keeps working until the budget is used up', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const token = await tokenOf(m.email);
    const s = await startLink(token);
    const good = codeOf(s.body.enrolment.secret);

    const weak = await anon().post(`${BASE}/resets/complete`, { token, password: 'password1234', code: good });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('weak_password');
    expect((await open(m.id))!.attempts).toBe(0);

    const bad = await anon().post(`${BASE}/resets/complete`, {
      token,
      password: NEW_PASSWORD,
      code: good === '000000' ? '111111' : '000000',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('mfa_invalid');
    expect((await open(m.id))!.attempts).toBe(1);
    expect((await signInAttempt(m.email, NEW_PASSWORD)).status).toBe(401); // nothing changed

    const ok = await anon().post(`${BASE}/resets/complete`, { token, password: NEW_PASSWORD, code: good });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });

  it('a link whose code budget is used up stays dead while the member stays locked, until a manager sends a new one', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const token = await tokenOf(m.email);
    const s = await startLink(token);
    const good = codeOf(s.body.enrolment.secret);
    const wrong = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < RESET_MAX_CODE_ATTEMPTS; i++)
      expect((await anon().post(`${BASE}/resets/complete`, { token, password: NEW_PASSWORD, code: wrong })).status).toBe(400);
    const dead = await anon().post(`${BASE}/resets/complete`, { token, password: NEW_PASSWORD, code: good });
    expect(dead.status).toBe(400);
    expect(dead.body.error.code).toBe('token_invalid');
    expect((await startLink(token)).status).toBe(400);
    expect((await signInAttempt(m.email, m.password)).status).toBe(401); // still locked: the old credentials are not handed back by guessing

    await t.db.run('UPDATE staff_resets SET last_sent_at = ? WHERE staff_id = ?', new Date(Date.now() - 120_000).toISOString(), m.id);
    expect((await c.post(`${BASE}/staff/${m.id}/reset/resend`)).status).toBe(200);
    const fresh = await complete(await tokenOf(m.email));
    expect(fresh.done.status, JSON.stringify(fresh.done.body)).toBe(200);
    expect((await open(m.id))!.attempts).toBeLessThanOrEqual(1);
  });

  it('refuses an expired link, a cancelled one, and one of a member who was disabled meanwhile', async () => {
    const { s: boss, c } = await manager();
    const expired = await member();
    await reset(c, boss, expired);
    const tokExpired = await tokenOf(expired.email);
    const sExp = await startLink(tokExpired);
    await t.db.run('UPDATE staff_resets SET expires_at = ? WHERE staff_id = ?', new Date(Date.now() - 1000).toISOString(), expired.id);
    const late = await anon().post(`${BASE}/resets/complete`, {
      token: tokExpired,
      password: NEW_PASSWORD,
      code: codeOf(sExp.body.enrolment.secret),
    });
    expect(late.status).toBe(400);
    expect(late.body.error.code).toBe('token_invalid');

    const cancelled = await member();
    await reset(c, boss, cancelled);
    const tokCancelled = await tokenOf(cancelled.email);
    const sCan = await startLink(tokCancelled);
    await c.del(`${BASE}/staff/${cancelled.id}/reset`);
    const afterCancel = await anon().post(`${BASE}/resets/complete`, {
      token: tokCancelled,
      password: NEW_PASSWORD,
      code: codeOf(sCan.body.enrolment.secret),
    });
    expect(afterCancel.status).toBe(400);

    const off = await member();
    await reset(c, boss, off);
    const tokOff = await tokenOf(off.email);
    const sOff = await startLink(tokOff);
    await t.db.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), off.id);
    expect(
      (await anon().post(`${BASE}/resets/complete`, { token: tokOff, password: NEW_PASSWORD, code: codeOf(sOff.body.enrolment.secret) }))
        .status,
    ).toBe(400);
  });

  it('of parallel completions exactly one wins (and a completion racing a cancellation ends in one outcome)', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    await reset(c, boss, m);
    const token = await tokenOf(m.email);
    const s = await startLink(token);
    const code = codeOf(s.body.enrolment.secret);
    const runs = await Promise.all(
      ['one', 'two', 'three'].map((x) => anon().post(`${BASE}/resets/complete`, { token, password: `${x}-horse-battery-staple-8`, code })),
    );
    expect(runs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(runs.filter((r) => r.status !== 200).every((r) => r.status === 400)).toBe(true);
    expect(await rows('SELECT 1 FROM staff_resets WHERE staff_id = ? AND completed_at IS NOT NULL', m.id)).toHaveLength(1);

    const n = await member();
    await reset(c, boss, n);
    const tok = await tokenOf(n.email);
    const ns = await startLink(tok);
    const [done, cancel] = await Promise.all([
      anon().post(`${BASE}/resets/complete`, { token: tok, password: NEW_PASSWORD, code: codeOf(ns.body.enrolment.secret) }),
      c.del(`${BASE}/staff/${n.id}/reset`),
    ]);
    expect(cancel.status).toBe(200);
    const final = await t.db.one<{ completed_at: string | null; revoked_at: string | null }>(
      'SELECT completed_at, revoked_at FROM staff_resets WHERE staff_id = ?',
      n.id,
    );
    expect(Boolean(final!.completed_at) !== Boolean(final!.revoked_at)).toBe(true); // one outcome, never both
    expect(done.status === 200).toBe(Boolean(final!.completed_at));
    const pending = await t.db.one<{ reset_pending_at: string | null }>('SELECT reset_pending_at FROM staff_users WHERE id = ?', n.id);
    expect(pending!.reset_pending_at).toBeNull();
  });

  it('lifts the sign-in lockout of the old credentials, ends every session and notifies the member and the manager (no link, nothing secret in the notices)', async () => {
    const { s: boss, c } = await manager();
    const m = await member();
    for (let i = 0; i < 6; i++) await signInAttempt(m.email, 'wrong-password-wrong'); // locks the network
    await reset(c, boss, m);
    const token = await tokenOf(m.email);
    expect((await complete(token)).done.status).toBe(200);
    expect((await signInAttempt(m.email, NEW_PASSWORD)).status).toBe(200); // not locked out

    const toMember = await waitFor(async () => (await mailsTo(t, m.email)).find((x) => /sign-in was changed/i.test(x.subject)));
    const toBoss = await waitFor(async () => (await mailsTo(t, boss.email)).find((x) => /set up their staff sign-in/i.test(x.subject)));
    for (const mail of [toMember, toBoss]) {
      expect(mail.body).not.toContain(token);
      expect(mail.body).not.toMatch(/https?:\/\//);
    }
    const audit = await rows<{ meta: string }>("SELECT meta FROM audit_log WHERE type = 'admin.staff.reset_completed'");
    expect(audit.some((a) => a.meta.includes(m.id))).toBe(true);
    for (const a of await rows<{ meta: string | null }>('SELECT meta FROM audit_log')) expect(a.meta ?? '').not.toContain(token);
  });
});

describe('around it', () => {
  it("a member whose sign-in is being reset cannot act as a manager (their access is read live), and the operator's own reset (npm run admin:reset) replaces the link", async () => {
    const { s: boss, c } = await manager();
    const other = await manager(['staff:manage', 'payments:read']);
    expect((await other.c.get(`${BASE}/staff`)).status).toBe(200);
    expect((await reset(c, boss, other.s)).status).toBe(201);
    expect((await other.c.get(`${BASE}/staff`)).status).toBe(401); // session ended
    const blocked = await staffLogin(t, other.s).catch(() => 'locked');
    expect(blocked).toBe('locked');

    const token = await tokenOf(other.s.email);
    const creds = await resetStaff(t.app.ctx, other.s.email, 'cli');
    expect((await startLink(token)).status).toBe(400); // the console's link no longer works
    const row = await t.db.one<{ reset_pending_at: string | null }>('SELECT reset_pending_at FROM staff_users WHERE id = ?', other.s.id);
    expect(row!.reset_pending_at).toBeNull();
    expect(creds.temporaryPassword.length).toBeGreaterThan(20);
    expect(await open(other.s.id)).toMatchObject({ revoked_at: expect.any(String), enrolment_secret_enc: null });
  });

  it('a manager who is being reset themselves cannot finish a reset they had in flight', async () => {
    const { s: boss, c } = await manager();
    const peer = await manager(['staff:manage', 'payments:read']);
    const victim = await member();
    const code = await staffCode(t, peer.s);
    await reset(c, boss, peer.s); // peer is locked out now
    const r = await peer.c.post(`${BASE}/staff/${victim.id}/reset`, { totpCode: code });
    expect(r.status).toBe(401);
    expect(await open(victim.id)).toBeUndefined();
  });

  it('the staff table still works as before for a member with no reset: sign-in, list and a password nobody changed', async () => {
    const m = await member();
    const { c } = await staffLogin(t, m);
    expect((await c.get(`${BASE}/auth/session`)).status).toBe(200);
    expect(m.password).toBe(STAFF_PASSWORD);
  });

  it('the database keeps one open reset per member and rejects a reset that is both completed and cancelled', async () => {
    const m = await member();
    const { s: boss } = await manager();
    const now = new Date().toISOString();
    const ins = (id: string, token: string, extra = '') =>
      t.admin.run(
        `INSERT INTO staff_resets (id, staff_id, token_hash, expires_at, created_by, created_at, last_sent_at${extra ? ', ' + extra.split('=')[0] : ''}) VALUES (?,?,?,?,?,?,?${extra ? ',?' : ''})`,
        id,
        m.id,
        token,
        now,
        boss.id,
        now,
        now,
        ...(extra ? [extra.split('=')[1]!] : []),
      );
    await ins('rst_1', 'h1');
    await expect(ins('rst_2', 'h2')).rejects.toThrow(/uq_staff_reset_open/);
    await t.admin.run('UPDATE staff_resets SET completed_at = ? WHERE id = ?', now, 'rst_1');
    await expect(t.admin.run('UPDATE staff_resets SET revoked_at = ? WHERE id = ?', now, 'rst_1')).rejects.toThrow(/check/i);
    await expect(t.admin.run("UPDATE staff_users SET reset_pending_at = 'yesterday' WHERE id = ?", m.id)).rejects.toThrow(/reset_pending/);
  });
});
