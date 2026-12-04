import { createECDH, randomBytes } from 'node:crypto';
import * as webpush from 'web-push';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PUSH_MAX_DEVICES } from '@cashew/shared';
import { isPushEndpoint } from '../src/modules/push/endpoint.js';
import { formatMoney, salePayload } from '../src/modules/push/texts.js';
import { queueSalePush } from '../src/modules/push/service.js';
import { makeStaff, staffLogin } from './admin-helpers.js';
import { makeApp, signedUp, type TestCtx } from './helpers.js';
import { directMember } from './team-helpers.js';

/**
 * Sale notifications on the phone (ADR-0045): who can register a device (only the browsers' own push services), what is sent for a paid sale, to
 * whom, and what happens when a push service says no. No test touches the network: the call to the push service is a fake.
 */
const vapid = webpush.generateVAPIDKeys();
let t: TestCtx;
let off: TestCtx;
interface Call {
  url: string;
  headers: Record<string, string>;
  redirect?: string;
  hasSignal: boolean;
}
let calls: Call[] = [];
/** What the fake push service answers, per address (default 201). */
const answers = new Map<string, number>();
const fakeFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string>, redirect: init?.redirect, hasSignal: !!init?.signal });
  return new Response(null, { status: answers.get(url) ?? 201 });
};

beforeAll(async () => {
  t = await makeApp(
    { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: 'mailto:ops@example.com' },
    { pushFetch: fakeFetch },
  );
  off = await makeApp();
});
afterAll(async () => {
  await t.app.close();
  await off.app.close();
});
beforeEach(async () => {
  // one database for the whole file: every test starts from an empty queue and no devices
  await t.admin.run('DELETE FROM push_outbox');
  await t.admin.run('DELETE FROM push_subscriptions');
  calls = [];
  answers.clear();
});

/** A real-looking subscription: a P-256 public key and a 16-byte secret, at an address of Chrome's push service. */
let n = 0;
function sub(host = 'fcm.googleapis.com') {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint: `https://${host}/fcm/send/${randomBytes(12).toString('hex')}-${++n}`,
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
    lang: 'en' as const,
  };
}
const merchant = async () => {
  const u = await signedUp(t);
  return { ...u, accountId: u.session.account.id as string };
};
const subs = (where = '1=1', ...p: string[]) =>
  t.db.all<{
    id: string;
    endpoint_enc: string;
    keys_enc: string;
    user_id: string | null;
    staff_id: string | null;
    account_id: string | null;
    failures: number;
  }>(`SELECT * FROM push_subscriptions WHERE ${where}`, ...p);
const outbox = (id: string) =>
  t.db.one<{ attempts: number; sent_at: string | null; next_at: string; amount: string; currency: string }>(
    'SELECT * FROM push_outbox WHERE payment_id = ?',
    id,
  );
const sale = (accountId: string, over: Partial<Parameters<typeof queueSalePush>[1]> = {}) => ({
  id: `pay_${randomBytes(8).toString('hex')}`,
  accountId,
  mode: 'live' as const,
  currency: 'USD',
  amount: 1000,
  ...over,
});

describe('which addresses are accepted: only a browser’s own push service', () => {
  it.each([
    ['https://fcm.googleapis.com/fcm/send/abc', true],
    ['https://updates.push.services.mozilla.com/wpush/v2/abc', true],
    ['https://web.push.apple.com/QAbc', true],
    ['https://wns2-par02p.notify.windows.com/w/?token=abc', true],
    ['http://fcm.googleapis.com/fcm/send/abc', false],
    ['https://fcm.googleapis.com.evil.example/fcm/send/abc', false],
    ['https://evil.example/fcm.googleapis.com', false],
    ['https://user:pw@fcm.googleapis.com/x', false],
    ['https://fcm.googleapis.com:8443/x', false],
    ['https://localhost/x', false],
    ['https://127.0.0.1/x', false],
    ['https://169.254.169.254/latest/meta-data', false],
    ['https://[::1]/x', false],
    ['https://notpush.apple.com.evil.example/x', false],
    ['ftp://fcm.googleapis.com/x', false],
    ['not a url', false],
    [`https://fcm.googleapis.com/${'a'.repeat(1000)}`, false],
  ])('%s → %s', (url, ok) => {
    expect(isPushEndpoint(url)).toBe(ok);
  });
});

describe('what a sale notification says', () => {
  it('"New transaction!" and "You received [symbol][amount]!" in the person’s language', () => {
    expect(salePayload({ lang: 'en', amount: 1000, currency: 'USD', paymentId: 'pay_1', url: '/payments' })).toEqual({
      title: 'New transaction!',
      body: 'You received $10.00!',
      url: '/payments',
      tag: 'sale:pay_1',
    });
    expect(salePayload({ lang: 'en', amount: 123456, currency: 'EUR', paymentId: 'pay_2', url: '/payments' }).body).toBe(
      'You received €1,234.56!',
    );
    expect(salePayload({ lang: 'en', amount: 500, currency: 'BRL', paymentId: 'pay_3', url: '/payments' }).body).toMatch(
      /^You received R\$\s?5\.00!$/,
    );
    const pt = salePayload({ lang: 'pt-BR', amount: 1000, currency: 'BRL', paymentId: 'pay_4', url: '/payments' });
    expect(pt.title).toBe('Nova transação!');
    expect(pt.body.replace(/\u00a0/g, ' ')).toBe('Você recebeu R$ 10,00!');
    expect(formatMoney(5, 'USD', 'en')).toBe('$0.05');
  });
});

describe('turning it on and off', () => {
  it('is not offered when the server has no VAPID keys: config says so, and registering answers 503', async () => {
    const u = await signedUp(off);
    expect((await u.c.get('/api/push/config')).body).toEqual({ enabled: false, publicKey: null });
    expect((await u.c.put('/api/push/subscription', sub())).status).toBe(503);
    expect((await u.c.post('/api/push/test', {})).status).toBe(503);
  });

  it('config carries the PUBLIC key only', async () => {
    const m = await merchant();
    const r = await m.c.get('/api/push/config');
    expect(r.body).toEqual({ enabled: true, publicKey: vapid.publicKey });
    expect(JSON.stringify(r.body)).not.toContain(vapid.privateKey);
    expect((await new (await import('./helpers.js')).Client(t.app).get('/api/push/config')).status).toBe(401);
  });

  it('registers a device encrypted at rest, once per address, and forgets it on request', async () => {
    const m = await merchant();
    const s = sub();
    expect((await m.c.put('/api/push/subscription', s)).status).toBe(200);
    expect((await m.c.put('/api/push/subscription', s)).status).toBe(200); // the same device again changes nothing
    const rows = await subs('user_id = ?', m.session.user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.account_id).toBe(m.accountId);
    expect(rows[0]!.endpoint_enc).not.toContain('fcm.googleapis.com');
    expect(rows[0]!.keys_enc).not.toContain(s.keys.auth);
    expect((await m.c.post('/api/push/unsubscribe', { endpoint: s.endpoint })).status).toBe(200);
    expect(await subs('user_id = ?', m.session.user.id)).toHaveLength(0);
  });

  it('a device belongs to one person: the last one to register it, and nobody else can remove it', async () => {
    const a = await merchant();
    const b = await merchant();
    const s = sub();
    await a.c.put('/api/push/subscription', s);
    await b.c.put('/api/push/subscription', s);
    expect((await subs()).filter((r) => r.user_id === a.session.user.id)).toHaveLength(0);
    expect((await subs('user_id = ?', b.session.user.id)).length).toBe(1);
    await a.c.post('/api/push/unsubscribe', { endpoint: s.endpoint }); // not a's any more: nothing happens
    expect((await subs('user_id = ?', b.session.user.id)).length).toBe(1);
  });

  it('refuses a bad address or bad keys with a validation error, and stores nothing', async () => {
    const m = await merchant();
    for (const body of [
      { ...sub('evil.example') },
      { ...sub('169.254.169.254') },
      { ...sub(), keys: { p256dh: 'short', auth: 'short' } },
      { ...sub(), extra: 1 },
      { endpoint: 'nope' },
    ]) {
      const r = await m.c.put('/api/push/subscription', body);
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    expect(await subs('user_id = ?', m.session.user.id)).toHaveLength(0);
  });

  it(`keeps at most ${PUSH_MAX_DEVICES} devices per person: a new one replaces the oldest`, async () => {
    const m = await merchant();
    const all = Array.from({ length: PUSH_MAX_DEVICES + 2 }, () => sub());
    for (const s of all) expect((await m.c.put('/api/push/subscription', s)).status).toBe(200);
    expect(await subs('user_id = ?', m.session.user.id)).toHaveLength(PUSH_MAX_DEVICES);
  });

  it('a team member can turn it on only with payments:read', async () => {
    const owner = await merchant();
    const reader = await directMember(t, owner.accountId, 'member', ['payments:read']);
    const other = await directMember(t, owner.accountId, 'member', ['api_keys:manage']);
    expect((await reader.c.put('/api/push/subscription', sub())).status).toBe(200);
    expect((await other.c.put('/api/push/subscription', sub())).status).toBe(403);
    expect((await other.c.post('/api/push/unsubscribe', { endpoint: sub().endpoint })).status).toBe(200); // turning OFF is always allowed
  });

  it('the test notification goes only to the caller’s own devices', async () => {
    const a = await merchant();
    const b = await merchant();
    const mine = sub();
    const theirs = sub();
    await a.c.put('/api/push/subscription', mine);
    await b.c.put('/api/push/subscription', theirs);
    const r = await a.c.post('/api/push/test', {});
    expect(r.body).toEqual({ sent: 1 });
    expect(calls.map((c) => c.url)).toEqual([mine.endpoint]);
  });
});

describe('a paid sale is announced', () => {
  it('queues ONE announcement per live sale: never a test payment, never twice, never nothing', async () => {
    const m = await merchant();
    const live = sale(m.accountId);
    await queueSalePush(t.app.ctx, live);
    await queueSalePush(t.app.ctx, live);
    expect(Number((await outbox(live.id))!.amount)).toBe(1000);
    const test = sale(m.accountId, { mode: 'test' });
    await queueSalePush(t.app.ctx, test);
    expect(await outbox(test.id)).toBeFalsy();
    const zero = sale(m.accountId, { amount: 0 });
    await queueSalePush(t.app.ctx, zero);
    expect(await outbox(zero.id)).toBeFalsy();
  });

  it('is sent to this account’s people who may read payments, and to nobody else', async () => {
    const owner = await merchant();
    const stranger = await merchant();
    const reader = await directMember(t, owner.accountId, 'member', ['payments:read']);
    const noAccess = await directMember(t, owner.accountId, 'member', ['api_keys:manage']);
    const a = sub(),
      b = sub(),
      c = sub(),
      d = sub();
    await owner.c.put('/api/push/subscription', a);
    await reader.c.put('/api/push/subscription', b);
    await stranger.c.put('/api/push/subscription', c);
    // a member whose access was reduced AFTER turning it on is not told any more
    await noAccess.c.put('/api/push/subscription', d).catch(() => undefined);
    await t.admin.run('UPDATE users SET team_permissions = ? WHERE id = ?', '["payments:read"]', noAccess.userId);
    await noAccess.c.put('/api/push/subscription', d);
    await t.admin.run('UPDATE users SET team_permissions = ? WHERE id = ?', '["api_keys:manage"]', noAccess.userId);

    const s = sale(owner.accountId);
    await queueSalePush(t.app.ctx, s);
    expect(await t.app.push.sweep()).toBe(1);
    expect(calls.map((x) => x.url).sort()).toEqual([a.endpoint, b.endpoint].sort());
    expect((await outbox(s.id))!.sent_at).not.toBeNull();
    // the request to the push service: signed as this server (VAPID), a short life, no redirects, a timeout
    const first = calls[0]!;
    expect(first.headers['Authorization'] ?? first.headers['authorization']).toMatch(/^vapid /i);
    expect(first.headers['TTL'] ?? first.headers['ttl']).toBe('3600');
    expect(first.redirect).toBe('error');
    expect(first.hasSignal).toBe(true);
    expect(await t.app.push.sweep()).toBe(0); // done: not sent again
  });

  it('a removed member and a blocked-out sign-in hear nothing', async () => {
    const owner = await merchant();
    const gone = await directMember(t, owner.accountId, 'member', ['payments:read']);
    const s1 = sub();
    await gone.c.put('/api/push/subscription', s1);
    await t.admin.run('UPDATE users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), gone.userId);
    await queueSalePush(t.app.ctx, sale(owner.accountId));
    await t.app.push.sweep();
    expect(calls).toHaveLength(0);
  });

  it('staff with payments:read hear every seller’s sales; staff without it, disabled staff and staff in a reset hear nothing', async () => {
    const seller = await merchant();
    const reader = await makeStaff(t, 'support'); // support reads payments
    const blind = await makeStaff(t, 'admin', { permissions: ['merchants:read'] });
    const disabled = await makeStaff(t, 'support');
    const inReset = await makeStaff(t, 'support');
    const subsOf = new Map<string, ReturnType<typeof sub>>();
    for (const [name, s] of [
      ['reader', reader],
      ['disabled', disabled],
      ['reset', inReset],
    ] as const) {
      const login = await staffLogin(t, s);
      const x = sub();
      subsOf.set(name, x);
      expect((await login.c.put('/api/admin/push/subscription', x)).status, name).toBe(200);
    }
    // a staff member without payments:read cannot even register
    expect((await (await staffLogin(t, blind)).c.put('/api/admin/push/subscription', sub())).status).toBe(403);
    await t.admin.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), disabled.id);
    await t.admin.run('UPDATE staff_users SET reset_pending_at = ? WHERE id = ?', new Date().toISOString(), inReset.id);

    await queueSalePush(t.app.ctx, sale(seller.accountId, { currency: 'BRL', amount: 2500 }));
    await t.app.push.sweep();
    expect(calls.map((x) => x.url)).toEqual([subsOf.get('reader')!.endpoint]);
  });

  it('a push service that says the device is gone (404 / 410) makes the server forget it', async () => {
    const m = await merchant();
    const gone = sub(),
      fine = sub();
    await m.c.put('/api/push/subscription', gone);
    await m.c.put('/api/push/subscription', fine);
    answers.set(gone.endpoint, 410);
    const s = sale(m.accountId);
    await queueSalePush(t.app.ctx, s);
    await t.app.push.sweep();
    expect(await subs('user_id = ?', m.session.user.id)).toHaveLength(1);
    expect((await outbox(s.id))!.sent_at).not.toBeNull(); // nobody is left to tell: finished
  });

  it('a failing push service is tried again later, a few times, then given up; a device that keeps failing is dropped', async () => {
    const m = await merchant();
    const s1 = sub();
    await m.c.put('/api/push/subscription', s1);
    answers.set(s1.endpoint, 503);
    const s = sale(m.accountId);
    await queueSalePush(t.app.ctx, s);
    let now = new Date();
    await t.app.push.sweep(now);
    let row = (await outbox(s.id))!;
    expect(row.sent_at).toBeNull(); // not finished: a retry is due later
    expect(Date.parse(row.next_at)).toBeGreaterThan(now.getTime());
    expect((await subs('user_id = ?', m.session.user.id))[0]!.failures).toBe(1);
    for (let i = 0; i < 4; i++) {
      now = new Date(now.getTime() + 60_000);
      await t.app.push.sweep(now);
    }
    row = (await outbox(s.id))!;
    expect(row.attempts).toBe(5);
    expect(row.sent_at).not.toBeNull(); // given up after five tries
    expect(calls).toHaveLength(5);
  });

  it('a retry only goes to the devices that have not accepted the sale yet: a phone is never told twice', async () => {
    const m = await merchant();
    const good = sub();
    const flaky = sub();
    await m.c.put('/api/push/subscription', good);
    await m.c.put('/api/push/subscription', flaky);
    answers.set(flaky.endpoint, 503);
    const s = sale(m.accountId);
    await queueSalePush(t.app.ctx, s);
    const now = new Date();
    await t.app.push.sweep(now);
    expect(calls.map((c) => c.url).sort()).toEqual([good.endpoint, flaky.endpoint].sort());
    calls = [];
    answers.clear(); // the push service recovers
    await t.app.push.sweep(new Date(now.getTime() + 60_000));
    expect(calls.map((c) => c.url)).toEqual([flaky.endpoint]);
    expect((await outbox(s.id))!.sent_at).not.toBeNull();
  });

  it('a sale announced more than an hour late is dropped instead of sent as news', async () => {
    const m = await merchant();
    await m.c.put('/api/push/subscription', sub());
    const s = sale(m.accountId);
    await queueSalePush(t.app.ctx, s);
    await t.app.push.sweep(new Date(Date.now() + 2 * 3600_000));
    expect(calls).toHaveLength(0);
    expect((await outbox(s.id))!.sent_at).not.toBeNull();
  });
});
