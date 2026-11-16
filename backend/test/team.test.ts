import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authenticator } from 'otplib';
import {
  INVITE_MAX_CODE_ATTEMPTS,
  INVITE_MAX_SENDS,
  MAX_PENDING_TEAM_INVITES,
  TEAM_PERMISSIONS,
  type TeamPermission,
} from '@cashew/shared';
import { sha256 } from '../src/lib/crypto.js';
import { lastMailLink, makeApp, mailsTo, signedUp, tokenFrom, uniqueEmail, verifyEmail, type TestCtx } from './helpers.js';
import { PASSWORD, acceptInvite, anon, codeOf, invite, joinTeam, signIn, teamOwner, tokenOfInvite } from './team-helpers.js';

/** The team of a merchant account (ADR-0026): invitations, acceptance, changing access, removing people, and what the database refuses. */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});
const rows = <T>(sql: string, ...p: (string | number)[]) => t.db.all<T>(sql, ...p);
const auditOf = (type: string, accountId: string) =>
  rows<{ meta: string | null; user_id: string | null }>(
    'SELECT meta, user_id FROM audit_log WHERE type = ? AND account_id = ? ORDER BY id',
    type,
    accountId,
  );

describe('creating an invitation', () => {
  it('the owner invites an address with a chosen access: pending, closed under what it needs, one mail with the link, an audit entry without the token', async () => {
    const o = await teamOwner(t);
    const email = uniqueEmail().toUpperCase();
    const { r } = await invite(t, o, ['payouts:request'], { email });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      email: email.toLowerCase(),
      status: 'pending',
      role: 'member',
      label: 'Custom',
      emailSent: true,
      sendCount: 1,
      permissions: ['balances:read', 'payouts:request', 'wallets:read'], // what a withdrawal needs comes with it
    });
    expect(JSON.stringify(r.body)).not.toMatch(/token|hash/i);
    const mails = await mailsTo(t, email.toLowerCase());
    expect(mails).toHaveLength(1);
    const link = await lastMailLink(t, email.toLowerCase());
    expect(link).toMatch(/\/invite#token=[A-Za-z0-9_-]{43}$/); // the secret lives in the fragment, never in a query string
    const token = tokenFrom(link);
    const row = (await rows<{ token_hash: string }>('SELECT token_hash FROM team_invites WHERE account_id = ?', o.accountId))[0]!;
    expect(row.token_hash).toBe(sha256(token)); // only the hash is stored
    const audit = await auditOf('team.invited', o.accountId);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.meta).not.toContain(token);
  });

  it('needs two-step verification on the owner, and a fresh code: a wrong one is refused and nothing is created; a spent one cannot be used twice', async () => {
    const plain = await signedUp(t);
    await verifyEmail(t, plain.email);
    const noMfa = await plain.c.post('/api/team/invites', { email: uniqueEmail(), permissions: ['payments:read'], totpCode: '123456' });
    expect(noMfa.status).toBe(403);
    expect(noMfa.body.error.code).toBe('mfa_required');

    const o = await teamOwner(t);
    const wrong = await o.c.post('/api/team/invites', { email: uniqueEmail(), permissions: ['payments:read'], totpCode: '000000' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('code_invalid');
    expect(await rows('SELECT 1 FROM team_invites WHERE account_id = ?', o.accountId)).toHaveLength(0);

    const code = await codeOf(t, o);
    const first = await o.c.post('/api/team/invites', { email: uniqueEmail(), permissions: ['payments:read'], totpCode: code });
    expect(first.status).toBe(201);
    const replay = await o.c.post('/api/team/invites', { email: uniqueEmail(), permissions: ['payments:read'], totpCode: code });
    expect(replay.status).toBe(400);
    expect(replay.body.error.code).toBe('code_invalid');
  });

  it('of two parallel requests with the same code only one wins', async () => {
    const o = await teamOwner(t);
    const totpCode = await codeOf(t, o);
    const go = () => o.c.post('/api/team/invites', { email: uniqueEmail(), permissions: ['reports:read'], totpCode });
    const results = await Promise.all([go(), go(), go()]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await rows('SELECT 1 FROM team_invites WHERE account_id = ?', o.accountId)).toHaveLength(1);
  });

  it('full access needs the typed word; nothing less than a permission is accepted; unknown permissions and an empty list are refused', async () => {
    const o = await teamOwner(t);
    const all = [...TEAM_PERMISSIONS];
    const noWord = await invite(t, o, all);
    expect(noWord.r.status).toBe(400);
    expect(noWord.r.body.error.fields.confirmFullAccess).toBeTruthy();
    const wrongWord = await invite(t, o, all, { confirmFullAccess: 'full access please' });
    expect(wrongWord.r.status).toBe(400);
    const ok = await invite(t, o, all, { confirmFullAccess: 'FULL ACCESS' });
    expect(ok.r.status, JSON.stringify(ok.r.body)).toBe(201);
    expect(ok.r.body).toMatchObject({ role: 'admin', label: 'Full access' });
    expect((await invite(t, o, [])).r.status).toBe(400);
    expect((await invite(t, o, ['payments:read', 'superuser:all'])).r.status).toBe(400);
  });

  it('refuses your own address, an address already on the team, and a second open invitation for the same address', async () => {
    const o = await teamOwner(t);
    expect((await invite(t, o, ['payments:read'], { email: o.email })).r.status).toBe(409);
    const m = await joinTeam(t, o, ['payments:read']);
    const again = await invite(t, o, ['reports:read'], { email: m.email });
    expect(again.r.status).toBe(409);
    expect(again.r.body.error.message).toMatch(/already on your team/i);
    const first = await invite(t, o, ['payments:read']);
    expect(first.r.status).toBe(201);
    const dup = await invite(t, o, ['reports:read'], { email: first.email });
    expect(dup.r.status).toBe(409);
  });

  it('caps the pending invitations of an account', async () => {
    const o = await teamOwner(t);
    for (let i = 0; i < MAX_PENDING_TEAM_INVITES; i++)
      await t.admin.run(
        `INSERT INTO team_invites (id, account_id, email, permissions, role, token_hash, expires_at, created_by, created_at, last_sent_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        `inv_cap${i}-${'x'.repeat(16)}`,
        o.accountId,
        uniqueEmail(),
        '["payments:read"]',
        'member',
        sha256(`cap${i}${o.accountId}`),
        new Date(Date.now() + 3_600_000).toISOString(),
        o.userId,
        new Date().toISOString(),
        new Date().toISOString(),
      );
    const r = await invite(t, o, ['payments:read']);
    expect(r.r.status).toBe(409);
  });

  it('does not tell whether the address already has an account elsewhere: same response, and the address gets a notice instead of a link', async () => {
    const o = await teamOwner(t);
    const stranger = await signedUp(t); // an unrelated customer of the platform
    const { r } = await invite(t, o, ['payments:read'], { email: stranger.email });
    expect(r.status).toBe(201);
    expect(r.body.emailSent).toBe(true);
    const fresh = await invite(t, o, ['payments:read']);
    expect(Object.keys(r.body).sort()).toEqual(Object.keys(fresh.r.body).sort());
    const mails = (await mailsTo(t, stranger.email)).filter((m) => /invitation/i.test(m.subject));
    expect(mails).toHaveLength(1);
    expect(mails[0]!.body).not.toMatch(/#token=/);
    expect(mails[0]!.body).toMatch(/already has its own/i);
    // …and nothing can be accepted for it: the token was never sent
    expect(await rows('SELECT 1 FROM users WHERE account_id = ? AND lower(email) = lower(?)', o.accountId, stranger.email)).toHaveLength(0);
  });
});

describe('accepting an invitation', () => {
  it('start shows who invited you, the access and ONE authenticator enrolment that stays the same; accept creates a verified member with two-step verification on', async () => {
    const o = await teamOwner(t);
    const { email } = await invite(t, o, ['payments:read', 'payments:refund', 'chargebacks:read']); // exactly the Support preset
    const token = await tokenOfInvite(t, email);
    const a = await anon(t).post('/api/auth/team-invite/start', { token });
    const b = await anon(t).post('/api/auth/team-invite/start', { token });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({
      email: email.toLowerCase(),
      label: 'Support',
      permissions: ['payments:read', 'payments:refund', 'chargebacks:read'],
    });
    expect(a.body.invitedBy.length).toBeGreaterThan(1);
    expect(b.body.enrolment.secret).toBe(a.body.enrolment.secret);
    expect(a.body.enrolment.otpauthUri).toContain('otpauth://totp/');
    // the secret is encrypted at rest
    const stored = (
      await rows<{ enrolment_secret_enc: string }>('SELECT enrolment_secret_enc FROM team_invites WHERE account_id = ?', o.accountId)
    )[0]!;
    expect(stored.enrolment_secret_enc).not.toContain(a.body.enrolment.secret);

    const { accept } = await acceptInvite(t, token);
    expect(accept.status, JSON.stringify(accept.body)).toBe(201);
    expect(accept.body).toEqual({ ok: true, email: email.toLowerCase() });
    const u = (
      await rows<Record<string, unknown> & { team_permissions: string; mfa_secret_enc: string }>(
        'SELECT * FROM users WHERE lower(email) = lower(?)',
        email,
      )
    )[0]!;
    expect(u).toMatchObject({ account_id: o.accountId, team_role: 'member', disabled_at: null, invited_by: o.userId });
    expect(JSON.parse(u.team_permissions)).toEqual(['payments:read', 'payments:refund', 'chargebacks:read']);
    expect(u.email_verified_at).toBeTruthy();
    expect(u.mfa_enabled_at).toBeTruthy();
    expect(u.terms_version).toBeTruthy();
    expect(u.marketing_opt_in_at).toBeNull(); // nobody is signed up to marketing by being invited
    expect(u.mfa_secret_enc).not.toContain(a.body.enrolment.secret);
    expect((await rows('SELECT enrolment_secret_enc FROM team_invites WHERE account_id = ?', o.accountId))[0]).toEqual({
      enrolment_secret_enc: null,
    });
    // the owner is told
    expect((await mailsTo(t, o.email)).some((m) => /joined your Cash\.ew account/.test(m.subject))).toBe(true);
    expect(await auditOf('team.invite_accepted', o.accountId)).toHaveLength(1);
  });

  it('does not sign the invitee in; signing in needs the password and the authenticator, and the session says exactly what the member may do', async () => {
    const o = await teamOwner(t);
    const m = await joinTeam(t, o, ['balances:read']);
    const me = await m.c.get('/api/auth/session');
    expect(me.status).toBe(200);
    expect(me.body.access).toEqual({ role: 'member', label: 'Custom', permissions: ['balances:read'] });
    expect(me.body.user.mfaEnabled).toBe(true);
    const ownerSession = await o.c.get('/api/auth/session');
    expect(ownerSession.body.access).toMatchObject({ role: 'owner', label: 'Owner' });
    expect(ownerSession.body.access.permissions).toEqual([...TEAM_PERMISSIONS]);
  });

  it('a link works once, and says the same for every link that is not usable', async () => {
    const o = await teamOwner(t);
    const { email } = await invite(t, o, ['payments:read']);
    const token = await tokenOfInvite(t, email);
    expect((await acceptInvite(t, token)).accept.status).toBe(201);
    const second = await anon(t).post('/api/auth/team-invite/start', { token });
    const unknown = await anon(t).post('/api/auth/team-invite/start', { token: 'A'.repeat(43) });
    expect(second.status).toBe(400);
    expect(unknown.status).toBe(400);
    expect(second.body.error).toMatchObject({ code: 'token_invalid', message: unknown.body.error.message });
    const again = await anon(t).post('/api/auth/team-invite/accept', {
      token,
      firstName: 'X',
      lastName: 'Y',
      phone: '+5511987654321',
      password: PASSWORD,
      code: '123456',
      acceptTerms: true,
    });
    expect(again.status).toBe(400);
  });

  it('refuses a weak password and a missing terms acceptance without using up the code budget', async () => {
    const o = await teamOwner(t);
    const { email } = await invite(t, o, ['payments:read']);
    const token = await tokenOfInvite(t, email);
    const weak = await acceptInvite(t, token, { password: 'short' });
    expect(weak.accept.status).toBe(400);
    const noTerms = await anon(t).post('/api/auth/team-invite/accept', {
      token,
      firstName: 'A',
      lastName: 'B',
      phone: '+5511987654321',
      password: PASSWORD,
      code: authenticator.generate(weak.secret),
      acceptTerms: false,
    });
    expect(noTerms.status).toBe(400);
    const own = await acceptInvite(t, token, { password: email.split('@')[0]! + '-12345678' });
    expect(own.accept.status).toBe(400); // a password built from the address is refused too
    expect((await rows<{ attempts: number }>('SELECT attempts FROM team_invites WHERE account_id = ?', o.accountId))[0]!.attempts).toBe(0);
    expect((await acceptInvite(t, token)).accept.status).toBe(201);
  });

  it('cancels the invitation after too many wrong codes', async () => {
    const o = await teamOwner(t);
    const { email } = await invite(t, o, ['payments:read']);
    const token = await tokenOfInvite(t, email);
    for (let i = 0; i < INVITE_MAX_CODE_ATTEMPTS; i++) {
      const r = await acceptInvite(t, token, { code: '000000' });
      expect(r.accept.status).toBe(400);
    }
    const dead = await acceptInvite(t, token).catch(() => null);
    expect(dead).toBeNull(); // the start call itself now fails (the helper asserts 200)
    const row = (await rows<{ revoked_at: string | null }>('SELECT revoked_at FROM team_invites WHERE account_id = ?', o.accountId))[0]!;
    expect(row.revoked_at).toBeTruthy();
  });

  it('an expired invitation cannot be started or accepted', async () => {
    const o = await teamOwner(t);
    const { email } = await invite(t, o, ['payments:read']);
    const token = await tokenOfInvite(t, email);
    await t.admin.run(
      'UPDATE team_invites SET expires_at = ? WHERE account_id = ?',
      new Date(Date.now() - 1000).toISOString(),
      o.accountId,
    );
    expect((await anon(t).post('/api/auth/team-invite/start', { token })).status).toBe(400);
    // and it no longer blocks a new one for the same address
    const fresh = await invite(t, o, ['payments:read'], { email });
    expect(fresh.r.status, JSON.stringify(fresh.r.body)).toBe(201);
  });

  it('parallel accepts of one invitation create exactly one member', async () => {
    const o = await teamOwner(t);
    const { email } = await invite(t, o, ['payments:read']);
    const token = await tokenOfInvite(t, email);
    const s = await anon(t).post('/api/auth/team-invite/start', { token });
    const body = (code: string) => ({
      token,
      firstName: 'Pat',
      lastName: 'Parallel',
      phone: '+5511987654321',
      password: PASSWORD,
      code,
      acceptTerms: true,
    });
    const code = authenticator.generate(s.body.enrolment.secret);
    const results = await Promise.all([1, 2, 3, 4].map(() => anon(t).post('/api/auth/team-invite/accept', body(code))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await rows('SELECT 1 FROM users WHERE lower(email) = lower(?)', email)).toHaveLength(1);
  });
});

describe('re-sending and revoking', () => {
  it('a re-sent invitation gets a new link and a new enrolment; the old link stops working; there is a cooldown and a cap', async () => {
    const o = await teamOwner(t);
    const { email, r } = await invite(t, o, ['payments:read']);
    const oldToken = await tokenOfInvite(t, email);
    const oldSecret = (await anon(t).post('/api/auth/team-invite/start', { token: oldToken })).body.enrolment.secret;
    const tooSoon = await o.c.post(`/api/team/invites/${r.body.id}/resend`);
    expect(tooSoon.status).toBe(429);
    await t.admin.run('UPDATE team_invites SET last_sent_at = ? WHERE id = ?', new Date(Date.now() - 120_000).toISOString(), r.body.id);
    const re = await o.c.post(`/api/team/invites/${r.body.id}/resend`);
    expect(re.status, JSON.stringify(re.body)).toBe(200);
    expect(re.body).toMatchObject({ sendCount: 2, emailSent: true });
    expect((await anon(t).post('/api/auth/team-invite/start', { token: oldToken })).status).toBe(400);
    const newToken = await tokenOfInvite(t, email);
    expect(newToken).not.toBe(oldToken);
    expect((await anon(t).post('/api/auth/team-invite/start', { token: newToken })).body.enrolment.secret).not.toBe(oldSecret);
    for (let i = 0; i < INVITE_MAX_SENDS; i++) {
      await t.admin.run('UPDATE team_invites SET last_sent_at = ? WHERE id = ?', new Date(Date.now() - 120_000).toISOString(), r.body.id);
      const x = await o.c.post(`/api/team/invites/${r.body.id}/resend`);
      if (x.status === 409) {
        expect(x.body.error.message).toMatch(/several times/i);
        return;
      }
    }
    throw new Error('the cap was never reached');
  });

  it('a revoked invitation cannot be accepted, revoking twice is harmless, and an accepted one cannot be revoked', async () => {
    const o = await teamOwner(t);
    const { email, r } = await invite(t, o, ['payments:read']);
    const token = await tokenOfInvite(t, email);
    const rev = await o.c.del(`/api/team/invites/${r.body.id}`);
    expect(rev.status).toBe(200);
    expect(rev.body.status).toBe('revoked');
    expect((await o.c.del(`/api/team/invites/${r.body.id}`)).status).toBe(200);
    expect((await anon(t).post('/api/auth/team-invite/start', { token })).status).toBe(400);
    expect(await auditOf('team.invite_revoked', o.accountId)).toHaveLength(1);

    const m = await invite(t, o, ['payments:read']);
    await acceptInvite(t, await tokenOfInvite(t, m.email));
    const late = await o.c.del(`/api/team/invites/${m.r.body.id}`);
    expect(late.status).toBe(409);
  });
});

describe('seeing and changing the team', () => {
  it('lists the owner first, the members and the invitations that are not accepted; "you" marks the viewer', async () => {
    const o = await teamOwner(t);
    const m = await joinTeam(t, o, ['payments:read']);
    const pending = await invite(t, o, ['reports:read']);
    const list = await o.c.get('/api/team');
    expect(list.status).toBe(200);
    expect(list.body.members.map((x: { role: string; you: boolean }) => [x.role, x.you])).toEqual([
      ['owner', true],
      ['member', false],
    ]);
    expect(list.body.members[1]).toMatchObject({ email: m.email, label: 'Custom', mfaEnabled: true });
    expect(list.body.invites.map((x: { id: string }) => x.id)).toEqual([pending.r.body.id]);
    expect(list.body.limits.maxMembers).toBeGreaterThan(1);
    expect(JSON.stringify(list.body)).not.toMatch(/password|secret|token_hash|mfa_/i);
    // a member without team:manage cannot read it
    expect((await m.c.get('/api/team')).status).toBe(403);
  });

  it('changing access applies at once, is audited with the lists before and after, tells the member, and needs a fresh code', async () => {
    const o = await teamOwner(t);
    const m = await joinTeam(t, o, ['payments:read']);
    expect((await m.c.get('/api/payments')).status).toBe(200);
    expect((await m.c.get('/api/balances')).status).toBe(403);
    const bad = await o.c.patch(`/api/team/members/${m.userId}`, { permissions: ['balances:read'], totpCode: '000000' });
    expect(bad.status).toBe(400);
    const ok = await o.c.patch(`/api/team/members/${m.userId}`, { permissions: ['balances:read'], totpCode: await codeOf(t, o) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.permissions).toEqual(['balances:read']);
    expect((await m.c.get('/api/balances')).status).toBe(200); // the same session, the new access
    expect((await m.c.get('/api/payments')).status).toBe(403);
    const audit = await auditOf('team.permissions_changed', o.accountId);
    expect(JSON.parse(audit[0]!.meta!)).toMatchObject({ before: ['payments:read'], after: ['balances:read'] });
    expect((await mailsTo(t, m.email)).some((x) => /access .* changed/i.test(x.subject))).toBe(true);
  });

  it("nobody changes their own access, the owner's access cannot be changed, and you cannot manage people with more access than you", async () => {
    const o = await teamOwner(t);
    const mgr = await joinTeam(t, o, ['team:manage', 'payments:read']);
    const boss = await joinTeam(t, o, ['team:manage', 'payments:read', 'payments:refund', 'reports:read']);
    const self = await mgr.c.patch(`/api/team/members/${mgr.userId}`, { permissions: ['team:manage'], totpCode: await codeOf(t, mgr) });
    expect(self.status).toBe(409);
    const owner = await mgr.c.patch(`/api/team/members/${o.userId}`, { permissions: ['payments:read'], totpCode: await codeOf(t, mgr) });
    expect(owner.status).toBe(403);
    const up = await mgr.c.patch(`/api/team/members/${boss.userId}`, { permissions: ['payments:read'], totpCode: await codeOf(t, mgr) });
    expect(up.status).toBe(403); // boss holds more than the manager
    const more = await mgr.c.post('/api/team/invites', {
      email: uniqueEmail(),
      permissions: ['payments:refund'],
      totpCode: await codeOf(t, mgr),
    });
    expect(more.status).toBe(403); // cannot hand out what the manager does not hold
    const same = await mgr.c.post('/api/team/invites', {
      email: uniqueEmail(),
      permissions: ['payments:read'],
      totpCode: await codeOf(t, mgr),
    });
    expect(same.status).toBe(201);
    // the owner may do all of it
    const ownerCh = await o.c.patch(`/api/team/members/${boss.userId}`, { permissions: ['payments:read'], totpCode: await codeOf(t, o) });
    expect(ownerCh.status).toBe(200);
  });

  it('removing a member ends their sessions at once, they cannot sign in or reset a password, and they are told', async () => {
    const o = await teamOwner(t);
    const m = await joinTeam(t, o, ['payments:read']);
    expect((await m.c.get('/api/payments')).status).toBe(200);
    const rm = await o.c.post(`/api/team/members/${m.userId}/remove`, { totpCode: await codeOf(t, o) });
    expect(rm.status, JSON.stringify(rm.body)).toBe(200);
    expect((await m.c.get('/api/payments')).status).toBe(401); // the very same cookie
    const login = await signIn(t, m.email, m.secret);
    expect(login.status).toBe(401);
    expect(login.body.error.code).toBe('invalid_credentials'); // the answer for any wrong password
    const forgot = await anon(t).post('/api/auth/forgot-password', { email: m.email });
    expect(forgot.status).toBe(200);
    expect((await mailsTo(t, m.email)).some((x) => /reset/i.test(x.subject))).toBe(false);
    expect((await mailsTo(t, m.email)).some((x) => /removed from a Cash\.ew account/i.test(x.subject))).toBe(true);
    const list = await o.c.get('/api/team');
    expect(list.body.members).toHaveLength(1);
    expect(await auditOf('team.member_removed', o.accountId)).toHaveLength(1);
  });

  it('the owner can never be removed; an id from another account is "not found"; removal needs a code', async () => {
    const o = await teamOwner(t);
    const other = await teamOwner(t);
    const stranger = await joinTeam(t, other, ['payments:read']);
    const m = await joinTeam(t, o, ['team:manage']);
    expect((await m.c.post(`/api/team/members/${o.userId}/remove`, { totpCode: await codeOf(t, m) })).status).toBe(403);
    expect((await o.c.post(`/api/team/members/${o.userId}/remove`, { totpCode: await codeOf(t, o) })).status).toBe(409);
    expect((await o.c.post(`/api/team/members/${stranger.userId}/remove`, { totpCode: await codeOf(t, o) })).status).toBe(404);
    expect(
      (await o.c.patch(`/api/team/members/${stranger.userId}`, { permissions: ['reports:read'], totpCode: await codeOf(t, o) })).status,
    ).toBe(404);
    expect((await o.c.post(`/api/team/members/${m.userId}/remove`, { totpCode: '111111' })).status).toBe(400);
    expect((await o.c.post('/api/team/members/not-an-id/remove', { totpCode: await codeOf(t, o) })).status).toBe(404);
  });

  it('a removed person can be invited again to the same account and comes back with the new access, a new password and a new authenticator', async () => {
    const o = await teamOwner(t);
    const m = await joinTeam(t, o, ['payments:read']);
    await o.c.post(`/api/team/members/${m.userId}/remove`, { totpCode: await codeOf(t, o) });
    const again = await invite(t, o, ['reports:read'], { email: m.email });
    expect(again.r.status, JSON.stringify(again.r.body)).toBe(201);
    const { accept, secret } = await acceptInvite(t, await tokenOfInvite(t, m.email), { password: 'another-long-passphrase-77' });
    expect(accept.status, JSON.stringify(accept.body)).toBe(201);
    expect(await rows('SELECT 1 FROM users WHERE lower(email) = lower(?)', m.email)).toHaveLength(1); // the same row, brought back
    expect((await signIn(t, m.email, m.secret, PASSWORD)).status).toBe(401); // the old password is gone
    const back = await signIn(t, m.email, secret, 'another-long-passphrase-77');
    expect(back.status).toBe(200);
    expect(back.body.session.user.id).toBe(m.userId);
    expect(back.body.session.access.permissions).toEqual(['reports:read']);
  });

  it('accounts are isolated: an owner sees and changes only their own team and invitations', async () => {
    const a = await teamOwner(t);
    const b = await teamOwner(t);
    const inv = await invite(t, a, ['payments:read']);
    await joinTeam(t, a, ['reports:read']);
    expect((await b.c.get('/api/team')).body).toMatchObject({ members: [{ id: b.userId }], invites: [] });
    expect((await b.c.del(`/api/team/invites/${inv.r.body.id}`)).status).toBe(404);
    expect((await b.c.post(`/api/team/invites/${inv.r.body.id}/resend`)).status).toBe(404);
  });
});

describe('what the database itself refuses (the application role)', () => {
  it('an owner stays the owner, nobody else becomes one, the owner is never disabled, a person never changes account, and there is one owner per account', async () => {
    const o = await teamOwner(t);
    const m = await joinTeam(t, o, ['payments:read']);
    const other = await teamOwner(t);
    const denied = (sql: string, ...p: (string | number | null)[]) => expect(t.db.run(sql, ...p)).rejects.toMatchObject({ code: '42501' });
    await denied("UPDATE users SET team_role = 'member' WHERE id = ?", o.userId);
    await denied("UPDATE users SET team_role = 'owner' WHERE id = ?", m.userId);
    await denied('UPDATE users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), o.userId);
    await denied('UPDATE users SET account_id = ? WHERE id = ?', other.accountId, m.userId);
    await expect(t.admin.run("UPDATE users SET team_role = 'owner' WHERE id = ?", m.userId)).rejects.toMatchObject({ code: '23505' }); // even the owner role: one per account
    await expect(t.db.run("UPDATE users SET team_role = 'root' WHERE id = ?", m.userId)).rejects.toMatchObject({ code: '23514' });
    await expect(t.db.run("UPDATE users SET team_permissions = 'x' WHERE id = ?", m.userId)).rejects.toMatchObject({ code: '23514' });
    // ordinary changes still work
    await t.db.run("UPDATE users SET team_role = 'admin' WHERE id = ?", m.userId);
  });

  it('team_invites: only the application role, with RLS on, and nothing for the Data API roles', async () => {
    const rls = await t.admin.one<{ relrowsecurity: boolean }>("SELECT relrowsecurity FROM pg_class WHERE relname = 'team_invites'");
    expect(rls!.relrowsecurity).toBe(true);
    const grants = await t.admin.all<{ grantee: string }>(
      "SELECT grantee FROM information_schema.role_table_grants WHERE table_name = 'team_invites' AND grantee IN ('anon','authenticated','service_role','PUBLIC')",
    );
    expect(grants).toEqual([]);
  });
});

describe('who hears about what', () => {
  it('account-wide mail goes to the owner and to the members whose access covers it, never to removed people', async () => {
    const { accountRecipients } = await import('../src/modules/team/access.js');
    const o = await teamOwner(t);
    const finance = await joinTeam(t, o, ['payouts:request']);
    const dev = await joinTeam(t, o, ['api_keys:manage']);
    const gone = await joinTeam(t, o, ['payouts:request']);
    await o.c.post(`/api/team/members/${gone.userId}/remove`, { totpCode: await codeOf(t, o) });
    const emails = async (needs?: TeamPermission) => (await accountRecipients(t.db, o.accountId, needs)).map((u) => u.email).sort();
    expect(await emails('balances:read')).toEqual([o.email, finance.email].sort());
    expect(await emails()).toEqual([o.email, finance.email, dev.email].sort());
    expect(await emails('verification:manage')).toEqual([o.email]);
  });

  it('the security pause after a password or two-step change follows the people who can move money, not the developers', async () => {
    const { withdrawalTermsFor } = await import('../src/modules/payments/payout-settings.js');
    const o = await teamOwner(t);
    const dev = await joinTeam(t, o, ['api_keys:manage']);
    await t.db.run('UPDATE payout_settings SET security_pause_hours = 24 WHERE id = 1');
    try {
      const longAgo = '2020-01-01T00:00:00.000Z';
      await t.admin.run('UPDATE users SET password_changed_at = ?, mfa_enabled_at = ? WHERE account_id = ?', longAgo, longAgo, o.accountId);
      expect((await withdrawalTermsFor(t.db, o.accountId)).pausedUntil).toBeNull();
      await t.admin.run('UPDATE users SET password_changed_at = ? WHERE id = ?', new Date().toISOString(), dev.userId);
      expect((await withdrawalTermsFor(t.db, o.accountId)).pausedUntil).toBeNull(); // a developer's new password stops nobody's withdrawals
      await t.admin.run('UPDATE users SET password_changed_at = ? WHERE id = ?', new Date().toISOString(), o.userId);
      expect((await withdrawalTermsFor(t.db, o.accountId)).pausedUntil).not.toBeNull(); // the owner's does
    } finally {
      await t.db.run('UPDATE payout_settings SET security_pause_hours = 0 WHERE id = 1');
    }
  });
});

describe('housekeeping', () => {
  it('old finished invitations are purged with the expired sessions, open and recent ones stay', async () => {
    const { SessionService } = await import('../src/lib/session.js');
    const o = await teamOwner(t);
    const stale = await invite(t, o, ['payments:read']);
    const fresh = await invite(t, o, ['reports:read']);
    const longAgo = new Date(Date.now() - 100 * 86_400_000).toISOString();
    await t.admin.run('UPDATE team_invites SET revoked_at = ?, created_at = ? WHERE id = ?', longAgo, longAgo, stale.r.body.id);
    await new SessionService(t.db).purgeExpired();
    const left = (await rows<{ id: string }>('SELECT id FROM team_invites WHERE account_id = ?', o.accountId)).map((r) => r.id);
    expect(left).toEqual([fresh.r.body.id]);
  });
});

describe('migration 0015_team', () => {
  it('is idempotent and gives every existing user the owner role; an account that already held several users keeps the first as owner and makes the others full-access admins', async () => {
    const { migrations } = await import('../src/db/migrations/index.js');
    const m = migrations.find((x) => x.id === '0015_team')!;
    await t.admin.script(m.sql);
    await t.admin.script(m.sql);
    const o = await teamOwner(t);
    expect((await rows<{ team_role: string }>('SELECT team_role FROM users WHERE id = ?', o.userId))[0]!.team_role).toBe('owner');
    // simulate the situation before the migration: two users on one account, both "owner" (drop the one-owner index first, as it did not exist)
    await t.admin.run('DROP INDEX uq_users_one_owner');
    try {
      const second = await signedUp(t);
      await t.admin.run("UPDATE users SET account_id = ?, team_role = 'owner' WHERE id = ?", o.accountId, second.session.user.id);
      await t.admin.script(m.sql);
      const roles = await rows<{ id: string; team_role: string }>(
        'SELECT id, team_role FROM users WHERE account_id = ? ORDER BY created_at',
        o.accountId,
      );
      expect(roles.map((r) => r.team_role)).toEqual(['owner', 'admin']);
    } finally {
      await t.admin.run(
        "UPDATE users SET team_role = 'admin' WHERE account_id = ? AND team_role = 'owner' AND id <> ?",
        o.accountId,
        o.userId,
      );
      await t.admin.script(m.sql);
    }
  });
});
