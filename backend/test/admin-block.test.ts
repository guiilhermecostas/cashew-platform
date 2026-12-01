import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCOUNT_BLOCKED_MESSAGE, SUPPORT_EMAIL } from '@cashew/shared';
import { Client, makeApp, mailsTo, signedUp, type TestCtx } from './helpers.js';
import { makeStaff, staffClient, staffLogin, type TestStaff } from './admin-helpers.js';
import { setAccountBlocked } from '../src/modules/admin/blocking.js';

/** The staff side of blocking a merchant (ADR-0016): who may, the extra authenticator code, what is stored, audited and e-mailed. */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const REASON = 'Chargeback ratio far above the limit, see case 4471.';
const merchant = async () => {
  const u = await signedUp(t);
  return { ...u, accountId: u.session.account.id as string };
};
const row = (accountId: string) =>
  t.db.one<{ blocked_at: string | null; blocked_by: string | null; block_reason: string | null }>(
    'SELECT blocked_at, blocked_by, block_reason FROM accounts WHERE id = ?',
    accountId,
  );
const audits = (type: string, accountId: string) =>
  t.db.all<{ meta: string | null; user_id: string | null }>(
    'SELECT meta, user_id FROM audit_log WHERE type = ? AND account_id = ? ORDER BY id',
    type,
    accountId,
  );
const block = (c: Client, accountId: string, reason: unknown = REASON) => c.post(`/api/admin/merchants/${accountId}/block`, { reason });
const unblock = (c: Client, accountId: string) => c.post(`/api/admin/merchants/${accountId}/unblock`, {});

describe('permissions and the extra authenticator code', () => {
  it('support may look but not block; reviewers and admins may', async () => {
    const m = await merchant();
    const support = await staffClient(t, 'support');
    for (const r of [await block(support.c, m.accountId), await unblock(support.c, m.accountId)]) {
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('forbidden');
    }
    expect((await row(m.accountId))!.blocked_at).toBeNull();
    for (const role of ['reviewer', 'admin'] as const) {
      const s = await staffClient(t, role);
      const other = await merchant();
      expect((await block(s.c, other.accountId)).status, role).toBe(200);
      expect((await unblock(s.c, other.accountId)).status, role).toBe(200);
    }
  });

  it('signed out: 401, and a merchant session is no staff session', async () => {
    const m = await merchant();
    const anon = new Client(t.app);
    expect((await block(anon, m.accountId)).status).toBe(401);
    expect((await block(m.c, m.accountId)).status).toBe(401);
    expect((await row(m.accountId))!.blocked_at).toBeNull();
  });

  it('needs a recent authenticator code: refused after the five minutes, for block and unblock alike', async () => {
    const m = await merchant();
    const staff = await makeStaff(t, 'reviewer');
    const { c } = await staffLogin(t, staff);
    expect((await block(c, m.accountId)).status).toBe(200); // the code entered at sign-in counts
    await t.db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 10 * 60_000).toISOString(),
      staff.id,
    );
    for (const r of [await unblock(c, m.accountId), await block(c, m.accountId)]) {
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('recent_auth_required');
    }
    expect((await row(m.accountId))!.blocked_at).not.toBeNull(); // the refused unblock changed nothing
  });
});

describe('validation: the reason is required and bounded', () => {
  it('refuses a missing, blank, too long or odd reason, and unknown fields; nothing is stored', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    expect((await c.post(`/api/admin/merchants/${m.accountId}/block`, {})).status).toBe(400); // no reason at all
    for (const reason of ['', '   ', 'x'.repeat(301), 'bad\u0000reason', 'tab\there\u0007', 42, null, ['a']]) {
      const r = await block(c, m.accountId, reason);
      expect(r.status, JSON.stringify(reason)).toBe(400);
      expect(r.body.error.code).toBe('validation_error');
    }
    expect((await c.post(`/api/admin/merchants/${m.accountId}/block`, { reason: REASON, extra: 1 })).status).toBe(400);
    expect((await row(m.accountId))!.blocked_at).toBeNull();
    expect((await audits('admin.merchant.blocked', m.accountId)).length).toBe(0);
  });

  it('keeps a 300-character reason, trimmed', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    const reason = 'r'.repeat(300);
    expect((await block(c, m.accountId, `  ${reason}  `)).body.blockReason).toBe(reason);
  });

  it('answers 404 for an unknown merchant and for ids of the wrong shape (nothing reaches the database)', async () => {
    const { c } = await staffClient(t, 'admin');
    for (const id of [
      'acct_AAAAAAAAAAAAAAAAAAAAAA',
      'x',
      "acct_'; DROP TABLE accounts;--",
      'ACCT_AAAAAAAAAAAAAAAAAAAAAA',
      'a'.repeat(90),
    ]) {
      const e = encodeURIComponent(id);
      expect((await block(c, e)).status, id).toBe(404);
      expect((await unblock(c, e)).status, id).toBe(404);
    }
  });
});

describe('blocking and unblocking', () => {
  it('stores who, when and why; audits it with the staff id and the reason; answers with the new state', async () => {
    const m = await merchant();
    const staff = await makeStaff(t, 'reviewer', { name: 'Rita Reviewer' });
    const { c } = await staffLogin(t, staff);
    const r = await block(c, m.accountId);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ accountId: m.accountId, blocked: true, blockedBy: 'Rita Reviewer', blockReason: REASON });
    expect(Date.parse(r.body.blockedAt)).toBeGreaterThan(Date.now() - 60_000);

    expect(await row(m.accountId)).toMatchObject({ blocked_by: staff.id, block_reason: REASON });
    const a = await audits('admin.merchant.blocked', m.accountId);
    expect(a).toHaveLength(1);
    expect(JSON.parse(a[0]!.meta!)).toEqual({ staffId: staff.id, reason: REASON });
    expect(a[0]!.meta).not.toContain('@'); // no e-mail addresses in the trail

    const u = await unblock(c, m.accountId);
    expect(u.body).toEqual({ accountId: m.accountId, blocked: false, blockedAt: null, blockedBy: null, blockReason: null });
    expect(await row(m.accountId)).toEqual({ blocked_at: null, blocked_by: null, block_reason: null });
    const ua = await audits('admin.merchant.unblocked', m.accountId);
    expect(ua).toHaveLength(1);
    expect(JSON.parse(ua[0]!.meta!)).toEqual({ staffId: staff.id });
  });

  it('is idempotent: the same call again answers with the current state and changes, audits and e-mails nothing', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    const first = await block(c, m.accountId);
    const again = await block(c, m.accountId, 'A different reason that must not replace the first one.');
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect((await audits('admin.merchant.blocked', m.accountId)).length).toBe(1);
    expect((await mailsTo(t, m.email)).filter((x) => /blocked/i.test(x.subject)).length).toBe(1);

    const un = await unblock(c, m.accountId);
    expect((await unblock(c, m.accountId)).body).toEqual(un.body);
    expect((await audits('admin.merchant.unblocked', m.accountId)).length).toBe(1);
    // an account that was never blocked: unblocking is a quiet no-op
    const other = await merchant();
    expect((await unblock(c, other.accountId)).body.blocked).toBe(false);
    expect((await audits('admin.merchant.unblocked', other.accountId)).length).toBe(0);
  });

  it('does not sign the merchant out and does not touch anything else of the account', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    await block(c, m.accountId);
    expect((await m.c.get('/api/auth/session')).status).toBe(200);
    expect(
      (await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND revoked_at IS NULL', m.session.user.id))!.n,
    ).toBeGreaterThan(0);
    expect((await t.db.one<{ kyc_status: string }>('SELECT kyc_status FROM accounts WHERE id = ?', m.accountId))!.kyc_status).toBe(
      'not_started',
    );
  });

  it('keeps the audit chain intact', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    await block(c, m.accountId);
    await unblock(c, m.accountId);
    expect(await t.app.ctx.audit.verifyChain()).toEqual({ ok: true });
  });

  it('concurrent block / unblock calls leave one consistent state and exactly one audit entry per real change', async () => {
    const m = await merchant();
    const actor = { id: 'stf_concurrent_test_00000', ip: null, userAgent: null };
    const calls = Array.from({ length: 12 }, (_, i) =>
      setAccountBlocked(t.app.ctx, actor, m.accountId, i % 3 === 2 ? null : { reason: `reason ${i}` }),
    );
    await Promise.all(calls);
    const final = (await row(m.accountId))!;
    // all three columns are set together or cleared together (the database enforces it too)
    expect(!!final.blocked_at).toBe(!!final.blocked_by);
    expect(!!final.blocked_at).toBe(!!final.block_reason);
    const b = (await audits('admin.merchant.blocked', m.accountId)).length;
    const u = (await audits('admin.merchant.unblocked', m.accountId)).length;
    expect(b - u).toBe(final.blocked_at ? 1 : 0);
  });
});

describe('what the merchant is told, and what they are not', () => {
  it('e-mails the owner without the internal reason or the name of the staff member; the support address is the shared one', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    await block(c, m.accountId);
    await unblock(c, m.accountId);
    const mails = await mailsTo(t, m.email);
    const blocked = mails.find((x) => x.subject === 'Your Cash.ew account is blocked');
    const active = mails.find((x) => x.subject === 'Your Cash.ew account is active again');
    expect(blocked).toBeTruthy();
    expect(active).toBeTruthy();
    for (const mail of [blocked!, active!]) {
      expect(mail.body).toContain(SUPPORT_EMAIL);
      expect(mail.html ?? '').toContain(SUPPORT_EMAIL);
      for (const secret of [REASON, 'Chargeback', '4471', 'Test admin']) {
        expect(mail.body).not.toContain(secret);
        expect(mail.html ?? '').not.toContain(secret);
      }
    }
    expect(blocked!.body).toMatch(/cannot request payouts or create payments/i);
    expect(ACCOUNT_BLOCKED_MESSAGE).toBe(`This account is blocked. Contact ${SUPPORT_EMAIL}.`);
  });

  it('shows the merchant only a boolean on the session: never the reason, the time or who did it', async () => {
    const m = await merchant();
    expect((await m.c.get('/api/auth/session')).body.account.blocked).toBe(false);
    const { c } = await staffClient(t, 'admin');
    await block(c, m.accountId);
    const s = await m.c.get('/api/auth/session');
    expect(s.body.account).toEqual({
      id: m.accountId,
      kycStatus: 'not_started',
      liveEnabled: false,
      blocked: true,
      faceCheckPending: false,
    });
    expect(JSON.stringify(s.body)).not.toContain('Chargeback');
  });
});

describe('the console shows it', () => {
  it('lists the flag and filters by it; the detail has the staff-only note; the overview counts blocked accounts', async () => {
    const a = await merchant();
    const b = await merchant();
    const staff: TestStaff = await makeStaff(t, 'admin', { name: 'Ana Admin' });
    const { c } = await staffLogin(t, staff);
    await block(c, a.accountId);

    const list = await c.get('/api/admin/merchants?limit=100');
    const itemA = list.body.data.find((x: { accountId: string }) => x.accountId === a.accountId);
    const itemB = list.body.data.find((x: { accountId: string }) => x.accountId === b.accountId);
    expect(itemA.blockedAt).toBeTruthy();
    expect(itemB.blockedAt).toBeNull();
    expect(JSON.stringify(list.body)).not.toContain('Chargeback'); // the list carries the flag, not the note

    const only = await c.get('/api/admin/merchants?blocked=true&limit=100');
    expect(only.body.data.every((x: { blockedAt: string | null }) => x.blockedAt)).toBe(true);
    expect(only.body.data.map((x: { accountId: string }) => x.accountId)).toContain(a.accountId);
    const active = await c.get('/api/admin/merchants?blocked=false&limit=100');
    expect(active.body.data.map((x: { accountId: string }) => x.accountId)).not.toContain(a.accountId);
    expect(active.body.data.map((x: { accountId: string }) => x.accountId)).toContain(b.accountId);
    for (const bad of ['yes', '1', 'TRUE', '']) expect((await c.get(`/api/admin/merchants?blocked=${bad}`)).status, bad).toBe(400);

    const d = await c.get(`/api/admin/merchants/${a.accountId}`);
    expect(d.body).toMatchObject({ blockedBy: 'Ana Admin', blockReason: REASON });
    expect(d.body.blockedAt).toBeTruthy();
    expect((await c.get(`/api/admin/merchants/${b.accountId}`)).body).toMatchObject({
      blockedAt: null,
      blockedBy: null,
      blockReason: null,
    });

    const ov = await c.get('/api/admin/overview');
    expect(ov.body.merchants.blocked).toBeGreaterThanOrEqual(1);
    const total = (await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM accounts WHERE blocked_at IS NOT NULL'))!.n;
    expect(ov.body.merchants.blocked).toBe(Number(total));
  });

  it("the block shows in the merchant's recent activity (type and time only)", async () => {
    const a = await merchant();
    const { c } = await staffClient(t, 'admin');
    await block(c, a.accountId);
    const d = await c.get(`/api/admin/merchants/${a.accountId}`);
    expect(d.body.recentActivity.map((x: { type: string }) => x.type)).toContain('admin.merchant.blocked');
    expect(JSON.stringify(d.body.recentActivity)).not.toContain('Chargeback');
  });
});
