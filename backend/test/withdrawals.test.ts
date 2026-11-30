import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUPPORT_EMAIL, base58Encode } from '@cashew/shared';
import { decryptField } from '../src/lib/crypto.js';
import { staffClient, stepUp, type TestStaff } from './admin-helpers.js';
import { FakeSender } from './fake-webhook-sender.js';
import {
  TRON_WALLET,
  addApprovedWallet,
  addLedger,
  mailsTo,
  makeApp,
  payoutReadyUser,
  setBrlRate,
  setEurRate,
  withdraw,
  type Client,
  type TestCtx,
} from './helpers.js';

/** Withdrawals in USDT (ADR-0017): the request, the terms, the fee, the minimum per currency, the staff desk and the ledger behind them. */
const sender = new FakeSender();
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp({}, { webhooks: { sender, dispatcher: { random: () => 0.5 } } });
});
afterAll(async () => {
  await t.app.close();
});

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const TX_TRON = 'ab'.repeat(32);
const WALLET_LABEL = 'Tron (TRC20) · TR7NHq…Lj6t';

/** A merchant who can withdraw: verified, two-factor on, an approved wallet and live funds. */
async function merchant(funds: { usd?: number; eur?: number; brl?: number } = { usd: 5_000_000 }) {
  const u = await payoutReadyUser(t);
  const wallet = await addApprovedWallet(t, u.accountId, TRON_WALLET);
  if (funds.usd) await addLedger(t, u.accountId, 'live', 'USD', funds.usd);
  if (funds.eur) await addLedger(t, u.accountId, 'live', 'EUR', funds.eur);
  if (funds.brl) await addLedger(t, u.accountId, 'live', 'BRL', funds.brl);
  return { ...u, walletId: wallet.id };
}
type M = Awaited<ReturnType<typeof merchant>>;
const live = (m: M, amount: number, currency: 'USD' | 'EUR' | 'BRL' = 'USD') => ({
  mode: 'live',
  currency,
  amount,
  payoutAccountId: m.walletId,
});
const balance = async (m: M, currency: 'USD' | 'EUR' | 'BRL') =>
  Number((await m.c.get('/api/balances?mode=live')).body.balances.find((b: { currency: string }) => b.currency === currency).available);
const ledgerOf = (id: string) =>
  t.db.all<{ amount: number; type: string }>('SELECT amount, type FROM ledger_entries WHERE ref_id = ? ORDER BY id', id);
const auditOf = (type: string, accountId: string) =>
  t.db.all<{ meta: string }>('SELECT meta FROM audit_log WHERE type = ? AND account_id = ? ORDER BY id', type, accountId);

let desk: { staff: TestStaff; c: Client };
beforeAll(async () => {
  desk = await staffClient(t, 'admin');
});

describe('requesting a withdrawal', () => {
  it('USD: the US$5.00 fee comes off the amount: US$100.00 asked → 95.00 USDT, and everything is frozen on the withdrawal', async () => {
    const m = await merchant();
    const before = await balance(m, 'USD');
    const r = await withdraw(t, m, live(m, 10_000));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      mode: 'live',
      currency: 'USD',
      amount: 10_000,
      status: 'pending',
      destination: WALLET_LABEL,
      network: 'tron',
      fee: 500,
      usdtAmount: 9_500,
      exchangeRate: null,
      txHash: null,
      failureReason: null,
    });
    expect(await balance(m, 'USD')).toBe(before - 10_000); // the WHOLE amount leaves the balance, fee included
    expect(await ledgerOf(r.body.id)).toEqual([{ amount: -10_000, type: 'payout' }]);

    // frozen on the row, with the address encrypted under THIS payout
    const row = (await t.db.one<Record<string, string | number | null>>('SELECT * FROM payouts WHERE id = ?', r.body.id))!;
    expect(row).toMatchObject({ fee: 500, usdt_amount: 9_500, fx_rate_ppm: 1_000_000, network: 'tron', status: 'pending', mode: 'live' });
    expect(String(row.address_enc)).toMatch(/^v2\./);
    expect(JSON.parse(decryptField(t.env.encryptionKey, String(row.address_enc), `payout:${r.body.id}`))).toEqual({
      address: TRON_WALLET.address,
    });
    expect(() => decryptField(t.env.encryptionKey, String(row.address_enc), `bank:${m.walletId}`)).toThrow(); // bound to the payout, not to the wallet
    expect(JSON.stringify(r.body)).not.toContain(TRON_WALLET.address);

    // the list shows the same, still without the address
    const list = (await m.c.get('/api/payouts?mode=live')).body.data;
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(TRON_WALLET.address);
  });

  it('EUR: converted at the staff rate, THEN the US$ fee comes off; the rate used is frozen on the withdrawal', async () => {
    const m = await merchant({ eur: 1_000_000 });
    await setEurRate(t, 1_085_000);
    const r = await withdraw(t, m, live(m, 10_000, 'EUR'));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    // €100.00 × 1.0850 = US$108.50, minus the US$5.00 fee = 103.50 USDT
    expect(r.body).toMatchObject({ currency: 'EUR', amount: 10_000, fee: 500, usdtAmount: 10_350, exchangeRate: '1.0850' });
    expect(await ledgerOf(r.body.id)).toEqual([{ amount: -10_000, type: 'payout' }]); // the EUR balance is debited in euros
    // a later rate does not touch it
    await setEurRate(t, 1_200_000);
    const again = await withdraw(t, m, live(m, 10_000, 'EUR'));
    expect(again.body).toMatchObject({ usdtAmount: 11_500, exchangeRate: '1.2000' });
    expect(
      (await m.c.get('/api/payouts?mode=live')).body.data.map((p: { id: string; exchangeRate: string }) => [p.id, p.exchangeRate]).sort(),
    ).toEqual(
      [
        [r.body.id, '1.0850'],
        [again.body.id, '1.2000'],
      ].sort(),
    );
    await setEurRate(t, 1_085_000);
  });

  it('BRL: converted at the BRL rate (never the euro one), THEN the US$ fee comes off; the rate is frozen on the withdrawal', async () => {
    const m = await merchant({ brl: 1_000_000 });
    await setEurRate(t, 1_085_000);
    await setBrlRate(t, 180_000);
    const r = await withdraw(t, m, live(m, 10_000, 'BRL'));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    // R$100.00 × 0.1800 = US$18.00, minus the US$5.00 fee = 13.00 USDT
    expect(r.body).toMatchObject({ currency: 'BRL', amount: 10_000, fee: 500, usdtAmount: 1_300, exchangeRate: '0.1800' });
    expect(await balance(m, 'BRL')).toBe(990_000); // the BRL balance is debited in reais
    expect(await ledgerOf(r.body.id)).toEqual([{ amount: -10_000, type: 'payout' }]);
    expect((await t.db.one<{ fx_rate_ppm: number }>('SELECT fx_rate_ppm FROM payouts WHERE id = ?', r.body.id))!.fx_rate_ppm).toBe(180_000);
    // a later rate does not touch it, and the euro rate never leaks into BRL
    await setBrlRate(t, 200_000);
    await setEurRate(t, 2_000_000);
    const again = await withdraw(t, m, live(m, 10_000, 'BRL'));
    expect(again.body).toMatchObject({ usdtAmount: 1_500, exchangeRate: '0.2000' });
    expect((await m.c.get('/api/payouts?mode=live')).body.data.find((p: { id: string }) => p.id === r.body.id)).toMatchObject({
      exchangeRate: '0.1800',
    });
    await setEurRate(t, 1_085_000);
    await setBrlRate(t, 180_000);
  });

  it('BRL without a rate is refused with a clear message even when the EUR rate is set; BRL has its own minimum', async () => {
    const m = await merchant({ usd: 500_000, brl: 500_000 });
    await setEurRate(t, 1_085_000);
    await setBrlRate(t, null);
    const brl = await withdraw(t, m, live(m, 10_000, 'BRL'));
    expect([brl.status, brl.body.error.code]).toEqual([409, 'fx_rate_unavailable']);
    expect(brl.body.error.message).toBe(
      'BRL balances cannot be withdrawn yet: the exchange rate has not been set. Please contact support.',
    );
    expect(await balance(m, 'BRL')).toBe(500_000);
    await setBrlRate(t, 180_000);
    const low = await withdraw(t, m, live(m, 9_999, 'BRL'));
    expect(low.body.error.message).toBe('The minimum withdrawal is R$100.00.');
    expect((await withdraw(t, m, live(m, 10_000, 'BRL'))).status).toBe(201);
  });

  it('EUR without a rate is refused with a clear message (never a guessed rate); USD does not need one', async () => {
    const m = await merchant({ usd: 500_000, eur: 500_000 });
    await setEurRate(t, null);
    const eur = await withdraw(t, m, live(m, 10_000, 'EUR'));
    expect([eur.status, eur.body.error.code]).toEqual([409, 'fx_rate_unavailable']);
    expect(eur.body.error.message).toMatch(/exchange rate has not been set/);
    expect(await balance(m, 'EUR')).toBe(500_000);
    expect((await withdraw(t, m, live(m, 10_000))).status).toBe(201);
    await setEurRate(t);
  });

  it('the minimum is US$100.00 / €100.00 in the balance’s OWN currency, on the amount asked for: below, at and above, for both', async () => {
    const m = await merchant({ usd: 1_000_000, eur: 1_000_000 });
    await setEurRate(t, 900_000); // €100.00 converts to LESS than US$100.00: the minimum is not about the converted value
    for (const [currency, label] of [
      ['USD', 'US$100.00'],
      ['EUR', '€100.00'],
    ] as const) {
      const below = await withdraw(t, m, live(m, 9_999, currency));
      expect([below.status, below.body.error.code], currency).toEqual([400, 'validation_error']);
      expect(below.body.error.message).toBe(`The minimum withdrawal is ${label}.`);
      expect(below.body.error.fields.amount).toBe(`The minimum withdrawal is ${label}`);
      const at = await withdraw(t, m, live(m, 10_000, currency));
      expect(at.status, `${currency} at the minimum: ${JSON.stringify(at.body)}`).toBe(201);
      const above = await withdraw(t, m, live(m, 10_001, currency));
      expect(above.status, `${currency} above`).toBe(201);
    }
    // exactly the minimum: US$100 → 95 USDT; €100 at 0.90 → US$90.00 − US$5.00 = 85 USDT
    const rows = await t.db.all<{ currency: string; amount: number; usdt_amount: number }>(
      'SELECT currency, amount, usdt_amount FROM payouts WHERE account_id = ? AND amount = 10000 ORDER BY currency',
      m.accountId,
    );
    expect(rows.map((r) => [r.currency, Number(r.usdt_amount)])).toEqual([
      ['EUR', 8_500],
      ['USD', 9_500],
    ]);
    await setEurRate(t);
  });

  it('staff change a minimum per currency: it applies to LATER requests only, and each currency has its own', async () => {
    const m = await merchant({ usd: 1_000_000, eur: 1_000_000 });
    const first = await withdraw(t, m, live(m, 10_000));
    expect(first.status).toBe(201);
    const set = await desk.c.put('/api/admin/payout-settings', {
      feeUsd: 500,
      minUsd: 20_000,
      minEur: 15_000,
      minBrl: 12_000,
      maxWithdrawalUsd: 5_000_000,
      maxDailyUsd: 10_000_000,
      walletCooloffHours: 0,
      securityPauseHours: 0,
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body).toMatchObject({ minUsd: 20_000, minEur: 15_000, minBrl: 12_000 });
    const usd = await withdraw(t, m, live(m, 19_999));
    expect(usd.body.error.message).toBe('The minimum withdrawal is US$200.00.');
    expect((await withdraw(t, m, live(m, 20_000))).status).toBe(201);
    const eur = await withdraw(t, m, live(m, 14_999, 'EUR'));
    expect(eur.body.error.message).toBe('The minimum withdrawal is €150.00.');
    expect((await withdraw(t, m, live(m, 15_000, 'EUR'))).status).toBe(201);
    // the one requested before the change is untouched
    expect((await m.c.get('/api/payouts?mode=live')).body.data.find((p: { id: string }) => p.id === first.body.id)).toMatchObject({
      amount: 10_000,
      status: 'pending',
    });
    expect((await m.c.get('/api/payouts/terms')).body).toMatchObject({ minUsd: 20_000, minEur: 15_000, minBrl: 12_000 });
    // back to the defaults
    await desk.c.put('/api/admin/payout-settings', {
      feeUsd: 500,
      minUsd: 10_000,
      minEur: 10_000,
      minBrl: 10_000,
      maxWithdrawalUsd: 5_000_000,
      maxDailyUsd: 10_000_000,
      walletCooloffHours: 0,
      securityPauseHours: 0,
    });
  });

  it('the fee is a snapshot: a platform or merchant fee change never touches a withdrawal already requested', async () => {
    const m = await merchant();
    const old = await withdraw(t, m, live(m, 10_000));
    expect(old.body.fee).toBe(500);
    const own = await desk.c.put(`/api/admin/merchants/${m.accountId}/payout-terms`, {
      feeUsd: 250,
      maxWithdrawalUsd: null,
      maxDailyUsd: null,
    });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.body.fee).toEqual({ overrideUsd: 250, defaultUsd: 500, effectiveUsd: 250 });
    const cheaper = await withdraw(t, m, live(m, 10_000));
    expect(cheaper.body).toMatchObject({ fee: 250, usdtAmount: 9_750 });
    expect((await m.c.get('/api/payouts?mode=live')).body.data.find((p: { id: string }) => p.id === old.body.id)).toMatchObject({
      fee: 500,
      usdtAmount: 9_500,
    });
    // another merchant is unaffected, and removing the override goes back to the platform's fee
    const other = await merchant();
    expect((await withdraw(t, other, live(other, 10_000))).body.fee).toBe(500);
    await desk.c.put(`/api/admin/merchants/${m.accountId}/payout-terms`, { feeUsd: null, maxWithdrawalUsd: null, maxDailyUsd: null });
    expect((await withdraw(t, m, live(m, 10_000))).body.fee).toBe(500);
    const meta = (await auditOf('admin.merchant.payout_terms_set', m.accountId)).map((a) => JSON.parse(a.meta));
    expect(meta).toHaveLength(2);
    expect(meta[0]).toMatchObject({ staffId: desk.staff.id, feeUsd: { from: null, to: 250 } });
  });

  it('refuses amounts that the fee would eat, and a changed fee between the preview and the request (409)', async () => {
    const m = await merchant();
    await desk.c.put(`/api/admin/merchants/${m.accountId}/payout-terms`, { feeUsd: 20_000, maxWithdrawalUsd: null, maxDailyUsd: null });
    const eaten = await withdraw(t, m, live(m, 10_000));
    expect([eaten.status, eaten.body.error.code]).toEqual([400, 'validation_error']);
    expect(eaten.body.error.message).toMatch(/larger than the withdrawal fee/);
    await desk.c.put(`/api/admin/merchants/${m.accountId}/payout-terms`, { feeUsd: null, maxWithdrawalUsd: null, maxDailyUsd: null });
    const stale = await withdraw(t, m, { ...live(m, 10_000), expectedUsdtAmount: 9_000 }); // the preview said 90.00, the fee is 5.00
    expect([stale.status, stale.body.error.code]).toEqual([409, 'conflict']);
    expect(stale.body.error.message).toMatch(/fee or the exchange rate changed/);
    expect((await withdraw(t, m, { ...live(m, 10_000), expectedUsdtAmount: 9_500 })).status).toBe(201);
  });

  it('e-mails the account owner on every request: the masked wallet, the amounts, the time and IP, and who to tell if it was not them', async () => {
    const m = await merchant();
    const r = await withdraw(t, m, live(m, 10_000));
    await settle();
    const mail = (await mailsTo(t, m.email)).find((x) => /Withdrawal requested/.test(x.subject))!;
    expect(mail, 'a request e-mail').toBeTruthy();
    for (const text of [mail.body, mail.html!]) {
      expect(text).toContain(WALLET_LABEL);
      expect(text).toContain('US$100.00');
      expect(text).toContain('US$5.00');
      expect(text).toContain('95.00 USDT');
      expect(text).toMatch(/UTC/);
      expect(text).toContain(SUPPORT_EMAIL);
      expect(text).toMatch(/not you/i);
      expect(text).not.toContain(TRON_WALLET.address);
    }
    expect(mail.html).toContain('/email-logo.png');
    void r;
  });

  it('test-mode withdrawals are simulated: no staff queue, no e-mail, and the ledger moves in the test balance only', async () => {
    const m = await merchant();
    await addLedger(t, m.accountId, 'test', 'USD', 100_000);
    const before = (await mailsTo(t, m.email)).length;
    const r = await m.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 20_000 });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ mode: 'test', fee: 500, usdtAmount: 19_500, destination: 'Test wallet (simulated)' });
    await settle();
    expect((await mailsTo(t, m.email)).length).toBe(before);
    const queue = await desk.c.get('/api/admin/withdrawals?status=pending');
    expect(queue.body.data.some((w: { id: string }) => w.id === r.body.id)).toBe(false); // only LIVE withdrawals reach staff
    expect((await desk.c.post(`/api/admin/withdrawals/${r.body.id}/start`)).status).toBe(404);
  });
});

describe('the staff desk', () => {
  async function requested(over: { amount?: number; currency?: 'USD' | 'EUR' } = {}) {
    const m = await merchant({ usd: 2_000_000, eur: 2_000_000 });
    const r = await withdraw(t, m, live(m, over.amount ?? 50_000, over.currency ?? 'USD'));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { m, id: r.body.id as string };
  }
  const events = (accountId: string, type: string) =>
    t.db.all<{ payload: string }>(
      'SELECT payload FROM webhook_events WHERE account_id = ? AND type = ? ORDER BY created_at, ctid',
      accountId,
      type,
    );

  it('lists the live queue oldest-first with the MASKED destination, a detail view, filters and search', async () => {
    const { m, id } = await requested();
    const q = await desk.c.get('/api/admin/withdrawals');
    expect(q.status).toBe(200);
    const w = q.body.data.find((x: { id: string }) => x.id === id);
    expect(w).toMatchObject({
      accountId: m.accountId,
      merchant: { email: m.email },
      status: 'pending',
      network: 'tron',
      destination: WALLET_LABEL,
      amount: 50_000,
      currency: 'USD',
      grossUsd: 50_000,
      fee: 500,
      usdtAmount: 49_500,
      exchangeRate: null,
      txHash: null,
    });
    expect(JSON.stringify(q.body)).not.toContain(TRON_WALLET.address);
    expect((await desk.c.get(`/api/admin/withdrawals/${id}`)).body.id).toBe(id);
    expect(
      (await desk.c.get(`/api/admin/withdrawals?q=${encodeURIComponent(m.email)}`)).body.data.map((x: { id: string }) => x.id),
    ).toContain(id);
    expect((await desk.c.get('/api/admin/withdrawals?network=solana')).body.data.some((x: { id: string }) => x.id === id)).toBe(false);
    expect((await desk.c.get('/api/admin/withdrawals?status=nope')).status).toBe(400);
    expect((await desk.c.get('/api/admin/withdrawals/po_AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404);
    expect((await desk.c.get('/api/admin/withdrawals/not-an-id')).status).toBe(404);
  });

  it('start → reveal the address (audited) → paid with the transaction hash: the merchant is told, the event goes out, the ledger does not move again', async () => {
    const { m, id } = await requested();
    const ledgerBefore = await ledgerOf(id);
    const started = await desk.c.post(`/api/admin/withdrawals/${id}/start`);
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(started.body).toMatchObject({ status: 'in_transit', processedBy: expect.any(String) });
    expect((await desk.c.post(`/api/admin/withdrawals/${id}/start`)).body.status).toBe('in_transit'); // idempotent
    expect(await auditOf('admin.withdrawal.started', m.accountId)).toHaveLength(1);

    // the address is revealed on request, once per call, and every reveal is an audit event WITHOUT the address in it
    const rev = await desk.c.post(`/api/admin/withdrawals/${id}/address`);
    expect(rev.body).toEqual({ network: 'tron', address: TRON_WALLET.address });
    const revealed = await auditOf('admin.withdrawal.address_revealed', m.accountId);
    expect(revealed).toHaveLength(1);
    expect(JSON.parse(revealed[0]!.meta)).toEqual({ staffId: desk.staff.id, payoutId: id, network: 'tron' });
    expect(revealed[0]!.meta).not.toContain(TRON_WALLET.address);

    const bad = await desk.c.post(`/api/admin/withdrawals/${id}/paid`, { txHash: `0x${TX_TRON}` }); // an EVM hash on Tron
    expect([bad.status, bad.body.error.fields.txHash]).toEqual([400, 'Not a valid transaction hash for this network']);
    const paid = await desk.c.post(`/api/admin/withdrawals/${id}/paid`, { txHash: TX_TRON.toUpperCase() });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body).toMatchObject({ status: 'paid', txHash: TX_TRON, processedBy: expect.any(String) });
    expect(await ledgerOf(id)).toEqual(ledgerBefore); // nothing moves again: the money already left the balance when it was requested

    // the same completion again is a no-op (one event, one e-mail); another hash is a conflict
    expect((await desk.c.post(`/api/admin/withdrawals/${id}/paid`, { txHash: TX_TRON })).status).toBe(200);
    const other = await desk.c.post(`/api/admin/withdrawals/${id}/paid`, { txHash: 'cd'.repeat(32) });
    expect([other.status, other.body.error.code]).toEqual([409, 'conflict']);
    expect((await events(m.accountId, 'payout.paid')).length + (await events(m.accountId, 'payout.failed')).length).toBe(0); // no endpoint subscribed: nothing queued

    await settle();
    const mail = (await mailsTo(t, m.email)).find((x) => /Your withdrawal was sent/.test(x.subject))!;
    expect(mail.body).toContain(TX_TRON);
    expect(mail.body).toContain('495.00 USDT');
    expect(mail.body).not.toContain(TRON_WALLET.address);
    expect((await mailsTo(t, m.email)).filter((x) => /Your withdrawal was sent/.test(x.subject))).toHaveLength(1);
    expect(await auditOf('admin.withdrawal.paid', m.accountId)).toHaveLength(1);
  });

  it('a transaction hash can pay only ONE withdrawal', async () => {
    const a = await requested();
    const b = await requested();
    expect((await desk.c.post(`/api/admin/withdrawals/${a.id}/paid`, { txHash: 'ef'.repeat(32) })).status).toBe(200);
    const dup = await desk.c.post(`/api/admin/withdrawals/${b.id}/paid`, { txHash: 'ef'.repeat(32) });
    expect([dup.status, dup.body.error.code]).toEqual([409, 'conflict']);
    expect(dup.body.error.message).toMatch(/already attached/);
    expect((await desk.c.get(`/api/admin/withdrawals/${b.id}`)).body.status).toBe('pending');
  });

  it('failed: the WHOLE amount, fee included, goes back to the balance (a second ledger entry), the reason reaches the merchant, repeating it is a no-op', async () => {
    const { m, id } = await requested();
    const before = await balance(m, 'USD');
    expect((await desk.c.post(`/api/admin/withdrawals/${id}/failed`, {})).status).toBe(400); // a reason is required
    const r = await desk.c.post(`/api/admin/withdrawals/${id}/failed`, { reason: 'The wallet address is not valid on this network.' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'failed', failureReason: 'The wallet address is not valid on this network.' });
    expect(await ledgerOf(id)).toEqual([
      { amount: -50_000, type: 'payout' },
      { amount: 50_000, type: 'payout' },
    ]);
    expect(await balance(m, 'USD')).toBe(before + 50_000);
    expect((await desk.c.post(`/api/admin/withdrawals/${id}/failed`, { reason: 'again' })).status).toBe(200);
    expect(await ledgerOf(id)).toHaveLength(2); // credited back once
    expect((await desk.c.post(`/api/admin/withdrawals/${id}/paid`, { txHash: TX_TRON })).status).toBe(409); // a failed one cannot be completed
    expect((await m.c.get('/api/payouts?mode=live')).body.data[0]).toMatchObject({
      status: 'failed',
      failureReason: 'The wallet address is not valid on this network.',
    });
    await settle();
    const mail = (await mailsTo(t, m.email)).find((x) => /could not be sent/.test(x.subject))!;
    expect(mail.body).toContain('The wallet address is not valid on this network.');
    expect(mail.body).toMatch(/back in your balance/);
  });

  it('a paid withdrawal cannot be failed or restarted; a failed one cannot be started', async () => {
    const a = await requested();
    await desk.c.post(`/api/admin/withdrawals/${a.id}/paid`, { txHash: '12'.repeat(32) });
    expect((await desk.c.post(`/api/admin/withdrawals/${a.id}/failed`, { reason: 'x' })).status).toBe(409);
    expect((await desk.c.post(`/api/admin/withdrawals/${a.id}/start`)).status).toBe(409);
    const b = await requested();
    await desk.c.post(`/api/admin/withdrawals/${b.id}/failed`, { reason: 'x' });
    expect((await desk.c.post(`/api/admin/withdrawals/${b.id}/start`)).status).toBe(409);
  });

  it('the merchant can cancel while it is pending (everything goes back); not once staff started it', async () => {
    const { m, id } = await requested();
    const before = await balance(m, 'USD');
    await reauthAndCode(m);
    const c1 = await m.c.post(`/api/payouts/${id}/cancel`, { totpCode: await codeFor(m) });
    expect(c1.status, JSON.stringify(c1.body)).toBe(200);
    expect(c1.body.status).toBe('canceled');
    expect(await balance(m, 'USD')).toBe(before + 50_000);
    expect(await ledgerOf(id)).toEqual([
      { amount: -50_000, type: 'payout' },
      { amount: 50_000, type: 'payout' },
    ]);
    expect((await desk.c.post(`/api/admin/withdrawals/${id}/start`)).status).toBe(409); // canceled: staff cannot start it

    const two = await requested();
    await desk.c.post(`/api/admin/withdrawals/${two.id}/start`);
    await reauthAndCode(two.m);
    const late = await two.m.c.post(`/api/payouts/${two.id}/cancel`, { totpCode: await codeFor(two.m) });
    expect([late.status, late.body.error.code]).toEqual([409, 'conflict']);
    expect(late.body.error.message).toMatch(/already being processed/);
    await settle();
    expect((await mailsTo(t, m.email)).some((x) => /Your withdrawal was canceled/.test(x.subject))).toBe(true);
  });

  it('webhooks: payout.paid and payout.failed carry the network, the fee, the USDT amount and the hash, never the address', async () => {
    const m = await merchant({ usd: 1_000_000 });
    const hook = await m.c.post('/api/developers/webhooks', {
      url: 'https://hooks.example.com/cashew',
      events: ['payout.paid', 'payout.failed'],
      mode: 'live',
    });
    expect(hook.status, JSON.stringify(hook.body)).toBe(201);
    const a = (await withdraw(t, m, live(m, 20_000))).body.id as string;
    const b = (await withdraw(t, m, live(m, 30_000))).body.id as string;
    await desk.c.post(`/api/admin/withdrawals/${a}/paid`, { txHash: '34'.repeat(32) });
    await desk.c.post(`/api/admin/withdrawals/${b}/failed`, { reason: 'Rejected by the network.' });
    const paid = JSON.parse((await events(m.accountId, 'payout.paid'))[0]!.payload).data.object;
    expect(paid).toMatchObject({
      object: 'payout',
      id: a,
      status: 'paid',
      mode: 'live',
      amount: 20_000,
      fee: 500,
      usdtAmount: 19_500,
      network: 'tron',
      txHash: '34'.repeat(32),
      destination: WALLET_LABEL,
    });
    const failed = JSON.parse((await events(m.accountId, 'payout.failed'))[0]!.payload).data.object;
    expect(failed).toMatchObject({ id: b, status: 'failed', failureReason: 'Rejected by the network.' });
    for (const e of await t.db.all<{ payload: string }>('SELECT payload FROM webhook_events WHERE account_id = ?', m.accountId))
      expect(e.payload).not.toContain(TRON_WALLET.address);
  });

  it('two decisions at once (paid vs failed): exactly one stands, and the ledger agrees with it', async () => {
    const { m, id } = await requested();
    const before = await balance(m, 'USD');
    const other = await staffClient(t, 'reviewer');
    const [x, y] = await Promise.all([
      desk.c.post(`/api/admin/withdrawals/${id}/paid`, { txHash: '56'.repeat(32) }),
      other.c.post(`/api/admin/withdrawals/${id}/failed`, { reason: 'Nope.' }),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    const final = (await desk.c.get(`/api/admin/withdrawals/${id}`)).body.status;
    expect(final).toBe(x.status === 200 ? 'paid' : 'failed');
    expect(await balance(m, 'USD')).toBe(final === 'failed' ? before + 50_000 : before);
    expect(await ledgerOf(id)).toHaveLength(final === 'failed' ? 2 : 1);
  });

  it('roles: support reads only; a reviewer processes (with a fresh code); only an admin changes the terms; nothing without a staff session', async () => {
    const { id } = await requested();
    const support = await staffClient(t, 'support');
    const reviewer = await staffClient(t, 'reviewer');
    expect((await support.c.get('/api/admin/withdrawals')).status).toBe(200);
    expect((await support.c.get('/api/admin/payout-settings')).status).toBe(200);
    for (const [path, body] of [
      [`/withdrawals/${id}/start`, {}],
      [`/withdrawals/${id}/paid`, { txHash: TX_TRON }],
      [`/withdrawals/${id}/failed`, { reason: 'x' }],
      [`/withdrawals/${id}/address`, {}],
    ] as const)
      expect((await support.c.post(`/api/admin${path}`, body)).status, path).toBe(403);
    // a reviewer: step-up needed
    await t.db.run('UPDATE staff_sessions SET step_up_at = NULL WHERE staff_id = ?', reviewer.staff.id);
    expect((await reviewer.c.post(`/api/admin/withdrawals/${id}/start`)).body.error.code).toBe('recent_auth_required');
    expect((await reviewer.c.post(`/api/admin/withdrawals/${id}/address`)).body.error.code).toBe('recent_auth_required');
    await stepUp(t, reviewer.c, reviewer.staff);
    expect((await reviewer.c.post(`/api/admin/withdrawals/${id}/start`)).status).toBe(200);
    // the terms: admin only
    const body = {
      feeUsd: 500,
      minUsd: 10_000,
      minEur: 10_000,
      minBrl: 10_000,
      maxWithdrawalUsd: 5_000_000,
      maxDailyUsd: 10_000_000,
      walletCooloffHours: 0,
      securityPauseHours: 0,
    };
    expect((await reviewer.c.put('/api/admin/payout-settings', body)).status).toBe(403);
    expect((await support.c.put('/api/admin/payout-settings', body)).status).toBe(403);
    expect(
      (
        await reviewer.c.put(`/api/admin/merchants/acct_AAAAAAAAAAAAAAAAAAAAAA/payout-terms`, {
          feeUsd: 1,
          maxWithdrawalUsd: null,
          maxDailyUsd: null,
        })
      ).status,
    ).toBe(403);
    expect((await desk.c.put('/api/admin/payout-settings', body)).status).toBe(200);
    const anon = await t.app.inject({ method: 'GET', url: '/api/admin/withdrawals' });
    expect(anon.statusCode).toBe(401);
  });

  it('settings are validated (strict, bounded) and audited with before and after; a rate can be set but not cleared', async () => {
    const ok = {
      feeUsd: 500,
      minUsd: 10_000,
      minEur: 10_000,
      minBrl: 10_000,
      maxWithdrawalUsd: 5_000_000,
      maxDailyUsd: 10_000_000,
      walletCooloffHours: 0,
      securityPauseHours: 0,
    };
    for (const bad of [
      { ...ok, feeUsd: -1 },
      { ...ok, feeUsd: 100_001 },
      { ...ok, feeUsd: 5.5 },
      { ...ok, minUsd: 99 },
      { ...ok, minEur: 1_000_001 },
      { ...ok, eurUsdRatePpm: 99_999 },
      { ...ok, eurUsdRatePpm: 10_000_001 },
      { ...ok, eurUsdRatePpm: null },
      { ...ok, maxWithdrawalUsd: 5_000_000, maxDailyUsd: 4_000_000 }, // the day cannot allow less than one withdrawal
      { ...ok, walletCooloffHours: 721 },
      { ...ok, securityPauseHours: -1 },
      { ...ok, extra: 1 },
      { feeUsd: 500 },
    ])
      expect((await desk.c.put('/api/admin/payout-settings', bad)).status, JSON.stringify(bad)).toBe(400);
    for (const bad of [
      { ...ok, minBrl: 99 },
      { ...ok, minBrl: 1_000_001 },
      { ...ok, brlUsdRatePpm: 9_999 },
      { ...ok, brlUsdRatePpm: 10_000_001 },
      { ...ok, brlUsdRatePpm: null },
      {
        feeUsd: 500,
        minUsd: 10_000,
        minEur: 10_000,
        maxWithdrawalUsd: 5_000_000,
        maxDailyUsd: 10_000_000,
        walletCooloffHours: 0,
        securityPauseHours: 0,
      }, // no minBrl
    ])
      expect((await desk.c.put('/api/admin/payout-settings', bad)).status, JSON.stringify(bad)).toBe(400);
    const brlSet = await desk.c.put('/api/admin/payout-settings', { ...ok, brlUsdRatePpm: 190_000 });
    expect(brlSet.body).toMatchObject({ brlUsdRatePpm: 190_000, minBrl: 10_000 });
    expect((await desk.c.put('/api/admin/payout-settings', ok)).body.brlUsdRatePpm).toBe(190_000); // no rate in the body: it stays
    await setBrlRate(t);
    const set = await desk.c.put('/api/admin/payout-settings', { ...ok, eurUsdRatePpm: 1_100_000 });
    expect(set.body).toMatchObject({ eurUsdRatePpm: 1_100_000, rateUpdatedAt: expect.any(String) });
    const kept = await desk.c.put('/api/admin/payout-settings', ok); // no rate in the body: the rate stays
    expect(kept.body.eurUsdRatePpm).toBe(1_100_000);
    expect(kept.body.rateUpdatedAt).toBe(set.body.rateUpdatedAt);
    const last = (
      await t.db.all<{ meta: string }>("SELECT meta FROM audit_log WHERE type = 'admin.payout_settings.updated' ORDER BY id DESC LIMIT 2")
    ).map((r) => JSON.parse(r.meta));
    expect(last[1]).toMatchObject({ staffId: desk.staff.id, eurUsdRatePpm: { from: expect.anything(), to: 1_100_000 } });
    await setEurRate(t);
  });
});

// ── helpers for the merchant-side cancel (it needs a fresh password confirmation and a fresh authenticator code) ──
async function reauthAndCode(m: M) {
  const { reauth } = await import('./helpers.js');
  await reauth(m.c, m.password);
}
async function codeFor(m: M) {
  const { freshTotp } = await import('./helpers.js');
  return freshTotp(t, m.email, m.secret);
}
void base58Encode;
