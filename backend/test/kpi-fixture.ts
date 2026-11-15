import type { Currency, Mode } from '@cashew/shared';
import type { TestCtx } from './helpers.js';

/** Rows for the KPI report tests: payments (with the ledger entries recordPayment would write), refunds and withdrawals at any past instant. */
export const DAY = 86_400_000;
let seq = 0;
export interface P {
  at: string;
  amount?: number;
  status?: 'succeeded' | 'failed' | 'refunded';
  mode?: Mode;
  currency?: Currency;
  /** visa | mastercard | null (a wallet: no card network). */
  brand?: 'visa' | 'mastercard' | null;
  method?: string;
  code?: string | null;
  email?: string | null;
  fee?: number;
  /** Snapshot of the rate (percentage in basis points, fixed part in minor units). */
  bps?: number | null;
  fixed?: number | null;
}
export async function pay(t: TestCtx, accountId: string, p: P): Promise<string> {
  const id = `pay_kr${String(++seq).padStart(8, '0')}`;
  const status = p.status ?? 'succeeded';
  const amount = p.amount ?? 10_000;
  const ok = status !== 'failed';
  const fee = ok ? (p.fee ?? Math.round(amount * 0.03)) : 0;
  const mode = p.mode ?? 'test';
  const currency = p.currency ?? 'USD';
  const brand = p.brand === undefined ? 'visa' : p.brand;
  await t.db.run(
    'INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, card_brand, customer_email, failure_code, created_at, fee_percent_bps, fee_fixed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id,
    accountId,
    mode,
    amount,
    currency,
    fee,
    ok && status !== 'refunded' ? amount - fee : 0,
    status,
    p.method ?? (brand === null ? 'apple_pay' : 'card'),
    brand,
    p.email === undefined ? null : p.email,
    ok ? null : (p.code ?? 'card_declined'),
    p.at,
    p.bps === undefined ? null : p.bps,
    p.fixed === undefined ? null : p.fixed,
  );
  if (ok)
    for (const [amt, type] of [
      [amount, 'payment'],
      [-fee, 'fee'],
    ] as const)
      await t.db.run(
        'INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,?,?,?,?)',
        accountId,
        mode,
        currency,
        amt,
        type,
        id,
        new Date(Date.parse(p.at) + 2 * DAY).toISOString(),
        p.at,
      );
  return id;
}
export async function refund(
  t: TestCtx,
  accountId: string,
  paymentId: string,
  amount: number,
  when: string,
  mode: Mode = 'test',
  currency: Currency = 'USD',
) {
  await t.db.run(
    "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,'refund',?,?,?)",
    accountId,
    mode,
    currency,
    -amount,
    paymentId,
    when,
    when,
  );
}
export async function session(
  t: TestCtx,
  accountId: string,
  o: {
    at: string;
    amount?: number;
    status: 'open' | 'completed' | 'expired';
    id?: string;
    expires?: string;
    mode?: Mode;
    currency?: Currency;
  },
) {
  const id = o.id ?? `pay_ks${String(++seq).padStart(8, '0')}`;
  await t.db.run(
    "INSERT INTO checkout_sessions (id, account_id, mode, amount, currency, provider, provider_ref, status, expires_at, created_at) VALUES (?,?,?,?,?,'sandbox',?,?,?,?)",
    id,
    accountId,
    o.mode ?? 'test',
    o.amount ?? 10_000,
    o.currency ?? 'USD',
    `sbx_${id}`,
    o.status,
    o.expires ?? new Date(Date.parse(o.at) + DAY).toISOString(),
    o.at,
  );
  return id;
}
export async function payout(
  t: TestCtx,
  accountId: string,
  o: {
    at: string;
    amount: number;
    status: string;
    mode?: Mode;
    currency?: Currency;
    fee?: number;
    usdt?: number;
    network?: string | null;
    processed?: string | null;
    arrival?: string;
  },
) {
  const id = `po_kr${String(++seq).padStart(8, '0')}`;
  await t.db.run(
    "INSERT INTO payouts (id, account_id, mode, currency, amount, status, destination_label, arrival_date, created_at, fee, usdt_amount, network, processed_at) VALUES (?,?,?,?,?,?, 'USDT wallet', ?, ?, ?, ?, ?, ?)",
    id,
    accountId,
    o.mode ?? 'live',
    o.currency ?? 'USD',
    o.amount,
    o.status,
    o.arrival ?? new Date(Date.parse(o.at) + DAY).toISOString(),
    o.at,
    o.fee ?? 500,
    o.usdt ?? Math.max(0, o.amount - (o.fee ?? 500)),
    o.network === undefined ? 'tron' : o.network,
    o.processed === undefined ? null : o.processed,
  );
  return id;
}

/** The debit a withdrawal books on the ledger (the database only accepts it for a withdrawal of the same account, mode, currency and amount). */
export async function payoutDebit(
  t: TestCtx,
  accountId: string,
  payoutId: string,
  amount: number,
  at: string,
  mode: Mode = 'live',
  currency: Currency = 'USD',
) {
  await t.db.run(
    "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,'payout',?,?,?)",
    accountId,
    mode,
    currency,
    -amount,
    payoutId,
    at,
    at,
  );
}
