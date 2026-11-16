import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCOUNT_BLOCKED_MESSAGE, SUPPORT_EMAIL } from '@cashew/shared';
import {
  ApiClient,
  ETH_WALLET,
  ORIGIN,
  STRIPE_ENV,
  TRON_WALLET,
  addApprovedWallet,
  addLedger,
  addPayoutAccount,
  approvedUser,
  createApiKey,
  freshTotp,
  makeApp,
  payoutCode,
  payoutReadyUser,
  reauth,
  requestRowFor,
  signedUp,
  type TestCtx,
} from './helpers.js';
import { FakeStripe, paymentIntent, signPayload, stripeEvent } from './fake-stripe.js';
import { setAccountBlocked } from '../src/modules/admin/blocking.js';
import { createPayout } from '../src/modules/payments/payouts.js';

/**
 * What a block stops and what it does not (ADR-0016). `t` runs on the built-in sandbox gateway; `ts` on a fake Stripe, for the webhook of a charge
 * that is already in flight.
 */
let t: TestCtx;
let ts: TestCtx;
let fake: FakeStripe;
beforeAll(async () => {
  t = await makeApp();
  fake = new FakeStripe();
  ts = await makeApp({ ...STRIPE_ENV }, { stripe: fake });
});
afterAll(async () => {
  await t.app.close();
  await ts.app.close();
});

const STAFF = { id: 'stf_enforcement_test_000', ip: null, userAgent: null };
const REASON = 'Internal note: suspected fraud ring, case 9913.';
const blockIt = (c: TestCtx, accountId: string) => setAccountBlocked(c.app.ctx, STAFF, accountId, { reason: REASON });
const unblockIt = (c: TestCtx, accountId: string) => setAccountBlocked(c.app.ctx, STAFF, accountId, null);
const settle = () => new Promise((r) => setTimeout(r, 30));

/** The merchant-facing refusal, identical on every surface. It never carries the internal note. */
function expectBlocked(r: { status: number; body: { error: { code: string; message: string } } }, label = '') {
  expect(r.status, label + JSON.stringify(r.body)).toBe(403);
  expect(r.body.error.code, label).toBe('account_blocked');
  expect(r.body.error.message, label).toBe(ACCOUNT_BLOCKED_MESSAGE);
  expect(r.body.error.message).toContain(SUPPORT_EMAIL);
  // The random request id is hex and could contain any digits, so it is left out of the leak check.
  const { requestId: _requestId, ...visible } = r.body.error as Record<string, unknown>;
  expect(JSON.stringify(visible), label).not.toMatch(/fraud|9913|Internal note/);
}

async function merchant(c: TestCtx = t, mode: 'test' | 'live' = 'test') {
  const u = await approvedUser(c);
  const secret = await createApiKey(u.c, mode);
  return { ...u, secret, api: new ApiClient(c.app, secret), accountId: u.session.account.id as string };
}
const count = async (sql: string, ...p: (string | number)[]) => Number((await t.db.one<{ n: number }>(sql, ...p))!.n);

describe('the public API (/v1): every call, both modes, is refused', () => {
  it('answers 403 account_blocked to a correct key of a blocked account — test and live, every verb — and works again after unblocking', async () => {
    const m = await merchant(t, 'test');
    const created = await m.api.post('/v1/payment-sessions', { amount: 10_000, currency: 'usd' });
    expect(created.status).toBe(201);
    const liveSecret = await createApiKey(m.c, 'live');
    const live = new ApiClient(t.app, liveSecret);

    await blockIt(t, m.accountId);
    for (const api of [m.api, live]) {
      expectBlocked(await api.get('/v1/balance'), 'balance ');
      expectBlocked(await api.get('/v1/payment-sessions'), 'list ');
      expectBlocked(await api.get(`/v1/payment-sessions/${created.body.id}`), 'get ');
      expectBlocked(await api.post('/v1/payment-sessions', { amount: 10_000, currency: 'usd' }), 'create ');
      expectBlocked(
        await api.post('/v1/payment-sessions', { amount: 10_000, currency: 'usd' }, { 'idempotency-key': 'k-1' }),
        'idempotent create ',
      );
      expectBlocked(await api.post(`/v1/payment-sessions/${created.body.id}/refunds`, {}), 'refund ');
    }
    expect(await count('SELECT COUNT(*) AS n FROM checkout_sessions WHERE account_id = ?', m.accountId)).toBe(1); // nothing was created

    await unblockIt(t, m.accountId);
    expect((await m.api.get('/v1/balance')).status).toBe(200);
    expect((await m.api.post('/v1/payment-sessions', { amount: 10_000, currency: 'usd' })).status).toBe(201);
  });

  it('does not tell anything to somebody who has no correct key: unknown keys still get the one generic 401', async () => {
    const m = await merchant();
    await blockIt(t, m.accountId);
    const wrong = new ApiClient(t.app, `sk_test_${'B'.repeat(43)}`);
    const r = await wrong.get('/v1/balance');
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('invalid_api_key');
    expect((await new ApiClient(t.app, null).get('/v1/balance')).status).toBe(401);
  });
});

describe('the dashboard: nothing that creates payments or moves money out', () => {
  it('refuses payment links and simulated payments, in both modes', async () => {
    const m = await merchant();
    await blockIt(t, m.accountId);
    expectBlocked(await m.c.post('/api/payments/test', { amount: 1_000, currency: 'USD', outcome: 'succeeded' }), 'test payment ');
    expectBlocked(await m.c.post('/api/payment-sessions', { mode: 'test', amount: 2_000, currency: 'usd' }), 'test link ');
    expectBlocked(await m.c.post('/api/payment-sessions', { mode: 'live', amount: 2_000, currency: 'usd' }), 'live link ');
    expect(await count('SELECT COUNT(*) AS n FROM payments WHERE account_id = ?', m.accountId)).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM checkout_sessions WHERE account_id = ?', m.accountId)).toBe(0);
    await unblockIt(t, m.accountId);
    expect((await m.c.post('/api/payments/test', { amount: 1_000, currency: 'USD', outcome: 'succeeded' })).status).toBe(201);
    expect((await m.c.post('/api/payment-sessions', { mode: 'test', amount: 2_000, currency: 'usd' })).status).toBe(201);
  });

  it('refuses payouts (test and live) before anything else is checked, and creates no payout and no ledger entry', async () => {
    const m = await merchant();
    await addLedger(t, m.accountId, 'test', 'USD', 100_000);
    const ledgerBefore = await count('SELECT COUNT(*) AS n FROM ledger_entries WHERE account_id = ?', m.accountId);
    await blockIt(t, m.accountId);
    expectBlocked(await m.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 }), 'test payout ');
    expectBlocked(await m.c.post('/api/payouts', { mode: 'live', currency: 'USD', amount: 10_000 }), 'live payout ');
    expectBlocked(await m.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: -5 }), 'blocked comes before validation ');
    expect(await count('SELECT COUNT(*) AS n FROM payouts WHERE account_id = ?', m.accountId)).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM ledger_entries WHERE account_id = ?', m.accountId)).toBe(ledgerBefore);
    await unblockIt(t, m.accountId);
    expect((await m.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 })).status).toBe(201);
  });

  it('refuses every change of the payout accounts: start, confirm, resend, remove (and nothing changes)', async () => {
    const u = await payoutReadyUser(t);
    const keep = await addApprovedWallet(t, u.accountId, ETH_WALLET); // an approved account that must survive the attempts below
    await reauth(u.c, u.password);
    const start = await u.c.post('/api/payout-accounts/requests', TRON_WALLET); // a request that is waiting for its codes when the block lands
    expect(start.status).toBe(201);
    const before = await count('SELECT COUNT(*) AS n FROM bank_accounts WHERE account_id = ? AND deleted_at IS NULL', u.accountId);

    await blockIt(t, u.accountId);
    await reauth(u.c, u.password);
    expectBlocked(await u.c.post('/api/payout-accounts/requests', TRON_WALLET), 'start ');
    expectBlocked(
      await u.c.post(`/api/payout-accounts/requests/${start.body.requestId}/confirm`, {
        emailCode: await payoutCode(t, u.email),
        totpCode: await freshTotp(t, u.email, u.secret),
      }),
      'confirm ',
    );
    expectBlocked(await u.c.post(`/api/payout-accounts/requests/${start.body.requestId}/resend`, {}), 'resend ');
    expectBlocked(await u.c.post(`/api/payout-accounts/${keep.id}/remove`, { totpCode: await freshTotp(t, u.email, u.secret) }), 'remove ');
    expect(await count('SELECT COUNT(*) AS n FROM bank_accounts WHERE account_id = ? AND deleted_at IS NULL', u.accountId)).toBe(before);
    expect(await requestRowFor(t, start.body.requestId)).toBeTruthy(); // the pending request was neither used up nor deleted

    await unblockIt(t, u.accountId);
    await reauth(u.c, u.password);
    const done = await u.c.post(`/api/payout-accounts/requests/${start.body.requestId}/confirm`, {
      emailCode: await payoutCode(t, u.email),
      totpCode: await freshTotp(t, u.email, u.secret),
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
  });

  it("refuses the verification wizard's payout-account routes too (the older path to the same table)", async () => {
    const u = await signedUp(t);
    const accountId = u.session.account.id as string;
    expect((await u.c.post('/api/kyc/payout-accounts', TRON_WALLET)).status).toBe(201);
    const bank = await t.db.one<{ id: string }>('SELECT id FROM bank_accounts WHERE account_id = ?', accountId);
    await blockIt(t, accountId);
    expectBlocked(await u.c.post('/api/kyc/payout-accounts', ETH_WALLET), 'add ');
    expectBlocked(await u.c.del(`/api/kyc/payout-accounts/${bank!.id}`), 'delete ');
    expect(await count('SELECT COUNT(*) AS n FROM bank_accounts WHERE account_id = ? AND deleted_at IS NULL', accountId)).toBe(1);
    await unblockIt(t, accountId);
    expect((await u.c.del(`/api/kyc/payout-accounts/${bank!.id}`)).status).toBe(200);
  });

  it('refuses minting a new API key (existing keys can be revoked)', async () => {
    const m = await merchant();
    const keyId = (await m.c.get('/api/developers/keys')).body.data[0].id as string;
    await blockIt(t, m.accountId);
    expectBlocked(await m.c.post('/api/developers/keys', { name: 'new', mode: 'test' }), 'create key ');
    expect((await m.c.del(`/api/developers/keys/${keyId}`)).status).toBe(200);
    expect(await count('SELECT COUNT(*) AS n FROM api_keys WHERE account_id = ? AND revoked_at IS NULL', m.accountId)).toBe(0);
  });
});

describe('what a blocked merchant can still do', () => {
  it('signs in, sees the flag, reads balances, payments, payouts and settings, manages webhook endpoints, and refunds a payment', async () => {
    const m = await merchant();
    const pay = await m.c.post('/api/payments/test', { amount: 4_000, currency: 'USD', outcome: 'succeeded' });
    expect(pay.status).toBe(201);
    await blockIt(t, m.accountId);

    const fresh = (await import('./helpers.js')).Client;
    const again = new fresh(t.app);
    const login = await again.post('/api/auth/login', { email: m.email, password: m.password });
    expect(login.status).toBe(200); // sign-in is not blocked, and the session says so
    expect(login.body.session.account.blocked).toBe(true);
    expect((await m.c.get('/api/auth/session')).body.account.blocked).toBe(true); // an existing session was not ended, and sees the flag at once

    for (const url of [
      '/api/payments?mode=test',
      `/api/payments/${pay.body.id}`,
      '/api/balances?mode=test',
      '/api/payouts?mode=test',
      '/api/overview?mode=test',
      '/api/kyc',
      '/api/payout-accounts',
      '/api/developers/keys',
      '/api/developers/webhooks',
      '/api/account/sessions',
    ])
      expect((await m.c.get(url)).status, url).toBe(200);

    // A refund returns money to the customer and takes it away from the merchant: it stays possible.
    const refund = await m.c.post(`/api/payments/${pay.body.id}/refund`);
    expect(refund.status, JSON.stringify(refund.body)).toBe(200);
    expect(refund.body.status).toBe('refunded');
  });

  it('never leaks the internal note to the merchant, on any response', async () => {
    const m = await merchant();
    await blockIt(t, m.accountId);
    const responses = [
      await m.c.get('/api/auth/session'),
      await m.c.get('/api/kyc'),
      await m.c.get('/api/account/activity'),
      await m.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 1_000 }),
      await m.api.get('/v1/balance'),
    ];
    for (const r of responses) expect(JSON.stringify(r.body)).not.toMatch(/fraud|9913|Internal note|stf_enforcement/);
  });
});

describe('the hosted checkout', () => {
  it('withdraws a link that can still be paid (404, nothing about the merchant), and it comes back after unblocking', async () => {
    const m = await merchant();
    const s = await m.api.post('/v1/payment-sessions', { amount: 3_000, currency: 'usd' });
    const id = s.body.id as string;
    expect((await new ApiClient(t.app, null).get(`/api/checkout/${id}`)).status).toBe(200);

    await blockIt(t, m.accountId);
    const page = await new ApiClient(t.app, null).get(`/api/checkout/${id}`);
    expect(page.status).toBe(404);
    expect(JSON.stringify(page.body)).not.toMatch(/merchantName|Lovelace|Ada|fraud/);
    const confirm = await new ApiClient(t.app, null).post(
      `/api/checkout/${id}/sandbox-confirm`,
      { scenario: 'success' },
      { origin: ORIGIN },
    );
    expect(confirm.status).toBe(404);
    expect(await count('SELECT COUNT(*) AS n FROM payments WHERE id = ?', id)).toBe(0);

    await unblockIt(t, m.accountId);
    expect((await new ApiClient(t.app, null).get(`/api/checkout/${id}`)).status).toBe(200);
    const ok = await new ApiClient(t.app, null).post(`/api/checkout/${id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });

  it('keeps showing a link that was already settled (the receipt of a payment made before the block)', async () => {
    const m = await merchant();
    const s = await m.api.post('/v1/payment-sessions', { amount: 3_000, currency: 'usd' });
    const id = s.body.id as string;
    expect(
      (await new ApiClient(t.app, null).post(`/api/checkout/${id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN })).status,
    ).toBe(200);
    await blockIt(t, m.accountId);
    const page = await new ApiClient(t.app, null).get(`/api/checkout/${id}`);
    expect(page.status).toBe(200);
    expect(page.body.status).toBe('succeeded');
    expect(page.body.clientSecret).toBeNull();
    expect((await new ApiClient(t.app, null).get(`/api/checkout/${id}/status`)).body.status).toBe('succeeded');
  });
});

describe('a charge that is already in flight is still booked (webhooks are the truth)', () => {
  const deliver = async (event: object) => {
    const payload = JSON.stringify(event);
    const r = await ts.app.inject({
      method: 'POST',
      url: '/webhooks/stripe/test',
      headers: { 'content-type': 'application/json', 'stripe-signature': signPayload(payload, STRIPE_ENV.STRIPE_TEST_WEBHOOK_SECRET) },
      payload,
    });
    return r.statusCode;
  };

  it('books the payment and its ledger entries after the block; the customer cannot start a NEW charge; refunds still work', async () => {
    const m = await merchant(ts);
    const s = await m.api.post('/v1/payment-sessions', { amount: 10_000, currency: 'usd' });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const ref = (await ts.db.one<{ provider_ref: string }>('SELECT provider_ref FROM checkout_sessions WHERE id = ?', s.body.id))!
      .provider_ref;
    await blockIt(ts, m.accountId);

    // a new charge cannot be started: the page is withdrawn and the provider is not even asked for a client secret
    const retrievedBefore = fake.retrieved.length;
    expect((await new ApiClient(ts.app, null).get(`/api/checkout/${s.body.id}`)).status).toBe(404);
    expect(fake.retrieved.length).toBe(retrievedBefore);

    // the charge that was already running finishes: its result is booked
    const evt = stripeEvent(
      'payment_intent.succeeded',
      paymentIntent({ id: ref, amount: 10_000, currency: 'usd', paymentId: s.body.id, mode: 'test' }),
    );
    expect(await deliver(evt)).toBe(200);
    const p = await ts.db.one<{ status: string; net: number }>('SELECT status, net FROM payments WHERE id = ?', s.body.id);
    expect(p?.status).toBe('succeeded');
    const kinds = (await ts.db.all<{ type: string }>('SELECT type FROM ledger_entries WHERE ref_id = ? ORDER BY id', s.body.id)).map(
      (x) => x.type,
    );
    expect(kinds).toEqual(['payment', 'fee']);

    // ... and money can still go back to the customer
    const refund = await m.c.post(`/api/payments/${s.body.id}/refund`, {});
    expect(refund.status, JSON.stringify(refund.body)).toBe(200);
    expect(fake.refundsCreated.length).toBe(1);
  });
});

describe('races: a block and the work it must stop never interleave', () => {
  const gate = () => {
    let open!: () => void;
    const closed = new Promise<void>((r) => (open = r));
    return { open, closed };
  };

  it('a payout that arrives while a block is being committed waits for it and is refused; no payout, no ledger entry', async () => {
    const m = await merchant();
    await addLedger(t, m.accountId, 'test', 'USD', 100_000);
    const hold = gate();
    const locked = gate();
    // The block, in a transaction that is deliberately kept open (it holds the account row's lock).
    const blocker = t.db.tx(async () => {
      await t.db.run(
        'UPDATE accounts SET blocked_at = ?, blocked_by = ?, block_reason = ? WHERE id = ?',
        new Date().toISOString(),
        STAFF.id,
        REASON,
        m.accountId,
      );
      locked.open();
      await hold.closed;
    });
    await locked.closed;
    const payout = createPayout(t.app.ctx, {
      accountId: m.accountId,
      mode: 'test',
      currency: 'USD',
      amount: 10_000,
    }).then(
      () => 'created',
      (e: { code?: string }) => e.code,
    );
    await settle(); // the payout is now queued behind the lock
    hold.open();
    await blocker;
    expect(await payout).toBe('account_blocked');
    expect(await count('SELECT COUNT(*) AS n FROM payouts WHERE account_id = ?', m.accountId)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM ledger_entries WHERE account_id = ? AND type = 'payout'", m.accountId)).toBe(0);
  });

  it('a block that arrives while a payout is being created waits for it: the payout it did not overtake stays complete and consistent', async () => {
    const m = await merchant();
    await addLedger(t, m.accountId, 'test', 'USD', 100_000);
    const hold = gate();
    const inside = gate();
    const payout = t.db.tx(async () => {
      await t.db.run('SELECT id FROM accounts WHERE id = ? FOR UPDATE', m.accountId);
      inside.open();
      await hold.closed;
    });
    await inside.closed;
    const blocking = blockIt(t, m.accountId);
    await settle();
    expect(
      (await t.db.one<{ blocked_at: string | null }>('SELECT blocked_at FROM accounts WHERE id = ?', m.accountId))!.blocked_at,
    ).toBeNull(); // still waiting
    hold.open();
    await payout;
    expect((await blocking).blocked).toBe(true);
    expect(
      (await t.db.one<{ blocked_at: string | null }>('SELECT blocked_at FROM accounts WHERE id = ?', m.accountId))!.blocked_at,
    ).not.toBeNull();
  });

  it('many payout requests racing with a block: whatever got in did so before the block, and everything after it is refused', async () => {
    const m = await merchant();
    await addLedger(t, m.accountId, 'test', 'USD', 1_000_000);
    const results = await Promise.all([
      ...Array.from({ length: 6 }, () => m.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 })),
      blockIt(t, m.accountId),
      ...Array.from({ length: 6 }, () => m.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 })),
    ]);
    const payoutResults = results.filter((r): r is Awaited<ReturnType<typeof m.c.post>> => 'status' in (r as object));
    for (const r of payoutResults) expect([201, 403]).toContain(r.status);
    const created = payoutResults.filter((r) => r.status === 201).length;
    expect(await count('SELECT COUNT(*) AS n FROM payouts WHERE account_id = ?', m.accountId)).toBe(created);
    // the ledger agrees with the payouts: one debit each, nothing for a refused request
    expect(await count("SELECT COUNT(*) AS n FROM ledger_entries WHERE account_id = ? AND type = 'payout'", m.accountId)).toBe(created);
    // after the block has committed, every further request is refused
    expectBlocked(await m.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 }));
  });

  it('adding a payout account racing with a block cannot slip in afterwards', async () => {
    const u = await payoutReadyUser(t);
    const hold = gate();
    const locked = gate();
    const blocker = t.db.tx(async () => {
      await t.db.run(
        'UPDATE accounts SET blocked_at = ?, blocked_by = ?, block_reason = ? WHERE id = ?',
        new Date().toISOString(),
        STAFF.id,
        REASON,
        u.accountId,
      );
      locked.open();
      await hold.closed;
    });
    await locked.closed;
    const adding = addApprovedWallet(t, u.accountId, TRON_WALLET).then(
      () => 'added',
      (e: { code?: string }) => e.code,
    );
    await settle();
    hold.open();
    await blocker;
    expect(await adding).toBe('account_blocked');
    expect(await count('SELECT COUNT(*) AS n FROM bank_accounts WHERE account_id = ?', u.accountId)).toBe(0);
    void addPayoutAccount; // (the Settings flow itself is covered above)
  });
});
