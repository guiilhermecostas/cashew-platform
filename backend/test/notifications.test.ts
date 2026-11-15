import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUPPORT_EMAIL, ROLE_PERMISSIONS } from '@cashew/shared';
import { approveKyc } from '../src/modules/kyc/service.js';
import {
  Client,
  TRON_WALLET,
  addApprovedWallet,
  addLedger,
  makeApp,
  payoutReadyUser,
  signedUp,
  withdraw,
  type TestCtx,
} from './helpers.js';
import { makeStaff, staffClient, staffLogin, stepUp } from './admin-helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const merchant = async () => {
  const u = await signedUp(t);
  return { ...u, accountId: u.session.account.id as string };
};
type Admin = Awaited<ReturnType<typeof staffClient>>;
const compose = (over: Record<string, unknown> = {}) => ({
  title: 'Scheduled maintenance',
  body: 'Withdrawals may be slower on Sunday morning.',
  kind: 'info',
  link: '/balances',
  audience: {},
  ...over,
});
/** Compose and send to exactly these accounts. */
async function sendTo(a: Admin, ids: string[], over: Record<string, unknown> = {}) {
  const made = await a.c.post('/api/admin/notifications', compose({ audience: { accountIds: ids }, ...over }));
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const sent = await a.c.post(`/api/admin/notifications/${made.body.id}/send`, { confirmCount: ids.length });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return sent.body as { id: string; recipients: number };
}

describe('the merchant bell', () => {
  it('needs a session, a CSRF token for writes, and answers only for the session account', async () => {
    const anon = new Client(t.app);
    expect((await anon.get('/api/notifications')).status).toBe(401);
    const u = await merchant();
    expect((await u.c.get('/api/notifications')).body).toEqual({ data: [], nextCursor: null, unread: 0 });
    const noCsrf = new Client(t.app);
    noCsrf.cookie = u.c.cookie;
    expect((await noCsrf.post('/api/notifications/read-all')).status).toBe(403);
    expect((await u.c.get('/api/notifications?accountId=acct_other')).status).toBe(400); // unknown parameters are refused: no way to name another account
  });

  it('delivers to exactly the chosen accounts, newest first, with an unread count, and never shows the author or the audience', async () => {
    const a = await staffClient(t);
    const [m1, m2, m3] = [await merchant(), await merchant(), await merchant()];
    await sendTo(a, [m1.accountId, m2.accountId]);
    await sendTo(a, [m1.accountId], { title: 'Second', body: 'Another one', kind: 'warning', link: null });
    const first = (await m1.c.get('/api/notifications')).body;
    expect(first.unread).toBe(2);
    expect(first.data.map((n: { title: string }) => n.title)).toEqual(['Second', 'Scheduled maintenance']);
    expect(first.data[0]).toEqual({
      id: expect.stringMatching(/^ntf_/),
      title: 'Second',
      body: 'Another one',
      kind: 'warning',
      link: null,
      createdAt: expect.any(String),
      read: false,
    });
    expect(JSON.stringify(first)).not.toMatch(/createdBy|audience|recipients|stf_|acct_/);
    expect((await m2.c.get('/api/notifications')).body.unread).toBe(1);
    expect((await m3.c.get('/api/notifications')).body).toEqual({ data: [], nextCursor: null, unread: 0 });
  });

  it('paginates with a cursor and validates it', async () => {
    const a = await staffClient(t);
    const m = await merchant();
    for (const n of ['One', 'Two', 'Three']) await sendTo(a, [m.accountId], { title: n });
    const p1 = (await m.c.get('/api/notifications?limit=2')).body;
    expect(p1.data).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = (await m.c.get(`/api/notifications?limit=2&cursor=${p1.nextCursor}`)).body;
    expect(p2.data).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.data, ...p2.data].map((n: { id: string }) => n.id)).size).toBe(3);
    expect((await m.c.get('/api/notifications?cursor=garbage')).status).toBe(400);
    expect((await m.c.get('/api/notifications?limit=500')).status).toBe(400);
  });

  it('marks one or all as read, idempotently; another account\'s notification is exactly "not found"', async () => {
    const a = await staffClient(t);
    const [m1, m2] = [await merchant(), await merchant()];
    const sent = await sendTo(a, [m1.accountId]);
    expect((await m2.c.post(`/api/notifications/${sent.id}/read`)).status).toBe(404); // not a recipient
    expect((await m2.c.post('/api/notifications/ntf_doesnotexist0000000000/read')).status).toBe(404);
    expect((await m2.c.post('/api/notifications/not-an-id/read')).status).toBe(404);
    expect((await m1.c.post(`/api/notifications/${sent.id}/read`)).body).toEqual({ ok: true });
    expect((await m1.c.post(`/api/notifications/${sent.id}/read`)).status).toBe(200); // twice is fine
    expect((await m1.c.get('/api/notifications')).body.unread).toBe(0);
    await sendTo(a, [m1.accountId], { title: 'x' });
    await sendTo(a, [m1.accountId], { title: 'y' });
    expect((await m1.c.post('/api/notifications/read-all')).body).toEqual({ updated: 2 });
    expect((await m1.c.post('/api/notifications/read-all')).body).toEqual({ updated: 0 });
    // the other merchant's read state was never touched
    expect((await m2.c.get('/api/notifications')).body.unread).toBe(0);
  });

  it('hides deleted and expired notifications', async () => {
    const a = await staffClient(t);
    const m = await merchant();
    const gone = await sendTo(a, [m.accountId], { title: 'Will be deleted' });
    const old = await sendTo(a, [m.accountId], { title: 'Will expire', expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    await sendTo(a, [m.accountId], { title: 'Stays' });
    expect((await m.c.get('/api/notifications')).body.data).toHaveLength(3);
    expect((await a.c.del(`/api/admin/notifications/${gone.id}`)).status).toBe(204);
    await t.db.run("UPDATE notifications SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", old.id);
    const now = (await m.c.get('/api/notifications')).body;
    expect(now.data.map((n: { title: string }) => n.title)).toEqual(['Stays']);
    expect(now.unread).toBe(1);
  });
});

describe('staff: composing and sending', () => {
  it('validates the content: plain text, in-app links only, bounded', async () => {
    const a = await staffClient(t);
    const bad = async (over: Record<string, unknown>) => (await a.c.post('/api/admin/notifications', compose(over))).status;
    expect(await bad({ link: 'https://evil.example/phish' })).toBe(400);
    expect(await bad({ link: '//evil.example' })).toBe(400);
    expect(await bad({ link: 'javascript:alert(1)' })).toBe(400);
    expect(await bad({ link: '/balances\nHost: x' })).toBe(400);
    expect(await bad({ title: 'two\nlines' })).toBe(400);
    expect(await bad({ title: '' })).toBe(400);
    expect(await bad({ title: 'x'.repeat(81) })).toBe(400);
    expect(await bad({ body: 'x'.repeat(601) })).toBe(400);
    expect(await bad({ body: 'bad\u0000byte' })).toBe(400);
    expect(await bad({ kind: 'critical' })).toBe(400);
    expect(await bad({ unknownField: 1 })).toBe(400);
    expect(await bad({ audience: { accountIds: ['not-an-id'] } })).toBe(400);
    expect(await bad({ audience: { countries: ['Brazil'] } })).toBe(400);
    expect(await bad({ expiresAt: '2020-01-01T00:00:00.000Z' })).toBe(400); // already past
    expect(await bad({ link: '/settings?tab=payouts' })).toBe(201);
    expect(await bad({ link: null })).toBe(201);
  });

  it('keeps markup as plain text: it is stored and returned verbatim (the web app renders text nodes)', async () => {
    const a = await staffClient(t);
    const m = await merchant();
    await sendTo(a, [m.accountId], { title: '<b>Hi</b>', body: '<img src=x onerror=alert(1)> & more' });
    const n = (await m.c.get('/api/notifications')).body.data[0];
    expect(n.title).toBe('<b>Hi</b>');
    expect(n.body).toBe('<img src=x onerror=alert(1)> & more');
  });

  it('counts the audience live and sends only when the confirmed count is still right; a second send is refused', async () => {
    const a = await staffClient(t);
    const m = await merchant();
    const count = async (audience: object) => (await a.c.post('/api/admin/notifications/audience-count', { audience })).body.count;
    expect(await count({ accountIds: [m.accountId] })).toBe(1);
    expect(await count({ accountIds: [m.accountId], kycStatus: ['approved'] })).toBe(0); // AND-ed
    expect(await count({ kycStatus: ['not_started', 'in_progress'], accountIds: [m.accountId] })).toBe(1);
    const made = await a.c.post('/api/admin/notifications', compose({ audience: { accountIds: [m.accountId] } }));
    const id = made.body.id;
    const wrong = await a.c.post(`/api/admin/notifications/${id}/send`, { confirmCount: 7 });
    expect(wrong.status).toBe(409);
    expect(wrong.body.error.message).toMatch(/audience changed: it is 1 account/);
    expect((await m.c.get('/api/notifications')).body.unread).toBe(0); // nothing was sent
    expect((await a.c.post(`/api/admin/notifications/${id}/send`, { confirmCount: 1 })).status).toBe(200);
    expect((await a.c.post(`/api/admin/notifications/${id}/send`, { confirmCount: 1 })).status).toBe(409);
    expect((await a.c.put(`/api/admin/notifications/${id}`, compose())).status).toBe(409); // history is not edited
    const none = await a.c.post('/api/admin/notifications', compose({ audience: { accountIds: ['acct_' + 'x'.repeat(20)] } }));
    const empty = await a.c.post(`/api/admin/notifications/${none.body.id}/send`, { confirmCount: 0 });
    expect(empty.status).toBe(400); // nobody matches
  });

  it('resolves the audience at send time (segment by country and verification status)', async () => {
    const a = await staffClient(t);
    const [m1, m2] = [await merchant(), await merchant()];
    await t.db.run("UPDATE accounts SET kyc_country = 'BR', kyc_status = 'approved' WHERE id = ?", m1.accountId);
    await t.db.run("UPDATE accounts SET kyc_country = 'PT' WHERE id = ?", m2.accountId);
    const br = await a.c.post('/api/admin/notifications/audience-count', { audience: { countries: ['BR'], kycStatus: ['approved'] } });
    expect(br.body.count).toBeGreaterThanOrEqual(1);
    const made = await a.c.post(
      '/api/admin/notifications',
      compose({ audience: { countries: ['PT'], accountIds: [m1.accountId, m2.accountId] } }),
    );
    expect((await a.c.post(`/api/admin/notifications/${made.body.id}/send`, { confirmCount: 1 })).status).toBe(200);
    expect((await m1.c.get('/api/notifications')).body.unread).toBe(0);
    expect((await m2.c.get('/api/notifications')).body.unread).toBe(1);
  });

  it('lists the history with recipients and the read rate, edits drafts only, and audits sends and deletes without content', async () => {
    const a = await staffClient(t);
    const m = await merchant();
    const sent = await sendTo(a, [m.accountId], { title: 'History item' });
    await m.c.post(`/api/notifications/${sent.id}/read`);
    const list = (await a.c.get('/api/admin/notifications?limit=50')).body;
    const row = list.data.find((n: { id: string }) => n.id === sent.id);
    expect(row).toMatchObject({ status: 'sent', recipients: 1, read: 1, createdBy: a.staff.role === 'admin' ? expect.any(String) : null });
    const draft = (await a.c.post('/api/admin/notifications', compose({ title: 'Draft A' }))).body;
    const edited = await a.c.put(`/api/admin/notifications/${draft.id}`, compose({ title: 'Draft B' }));
    expect(edited.body.title).toBe('Draft B');
    expect((await a.c.del(`/api/admin/notifications/${sent.id}`)).status).toBe(204);
    expect((await a.c.del(`/api/admin/notifications/${sent.id}`)).status).toBe(404);
    const events = await t.db.all<{ type: string; meta: string }>(
      "SELECT type, meta FROM audit_log WHERE type LIKE 'admin.notification.%' ORDER BY id",
    );
    expect(events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['admin.notification.created', 'admin.notification.sent', 'admin.notification.deleted']),
    );
    expect(events.map((e) => e.meta).join('|')).not.toMatch(/History item|Withdrawals may be slower/);
  });
});

describe('staff: who may do it', () => {
  it('is admin-only: support and reviewer get 403 on every route, signed-out requests 401, and the permission table says so', async () => {
    expect(ROLE_PERMISSIONS.admin).toContain('notifications:manage');
    expect(ROLE_PERMISSIONS.reviewer).not.toContain('notifications:manage');
    expect(ROLE_PERMISSIONS.support).not.toContain('notifications:manage');
    const draft = (await (await staffClient(t)).c.post('/api/admin/notifications', compose())).body.id;
    const routes: Array<['get' | 'post' | 'put' | 'del', string, unknown?]> = [
      ['get', '/api/admin/notifications'],
      ['post', '/api/admin/notifications', compose()],
      ['post', '/api/admin/notifications/audience-count', { audience: {} }],
      ['put', `/api/admin/notifications/${draft}`, compose()],
      ['post', `/api/admin/notifications/${draft}/send`, { confirmCount: 0 }],
      ['del', `/api/admin/notifications/${draft}`],
    ];
    for (const role of ['support', 'reviewer'] as const) {
      const s = await staffClient(t, role);
      for (const [m, url, body] of routes) {
        const r = m === 'get' || m === 'del' ? await s.c[m](url) : await s.c[m](url, body);
        expect(r.status, `${role} ${m} ${url}`).toBe(403);
      }
    }
    const anon = new Client(t.app);
    for (const [m, url, body] of routes) {
      const r = m === 'get' || m === 'del' ? await anon[m](url) : await anon[m](url, body);
      expect(r.status, `anon ${m} ${url}`).toBe(401);
    }
  });

  it('a merchant session never reaches the staff API, and sending needs the step-up window', async () => {
    const u = await merchant();
    expect((await u.c.get('/api/admin/notifications')).status).toBe(401);
    const staff = await makeStaff(t, 'admin');
    const { c } = await staffLogin(t, staff);
    const made = await c.post('/api/admin/notifications', compose({ audience: { accountIds: [u.accountId] } }));
    await t.db.run('UPDATE staff_sessions SET step_up_at = NULL WHERE staff_id = ?', staff.id);
    const denied = await c.post(`/api/admin/notifications/${made.body.id}/send`, { confirmCount: 1 });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('recent_auth_required');
    await stepUp(t, c, staff);
    expect((await c.post(`/api/admin/notifications/${made.body.id}/send`, { confirmCount: 1 })).status).toBe(200);
  });
});

describe('notices the platform raises itself', () => {
  it('a verification decision and a block each leave one notice in the bell, with no internal detail', async () => {
    const m = await merchant();
    await approveKyc(t.app.ctx, m.accountId);
    await approveKyc(t.app.ctx, m.accountId); // idempotent: nothing more
    const a = await staffClient(t);
    const blocked = await a.c.post(`/api/admin/merchants/${m.accountId}/block`, { reason: 'INTERNAL: suspected fraud ring #42' });
    expect(blocked.status, JSON.stringify(blocked.body)).toBe(200);
    await a.c.post(`/api/admin/merchants/${m.accountId}/block`, { reason: 'again' }); // idempotent
    const list = (await m.c.get('/api/notifications')).body;
    expect(list.data.map((n: { title: string }) => n.title)).toEqual(['Your account is blocked', 'Your account is verified']);
    const text = JSON.stringify(list);
    expect(text).toContain(SUPPORT_EMAIL);
    expect(text).not.toMatch(/fraud|INTERNAL|stf_/);
    await a.c.post(`/api/admin/merchants/${m.accountId}/unblock`);
    expect((await m.c.get('/api/notifications')).body.data[0].title).toBe('Your account is active again');
  });
});

describe('notices for withdrawals and wallets', () => {
  async function liveWithdrawal() {
    const u = await payoutReadyUser(t);
    const wallet = await addApprovedWallet(t, u.accountId, TRON_WALLET);
    await addLedger(t, u.accountId, 'live', 'USD', 5_000_000);
    const r = await withdraw(t, u, { mode: 'live', currency: 'USD', amount: 20_000, payoutAccountId: wallet.id });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { u, id: r.body.id as string };
  }
  const titles = async (u: { c: Client }) => (await u.c.get('/api/notifications')).body.data.map((n: { title: string }) => n.title);

  it('a LIVE withdrawal that staff pay leaves exactly one notice, and one that staff fail leaves exactly one', async () => {
    const a = await staffClient(t);
    const paid = await liveWithdrawal();
    await a.c.post(`/api/admin/withdrawals/${paid.id}/start`);
    const hash = 'ab'.repeat(32);
    expect((await a.c.post(`/api/admin/withdrawals/${paid.id}/paid`, { txHash: hash })).status).toBe(200);
    expect((await a.c.post(`/api/admin/withdrawals/${paid.id}/paid`, { txHash: hash })).status).toBe(200); // repeating changes nothing
    expect((await titles(paid.u)).filter((x: string) => x === 'Withdrawal sent')).toHaveLength(1);
    const failed = await liveWithdrawal();
    expect(
      (await a.c.post(`/api/admin/withdrawals/${failed.id}/failed`, { reason: 'The wallet address is not valid on this network.' })).status,
    ).toBe(200);
    await a.c.post(`/api/admin/withdrawals/${failed.id}/failed`, { reason: 'The wallet address is not valid on this network.' });
    expect((await titles(failed.u)).filter((x: string) => x === 'Withdrawal could not be sent')).toHaveLength(1);
    // the notice names no address, no hash and no internal reason
    const text = JSON.stringify((await failed.u.c.get('/api/notifications')).body);
    expect(text).not.toMatch(/not valid on this network|TR7N|ab{10}/);
  });

  it('deciding a wallet leaves exactly one notice for its owner', async () => {
    const u = await payoutReadyUser(t);
    const a = await staffClient(t);
    const w = await addApprovedWallet(t, u.accountId, TRON_WALLET);
    await t.admin.run("UPDATE bank_accounts SET status = 'in_review', reviewed_at = NULL, reviewed_by = NULL WHERE id = ?", w.id);
    const count = async (title: string) => (await titles(u)).filter((x: string) => x === title).length;
    const before = await count('Withdrawal wallet approved');
    expect((await a.c.post(`/api/admin/payout-accounts/${w.id}/approve`)).status).toBe(200);
    expect((await a.c.post(`/api/admin/payout-accounts/${w.id}/approve`)).status).toBe(200); // idempotent: nothing more
    expect(await count('Withdrawal wallet approved')).toBe(before + 1);
    // and a rejection of another wallet leaves the other notice
    const w2 = await t.db.one<{ id: string }>('SELECT id FROM bank_accounts WHERE id = ?', w.id);
    await t.admin.run("UPDATE bank_accounts SET status = 'in_review', reviewed_at = NULL WHERE id = ?", w2!.id);
    expect((await a.c.post(`/api/admin/payout-accounts/${w.id}/reject`, { reason: 'Not the business wallet.' })).status).toBe(200);
    expect(await count('Withdrawal wallet not approved')).toBe(1);
    expect(JSON.stringify((await u.c.get('/api/notifications')).body)).not.toMatch(/Not the business wallet/);
  });
});
