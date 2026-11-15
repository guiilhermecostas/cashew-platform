import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authenticator } from 'otplib';
import { FULL_ACCESS_CONFIRMATION, INVITE_MAX_CODE_ATTEMPTS, INVITE_MAX_SENDS, STAFF_PERMISSIONS, closePermissions } from '@cashew/shared';
import { sha256 } from '../src/lib/crypto.js';
import { createStaff } from '../src/modules/admin/provision.js';
import { Client, lastMailLink, makeApp, tokenFrom, uniqueEmail, type TestCtx } from './helpers.js';
import { makeStaff, staffClient, staffCode, staffLogin, type TestStaff } from './admin-helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const BASE = '/api/admin';
const PASSWORD = 'invitee-horse-battery-staple-9';

/** An administrator, signed in. */
const admin = () => staffClient(t, 'admin');
/** A manager: may manage the team and see payments, nothing else. */
async function manager(perms = ['staff:manage', 'payments:read']) {
  const s = await makeStaff(t, 'admin', { permissions: perms });
  const { c } = await staffLogin(t, s);
  return { s, c };
}
const invite = async (c: Client, s: TestStaff, permissions: string[], over: Record<string, unknown> = {}) =>
  c.post(`${BASE}/staff/invites`, { email: uniqueEmail(), permissions, totpCode: await staffCode(t, s), ...over });
const tokenOf = async (email: string) => tokenFrom(await lastMailLink(t, email));
const anon = () => new Client(t.app);
const start = (token: string) => anon().post(`${BASE}/invites/start`, { token });
const codeOf = (secret: string) => authenticator.generate(secret);
const rows = <T>(sql: string, ...p: (string | number)[]) => t.db.all<T>(sql, ...p);

/** Opens the link, enrols, accepts: the whole invitee side. */
async function accept(token: string, over: { name?: string; password?: string; code?: string } = {}) {
  const s = await start(token);
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const r = await anon().post(`${BASE}/invites/accept`, {
    token,
    name: over.name ?? 'Rita Almeida',
    password: over.password ?? PASSWORD,
    code: over.code ?? codeOf(s.body.enrolment.secret),
  });
  return { start: s, accept: r, secret: s.body.enrolment.secret as string };
}

describe('creating an invitation', () => {
  it('an administrator invites an address with a chosen access: the invitation is pending, the access is closed under what it needs, and the mail carries the link', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail().toUpperCase();
    const r = await invite(c, staff, ['kyc:review'], { email });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      email: email.toLowerCase(),
      status: 'pending',
      role: 'custom',
      emailSent: true,
      sendCount: 1,
      acceptedAt: null,
      invitedBy: staff.email ? expect.any(String) : '',
    });
    expect(r.body.permissions).toEqual(expect.arrayContaining(['kyc:review', 'merchants:read'])); // a reviewer needs to see merchants
    expect(Date.parse(r.body.expiresAt) - Date.now()).toBeGreaterThan(71 * 3_600_000);
    expect(Date.parse(r.body.expiresAt) - Date.now()).toBeLessThanOrEqual(72 * 3_600_000);
    const link = await lastMailLink(t, email.toLowerCase());
    expect(link).toMatch(/\/admin\/invite#token=[A-Za-z0-9_-]{43}$/); // the secret is in the fragment, never in a query string
    expect(new URL(link).search).toBe('');
    const mail = await t.db.one<{ subject: string; body: string }>(
      'SELECT subject, body FROM dev_outbox WHERE to_addr = ? ORDER BY seq DESC LIMIT 1',
      email.toLowerCase(),
    );
    expect(mail!.subject).toMatch(/invited to the Cash\.ew staff console/);
    expect(mail!.body).toContain('Review verifications');
  });

  it('never returns the link or the token: not on create, not in the list, not anywhere in the audit trail, and only the invitee ever gets the mail', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    const r = await invite(c, staff, ['payments:read'], { email });
    const token = await tokenOf(email);
    const list = await c.get(`${BASE}/staff/invites`);
    for (const body of [JSON.stringify(r.body), JSON.stringify(list.body)]) {
      expect(body).not.toContain(token);
      expect(body).not.toMatch(/token|enrolment|secret|hash/i);
    }
    const inv = await t.db.one<{ token_hash: string }>('SELECT token_hash FROM staff_invites WHERE lower(email) = ?', email);
    expect(inv!.token_hash).toBe(sha256(token)); // only the hash is stored
    expect(inv!.token_hash).not.toContain(token);
    for (const a of await rows<{ meta: string | null }>('SELECT meta FROM audit_log')) expect(a.meta ?? '').not.toContain(token);
    const carriers = await rows<{ to_addr: string }>(
      'SELECT to_addr FROM dev_outbox WHERE body LIKE ? OR links LIKE ?',
      `%${token}%`,
      `%${token}%`,
    );
    expect(carriers.map((m) => m.to_addr)).toEqual([email]);
  });

  it('needs an authenticator code that is valid, fresh and single use: a wrong or replayed code creates nothing and counts against the lockout', async () => {
    const { c, staff } = await admin();
    const before = (await rows('SELECT id FROM staff_invites')).length;
    const wrong = await invite(c, staff, ['payments:read'], { totpCode: '000000' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('mfa_invalid');
    const missing = await c.post(`${BASE}/staff/invites`, { email: uniqueEmail(), permissions: ['payments:read'] });
    expect(missing.status).toBe(400);
    const code = await staffCode(t, staff);
    const ok = await c.post(`${BASE}/staff/invites`, { email: uniqueEmail(), permissions: ['payments:read'], totpCode: code });
    expect(ok.status).toBe(201);
    const replay = await c.post(`${BASE}/staff/invites`, { email: uniqueEmail(), permissions: ['payments:read'], totpCode: code });
    expect(replay.status).toBe(401); // spent
    expect((await rows('SELECT id FROM staff_invites')).length).toBe(before + 1);
    const failed = await rows("SELECT type FROM audit_log WHERE type = 'admin.staff.code_failed'");
    expect(failed.length).toBeGreaterThanOrEqual(1);
  });

  it('the fresh code in the request IS the confirmation: it works with the step-up window closed (no second code to type), while re-sending and revoking need the window', async () => {
    const { c, staff } = await admin();
    await t.db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 10 * 60_000).toISOString(),
      staff.id,
    );
    const made = await invite(c, staff, ['payments:read']);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const resend = await c.post(`${BASE}/staff/invites/${made.body.id}/resend`);
    expect(resend.status).toBe(403);
    expect(resend.body.error.code).toBe('recent_auth_required');
    const revoke = await c.del(`${BASE}/staff/invites/${made.body.id}`);
    expect(revoke.status).toBe(403);
    expect(revoke.body.error.code).toBe('recent_auth_required');
  });

  it('every permission is FULL ACCESS: it needs the typed word, and then the invitation is for an administrator', async () => {
    const { c, staff } = await admin();
    const refused = await invite(c, staff, [...STAFF_PERMISSIONS]);
    expect(refused.status).toBe(400);
    expect(refused.body.error.fields.confirmFullAccess).toBeTruthy();
    const wrongWord = await invite(c, staff, [...STAFF_PERMISSIONS], { confirmFullAccess: 'full access please' });
    expect(wrongWord.status).toBe(400);
    const ok = await invite(c, staff, [...STAFF_PERMISSIONS], { confirmFullAccess: FULL_ACCESS_CONFIRMATION });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.role).toBe('admin');
    expect(ok.body.permissions).toEqual([...STAFF_PERMISSIONS]);
    // all but one is NOT full access and needs no word
    const almost = await invite(
      c,
      staff,
      STAFF_PERMISSIONS.filter((p) => p !== 'acquirer:manage'),
    );
    expect(almost.status).toBe(201);
    expect(almost.body.role).toBe('custom');
  });

  it('refuses nonsense: unknown or repeated permissions, none at all, extra fields, a bad address', async () => {
    const { c, staff } = await admin();
    for (const over of [
      { permissions: ['root'] },
      { permissions: [] },
      { permissions: ['payments:read', 'payments:read'] },
      { permissions: 'payments:read' },
      { email: 'not-an-address' },
      { role: 'admin' },
      { permissions: [...STAFF_PERMISSIONS, 'payments:read'] },
    ]) {
      const r = await invite(c, staff, ['payments:read'], over);
      expect(r.status, JSON.stringify(over)).toBe(400);
    }
  });

  it('only a member with staff:manage may: support and reviewer are refused, and no code is spent', async () => {
    for (const role of ['support', 'reviewer'] as const) {
      const { c, staff } = await staffClient(t, role);
      const r = await invite(c, staff, ['payments:read']);
      expect(r.status, role).toBe(403);
      expect(r.body.error.code).toBe('forbidden');
    }
    const c = anon();
    expect(
      (await c.post(`${BASE}/staff/invites`, { email: uniqueEmail(), permissions: ['payments:read'], totpCode: '123456' })).status,
    ).toBe(401);
  });

  it('one open invitation per address, no invitation for an existing member, and an expired one does not block a new one', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    expect((await invite(c, staff, ['payments:read'], { email })).status).toBe(201);
    const dup = await invite(c, staff, ['audit:read'], { email });
    expect(dup.status).toBe(409);
    const member = await makeStaff(t, 'support');
    const existing = await invite(c, staff, ['payments:read'], { email: member.email.toUpperCase() });
    expect(existing.status).toBe(409);
    await t.admin.run('UPDATE staff_invites SET expires_at = ? WHERE lower(email) = ?', new Date(Date.now() - 1000).toISOString(), email);
    const fresh = await invite(c, staff, ['audit:read'], { email });
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(201);
    const all = await rows<{ revoked_at: string | null }>('SELECT revoked_at FROM staff_invites WHERE lower(email) = ?', email);
    expect(all.length).toBe(2);
    expect(all.filter((x) => x.revoked_at === null).length).toBe(1); // the old one was closed, the new one is the only open one
  });

  it('caps the pending invitations', async () => {
    const { c, staff } = await admin();
    await t.admin.run('DELETE FROM staff_invites');
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    for (let i = 0; i < 50; i++)
      await t.admin.run(
        `INSERT INTO staff_invites (id, email, permissions, role, token_hash, expires_at, created_by, created_at, last_sent_at) VALUES (?,?,?,?,?,?,?,?,?)`,
        `inv_cap${String(i).padStart(18, '0')}`,
        `cap${i}@example.com`,
        '["payments:read"]',
        'custom',
        `hash${i}`,
        later,
        staff.id,
        now,
        now,
      );
    const r = await invite(c, staff, ['payments:read']);
    expect(r.status).toBe(409);
    await t.admin.run('DELETE FROM staff_invites');
  });

  it('is audited with the staff id and the permission names, never the address or the token', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    const r = await invite(c, staff, ['fees:manage'], { email });
    const a = await t.db.one<{ meta: string }>("SELECT meta FROM audit_log WHERE type = 'admin.staff.invited' ORDER BY id DESC LIMIT 1");
    const meta = JSON.parse(a!.meta);
    expect(meta).toMatchObject({ staffId: staff.id, inviteId: r.body.id });
    expect(meta.permissions).toEqual(expect.arrayContaining(['fees:manage', 'fees:read']));
    expect(JSON.stringify(meta)).not.toContain(email);
  });
});

describe('what a manager may give', () => {
  it('only access they hold themselves: a manager with payments:read cannot invite someone to review verifications, or to everything', async () => {
    const { s, c } = await manager();
    const ok = await invite(c, s, ['payments:read']);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const over = await invite(c, s, ['payments:read', 'kyc:review']);
    expect(over.status).toBe(403);
    expect(over.body.error.code).toBe('forbidden');
    const all = await invite(c, s, [...STAFF_PERMISSIONS], { confirmFullAccess: FULL_ACCESS_CONFIRMATION });
    expect(all.status).toBe(403);
    // what each permission needs counts too: asking for kyc:review gives merchants:read, which this manager does not hold
    const implied = await invite(c, s, ['kyc:review']);
    expect(implied.status).toBe(403);
  });

  it('cannot re-send or revoke an invitation that gives more than their own access', async () => {
    const { c: ac, staff } = await admin();
    const big = await invite(ac, staff, ['payments:read', 'audit:read']);
    const { c } = await manager();
    const resend = await c.post(`${BASE}/staff/invites/${big.body.id}/resend`);
    expect(resend.status).toBe(403);
    const revoke = await c.del(`${BASE}/staff/invites/${big.body.id}`);
    expect(revoke.status).toBe(403);
    expect((await ac.get(`${BASE}/staff/invites`)).body.data.find((i: { id: string }) => i.id === big.body.id).status).toBe('pending');
  });

  it('loses the ability the moment access is removed, even with an open session', async () => {
    const { c: ac, staff } = await admin();
    const { s, c } = await manager();
    expect((await invite(c, s, ['payments:read'])).status).toBe(201);
    const change = await ac.patch(`${BASE}/staff/${s.id}/permissions`, {
      permissions: ['payments:read'],
      totpCode: await staffCode(t, staff),
    });
    expect(change.status, JSON.stringify(change.body)).toBe(200);
    const r = await invite(c, s, ['payments:read']);
    expect(r.status).toBe(403);
    expect((await c.get(`${BASE}/staff/invites`)).status).toBe(403);
  });
});

describe('listing, re-sending and revoking', () => {
  it('lists every invitation with its computed status, newest first, and shows who invited', async () => {
    const { c, staff } = await admin();
    const a = await invite(c, staff, ['payments:read']);
    const b = await invite(c, staff, ['audit:read']);
    await t.admin.run('UPDATE staff_invites SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), a.body.id);
    const rv = await c.del(`${BASE}/staff/invites/${b.body.id}`);
    expect(rv.status).toBe(200);
    const list = (await c.get(`${BASE}/staff/invites`)).body.data as Array<{ id: string; status: string; invitedBy: string }>;
    expect(list.find((i) => i.id === a.body.id)!.status).toBe('expired');
    expect(list.find((i) => i.id === b.body.id)!.status).toBe('revoked');
    expect(list.find((i) => i.id === a.body.id)!.invitedBy).toBe(`Test admin`);
    const first = list.findIndex((i) => i.id === b.body.id);
    expect(first).toBeLessThan(list.findIndex((i) => i.id === a.body.id)); // newest first
  });

  it('re-sending kills the old link, issues a new one, restarts the authenticator enrolment and is throttled and capped', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    const made = await invite(c, staff, ['payments:read'], { email });
    const oldToken = await tokenOf(email);
    const oldSecret = (await start(oldToken)).body.enrolment.secret;
    const tooSoon = await c.post(`${BASE}/staff/invites/${made.body.id}/resend`);
    expect(tooSoon.status).toBe(429);
    expect(Number(tooSoon.headers['retry-after'])).toBeGreaterThan(0);
    await t.admin.run('UPDATE staff_invites SET last_sent_at = ? WHERE id = ?', new Date(Date.now() - 120_000).toISOString(), made.body.id);
    const again = await c.post(`${BASE}/staff/invites/${made.body.id}/resend`);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body).toMatchObject({ status: 'pending', sendCount: 2, emailSent: true });
    const newToken = await tokenOf(email);
    expect(newToken).not.toBe(oldToken);
    expect((await start(oldToken)).status).toBe(400); // the old link is dead at once
    const s2 = await start(newToken);
    expect(s2.status).toBe(200);
    expect(s2.body.enrolment.secret).not.toBe(oldSecret); // whoever saw the old link does not hold the new secret
    for (let i = 2; i < INVITE_MAX_SENDS; i++) {
      await t.admin.run(
        'UPDATE staff_invites SET last_sent_at = ? WHERE id = ?',
        new Date(Date.now() - 120_000).toISOString(),
        made.body.id,
      );
      expect((await c.post(`${BASE}/staff/invites/${made.body.id}/resend`)).status).toBe(200);
    }
    await t.admin.run('UPDATE staff_invites SET last_sent_at = ? WHERE id = ?', new Date(Date.now() - 120_000).toISOString(), made.body.id);
    const capped = await c.post(`${BASE}/staff/invites/${made.body.id}/resend`);
    expect(capped.status).toBe(409);
  });

  it('re-sending an expired invitation renews it; an accepted or revoked one cannot be re-sent', async () => {
    const { c, staff } = await admin();
    const e1 = uniqueEmail();
    const exp = await invite(c, staff, ['payments:read'], { email: e1 });
    await t.admin.run(
      'UPDATE staff_invites SET expires_at = ?, last_sent_at = ? WHERE id = ?',
      new Date(Date.now() - 1000).toISOString(),
      new Date(Date.now() - 120_000).toISOString(),
      exp.body.id,
    );
    const renewed = await c.post(`${BASE}/staff/invites/${exp.body.id}/resend`);
    expect(renewed.status).toBe(200);
    expect(renewed.body.status).toBe('pending');
    const e2 = uniqueEmail();
    const done = await invite(c, staff, ['payments:read'], { email: e2 });
    expect((await accept(await tokenOf(e2))).accept.status).toBe(201);
    expect((await c.post(`${BASE}/staff/invites/${done.body.id}/resend`)).status).toBe(409);
    const e3 = uniqueEmail();
    const rev = await invite(c, staff, ['payments:read'], { email: e3 });
    await c.del(`${BASE}/staff/invites/${rev.body.id}`);
    expect((await c.post(`${BASE}/staff/invites/${rev.body.id}/resend`)).status).toBe(409);
  });

  it('revoking is immediate and idempotent, audited once, and an accepted invitation cannot be revoked (disable the member instead)', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    const made = await invite(c, staff, ['payments:read'], { email });
    const token = await tokenOf(email);
    const r1 = await c.del(`${BASE}/staff/invites/${made.body.id}`);
    expect(r1.status).toBe(200);
    expect(r1.body.status).toBe('revoked');
    expect((await c.del(`${BASE}/staff/invites/${made.body.id}`)).status).toBe(200);
    expect((await start(token)).status).toBe(400);
    const audits = await rows("SELECT id FROM audit_log WHERE type = 'admin.staff.invite_revoked' AND meta LIKE ?", `%${made.body.id}%`);
    expect(audits.length).toBe(1);
    const e2 = uniqueEmail();
    const acc = await invite(c, staff, ['payments:read'], { email: e2 });
    await accept(await tokenOf(e2));
    const r2 = await c.del(`${BASE}/staff/invites/${acc.body.id}`);
    expect(r2.status).toBe(409);
    expect((await c.del(`${BASE}/staff/invites/inv_doesnotexist0000000000`)).status).toBe(404);
    expect((await c.del(`${BASE}/staff/invites/not-an-id`)).status).toBe(404);
  });
});

describe('the invitee: opening the link', () => {
  it('shows who invited you, what you will be able to do and an authenticator enrolment that stays the same until you accept', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    await invite(c, staff, ['merchants:block'], { email });
    const token = await tokenOf(email);
    const a = await start(token);
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ email, invitedBy: 'Test admin', role: 'custom' });
    expect(a.body.permissions).toEqual(closePermissions(['merchants:block']));
    expect(a.body.enrolment.secret).toMatch(/^[A-Z2-7]{16,}$/);
    expect(a.body.enrolment.otpauthUri).toMatch(/^otpauth:\/\/totp\/.*Cash\.ew%20Staff/);
    expect(a.body.enrolment.qr).toMatch(/^data:image\/png;base64,/);
    const b = await start(token);
    expect(b.body.enrolment.secret).toBe(a.body.enrolment.secret);
    const stored = await t.db.one<{ enrolment_secret_enc: string }>(
      'SELECT enrolment_secret_enc FROM staff_invites WHERE lower(email) = ?',
      email,
    );
    expect(stored!.enrolment_secret_enc).toMatch(/^v2\./);
    expect(stored!.enrolment_secret_enc).not.toContain(a.body.enrolment.secret); // encrypted at rest
  });

  it('answers exactly the same for an unknown, a revoked, an expired and a used link: nobody learns which', async () => {
    const { c, staff } = await admin();
    const mk = async () => {
      const email = uniqueEmail();
      const r = await invite(c, staff, ['payments:read'], { email });
      return { id: r.body.id as string, email, token: await tokenOf(email) };
    };
    const revoked = await mk();
    await c.del(`${BASE}/staff/invites/${revoked.id}`);
    const expired = await mk();
    await t.admin.run('UPDATE staff_invites SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), expired.id);
    const used = await mk();
    await accept(used.token);
    const answers = await Promise.all(
      [revoked.token, expired.token, used.token, 'A'.repeat(43)].map(async (token) => {
        const r = await start(token);
        const x = await anon().post(`${BASE}/invites/accept`, { token, name: 'Rita', password: PASSWORD, code: '123456' });
        return { start: [r.status, r.body.error.code, r.body.error.message], accept: [x.status, x.body.error.code, x.body.error.message] };
      }),
    );
    for (const a of answers) expect(a).toEqual(answers[0]);
    expect(answers[0]!.start[1]).toBe('token_invalid');
  });

  it('a link of the wrong shape is a plain validation error (never a 500), and nothing about the body leaks', async () => {
    for (const token of ['', 'short', 'A'.repeat(44), '../../etc/passwd', "' OR 1=1 --", 'A'.repeat(42) + '\u0000']) {
      const r = await start(token);
      expect(r.status, JSON.stringify(token)).toBe(400);
    }
    expect((await anon().post(`${BASE}/invites/start`, {})).status).toBe(400);
    expect((await anon().post(`${BASE}/invites/start`, { token: 'A'.repeat(43), extra: 1 })).status).toBe(400);
  });

  it('is Origin-checked like sign-in, and the network allow-list applies to it', async () => {
    const noOrigin = new Client(t.app, { origin: null });
    expect((await noOrigin.post(`${BASE}/invites/start`, { token: 'A'.repeat(43) })).status).toBe(403);
    const other = new Client(t.app, { origin: 'https://evil.example' });
    expect(
      (await other.post(`${BASE}/invites/accept`, { token: 'A'.repeat(43), name: 'x y', password: PASSWORD, code: '123456' })).status,
    ).toBe(403);
    const locked = await makeApp({ ADMIN_ALLOWED_IPS: '10.0.0.0/8' });
    try {
      const stranger = new Client(locked.app, { ip: '203.0.113.9' });
      expect((await stranger.post(`${BASE}/invites/start`, { token: 'A'.repeat(43) })).status).toBe(404); // the same 404 as for a route that does not exist
      expect(
        (await stranger.post(`${BASE}/invites/accept`, { token: 'A'.repeat(43), name: 'x y', password: PASSWORD, code: '123456' })).status,
      ).toBe(404);
      const insider = new Client(locked.app, { ip: '10.1.2.3' });
      expect((await insider.post(`${BASE}/invites/start`, { token: 'A'.repeat(43) })).status).toBe(400); // reaches the route; the link is simply unknown
    } finally {
      await locked.app.close();
    }
  });
});

describe('the invitee: accepting', () => {
  it('creates the member with exactly the invited access, who then signs in with the password and the authenticator they set up (and is NOT signed in by accepting)', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    await invite(c, staff, ['payments:read', 'audit:read'], { email });
    const { accept: r, secret } = await accept(await tokenOf(email), { name: 'Rita Almeida' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toEqual({ ok: true, email });
    expect(r.setCookie).toEqual([]); // no session: they sign in next
    const m = await t.db.one<{
      id: string;
      role: string;
      permissions: string;
      must_change_password: number;
      name: string;
      created_by: string;
    }>('SELECT id, role, permissions, must_change_password, name, created_by FROM staff_users WHERE lower(email) = ?', email);
    expect(m).toMatchObject({ role: 'custom', must_change_password: 0, name: 'Rita Almeida', created_by: staff.id });
    expect(JSON.parse(m!.permissions)).toEqual(closePermissions(['payments:read', 'audit:read']));
    const inv = await t.db.one<{ accepted_at: string; accepted_staff_id: string; enrolment_secret_enc: string | null }>(
      'SELECT accepted_at, accepted_staff_id, enrolment_secret_enc FROM staff_invites WHERE lower(email) = ?',
      email,
    );
    expect(inv!.accepted_staff_id).toBe(m!.id);
    expect(inv!.enrolment_secret_enc).toBeNull(); // the enrolment secret is gone from the invitation
    // the authenticator the invitee enrolled is the member's authenticator, and the code just used cannot be replayed
    const member: TestStaff = { id: m!.id, email, role: 'custom', password: PASSWORD, secret };
    const { c: mc, session } = await staffLogin(t, member);
    expect(session.permissions).toEqual(closePermissions(['payments:read', 'audit:read']));
    expect(session.mustChangePassword).toBe(false);
    expect((await mc.get(`${BASE}/payments`)).status).toBe(200);
    expect((await mc.get(`${BASE}/audit`)).status).toBe(200);
    expect((await mc.get(`${BASE}/merchants`)).status).toBe(403); // nothing beyond what was given
    expect((await mc.get(`${BASE}/staff`)).status).toBe(403);
  });

  it('the code of the enrolment is spent by accepting: signing in with the very same code is refused', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    await invite(c, staff, ['payments:read'], { email });
    const { secret, accept: r } = await accept(await tokenOf(email));
    expect(r.status).toBe(201);
    const login = await anon().post(`${BASE}/auth/login`, { email, password: PASSWORD });
    expect(login.status).toBe(200);
    const same = await anon().post(`${BASE}/auth/mfa`, { challengeId: login.body.challengeId, code: codeOf(secret) });
    expect(same.status).toBe(401); // the step used while accepting is already spent
  });

  it('a wrong code is refused and counted; at the limit the invitation is cancelled for good (even with the right code afterwards)', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    const made = await invite(c, staff, ['payments:read'], { email });
    const token = await tokenOf(email);
    const s = await start(token);
    const body = { token, name: 'Rita Almeida', password: PASSWORD };
    for (let i = 0; i < INVITE_MAX_CODE_ATTEMPTS; i++) {
      const r = await anon().post(`${BASE}/invites/accept`, { ...body, code: '000000' });
      expect([400], `attempt ${i + 1}`).toContain(r.status);
    }
    const good = await anon().post(`${BASE}/invites/accept`, { ...body, code: codeOf(s.body.enrolment.secret) });
    expect(good.status).toBe(400);
    expect(good.body.error.code).toBe('token_invalid');
    const row = await t.db.one<{ revoked_at: string | null; enrolment_secret_enc: string | null }>(
      'SELECT revoked_at, enrolment_secret_enc FROM staff_invites WHERE id = ?',
      made.body.id,
    );
    expect(row!.revoked_at).not.toBeNull();
    expect(row!.enrolment_secret_enc).toBeNull();
    expect(await rows('SELECT id FROM staff_users WHERE lower(email) = ?', email)).toEqual([]);
  });

  it('parallel guesses together never exceed the attempt budget', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    const made = await invite(c, staff, ['payments:read'], { email });
    const token = await tokenOf(email);
    await start(token);
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        anon().post(`${BASE}/invites/accept`, { token, name: 'Rita Almeida', password: PASSWORD, code: String(100000 + i) }),
      ),
    );
    expect(results.every((r) => r.status === 400)).toBe(true);
    const row = await t.db.one<{ attempts: number }>('SELECT attempts FROM staff_invites WHERE id = ?', made.body.id);
    expect(Number(row!.attempts)).toBeLessThanOrEqual(INVITE_MAX_CODE_ATTEMPTS);
  });

  it('refuses a weak password without using up an attempt, and one that contains the address', async () => {
    const { c, staff } = await admin();
    const email = `rita.almeida${Math.floor(Math.random() * 1e6)}@example.com`;
    const made = await invite(c, staff, ['payments:read'], { email });
    const token = await tokenOf(email);
    const s = await start(token);
    const code = codeOf(s.body.enrolment.secret);
    for (const password of ['aaaaaaaaaaaaaaaa', 'password1234', 'qwertyuiopasdf', `${email.split('@')[0]}-2026!`]) {
      const r = await anon().post(`${BASE}/invites/accept`, { token, name: 'Rita Almeida', password, code });
      expect(r.status, password).toBe(400);
      expect(['weak_password', 'validation_error']).toContain(r.body.error.code);
    }
    const tooShort = await anon().post(`${BASE}/invites/accept`, { token, name: 'Rita', password: 'short', code });
    expect(tooShort.status).toBe(400);
    const row = await t.db.one<{ attempts: number }>('SELECT attempts FROM staff_invites WHERE id = ?', made.body.id);
    expect(Number(row!.attempts)).toBe(0);
    const ok = await anon().post(`${BASE}/invites/accept`, { token, name: 'Rita Almeida', password: PASSWORD, code });
    expect(ok.status).toBe(201);
  });

  it('cannot be accepted without opening the link first (no enrolment yet), and not twice', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    await invite(c, staff, ['payments:read'], { email });
    const token = await tokenOf(email);
    const early = await anon().post(`${BASE}/invites/accept`, { token, name: 'Rita Almeida', password: PASSWORD, code: '123456' });
    expect(early.status).toBe(400);
    expect(early.body.error.code).toBe('token_invalid');
    const first = await accept(token);
    expect(first.accept.status).toBe(201);
    const second = await anon().post(`${BASE}/invites/accept`, {
      token,
      name: 'Other Person',
      password: PASSWORD,
      code: codeOf(first.secret),
    });
    expect(second.status).toBe(400);
    expect(await rows('SELECT id FROM staff_users WHERE lower(email) = ?', email)).toHaveLength(1);
  });

  it('an expired invitation can no longer be opened or accepted', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    const made = await invite(c, staff, ['payments:read'], { email });
    const token = await tokenOf(email);
    const s = await start(token);
    await t.admin.run('UPDATE staff_invites SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), made.body.id);
    const r = await anon().post(`${BASE}/invites/accept`, {
      token,
      name: 'Rita Almeida',
      password: PASSWORD,
      code: codeOf(s.body.enrolment.secret),
    });
    expect(r.status).toBe(400);
    expect((await start(token)).status).toBe(400);
    expect(await rows('SELECT id FROM staff_users WHERE lower(email) = ?', email)).toEqual([]);
  });

  it('parallel accepts of one link create exactly one member', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    await invite(c, staff, ['payments:read'], { email });
    const token = await tokenOf(email);
    const s = await start(token);
    const code = codeOf(s.body.enrolment.secret);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => anon().post(`${BASE}/invites/accept`, { token, name: `Rita ${i}`, password: PASSWORD, code })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status !== 201).every((r) => [400, 409].includes(r.status))).toBe(true);
    expect(await rows('SELECT id FROM staff_users WHERE lower(email) = ?', email)).toHaveLength(1);
  });

  it('an accept racing a revoke ends one way or the other, never both: a revoked invitation never creates a member', async () => {
    for (let round = 0; round < 4; round++) {
      const { c, staff } = await admin();
      const email = uniqueEmail();
      const made = await invite(c, staff, ['payments:read'], { email });
      const token = await tokenOf(email);
      const s = await start(token);
      const code = codeOf(s.body.enrolment.secret);
      const [a, rv] = await Promise.all([
        anon().post(`${BASE}/invites/accept`, { token, name: 'Rita Almeida', password: PASSWORD, code }),
        c.del(`${BASE}/staff/invites/${made.body.id}`),
      ]);
      const members = await rows('SELECT id FROM staff_users WHERE lower(email) = ?', email);
      const inv = await t.db.one<{ accepted_at: string | null; revoked_at: string | null }>(
        'SELECT accepted_at, revoked_at FROM staff_invites WHERE id = ?',
        made.body.id,
      );
      if (a.status === 201) {
        expect(members).toHaveLength(1);
        expect(inv!.accepted_at).not.toBeNull();
        expect(rv.status).toBe(409); // too late to revoke
      } else {
        expect(a.status).toBe(400);
        expect(members).toHaveLength(0);
        expect(inv!.revoked_at).not.toBeNull();
        expect(inv!.accepted_at).toBeNull();
      }
    }
  });

  it('an address that became a staff member after the invitation was sent cannot be duplicated', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    await invite(c, staff, ['payments:read'], { email });
    const token = await tokenOf(email);
    const s = await start(token);
    await createStaff(t.app.ctx, { email, name: 'Created by the CLI', role: 'support' });
    const r = await anon().post(`${BASE}/invites/accept`, {
      token,
      name: 'Rita Almeida',
      password: PASSWORD,
      code: codeOf(s.body.enrolment.secret),
    });
    expect(r.status).toBe(409);
    expect(await rows('SELECT id FROM staff_users WHERE lower(email) = ?', email)).toHaveLength(1);
  });

  it('a full-access invitation makes an administrator who holds every permission', async () => {
    const { c, staff } = await admin();
    const email = uniqueEmail();
    await invite(c, staff, [...STAFF_PERMISSIONS], { email, confirmFullAccess: FULL_ACCESS_CONFIRMATION });
    const { accept: r, secret } = await accept(await tokenOf(email));
    expect(r.status).toBe(201);
    const id = (await t.db.one<{ id: string }>('SELECT id FROM staff_users WHERE lower(email) = ?', email))!.id;
    const { session } = await staffLogin(t, { id, email, role: 'admin', password: PASSWORD, secret });
    expect(session.staff.role).toBe('admin');
    expect(session.permissions).toEqual([...STAFF_PERMISSIONS]);
  });

  it('tells the inviter and the administrators who joined (no link, no secret), and records it in the audit trail', async () => {
    const { c, s: staff } = await manager(['staff:manage', 'payments:read']);
    const email = uniqueEmail();
    await invite(c, staff, ['payments:read'], { email });
    await accept(await tokenOf(email), { name: 'Rita Almeida' });
    await new Promise((r) => setTimeout(r, 150)); // the notices go out in the background
    const notices = await rows<{ to_addr: string; subject: string; body: string; links: string }>(
      "SELECT to_addr, subject, body, links FROM dev_outbox WHERE subject LIKE '%joined the Cash.ew staff console' ORDER BY seq DESC LIMIT 20",
    );
    const mine = notices.filter((n) => n.body.includes(email));
    expect(mine.some((n) => n.to_addr === staff.email)).toBe(true); // the inviter
    for (const n of mine) {
      expect(n.body).toContain('Rita Almeida');
      expect(n.body).not.toMatch(/#token=|otpauth|secret/i);
      expect(JSON.parse(n.links)).toEqual([]);
    }
    const a = await t.db.one<{ meta: string }>(
      "SELECT meta FROM audit_log WHERE type = 'admin.staff.invite_accepted' ORDER BY id DESC LIMIT 1",
    );
    expect(JSON.parse(a!.meta)).toMatchObject({ role: 'custom' });
    expect(a!.meta).not.toContain(email);
  });
});
