import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, signedUp, type TestCtx } from './helpers.js';

/**
 * Migration 0011 (ADR-0024): the DATABASE refuses what the application role must never do, whatever the application code says. Every test runs the
 * same statement as `cashew_app` (t.db: what a leaked connection string or an SQL injection would have) and, where it matters, as the owner (t.admin).
 */
let t: TestCtx;
let accountId: string;
let otherAccountId: string;
beforeAll(async () => {
  t = await makeApp();
  accountId = (await signedUp(t)).session.account.id as string;
  otherAccountId = (await signedUp(t)).session.account.id as string;
});
afterAll(async () => {
  await t.app.close();
});

const NOW = () => new Date().toISOString();
const id = (p: string) => `${p}_${randomBytes(6).toString('hex')}`;
const denied = (sql: string, ...params: (string | number | null)[]) =>
  expect(t.db.run(sql, ...params)).rejects.toMatchObject({ code: '42501' });

async function payment(over: { status?: string; amount?: number; fee?: number; net?: number; mode?: string; account?: string } = {}) {
  const pid = id('pay');
  await t.db.run(
    'INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, created_at, fee_percent_bps, fee_fixed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    pid,
    over.account ?? accountId,
    over.mode ?? 'live',
    over.amount ?? 10_000,
    'USD',
    over.fee ?? 320,
    over.net ?? 9_680,
    over.status ?? 'succeeded',
    'card',
    NOW(),
    290,
    30,
  );
  return pid;
}
async function payout(status = 'pending') {
  const poid = id('po');
  await t.db.run(
    `INSERT INTO payouts (id, account_id, mode, currency, amount, status, destination_label, arrival_date, created_at, network, address_enc, fee, usdt_amount, fx_rate_ppm, idempotency_key, request_hash)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    poid,
    accountId,
    'live',
    'USD',
    10_000,
    status,
    'Tron · TR7N…j6t',
    NOW(),
    NOW(),
    'tron',
    'v2.k1.a.b.c',
    500,
    9_500,
    1_000_000,
    id('key'),
    'h',
  );
  return poid;
}
async function wallet(status = 'in_review') {
  const wid = id('bank');
  await t.db.run(
    `INSERT INTO bank_accounts (id, account_id, currency, account_holder, details_enc, label, created_at, status, network, address_hash)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    wid,
    accountId,
    'USD',
    'Main wallet',
    'v2.k1.a.b.c',
    'Tron (TRC20) · TR7N…j6t',
    NOW(),
    status,
    'tron',
    randomBytes(16).toString('hex'),
  );
  return wid;
}

describe('withdrawals: the snapshot is final, only the processing fields move, along the status graph', () => {
  it.each([
    ['amount', 'amount = 1'],
    ['fee', 'fee = 0'],
    ['usdt_amount', 'usdt_amount = 999999999'],
    ['fx_rate_ppm', 'fx_rate_ppm = 9999999'],
    ['network', "network = 'ethereum'"],
    ['currency', "currency = 'EUR'"],
    ['mode', "mode = 'test'"],
    ['destination_label', "destination_label = 'Attacker'"],
    ['address_enc', "address_enc = 'v2.k1.x.y.z'"],
    ['idempotency_key', "idempotency_key = 'other-key-0123456789abc', request_hash = 'x'"],
    ['request_hash', "request_hash = 'other'"],
    ['created_at', "created_at = '2020-01-01T00:00:00.000Z'"],
  ])('refuses a change of %s for the application role (and allows it for the owner)', async (col, set) => {
    const p = await payout();
    await expect(t.db.run(`UPDATE payouts SET ${set} WHERE id = ?`, p)).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining(col),
    });
    await t.admin.run(`UPDATE payouts SET ${set} WHERE id = ?`, p); // the maintenance role (re-encryption, repairs) is not restricted
  });

  it('refuses to point a withdrawal at another wallet', async () => {
    const p = await payout();
    const w = await wallet();
    await expect(t.db.run('UPDATE payouts SET bank_account_id = ? WHERE id = ?', w, p)).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining('bank_account_id'),
    });
  });

  it('lets the processing fields move along pending → in_transit → paid, and refuses every other path', async () => {
    const p = await payout();
    expect(
      (await t.db.run("UPDATE payouts SET status = 'in_transit', processed_at = ?, processed_by = 'stf_1' WHERE id = ?", NOW(), p)).changes,
    ).toBe(1);
    expect(
      (await t.db.run("UPDATE payouts SET status = 'paid', tx_hash = ?, processed_at = ? WHERE id = ?", 'abc', NOW(), p)).changes,
    ).toBe(1);
    await denied("UPDATE payouts SET status = 'pending' WHERE id = ?", p); // a final state never moves
    await denied("UPDATE payouts SET status = 'failed' WHERE id = ?", p);
    await denied("UPDATE payouts SET tx_hash = 'another' WHERE id = ?", p);
    const q = await payout();
    await t.db.run("UPDATE payouts SET status = 'in_transit' WHERE id = ?", q);
    await denied("UPDATE payouts SET status = 'canceled' WHERE id = ?", q); // a started withdrawal cannot be canceled
    await denied("UPDATE payouts SET status = 'pending' WHERE id = ?", q);
  });
});

describe('payments: amounts never change; a succeeded payment keeps its fee and snapshot; the net can only go down', () => {
  it.each([
    ['amount', 'amount = 1'],
    ['currency', "currency = 'EUR'"],
    ['mode', "mode = 'test'"],
    ['account_id', 'account_id = ?'],
    ['created_at', "created_at = '2020-01-01T00:00:00.000Z'"],
  ])('refuses a change of %s for the application role', async (col, set) => {
    const p = await payment();
    const params: (string | number | null)[] = set.includes('?') ? [otherAccountId, p] : [p];
    await expect(t.db.run(`UPDATE payments SET ${set} WHERE id = ?`, ...params)).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining(col),
    });
  });

  it.each([
    ['fee', 'fee = 0'],
    ['fee_percent_bps', 'fee_percent_bps = 0'],
    ['fee_fixed', 'fee_fixed = 0'],
    ['installments', 'installments = 12'],
  ])('refuses a change of %s once the payment has succeeded', async (col, set) => {
    const p = await payment();
    await expect(t.db.run(`UPDATE payments SET ${set} WHERE id = ?`, p)).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining(col),
    });
    await t.admin.run(`UPDATE payments SET ${set} WHERE id = ?`, p);
  });

  it('lets the net go down (partial refund, full refund) but never up or negative', async () => {
    const p = await payment();
    expect((await t.db.run('UPDATE payments SET net = 5000 WHERE id = ?', p)).changes).toBe(1);
    await denied('UPDATE payments SET net = 9680 WHERE id = ?', p);
    await denied('UPDATE payments SET net = -1 WHERE id = ?', p);
    expect((await t.db.run("UPDATE payments SET status = 'refunded', net = 0 WHERE id = ?", p)).changes).toBe(1);
    await denied("UPDATE payments SET status = 'succeeded' WHERE id = ?", p); // a refunded payment is final
  });

  it('lets a FAILED payment succeed later with its fee (a retry that works) but not the other way round', async () => {
    const failed = await payment({ status: 'failed', fee: 0, net: 0 });
    expect(
      (
        await t.db.run(
          "UPDATE payments SET status = 'succeeded', fee = 320, net = 9680, fee_percent_bps = 290, fee_fixed = 30 WHERE id = ?",
          failed,
        )
      ).changes,
    ).toBe(1);
    const ok = await payment();
    await denied("UPDATE payments SET status = 'failed' WHERE id = ?", ok);
    const f2 = await payment({ status: 'failed', fee: 0, net: 0 });
    await denied("UPDATE payments SET status = 'refunded' WHERE id = ?", f2); // failed → refunded makes no sense
  });
});

describe('payout wallets: the address and its owner never change; the review moves once, along in_review → approved | rejected', () => {
  it.each([
    ['details_enc', "details_enc = 'v2.k1.x.y.z'"],
    ['address_hash', "address_hash = 'f00'"],
    ['network', "network = 'ethereum'"],
    ['account_holder', "account_holder = 'Someone else'"],
    ['label', "label = 'Tron (TRC20) · TXXXXX'"],
    ['created_at', "created_at = '2020-01-01T00:00:00.000Z'"],
  ])('refuses a change of %s for the application role (AUDIT-DB-03)', async (col, set) => {
    const w = await wallet();
    await expect(t.db.run(`UPDATE bank_accounts SET ${set} WHERE id = ?`, w)).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining(col),
    });
  });

  it('refuses to move the status backwards or sideways, and to change a review that was recorded', async () => {
    const w = await wallet();
    expect(
      (await t.db.run("UPDATE bank_accounts SET status = 'approved', reviewed_at = ?, reviewed_by = 'stf_1' WHERE id = ?", NOW(), w))
        .changes,
    ).toBe(1);
    await denied("UPDATE bank_accounts SET status = 'in_review' WHERE id = ?", w);
    await denied("UPDATE bank_accounts SET status = 'rejected' WHERE id = ?", w);
    await denied("UPDATE bank_accounts SET reviewed_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", w); // no backdating of the cooling-off
    await denied("UPDATE bank_accounts SET reviewed_by = 'stf_2' WHERE id = ?", w);
    const r = await wallet();
    await t.db.run(
      "UPDATE bank_accounts SET status = 'rejected', reviewed_at = ?, reviewed_by = 'stf_1', rejection_reason = 'No' WHERE id = ?",
      NOW(),
      r,
    );
    await denied("UPDATE bank_accounts SET status = 'approved' WHERE id = ?", r);
  });

  it('refuses a review date that is not an ISO-8601 instant, and lets a wallet be removed (soft) once', async () => {
    const w = await wallet();
    await denied("UPDATE bank_accounts SET status = 'approved', reviewed_at = 'not-a-date' WHERE id = ?", w);
    expect((await t.db.run('UPDATE bank_accounts SET deleted_at = ? WHERE id = ?', NOW(), w)).changes).toBe(1);
    await denied("UPDATE bank_accounts SET deleted_at = '2030-01-01T00:00:00.000Z' WHERE id = ?", w);
  });
});

describe('the ledger: only what a record explains (AUDIT-DB-02)', () => {
  const insert = (type: string, amount: number, ref: string | null, over: { account?: string; mode?: string; currency?: string } = {}) =>
    t.db.run(
      'INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,?,?,?,?)',
      over.account ?? accountId,
      over.mode ?? 'live',
      over.currency ?? 'USD',
      amount,
      type,
      ref,
      NOW(),
      NOW(),
    );

  it('refuses an adjustment from the application role; the owner (staff path) can still write one', async () => {
    await expect(insert('adjustment', 900_000_000, 'minted')).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining('adjustment'),
    });
    await t.admin.run(
      "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,'adjustment','ops',?,?)",
      accountId,
      'live',
      'USD',
      1_000,
      NOW(),
      NOW(),
    );
  });

  it('needs a succeeded payment of the same account, mode, currency and amount for a payment credit and its fee', async () => {
    await expect(insert('payment', 10_000, 'pay_does_not_exist')).rejects.toMatchObject({ code: '42501' });
    await expect(insert('payment', 10_000, null)).rejects.toMatchObject({ code: '42501' });
    const failed = await payment({ status: 'failed', fee: 0, net: 0 });
    await expect(insert('payment', 10_000, failed)).rejects.toMatchObject({ code: '42501' }); // a failed payment moves no money
    const p = await payment();
    await expect(insert('payment', 10_000, p, { account: otherAccountId })).rejects.toMatchObject({ code: '42501' });
    await expect(insert('payment', 10_000, p, { mode: 'test' })).rejects.toMatchObject({ code: '42501' });
    await expect(insert('payment', 10_000, p, { currency: 'EUR' })).rejects.toMatchObject({ code: '42501' });
    await expect(insert('payment', 999_999, p)).rejects.toMatchObject({ code: '42501' });
    await expect(insert('fee', -1, p)).rejects.toMatchObject({ code: '42501' });
    expect((await insert('payment', 10_000, p)).changes).toBe(1);
    expect((await insert('fee', -320, p)).changes).toBe(1);
    await expect(insert('payment', 10_000, p)).rejects.toMatchObject({ code: '23505' }); // one credit per payment: a replay cannot double it
    await expect(insert('fee', -320, p)).rejects.toMatchObject({ code: '23505' });
  });

  it('needs a succeeded payment for a refund, and never lets the refunds exceed it', async () => {
    const p = await payment();
    await expect(insert('refund', -100, p + 'x')).rejects.toMatchObject({ code: '42501' });
    expect((await insert('refund', -6_000, p)).changes).toBe(1);
    await expect(insert('refund', -4_001, p)).rejects.toMatchObject({ code: '42501', message: expect.stringContaining('exceed') });
    expect((await insert('refund', -4_000, p)).changes).toBe(1);
    const failed = await payment({ status: 'failed', fee: 0, net: 0 });
    await expect(insert('refund', -100, failed)).rejects.toMatchObject({ code: '42501' });
  });

  it('ties a withdrawal debit to its withdrawal and a credit-back only to a failed or canceled one of the same amount, once each', async () => {
    const p = await payout();
    await expect(insert('payout', -10_000, 'po_missing')).rejects.toMatchObject({ code: '42501' });
    await expect(insert('payout', -9_999, p)).rejects.toMatchObject({ code: '42501' });
    expect((await insert('payout', -10_000, p)).changes).toBe(1);
    await expect(insert('payout', -10_000, p)).rejects.toMatchObject({ code: '23505' });
    await expect(insert('payout', 10_000, p)).rejects.toMatchObject({ code: '42501' }); // still pending: nothing to give back
    await t.db.run("UPDATE payouts SET status = 'failed', failure_reason = 'x' WHERE id = ?", p);
    await expect(insert('payout', 9_000, p)).rejects.toMatchObject({ code: '42501' });
    expect((await insert('payout', 10_000, p)).changes).toBe(1);
    await expect(insert('payout', 10_000, p)).rejects.toMatchObject({ code: '23505' }); // given back once
    const paid = await payout();
    await insert('payout', -10_000, paid);
    await t.db.run("UPDATE payouts SET status = 'paid', tx_hash = 'h' WHERE id = ?", paid);
    await expect(insert('payout', 10_000, paid)).rejects.toMatchObject({ code: '42501' }); // a paid withdrawal is never given back
  });

  it('checks signs and a size bound for every role (the owner too)', async () => {
    const p = await payment();
    for (const [type, amount] of [
      ['payment', -1],
      ['payment', 0],
      ['fee', 1],
      ['refund', 1],
      ['refund', 0],
    ] as const)
      await expect(
        t.admin.run(
          'INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,?,?,?,?)',
          accountId,
          'live',
          'USD',
          amount,
          type,
          p,
          NOW(),
          NOW(),
        ),
        `${type} ${amount}`,
      ).rejects.toMatchObject({ code: '23514' });
    await expect(
      t.admin.run(
        "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,'adjustment','x',?,?)",
        accountId,
        'live',
        'USD',
        2e13,
        NOW(),
        NOW(),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});

describe('referential integrity and malformed instants', () => {
  it('refuses to delete an account that has financial records (RESTRICT, not CASCADE)', async () => {
    const acct = (await signedUp(t)).session.account.id as string;
    await payment({ account: acct });
    await expect(t.admin.run('DELETE FROM accounts WHERE id = ?', acct)).rejects.toMatchObject({ code: '23503' });
  });

  it('keeps junk out of the timestamps that decide sessions, locks and challenges, even for the owner', async () => {
    const u = await signedUp(t);
    const sid = (await t.admin.one<{ id: string }>('SELECT id FROM sessions WHERE user_id = ?', u.session.user.id))!.id;
    for (const col of ['expires_at', 'last_seen_at', 'created_at'])
      await expect(t.admin.run(`UPDATE sessions SET ${col} = 'garbage' WHERE id = ?`, sid), col).rejects.toMatchObject({ code: '23514' });
    await expect(t.admin.run("UPDATE sessions SET expires_at = '2026-11-14' WHERE id = ?", sid)).rejects.toMatchObject({ code: '23514' }); // a date is not an instant
    await expect(t.admin.run("UPDATE sessions SET expires_at = '2026-11-14T10:00:00Z' WHERE id = ?", sid)).rejects.toMatchObject({
      code: '23514',
    }); // no milliseconds
    await expect(
      t.admin.run(
        "INSERT INTO login_attempts (key, failures, window_start, lock_level, locked_until) VALUES ('k', 0, ?, 0, 'forever')",
        NOW(),
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await t.admin.run('UPDATE sessions SET revoked_at = NULL, reauth_at = NULL WHERE id = ?', sid); // nullable columns accept NULL
    await t.admin.run('UPDATE sessions SET expires_at = ? WHERE id = ?', new Date(Date.now() + 60_000).toISOString(), sid);
  });
});

describe('the Data API roles (AUDIT-DB-11)', () => {
  it('anon and authenticated cannot resolve names in schema public; objects created later are not executable by them or by PUBLIC', async () => {
    await t.admin.run('CREATE OR REPLACE FUNCTION public.h1_probe() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$');
    try {
      for (const role of ['anon', 'authenticated']) {
        const r = (await t.admin.one<{ usage: boolean; run: boolean }>(
          `SELECT has_schema_privilege('${role}', 'public', 'USAGE') AS usage, has_function_privilege('${role}', 'public.h1_probe()', 'EXECUTE') AS run`,
        ))!;
        expect(r, role).toEqual({ usage: false, run: false });
      }
      // the application role and the owner still work in the schema
      expect((await t.admin.one<{ u: boolean }>("SELECT has_schema_privilege('cashew_app', 'public', 'USAGE') AS u"))!.u).toBe(true);
      expect((await t.db.one<{ n: number }>('SELECT 1 AS n'))!.n).toBe(1);
    } finally {
      await t.admin.run('DROP FUNCTION IF EXISTS public.h1_probe()');
    }
  });

  it('leaves service_role alone: other tools in the same Supabase project may rely on it', async () => {
    expect((await t.admin.one<{ u: boolean }>("SELECT has_schema_privilege('service_role', 'public', 'USAGE') AS u"))!.u).toBe(true);
  });
});
