import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAMPAIGN_CONFIRM_WORD, ROLE_PERMISSIONS } from '@cashew/shared';
import type { MailMessage } from '../src/lib/mailer.js';
import { CampaignWorker } from '../src/modules/campaigns/worker.js';
import { unsubscribeToken } from '../src/modules/campaigns/tokens.js';
import { Client, makeApp, signedUp, type TestCtx } from './helpers.js';
import { staffClient, staffCode } from './admin-helpers.js';

let t: TestCtx;
let admin: Awaited<ReturnType<typeof staffClient>>;
const sent: MailMessage[] = [];
const campaignMails = () => sent.filter((m) => m.kind?.startsWith('campaign_'));
/** The mailer is handed the message in the background (a tick that overlaps another is ignored; the test mail is queued after the answer): wait for it, never read the box at once. */
const mailsArrived = (n: number) => vi.waitFor(() => expect(campaignMails()).toHaveLength(n), { timeout: 5000, interval: 25 });

beforeAll(async () => {
  t = await makeApp();
  const mailer = t.app.ctx.mailer;
  const original = mailer.send.bind(mailer);
  vi.spyOn(mailer, 'send').mockImplementation(async (m) => {
    sent.push(m);
    return original(m);
  });
  admin = await staffClient(t, 'admin');
});
afterAll(async () => {
  await t.app.close();
});
beforeEach(async () => {
  sent.length = 0;
  await t.db.run('DELETE FROM campaigns'); // recipients go with them: every test starts with an empty queue
  await setLimits(100, 5000);
});

const user = async (optIn: boolean) => {
  const u = await signedUp(t, optIn ? { marketingOptIn: true } : {});
  return { ...u, accountId: u.session.account.id as string, userId: u.session.user.id as string };
};
type U = Awaited<ReturnType<typeof user>>;
const draft = (over: Record<string, unknown> = {}) => ({
  name: 'Spring update',
  subject: 'What is new in Cash.ew',
  preheader: 'Three small things',
  body: 'Hi {{first_name}},\n\nWe shipped **new reports**.\n\n[[button: See what changed | https://cash.ew/home]]',
  type: 'marketing',
  audience: {},
  ...over,
});
async function setLimits(perSecond: number, perDay: number, footerAddress = '') {
  const r = await admin.c.put('/api/admin/marketing/settings', { perSecond: Math.min(perSecond, 10), perDay, footerAddress });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  // the API caps per-second at 10: tests that need more write the row directly
  if (perSecond > 10) await t.db.run("UPDATE marketing_settings SET per_second = 10 WHERE id = 'default'");
}
async function create(users: U[], over: Record<string, unknown> = {}) {
  const r = await admin.c.post(
    '/api/admin/marketing/campaigns',
    draft({ audience: { accountIds: users.map((u) => u.accountId) }, ...over }),
  );
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { id: string };
}
const send = async (id: string, over: Record<string, unknown> = {}) =>
  admin.c.post(`/api/admin/marketing/campaigns/${id}/send`, {
    confirmCount: 1,
    confirmWord: 'SEND',
    totpCode: await staffCode(t, admin.staff),
    scheduledAt: null,
    ...over,
  });
const get = async (id: string) => (await admin.c.get(`/api/admin/marketing/campaigns/${id}`)).body;
const rowsOf = (id: string) =>
  t.db.all<{ user_id: string; status: string; error: string | null }>(
    'SELECT user_id, status, error FROM campaign_recipients WHERE campaign_id = ?',
    id,
  );
const tokenIn = (m: MailMessage) => /token=([A-Za-z0-9_.-]+)/.exec(m.text)![1]!;

describe('who may use it', () => {
  it('is admin-only: other roles 403 and signed-out 401 on every route; a merchant session is not staff', async () => {
    expect(ROLE_PERMISSIONS.admin).toContain('marketing:manage');
    expect(ROLE_PERMISSIONS.reviewer).not.toContain('marketing:manage');
    const u = await user(false);
    const c = await create([u]);
    const routes: Array<['get' | 'post' | 'put' | 'del', string, unknown?]> = [
      ['get', '/api/admin/marketing/campaigns'],
      ['post', '/api/admin/marketing/campaigns', draft()],
      ['get', `/api/admin/marketing/campaigns/${c.id}`],
      ['put', `/api/admin/marketing/campaigns/${c.id}`, draft()],
      ['del', `/api/admin/marketing/campaigns/${c.id}`],
      ['get', `/api/admin/marketing/campaigns/${c.id}/preview`],
      ['post', '/api/admin/marketing/audience-count', { audience: {} }],
      ['post', `/api/admin/marketing/campaigns/${c.id}/test`, {}],
      ['post', `/api/admin/marketing/campaigns/${c.id}/send`, { confirmCount: 0, confirmWord: 'SEND', totpCode: '123456' }],
      ['post', `/api/admin/marketing/campaigns/${c.id}/pause`, {}],
      ['post', `/api/admin/marketing/campaigns/${c.id}/resume`, {}],
      ['post', `/api/admin/marketing/campaigns/${c.id}/cancel`, {}],
      ['get', '/api/admin/marketing/settings'],
      ['put', '/api/admin/marketing/settings', { perSecond: 1, perDay: 1, footerAddress: '' }],
    ];
    const call = (cl: Client, [m, url, body]: (typeof routes)[number]) => (m === 'get' || m === 'del' ? cl[m](url) : cl[m](url, body));
    for (const role of ['support', 'reviewer'] as const) {
      const s = await staffClient(t, role);
      for (const r of routes) expect((await call(s.c, r)).status, `${role} ${r[0]} ${r[1]}`).toBe(403);
    }
    for (const r of routes) expect((await call(new Client(t.app), r)).status, `anon ${r[0]} ${r[1]}`).toBe(401);
    for (const r of routes) expect((await call(u.c, r)).status, `merchant ${r[0]} ${r[1]}`).toBe(401);
  });

  it('everything that sends or changes a running campaign needs the step-up window', async () => {
    const u = await user(true);
    const c = await create([u]);
    await t.db.run('UPDATE staff_sessions SET step_up_at = NULL WHERE staff_id = ?', admin.staff.id);
    for (const [m, url, body] of [
      ['post', `/api/admin/marketing/campaigns/${c.id}/test`, {}],
      ['post', `/api/admin/marketing/campaigns/${c.id}/send`, { confirmCount: 1, confirmWord: 'SEND', totpCode: '123456' }],
      ['post', `/api/admin/marketing/campaigns/${c.id}/cancel`, {}],
      ['put', '/api/admin/marketing/settings', { perSecond: 1, perDay: 10, footerAddress: '' }],
    ] as const) {
      const r = m === 'post' ? await admin.c.post(url, body) : await admin.c.put(url, body);
      expect(r.status, url).toBe(403);
      expect(r.body.error.code).toBe('recent_auth_required');
    }
    const code = await staffCode(t, admin.staff);
    expect((await admin.c.post('/api/admin/auth/reauth', { code })).status).toBe(200);
  });
});

describe('writing a campaign', () => {
  it('refuses header injection and oversized or malformed fields', async () => {
    const bad = async (over: Record<string, unknown>) => (await admin.c.post('/api/admin/marketing/campaigns', draft(over))).status;
    expect(await bad({ subject: 'Hi\r\nBcc: attacker@example.com' })).toBe(400);
    expect(await bad({ subject: 'Hi\nX-Header: 1' })).toBe(400);
    expect(await bad({ name: 'a\rb' })).toBe(400);
    expect(await bad({ preheader: 'x\ny' })).toBe(400);
    expect(await bad({ subject: '' })).toBe(400);
    expect(await bad({ subject: 'x'.repeat(121) })).toBe(400);
    expect(await bad({ body: 'x'.repeat(8001) })).toBe(400);
    expect(await bad({ type: 'transactional' })).toBe(400);
    expect(await bad({ extra: true })).toBe(400);
    expect(await bad({ audience: { kycStatus: ['everything'] } })).toBe(400);
    expect(await bad({})).toBe(201);
  });

  it('a draft may hold markup problems, but it cannot be tested or sent until they are fixed', async () => {
    const u = await user(true);
    const c = await create([u], { body: 'Click [here](http://insecure.example) now' });
    const pre = (await admin.c.get(`/api/admin/marketing/campaigns/${c.id}/preview`)).body;
    expect(pre.errors[0]).toMatch(/https/);
    expect((await send(c.id)).status).toBe(400);
    expect((await admin.c.post(`/api/admin/marketing/campaigns/${c.id}/test`, {})).status).toBe(400);
    expect(campaignMails()).toHaveLength(0);
    const fixed = await admin.c.put(
      `/api/admin/marketing/campaigns/${c.id}`,
      draft({ body: 'All good', audience: { accountIds: [u.accountId] } }),
    );
    expect(fixed.status).toBe(200);
    expect((await admin.c.get(`/api/admin/marketing/campaigns/${c.id}/preview`)).body).toMatchObject({ errors: [], recipients: 1 }); // opted in at sign-up
  });

  it('edits and deletes drafts only; unknown ids and ids of the wrong shape are 404', async () => {
    const u = await user(true);
    const c = await create([u]);
    expect((await admin.c.get('/api/admin/marketing/campaigns/cmp_doesnotexist00000000')).status).toBe(404);
    expect((await admin.c.get('/api/admin/marketing/campaigns/not-an-id')).status).toBe(404);
    expect((await send(c.id)).status).toBe(200);
    expect((await admin.c.put(`/api/admin/marketing/campaigns/${c.id}`, draft())).status).toBe(409);
    expect((await admin.c.del(`/api/admin/marketing/campaigns/${c.id}`)).status).toBe(409);
    const d = await create([u]);
    expect((await admin.c.del(`/api/admin/marketing/campaigns/${d.id}`)).status).toBe(204);
    expect((await admin.c.get(`/api/admin/marketing/campaigns/${d.id}`)).status).toBe(404);
  });
});

describe('consent decides who is a recipient', () => {
  it('marketing goes only to verified users who opted in and did not opt out; service goes to every verified user', async () => {
    const [a, b, c, d] = [await user(true), await user(false), await user(true), await user(true)];
    expect((await c.c.put('/api/account/marketing', { optIn: false })).body).toEqual({ optIn: false });
    await t.db.run('UPDATE users SET email_verified_at = NULL WHERE id = ?', d.userId);
    const audience = { accountIds: [a, b, c, d].map((x) => x.accountId) };
    const count = async (type: string) => (await admin.c.post('/api/admin/marketing/audience-count', { type, audience })).body.count;
    expect(await count('marketing')).toBe(1); // only A
    expect(await count('service')).toBe(3); // A, B, C (D has no verified address)
    expect((await b.c.get('/api/account/marketing')).body).toEqual({ optIn: false });
    expect((await a.c.get('/api/account/marketing')).body).toEqual({ optIn: true });
    // opting in again later wins over the earlier opt-out
    await c.c.put('/api/account/marketing', { optIn: true });
    expect(await count('marketing')).toBe(2);
  });

  it('the sign-up checkbox is optional, never assumed, and stored with its time', async () => {
    const no = await user(false);
    const yes = await user(true);
    const row = (u: U) =>
      t.db.one<{ i: string | null; o: string | null }>(
        'SELECT marketing_opt_in_at AS i, marketing_opt_out_at AS o FROM users WHERE id = ?',
        u.userId,
      );
    expect(await row(no)).toEqual({ i: null, o: null });
    expect((await row(yes))!.i).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect((await no.c.get('/api/account/marketing')).body.optIn).toBe(false);
    expect((await yes.c.get('/api/account/marketing')).body.optIn).toBe(true);
  });

  it('the preference needs a session and a CSRF token, and a strict body', async () => {
    const u = await user(false);
    expect((await new Client(t.app).get('/api/account/marketing')).status).toBe(401);
    const noCsrf = new Client(t.app);
    noCsrf.cookie = u.c.cookie;
    expect((await noCsrf.put('/api/account/marketing', { optIn: true })).status).toBe(403);
    expect((await u.c.put('/api/account/marketing', { optIn: 'yes' })).status).toBe(400);
    expect((await u.c.put('/api/account/marketing', { optIn: true, userId: 'usr_other' })).status).toBe(400);
  });
});

describe('starting a campaign', () => {
  it('needs a fresh authenticator code, the typed word and the exact count; a wrong code is counted and audited', async () => {
    const u = await user(true);
    const c = await create([u]);
    expect((await send(c.id, { totpCode: undefined })).status).toBe(400);
    expect((await send(c.id, { totpCode: '000000' })).status).toBe(401);
    expect(await t.db.one("SELECT 1 AS x FROM audit_log WHERE type = 'admin.campaign.totp_failed'")).toBeTruthy();
    expect((await send(c.id, { confirmWord: 'send' })).status).toBe(400);
    expect((await send(c.id, { confirmWord: '' })).status).toBe(400);
    const off = await send(c.id, { confirmCount: 2 });
    expect(off.status).toBe(409);
    expect(off.body.error.message).toMatch(/audience changed: 1 recipient now/);
    expect((await get(c.id)).status).toBe('draft'); // none of the refusals moved it
    expect(campaignMails()).toHaveLength(0);
    const ok = await send(c.id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ status: 'sending', counts: { total: 1, queued: 1 } });
    expect((await send(c.id)).status).toBe(409); // already started
  });

  it('spends the code: the same authenticator code cannot start another campaign', async () => {
    const u = await user(true);
    const [c1, c2] = [await create([u]), await create([u])];
    const code = await staffCode(t, admin.staff);
    expect((await send(c1.id, { totpCode: code })).status).toBe(200);
    const replay = await admin.c.post(`/api/admin/marketing/campaigns/${c2.id}/send`, {
      confirmCount: 1,
      confirmWord: 'SEND',
      totpCode: code,
      scheduledAt: null,
    });
    expect(replay.status).toBe(401);
    expect((await get(c2.id)).status).toBe('draft');
  });

  it('two parallel starts with one code: exactly one wins and only one batch is queued', async () => {
    const u = await user(true);
    const c = await create([u]);
    const body = { confirmCount: 1, confirmWord: 'SEND', totpCode: await staffCode(t, admin.staff), scheduledAt: null };
    const results = await Promise.all([1, 2].map(() => admin.c.post(`/api/admin/marketing/campaigns/${c.id}/send`, body)));
    const codes = results.map((r) => r.status);
    expect(codes.filter((c) => c === 200)).toHaveLength(1);
    expect(codes.find((c) => c !== 200)).toBeGreaterThanOrEqual(400);
    expect((await rowsOf(c.id)).length).toBe(1);
  });

  it('service campaigns need their own word, and the audience of a service campaign ignores marketing consent', async () => {
    const [a, b] = [await user(true), await user(false)];
    const c = await create([a, b], {
      type: 'service',
      subject: 'Important: scheduled maintenance',
      body: 'We will be offline for 10 minutes.',
    });
    expect(CAMPAIGN_CONFIRM_WORD.service).toBe('SERVICE');
    expect((await send(c.id, { confirmCount: 2 })).status).toBe(400); // "SEND" is not the word for a service message
    expect((await send(c.id, { confirmCount: 2, confirmWord: 'SERVICE' })).status).toBe(200);
    await t.app.campaigns.tick();
    const mails = campaignMails();
    expect(mails.map((m) => m.kind)).toEqual(['campaign_service', 'campaign_service']);
    for (const m of mails) {
      expect(m.html).toContain('service message about your Cash.ew account');
      expect(m.html).not.toMatch(/Unsubscribe/i);
      expect(m.headers).not.toHaveProperty('List-Unsubscribe');
    }
  });

  it('scheduling: a time in the past or beyond 30 days is refused; the campaign waits, then starts when its time comes', async () => {
    const u = await user(true);
    const c = await create([u]);
    expect((await send(c.id, { scheduledAt: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);
    expect((await send(c.id, { scheduledAt: new Date(Date.now() + 40 * 86_400_000).toISOString() })).status).toBe(400);
    const at = new Date(Date.now() + 2 * 3_600_000);
    const ok = await send(c.id, { scheduledAt: at.toISOString() });
    expect(ok.body).toMatchObject({ status: 'scheduled', counts: { total: 0 } });
    expect(await t.app.campaigns.tick()).toBe(0); // not yet
    expect(campaignMails()).toHaveLength(0);
    expect(await t.app.campaigns.tick(new Date(at.getTime() + 1000))).toBe(1);
    expect((await get(c.id)).status).toBe('sent');
    expect(campaignMails()).toHaveLength(1);
  });
});

describe('the queue', () => {
  it('sends one individual message per recipient with the platform look, an escaped body and the unsubscribe link and headers', async () => {
    const u = await user(true);
    await setLimits(5, 500, 'Cash.ew Ltd, 1 Example Street, Lisbon');
    const c = await create([u], { body: 'Hello {{first_name}} <script>alert(1)</script>\n\n[Docs](https://cash.ew/docs)' });
    await send(c.id);
    expect(await t.app.campaigns.tick()).toBe(1);
    const [m] = campaignMails();
    expect(m).toMatchObject({ to: u.email, subject: 'What is new in Cash.ew', kind: 'campaign_marketing' });
    expect(m!.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(m!.html).not.toContain('<script>');
    expect(m!.html).toContain('href="https://cash.ew/docs"');
    expect(m!.html).toContain('Cash.ew Ltd, 1 Example Street, Lisbon');
    expect(m!.html).toContain('You are receiving this because you chose to get product updates');
    const token = tokenIn(m!);
    expect(token).toBe(unsubscribeToken(t.env, u.userId));
    expect(m!.headers!['List-Unsubscribe']).toBe(`<${t.env.origins[0]}/unsubscribe/one-click?token=${token}>`);
    expect(m!.headers!['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(m!.headers!['Precedence']).toBe('bulk');
    expect(m!.text).toMatch(/Unsubscribe: https?:\/\//);
    expect(Object.keys(m!)).not.toEqual(expect.arrayContaining(['cc', 'bcc']));
    const done = await get(c.id);
    expect(done).toMatchObject({ status: 'sent', counts: { total: 1, sent: 1, queued: 0, failed: 0 } });
  });

  it('every recipient gets their own message and sees nobody else', async () => {
    const users = [await user(true), await user(true), await user(true)];
    const c = await create(users);
    await send(c.id, { confirmCount: 3 });
    await t.app.campaigns.tick();
    const mails = campaignMails();
    expect(mails.map((m) => m.to).sort()).toEqual(users.map((u) => u.email).sort());
    for (const m of mails) for (const other of users) if (other.email !== m.to) expect(JSON.stringify(m)).not.toContain(other.email);
    expect(new Set(mails.map((m) => tokenIn(m))).size).toBe(3); // each has their own unsubscribe link
  });

  it('is throttled per second and per day, across all campaigns', async () => {
    const users = [await user(true), await user(true), await user(true), await user(true), await user(true)];
    await setLimits(2, 500);
    const c = await create(users);
    await send(c.id, { confirmCount: 5 });
    expect(await t.app.campaigns.tick()).toBe(2);
    expect(await t.app.campaigns.tick()).toBe(2);
    expect((await get(c.id)).counts).toMatchObject({ sent: 4, queued: 1 });
    expect(await t.app.campaigns.tick()).toBe(1);
    expect((await get(c.id)).status).toBe('sent');
    // the daily cap
    const more = [await user(true), await user(true), await user(true)];
    await setLimits(10, 6); // 5 were sent today already: one more is allowed
    const d = await create(more);
    await send(d.id, { confirmCount: 3 });
    expect(await t.app.campaigns.tick()).toBe(1);
    expect(await t.app.campaigns.tick()).toBe(0); // cap reached
    expect((await get(d.id)).counts).toMatchObject({ sent: 1, queued: 2 });
    expect((await admin.c.get('/api/admin/marketing/settings')).body).toMatchObject({ perDay: 6, sentToday: 6 });
    // tomorrow the budget is back
    expect(await t.app.campaigns.tick(new Date(Date.now() + 26 * 3_600_000))).toBe(2);
  });

  it('checks consent again at send time: somebody who opted out after queueing is skipped', async () => {
    const [a, b] = [await user(true), await user(true)];
    const c = await create([a, b]);
    await send(c.id, { confirmCount: 2 });
    await b.c.put('/api/account/marketing', { optIn: false });
    await t.app.campaigns.tick();
    expect(campaignMails().map((m) => m.to)).toEqual([a.email]);
    const rows = await rowsOf(c.id);
    expect(rows.find((r) => r.user_id === b.userId)).toMatchObject({ status: 'skipped', error: 'not_eligible' });
    expect((await get(c.id)).counts).toMatchObject({ sent: 1, skipped: 1 });
  });

  it('pause stops it, resume continues it, cancel skips whatever is left', async () => {
    const users = [await user(true), await user(true), await user(true), await user(true)];
    await setLimits(1, 500);
    const c = await create(users);
    await send(c.id, { confirmCount: 4 });
    expect(await t.app.campaigns.tick()).toBe(1);
    expect((await admin.c.post(`/api/admin/marketing/campaigns/${c.id}/pause`, {})).body.status).toBe('paused');
    expect(await t.app.campaigns.tick()).toBe(0);
    expect((await admin.c.post(`/api/admin/marketing/campaigns/${c.id}/pause`, {})).status).toBe(409); // already paused
    expect((await admin.c.post(`/api/admin/marketing/campaigns/${c.id}/resume`, {})).body.status).toBe('sending');
    expect(await t.app.campaigns.tick()).toBe(1);
    expect((await admin.c.post(`/api/admin/marketing/campaigns/${c.id}/cancel`, {})).body.status).toBe('canceled');
    expect(await t.app.campaigns.tick()).toBe(0);
    expect(campaignMails()).toHaveLength(2);
    expect((await get(c.id)).counts).toMatchObject({ sent: 2, skipped: 2, queued: 0 });
    expect((await admin.c.post(`/api/admin/marketing/campaigns/${c.id}/resume`, {})).status).toBe(409); // canceled is final
  });

  it('after a crash, rows still queued continue and a row left in flight is closed as failed and NEVER sent again', async () => {
    const users = [await user(true), await user(true), await user(true)];
    await setLimits(10, 500);
    const c = await create(users);
    await send(c.id, { confirmCount: 3 });
    const stuck = users[0]!;
    await t.db.run(
      "UPDATE campaign_recipients SET status = 'sending', claimed_at = ? WHERE campaign_id = ? AND user_id = ?",
      new Date(Date.now() - 10 * 60_000).toISOString(),
      c.id,
      stuck.userId,
    );
    await t.app.campaigns.tick();
    expect(
      campaignMails()
        .map((m) => m.to)
        .sort(),
    ).toEqual([users[1]!.email, users[2]!.email].sort());
    expect((await rowsOf(c.id)).find((r) => r.user_id === stuck.userId)).toMatchObject({ status: 'failed', error: 'interrupted' });
    await t.app.campaigns.tick();
    expect(campaignMails()).toHaveLength(2); // never a third
    expect((await get(c.id)).status).toBe('sent');
  });

  it('two workers (two instances) never send the same recipient twice', async () => {
    const users: U[] = [];
    for (let i = 0; i < 6; i++) users.push(await user(true));
    await setLimits(10, 5000);
    const c = await create(users);
    await send(c.id, { confirmCount: 6 });
    const other = new CampaignWorker(t.app.ctx);
    const [x, y] = await Promise.all([t.app.campaigns.tick(), other.tick()]);
    expect(x + y).toBe(6);
    const to = campaignMails().map((m) => m.to);
    expect(to).toHaveLength(6);
    expect(new Set(to).size).toBe(6);
    expect((await get(c.id)).status).toBe('sent');
  });

  it('a message the transport refuses is a failure with a fixed code (no address, no provider text); a campaign where all failed is failed', async () => {
    const u = await user(true);
    const c = await create([u]);
    await send(c.id);
    // `send` is already the recording spy of `beforeAll`: refuse ONE message through it. (A second `spyOn` + `mockRestore` would take that spy away, and every later
    // test would find an empty box.)
    vi.mocked(t.app.ctx.mailer.send).mockRejectedValueOnce(new Error(`550 mailbox ${u.email} unavailable`));
    await t.app.campaigns.tick();
    const rows = await rowsOf(c.id);
    expect(rows[0]).toMatchObject({ status: 'failed', error: 'mail_rejected' });
    expect((await get(c.id)).status).toBe('failed');
    const stored = JSON.stringify(await t.db.all('SELECT * FROM campaign_recipients WHERE campaign_id = ?', c.id));
    expect(stored).not.toContain(u.email);
  });

  it('never records an e-mail address in the audit trail', async () => {
    const u = await user(true);
    const c = await create([u]);
    await send(c.id);
    await t.app.campaigns.tick();
    await admin.c.post(`/api/admin/marketing/campaigns/${c.id}/test`, {});
    const rows = await t.db.all<{ type: string; meta: string | null }>(
      "SELECT type, meta FROM audit_log WHERE type LIKE 'admin.campaign.%'",
    );
    expect(rows.map((r) => r.type)).toEqual(
      expect.arrayContaining(['admin.campaign.created', 'admin.campaign.started', 'admin.campaign.completed', 'admin.campaign.test_sent']),
    );
    const all = JSON.stringify(rows);
    expect(all).not.toContain(u.email);
    expect(all).not.toContain(admin.staff.email);
    expect(all).not.toMatch(/We shipped|new reports/); // not the content either
  });

  it("the test message goes to the staff member's own address only, marked as a test, with no working unsubscribe token", async () => {
    const u = await user(true);
    const c = await create([u]);
    const r = await admin.c.post(`/api/admin/marketing/campaigns/${c.id}/test`, { to: 'victim@example.com' });
    expect(r.status).toBe(202);
    await mailsArrived(1);
    const mails = campaignMails();
    expect(mails[0]).toMatchObject({ to: admin.staff.email, subject: '[Test] What is new in Cash.ew' });
    expect(mails[0]!.text).not.toContain(unsubscribeToken(t.env, u.userId));
    expect((await rowsOf(c.id)).length).toBe(0); // a test is not a send
    expect((await get(c.id)).status).toBe('draft');
  });
});

describe('unsubscribe', () => {
  async function queued() {
    const u = await user(true);
    const c = await create([u]);
    await send(c.id);
    await t.app.campaigns.tick();
    await mailsArrived(1);
    return { u, token: tokenIn(campaignMails()[0]!) };
  }

  it('the page call switches marketing off, idempotently, and the user is then skipped by later campaigns', async () => {
    const { u, token } = await queued();
    const anon = new Client(t.app);
    expect((await anon.post('/api/marketing/unsubscribe', { token })).body).toEqual({ ok: true });
    expect((await anon.post('/api/marketing/unsubscribe', { token })).status).toBe(200);
    expect((await u.c.get('/api/account/marketing')).body.optIn).toBe(false);
    const events = await t.db.all("SELECT 1 FROM audit_log WHERE type = 'user.marketing_unsubscribed' AND user_id = ?", u.userId);
    expect(events).toHaveLength(1); // the second call changed nothing and wrote nothing
    sent.length = 0;
    const next = await create([u]);
    const refused = await send(next.id); // the confirmed count (1) is no longer right: nobody is left
    expect(refused.status).toBe(409);
    expect((await send(next.id, { confirmCount: 0 })).status).toBe(400);
  });

  it('refuses a tampered, truncated or foreign token, without saying why', async () => {
    const { u, token } = await queued();
    const anon = new Client(t.app);
    const [id, sig] = token.split('.');
    for (const bad of [
      `${id}.${'A'.repeat(22)}`,
      `${id}.${sig!.slice(1)}x`,
      token + 'x',
      id!,
      '',
      'x'.repeat(40),
      `usr_${'B'.repeat(22)}.${sig}`,
    ]) {
      const r = await anon.post('/api/marketing/unsubscribe', { token: bad });
      expect(r.status, bad).toBe(400);
      expect(r.body.error.code === 'token_invalid' || r.body.error.code === 'validation_error').toBe(true);
    }
    expect((await u.c.get('/api/account/marketing')).body.optIn).toBe(true); // nothing changed
  });

  it('does not reveal whether an address exists: a correctly signed token for nobody answers like any other', async () => {
    const ghost = unsubscribeToken(t.env, 'usr_' + 'Z'.repeat(22));
    const { token } = await queued();
    const a = await new Client(t.app).post('/api/marketing/unsubscribe', { token: ghost });
    const b = await new Client(t.app).post('/api/marketing/unsubscribe', { token });
    expect(a.status).toBe(b.status);
    expect(a.body).toEqual(b.body);
  });

  it('one-click (RFC 8058) works with no cookies and no Origin, and refuses a bad token', async () => {
    const { u, token } = await queued();
    const post = (query: string) =>
      t.app.inject({
        method: 'POST',
        url: `/unsubscribe/one-click${query}`,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'List-Unsubscribe=One-Click',
      });
    expect((await post('')).statusCode).toBe(400);
    expect((await post(`?token=${token}x`)).statusCode).toBe(400);
    const ok = await post(`?token=${encodeURIComponent(token)}`);
    expect(ok.statusCode).toBe(200);
    expect((await u.c.get('/api/account/marketing')).body.optIn).toBe(false);
    const get = await t.app.inject({ method: 'GET', url: `/unsubscribe/one-click?token=${token}` });
    expect(get.body).not.toBe('Unsubscribed'); // a GET (a link prefetcher) never unsubscribes anyone
  });
});

describe('settings', () => {
  it('are bounded and audited; the postal address is printed in the footer', async () => {
    const bad = (b: object) => admin.c.put('/api/admin/marketing/settings', b).then((r) => r.status);
    expect(await bad({ perSecond: 0, perDay: 10, footerAddress: '' })).toBe(400);
    expect(await bad({ perSecond: 11, perDay: 10, footerAddress: '' })).toBe(400);
    expect(await bad({ perSecond: 1, perDay: 5001, footerAddress: '' })).toBe(400);
    expect(await bad({ perSecond: 1.5, perDay: 10, footerAddress: '' })).toBe(400);
    expect(await bad({ perSecond: 1, perDay: 10, footerAddress: 'a\nb' })).toBe(400);
    expect(await bad({ perSecond: 1, perDay: 10 })).toBe(400);
    const ok = await admin.c.put('/api/admin/marketing/settings', { perSecond: 3, perDay: 40, footerAddress: 'Somewhere 1' });
    expect(ok.body).toMatchObject({ perSecond: 3, perDay: 40, footerAddress: 'Somewhere 1' });
    expect(await t.db.one("SELECT 1 AS x FROM audit_log WHERE type = 'admin.campaign.settings_updated'")).toBeTruthy();
  });
});
