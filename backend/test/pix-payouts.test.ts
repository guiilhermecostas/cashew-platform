import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PIX_OUT_DEFAULTS } from '@cashew/shared';
import { decryptField } from '../src/lib/crypto.js';
import { staffClient, stepUp, type TestStaff } from './admin-helpers.js';
import { FakeSender } from './fake-webhook-sender.js';
import { addLedger, freshTotp, makeApp, reauth, setBrlRate, type Client, type TestCtx } from './helpers.js';
import { createPixPayout, pixRequestHash } from '../src/modules/pix-out/create.js';
import { CPF_DIGITS, balanceOf, idemKey, pixMerchant, pixSetup, pixWithdraw, type PixMerchant } from './pix-out-helpers.js';

/**
 * Withdrawals to a Pix KEY from the dashboard (ADR-0034): the amount arithmetic, the debit, the ledger, the balance check, idempotency, the limits, the approval
 * of large amounts, the waiting periods, the lifecycle staff drive, and what the database refuses on its own. Written to break it.
 */
const sender = new FakeSender();
let t: TestCtx;
let desk: { staff: TestStaff; c: Client };
beforeAll(async () => {
  t = await makeApp({}, { webhooks: { sender, dispatcher: { random: () => 0.5 } } });
  await pixSetup(t);
  desk = await staffClient(t, 'admin');
});
afterAll(async () => {
  await t.app.close();
});

const E2E = 'E00360305202611301200AbCdEfGhIjK'; // E + 8 digits (ISPB) + 12 (YYYYMMDDHHmm) + 11 alphanumeric = 32
const e2e = (n: number) => `E00360305202611301200${String(n).padStart(11, '0')}`;
const LABEL = 'Pix · CPF · •••.982.247-••';
const ledgerOf = (id: string) =>
  t.db.all<{ amount: number; type: string }>('SELECT amount, type FROM ledger_entries WHERE ref_id = ? ORDER BY id', id);
const rowOf = (id: string) => t.db.one<Record<string, string | number | boolean | null>>('SELECT * FROM payouts WHERE id = ?', id);
const auditOf = (type: string, accountId: string) =>
  t.db.all<{ meta: string }>('SELECT meta FROM audit_log WHERE type = ? AND account_id = ? ORDER BY id', type, accountId);
const setPix = (sql: string, ...p: (string | number | null)[]) => t.db.run(`UPDATE payout_settings SET ${sql} WHERE id = 1`, ...p);
const resetPix = () =>
  setPix(
    'pix_fee = ?, pix_min = ?, pix_max_transfer = ?, pix_max_daily = ?, pix_max_per_hour = ?, pix_approval_threshold = ?, pix_out_cooloff_hours = 0, wallet_cooloff_hours = 0, security_pause_hours = 0',
    PIX_OUT_DEFAULTS.fee,
    PIX_OUT_DEFAULTS.min,
    PIX_OUT_DEFAULTS.maxPerTransfer,
    PIX_OUT_DEFAULTS.maxDaily,
    PIX_OUT_DEFAULTS.maxPerHour,
    PIX_OUT_DEFAULTS.approvalThreshold,
  );
const staffDo = async (path: string, body: object = {}) => {
  await stepUp(t, desk.c, desk.staff);
  return desk.c.post(`/api/admin${path}`, body);
};

describe('requesting a Pix withdrawal', () => {
  it('debits EXACTLY amount + fee (integer centavos), once, and freezes the terms on the withdrawal', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const r = await pixWithdraw(t, m, 50_000); // the recipient must receive R$ 500.00
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      mode: 'live',
      currency: 'BRL',
      status: 'pending',
      amount: 50_300, // R$ 500.00 + the R$ 3.00 flat fee leave the balance
      fee: 300,
      netAmount: 50_000,
      rail: 'pix',
      pixKeyType: 'cpf',
      destination: LABEL,
      source: 'dashboard',
      network: null,
      usdtAmount: 0,
      exchangeRate: null,
      txHash: null,
      endToEndId: null,
      awaitingApproval: false,
    });
    expect(await balanceOf(m.c)).toBe(1_000_000 - 50_300);
    expect(await ledgerOf(r.body.id)).toEqual([{ amount: -50_300, type: 'payout' }]);

    const row = (await rowOf(r.body.id))!;
    expect(row).toMatchObject({ rail: 'pix', fee: 300, net_amount: 50_000, amount: 50_300, fx_rate_ppm: 1_000_000, needs_approval: false });
    // the key is encrypted under THIS withdrawal, never in the clear anywhere a person or an API can read it
    expect(JSON.parse(decryptField(t.env.encryptionKey, String(row.address_enc), `payout:${r.body.id}`))).toEqual({ address: CPF_DIGITS });
    expect(() => decryptField(t.env.encryptionKey, String(row.address_enc), `bank:${m.keyId}`)).toThrow();
    const wire = JSON.stringify([r.body, (await m.c.get('/api/payouts?mode=live')).body]);
    expect(wire).not.toContain(CPF_DIGITS);
    expect(JSON.stringify(row)).not.toContain(CPF_DIGITS);

    // a later fee never touches it
    await setPix('pix_fee = 900');
    expect((await m.c.get('/api/payouts?mode=live')).body.data[0]).toMatchObject({ amount: 50_300, fee: 300, netAmount: 50_000 });
    await resetPix();
  });

  it('the balance is checked to the centavo: exactly enough works, one centavo short is refused and writes nothing', async () => {
    const m = await pixMerchant(t, 20_300 + 20_299);
    const first = await pixWithdraw(t, m, 20_000); // total 20,300
    expect(first.status).toBe(201);
    expect(await balanceOf(m.c)).toBe(20_299);
    const short = await pixWithdraw(t, m, 20_000); // needs 20,300: one centavo short
    expect(short.status).toBe(409);
    expect(short.body.error.code).toBe('insufficient_funds');
    expect(await balanceOf(m.c)).toBe(20_299);
    expect(await t.db.all("SELECT 1 FROM payouts WHERE account_id = ? AND rail = 'pix'", m.accountId)).toHaveLength(1);
    const exact = await pixWithdraw(t, m, 19_999); // total 20,299: every centavo that is left
    expect(exact.status, JSON.stringify(exact.body)).toBe(201);
    expect(await balanceOf(m.c)).toBe(0);
    expect((await pixWithdraw(t, m, 1_000)).body.error.code).toBe('insufficient_funds'); // nothing left
  });

  it('funds that are not available yet are not spendable (the settlement delay is respected)', async () => {
    const m = await pixMerchant(t, 0);
    await addLedger(t, m.accountId, 'live', 'BRL', 100_000, new Date(Date.now() + 3 * 86_400_000));
    const r = await pixWithdraw(t, m, 10_000);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('insufficient_funds');
  });

  it.each([
    ['zero', 0],
    ['negative', -5_000],
    ['a fraction of a centavo', 1_000.5],
    ['below the schema minimum', 99],
    ['absurdly large', 1e15],
    ['a string', '10000'],
    ['NaN as null', null],
  ])('refuses an amount that is %s', async (_n, amount) => {
    const m = await pixMerchant(t, 1_000_000);
    const r = await pixWithdraw(t, m, amount as number);
    expect(r.status).toBe(400);
    expect(await balanceOf(m.c)).toBe(1_000_000);
  });

  it('the smallest amount a recipient can receive is enforced and told in reais', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const r = await pixWithdraw(t, m, 999); // minimum R$ 10.00
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/R\$\s?10[.,]00/);
    expect((await pixWithdraw(t, m, 1_000)).status).toBe(201);
  });

  it('a Pix key cannot be used as a USDT wallet, and BRL via Pix needs a Pix key of the same account', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const other = await pixMerchant(t, 0);
    await setBrlRate(t);
    const foreign = await pixWithdraw(t, m, 10_000, { payoutAccountId: other.keyId });
    expect(foreign.status).toBe(404); // another merchant's key is exactly "not found" (and, before the authenticator code is right, indistinguishable from any other id)
    const usdt = await pixWithdraw(t, m, 10_000, { rail: 'usdt' });
    expect(usdt.status).toBe(400);
    const usd = await pixWithdraw(t, m, 10_000, { currency: 'USD' });
    expect(usd.status).toBe(400);
    expect(await balanceOf(m.c)).toBe(1_000_000);
  });

  it('what the merchant was shown must be what is charged (expectedTotal)', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const stale = await pixWithdraw(t, m, 10_000, { expectedTotal: 10_100 }); // shown with an old R$ 1.00 fee
    expect(stale.status).toBe(409);
    expect(await balanceOf(m.c)).toBe(1_000_000);
    expect((await pixWithdraw(t, m, 10_000, { expectedTotal: 10_300 })).status).toBe(201);
  });

  it('a live request needs a fresh authenticator code; a replayed or wrong one moves nothing', async () => {
    const m = await pixMerchant(t, 1_000_000);
    await reauth(m.c, m.password);
    const code = await freshTotp(t, m.email, m.secret);
    const body = { mode: 'live', currency: 'BRL', amount: 10_000, payoutAccountId: m.keyId, totpCode: code };
    const wrong = await m.c.post('/api/payouts', { ...body, totpCode: code === '000000' ? '111111' : '000000' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('code_invalid');
    const none = await m.c.post('/api/payouts', { mode: 'live', currency: 'BRL', amount: 10_000, payoutAccountId: m.keyId });
    expect(none.status).toBe(400);
    expect((await m.c.post('/api/payouts', body)).status).toBe(201);
    await reauth(m.c, m.password);
    const replay = await m.c.post('/api/payouts', body); // the same code again, a new Idempotency-Key
    expect(replay.status).toBe(400);
    expect(replay.body.error.code).toBe('code_invalid');
    expect(await balanceOf(m.c)).toBe(1_000_000 - 10_300);
  });

  it('a key that is still in review, or was rejected, cannot receive a live withdrawal', async () => {
    const m = await pixMerchant(t, 1_000_000);
    await t.admin.run("UPDATE bank_accounts SET status = 'in_review' WHERE id = ?", m.keyId);
    const r = await pixWithdraw(t, m, 10_000);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('payout_account_not_approved');
    expect(await balanceOf(m.c)).toBe(1_000_000);
  });
});

describe('idempotency: never two withdrawals for one request', () => {
  it('the same Idempotency-Key and request returns the FIRST withdrawal (200, replayed) and debits once', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const key = idemKey();
    const a = await pixWithdraw(t, m, 10_000, {}, { 'idempotency-key': key });
    const b = await pixWithdraw(t, m, 10_000, {}, { 'idempotency-key': key });
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body.id).toBe(a.body.id);
    expect(await balanceOf(m.c)).toBe(1_000_000 - 10_300);
    expect(await t.db.all("SELECT 1 FROM ledger_entries WHERE account_id = ? AND type = 'payout'", m.accountId)).toHaveLength(1);
  });

  it('the same key for a DIFFERENT request is a conflict (409), and nothing moves', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const key = idemKey();
    expect((await pixWithdraw(t, m, 10_000, {}, { 'idempotency-key': key })).status).toBe(201);
    const other = await pixWithdraw(t, m, 20_000, {}, { 'idempotency-key': key });
    expect(other.status).toBe(409);
    expect(other.body.error.code).toBe('idempotency_conflict');
    expect(await balanceOf(m.c)).toBe(1_000_000 - 10_300);
  });

  it('a request without an Idempotency-Key, or with a malformed one, is refused', async () => {
    const m = await pixMerchant(t, 1_000_000);
    await reauth(m.c, m.password);
    const body = {
      mode: 'live',
      currency: 'BRL',
      amount: 10_000,
      payoutAccountId: m.keyId,
      totpCode: await freshTotp(t, m.email, m.secret),
    };
    const none = await m.c.req('POST', '/api/payouts', body, { 'idempotency-key': '' });
    expect(none.status).toBe(400);
    const short = await m.c.req('POST', '/api/payouts', body, { 'idempotency-key': 'abc' });
    expect(short.status).toBe(400);
    expect(await balanceOf(m.c)).toBe(1_000_000);
  });

  it('a repeated recipient and amount under ANOTHER key within two minutes is a probable duplicate', async () => {
    const m = await pixMerchant(t, 1_000_000);
    expect((await pixWithdraw(t, m, 10_000)).status).toBe(201);
    const dup = await pixWithdraw(t, m, 10_000); // a new Idempotency-Key, the same key and amount
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('duplicate_payout');
    expect((await pixWithdraw(t, m, 10_001)).status).toBe(201); // a different amount is a different request
    expect(await balanceOf(m.c)).toBe(1_000_000 - 10_300 - 10_301);
  });
});

describe('concurrency: two requests can never spend the same money', () => {
  it('parallel withdrawals that together exceed the balance: only what fits is debited, the balance never goes below zero', async () => {
    const m = await pixMerchant(t, 100_000);
    // each needs about 30,300 in total: three fit, the other five cannot
    const nets = [30_000, 30_001, 30_002, 30_003, 30_004, 30_005, 30_006, 30_007];
    const results = await Promise.allSettled(
      nets.map((net) =>
        createPixPayout(t.app.ctx, {
          accountId: m.accountId,
          mode: 'live',
          net,
          destination: { via: 'account', payoutAccountId: m.keyId },
          source: 'dashboard',
          idempotencyKey: idemKey(),
          requestHash: pixRequestHash(t.env, { mode: 'live', net, destination: `account:${m.keyId}` }),
        }),
      ),
    );
    const ok = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof createPixPayout>>> => r.status === 'fulfilled');
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(3);
    expect(refused).toHaveLength(5);
    for (const r of refused) expect(r.reason).toMatchObject({ code: 'insufficient_funds' });
    const debited = ok.reduce((n, r) => n + Number(r.value.row.amount), 0);
    expect(await balanceOf(m.c)).toBe(100_000 - debited);
    expect(100_000 - debited).toBeGreaterThanOrEqual(0);
    expect(await t.db.all("SELECT 1 FROM ledger_entries WHERE account_id = ? AND type = 'payout'", m.accountId)).toHaveLength(3);
  });

  it('a stream of mixed requests keeps the books exact: balance = funds - every debit + every credit-back, never negative', async () => {
    const m = await pixMerchant(t, 400_000);
    await setPix('pix_max_per_hour = 1000, pix_max_daily = 99999999');
    const nets = Array.from({ length: 30 }, (_, i) => 5_000 + i * 7);
    const results = await Promise.allSettled(
      nets.map((net) =>
        createPixPayout(t.app.ctx, {
          accountId: m.accountId,
          mode: 'live',
          net,
          destination: { via: 'account', payoutAccountId: m.keyId },
          source: 'dashboard',
          idempotencyKey: idemKey(),
          requestHash: pixRequestHash(t.env, { mode: 'live', net, destination: `account:${m.keyId}` }),
        }),
      ),
    );
    const created = results
      .filter((r) => r.status === 'fulfilled')
      .map((r) => (r as PromiseFulfilledResult<{ row: { id: string } }>).value.row.id);
    // fail every third one: its whole amount comes back once
    for (const [i, id] of created.entries()) if (i % 3 === 0) await staffDo(`/withdrawals/${id}/failed`, { reason: 'test' });
    const sum = (await t.db.one<{ n: number }>(
      "SELECT COALESCE(SUM(amount),0) AS n FROM ledger_entries WHERE account_id = ? AND mode = 'live' AND currency = 'BRL'",
      m.accountId,
    ))!.n;
    expect(Number(sum)).toBe(await balanceOf(m.c));
    const expected =
      400_000 -
      (
        await t.db.all<{ amount: number; status: string }>(
          "SELECT amount, status FROM payouts WHERE account_id = ? AND rail = 'pix'",
          m.accountId,
        )
      )
        .filter((p) => p.status !== 'failed' && p.status !== 'canceled')
        .reduce((n, p) => n + Number(p.amount), 0);
    expect(await balanceOf(m.c)).toBe(expected);
    expect(await balanceOf(m.c)).toBeGreaterThanOrEqual(0);
    await resetPix();
  });

  it('parallel requests of ONE idempotency key create one withdrawal', async () => {
    const m = await pixMerchant(t, 1_000_000);
    await reauth(m.c, m.password);
    const code = await freshTotp(t, m.email, m.secret);
    const key = idemKey();
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        m.c.post(
          '/api/payouts',
          { mode: 'live', currency: 'BRL', amount: 10_000, payoutAccountId: m.keyId, totpCode: code },
          { 'idempotency-key': key },
        ),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await t.db.all("SELECT 1 FROM payouts WHERE account_id = ? AND rail = 'pix'", m.accountId)).toHaveLength(1);
    expect(await balanceOf(m.c)).toBe(1_000_000 - 10_300);
  });
});

describe('limits and waiting periods', () => {
  it('one transfer above the limit is refused (the TOTAL debited counts); the 24-hour limit counts what is pending', async () => {
    const m = await pixMerchant(t, 5_000_000);
    await setPix('pix_max_transfer = 20_000, pix_max_daily = 30_000');
    const big = await pixWithdraw(t, m, 19_800); // 19,800 + 300 = 20,100 > 20,000
    expect(big.status).toBe(403);
    expect(big.body.error.code).toBe('withdrawal_limit_exceeded');
    expect((await pixWithdraw(t, m, 19_700)).status).toBe(201); // 20,000 exactly
    const second = await pixWithdraw(t, m, 9_800); // 10,100 more would pass 30,000 in 24 hours
    expect(second.status).toBe(403);
    expect(second.body.error.code).toBe('withdrawal_limit_exceeded');
    expect(await balanceOf(m.c)).toBe(5_000_000 - 20_000);
    await resetPix();
  });

  it('too many requests in one hour are refused (429)', async () => {
    const m = await pixMerchant(t, 5_000_000);
    await setPix('pix_max_per_hour = 2');
    expect((await pixWithdraw(t, m, 10_000)).status).toBe(201);
    expect((await pixWithdraw(t, m, 10_001)).status).toBe(201);
    const third = await pixWithdraw(t, m, 10_002);
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('pix_velocity_exceeded');
    await resetPix();
  });

  it('a Pix key approved a moment ago waits before it can receive money (anti-takeover)', async () => {
    const m = await pixMerchant(t, 1_000_000);
    await setPix('wallet_cooloff_hours = 24');
    const r = await pixWithdraw(t, m, 10_000);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('pix_key_cooling_off');
    await t.admin.run(
      'UPDATE bank_accounts SET reviewed_at = ? WHERE id = ?',
      new Date(Date.now() - 25 * 3_600_000).toISOString(),
      m.keyId,
    );
    expect((await pixWithdraw(t, m, 10_000)).status).toBe(201);
    await resetPix();
  });

  it('a recent password or two-factor change pauses Pix withdrawals too', async () => {
    const m = await pixMerchant(t, 1_000_000);
    await setPix('security_pause_hours = 24');
    const r = await pixWithdraw(t, m, 10_000);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('withdrawals_paused');
    expect(await balanceOf(m.c)).toBe(1_000_000);
    await resetPix();
  });

  it('a blocked account moves nothing', async () => {
    const m = await pixMerchant(t, 1_000_000);
    await t.admin.run(
      'UPDATE accounts SET blocked_at = ?, blocked_by = ?, block_reason = ? WHERE id = ?',
      new Date().toISOString(),
      desk.staff.id,
      'test',
      m.accountId,
    );
    const r = await pixWithdraw(t, m, 10_000);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('account_blocked');
    await t.admin.run('UPDATE accounts SET blocked_at = NULL, blocked_by = NULL, block_reason = NULL WHERE id = ?', m.accountId);
  });
});

describe('a large withdrawal waits for a staff approval', () => {
  async function large(): Promise<{ m: PixMerchant; id: string }> {
    const m = await pixMerchant(t, 5_000_000);
    await setPix('pix_approval_threshold = 100_000');
    const r = await pixWithdraw(t, m, 150_000);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.awaitingApproval).toBe(true);
    await resetPix();
    return { m, id: r.body.id as string };
  }

  it('cannot be started, paid or have its key revealed before it is approved; once approved it can', async () => {
    const { m, id } = await large();
    const start = await staffDo(`/withdrawals/${id}/start`);
    expect(start.status).toBe(409);
    expect(start.body.error.code).toBe('approval_required');
    expect((await staffDo(`/withdrawals/${id}/paid`, { endToEndId: E2E })).status).toBe(409);
    expect((await staffDo(`/withdrawals/${id}/address`)).status).toBe(409);
    expect((await rowOf(id))!.status).toBe('pending');

    const approved = await staffDo(`/withdrawals/${id}/approve`);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ needsApproval: true, rail: 'pix' });
    expect(approved.body.approvedAt).toBeTruthy();
    expect((await staffDo(`/withdrawals/${id}/approve`)).status).toBe(200); // repeating it is a no-op
    expect(await auditOf('admin.withdrawal.approved', m.accountId)).toHaveLength(1);

    const reveal = await staffDo(`/withdrawals/${id}/address`);
    expect(reveal.body).toMatchObject({ address: CPF_DIGITS, pixKeyType: 'cpf', network: null });
    expect(JSON.stringify(await auditOf('admin.withdrawal.address_revealed', m.accountId))).not.toContain(CPF_DIGITS);
    expect((await staffDo(`/withdrawals/${id}/start`)).status).toBe(200);
  });

  it('the DATABASE refuses to start or pay it without the approval, whatever the application does', async () => {
    const { id } = await large();
    await expect(t.db.run("UPDATE payouts SET status = 'in_transit' WHERE id = ?", id)).rejects.toThrow(/needs a staff approval/);
    await expect(t.db.run("UPDATE payouts SET status = 'paid', end_to_end_id = ? WHERE id = ?", E2E, id)).rejects.toThrow(
      /needs a staff approval/,
    );
  });

  it('only an administrator approves (a reviewer who sends money cannot clear it)', async () => {
    const { id } = await large();
    const reviewer = await staffClient(t, 'reviewer');
    await stepUp(t, reviewer.c, reviewer.staff);
    const r = await reviewer.c.post(`/api/admin/withdrawals/${id}/approve`, {});
    expect(r.status).toBe(403);
  });

  it('the merchant can cancel it while it waits, and the whole amount returns once', async () => {
    const { m, id } = await large();
    const before = await balanceOf(m.c);
    await reauth(m.c, m.password);
    const c = await m.c.post(`/api/payouts/${id}/cancel`, { totpCode: await freshTotp(t, m.email, m.secret) });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.status).toBe('canceled');
    expect(await balanceOf(m.c)).toBe(before + 150_300);
    expect(await ledgerOf(id)).toEqual([
      { amount: -150_300, type: 'payout' },
      { amount: 150_300, type: 'payout' },
    ]);
  });
});

describe('the lifecycle staff drive', () => {
  it('pending → in_transit → paid with the bank end-to-end id; announced once; the id pays ONE withdrawal', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const hook = await m.c.post('/api/developers/webhooks', {
      url: 'https://hooks.example.com/pix',
      events: ['payout.paid', 'payout.failed'],
      mode: 'live',
    });
    expect(hook.status).toBe(201);
    const a = (await pixWithdraw(t, m, 10_000)).body.id as string;
    const b = (await pixWithdraw(t, m, 10_001)).body.id as string;
    expect((await staffDo(`/withdrawals/${a}/start`)).body.status).toBe('in_transit');
    expect((await staffDo(`/withdrawals/${a}/paid`, { endToEndId: 'not-an-id' })).status).toBe(400);
    expect((await staffDo(`/withdrawals/${a}/paid`, { txHash: 'ab'.repeat(32) })).status).toBe(400); // a Pix withdrawal takes an end-to-end id, not a hash
    const paid = await staffDo(`/withdrawals/${a}/paid`, { endToEndId: E2E });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body).toMatchObject({ status: 'paid', endToEndId: E2E, rail: 'pix' });
    expect((await staffDo(`/withdrawals/${a}/paid`, { endToEndId: E2E })).status).toBe(200); // repeating the same is a no-op
    expect((await staffDo(`/withdrawals/${a}/paid`, { endToEndId: e2e(2) })).status).toBe(409); // another id for a paid one
    expect((await staffDo(`/withdrawals/${b}/paid`, { endToEndId: E2E })).status).toBe(409); // the same bank payment cannot pay two
    expect((await staffDo(`/withdrawals/${a}/failed`, { reason: 'too late' })).status).toBe(409); // paid is final
    const events = await t.db.all<{ payload: string }>(
      "SELECT payload FROM webhook_events WHERE account_id = ? AND type = 'payout.paid'",
      m.accountId,
    );
    expect(events).toHaveLength(1);
    const object = JSON.parse(events[0]!.payload).data.object;
    expect(object).toMatchObject({ rail: 'pix', netAmount: 10_000, endToEndId: E2E, destination: LABEL });
    expect(events[0]!.payload).not.toContain(CPF_DIGITS);
  });

  it('failing returns the WHOLE amount (fee included) exactly once, however many times it is asked', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const id = (await pixWithdraw(t, m, 10_000)).body.id as string;
    expect(await balanceOf(m.c)).toBe(1_000_000 - 10_300);
    await stepUp(t, desk.c, desk.staff);
    const results = await Promise.all(
      [1, 2, 3, 4].map(() => desk.c.post(`/api/admin/withdrawals/${id}/failed`, { reason: 'The bank refused it' })),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await balanceOf(m.c)).toBe(1_000_000);
    expect(await ledgerOf(id)).toEqual([
      { amount: -10_300, type: 'payout' },
      { amount: 10_300, type: 'payout' },
    ]);
    expect((await staffDo(`/withdrawals/${id}/paid`, { endToEndId: E2E })).status).toBe(409); // failed is final
    const shown = (await m.c.get('/api/payouts?mode=live')).body.data.find((p: { id: string }) => p.id === id);
    expect(shown).toMatchObject({ status: 'failed', failureReason: 'The bank refused it' });
  });

  it('cancelling works only while pending; a started withdrawal can no longer be cancelled', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const id = (await pixWithdraw(t, m, 10_000)).body.id as string;
    await staffDo(`/withdrawals/${id}/start`);
    await reauth(m.c, m.password);
    const r = await m.c.post(`/api/payouts/${id}/cancel`, { totpCode: await freshTotp(t, m.email, m.secret) });
    expect(r.status).toBe(409);
    expect(await balanceOf(m.c)).toBe(1_000_000 - 10_300);
  });

  it('staff cannot send money for a blocked merchant, but can fail the withdrawal (the amount returns)', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const id = (await pixWithdraw(t, m, 10_000)).body.id as string;
    await t.admin.run(
      'UPDATE accounts SET blocked_at = ?, blocked_by = ?, block_reason = ? WHERE id = ?',
      new Date().toISOString(),
      desk.staff.id,
      'test',
      m.accountId,
    );
    expect((await staffDo(`/withdrawals/${id}/start`)).status).toBe(409);
    expect((await staffDo(`/withdrawals/${id}/failed`, { reason: 'Account blocked' })).status).toBe(200);
    await t.admin.run('UPDATE accounts SET blocked_at = NULL, blocked_by = NULL, block_reason = NULL WHERE id = ?', m.accountId);
    expect(await balanceOf(m.c)).toBe(1_000_000);
  });

  it('the staff desk lists Pix withdrawals with the masked key, the net amount and the fee, never the key', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const id = (await pixWithdraw(t, m, 12_345)).body.id as string;
    const list = await desk.c.get(`/api/admin/withdrawals?status=pending&rail=pix&q=${id}`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({
      id,
      rail: 'pix',
      netAmount: 12_345,
      fee: 300,
      amount: 12_645,
      destination: LABEL,
      source: 'dashboard',
    });
    expect(JSON.stringify(list.body)).not.toContain(CPF_DIGITS);
    expect((await desk.c.get('/api/admin/withdrawals?status=pending&rail=usdt')).body.data.some((w: { id: string }) => w.id === id)).toBe(
      false,
    );
  });
});

describe('what the database refuses on its own', () => {
  it('a debit that would take the balance below zero is refused even when the application check is bypassed', async () => {
    const m = await pixMerchant(t, 10_000);
    const id = (await pixWithdraw(t, m, 5_000)).body.id as string; // 5,300 debited, 4,700 left
    // a second Pix withdrawal row (inserted the way the app does) whose debit the balance does not cover
    const row = (await rowOf(id))!;
    const forged = `po_forged_${Date.now()}_aaaa`;
    await t.admin.run(
      `INSERT INTO payouts (id, account_id, mode, currency, amount, status, destination_label, arrival_date, created_at, fee, usdt_amount, fx_rate_ppm, rail, source, pix_key_type, destination_hash, net_amount)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      forged,
      m.accountId,
      'live',
      'BRL',
      9_000,
      'pending',
      'x',
      new Date().toISOString(),
      new Date().toISOString(),
      300,
      0,
      1_000_000,
      'pix',
      'dashboard',
      'cpf',
      String(row.destination_hash),
      8_700,
    );
    await expect(
      t.db.run(
        "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,'payout',?,?,?)",
        m.accountId,
        'live',
        'BRL',
        -9_000,
        forged,
        new Date().toISOString(),
        new Date().toISOString(),
      ),
    ).rejects.toThrow(/below zero/);
    expect(await balanceOf(m.c)).toBe(4_700);
  });

  it('the debit must equal the withdrawal, and a withdrawal is debited only once', async () => {
    const m = await pixMerchant(t, 100_000);
    const id = (await pixWithdraw(t, m, 5_000)).body.id as string;
    const insert = (amount: number) =>
      t.db.run(
        "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,'payout',?,?,?)",
        m.accountId,
        'live',
        'BRL',
        amount,
        id,
        new Date().toISOString(),
        new Date().toISOString(),
      );
    await expect(insert(-5_300)).rejects.toThrow(); // a second debit of the same withdrawal
    await expect(insert(-100)).rejects.toThrow(); // a different amount
    await expect(insert(5_300)).rejects.toThrow(); // a credit while it is still pending
  });

  it('the shape of a Pix withdrawal is enforced: BRL only, amount = net + fee, no USDT side', async () => {
    const m = await pixMerchant(t, 100_000);
    const id = (await pixWithdraw(t, m, 5_000)).body.id as string;
    for (const sql of [
      'UPDATE payouts SET net_amount = 1 WHERE id = ?', // frozen
      'UPDATE payouts SET fee = 0 WHERE id = ?',
      'UPDATE payouts SET amount = 1 WHERE id = ?',
      "UPDATE payouts SET destination_hash = 'x' WHERE id = ?",
      'UPDATE payouts SET needs_approval = true WHERE id = ?',
      "UPDATE payouts SET rail = 'usdt' WHERE id = ?",
    ]) {
      await expect(t.db.run(sql, id)).rejects.toThrow();
    }
    expect((await rowOf(id))!).toMatchObject({ amount: 5_300, fee: 300, net_amount: 5_000, status: 'pending' });
  });

  it('the status only moves forward: a final withdrawal never comes back', async () => {
    const m = await pixMerchant(t, 100_000);
    const id = (await pixWithdraw(t, m, 5_000)).body.id as string;
    await staffDo(`/withdrawals/${id}/failed`, { reason: 'no' });
    for (const status of ['pending', 'in_transit', 'paid'])
      await expect(t.db.run('UPDATE payouts SET status = ? WHERE id = ?', status, id)).rejects.toThrow();
  });
});

describe('test mode is a simulation', () => {
  it('a TEST Pix withdrawal debits the test balance, follows the clock to paid with a fake end-to-end id, and pays nobody', async () => {
    const m = await pixMerchant(t, 0);
    await addLedger(t, m.accountId, 'test', 'BRL', 100_000);
    const r = await pixWithdraw(t, m, 10_000, { mode: 'test', rail: 'pix', payoutAccountId: undefined });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ mode: 'test', rail: 'pix', amount: 10_300, destination: 'Test Pix key (simulated)' });
    expect(await balanceOf(m.c, 'BRL', 'test')).toBe(100_000 - 10_300);
    await t.admin.run('UPDATE payouts SET created_at = ? WHERE id = ?', new Date(Date.now() - 120_000).toISOString(), r.body.id);
    const paid = (await m.c.get('/api/payouts?mode=test')).body.data[0];
    expect(paid.status).toBe('paid');
    expect(paid.endToEndId).toMatch(/^E00000000\d{12}[A-Za-z0-9]{11}$/);
    expect((await desk.c.get(`/api/admin/withdrawals?status=paid&q=${r.body.id}`)).body.data).toHaveLength(0); // test withdrawals never reach staff
  });
});
