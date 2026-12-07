import { randomInt } from 'node:crypto';
import {
  FALLBACK_FEE_RATES,
  PAYMENT_TOTAL_CAP,
  SUPPORTED_PAYMENT_METHODS,
  computeFee,
  type CardBrand,
  type CreateTestPaymentRequest,
  type Currency,
  type Mode,
  type PaymentDto,
  type PaymentPageDto,
  type PaymentMethod,
  type PaymentStatus,
} from '@cashew/shared';
import { assertAccountActive } from '../../lib/account-block.js';
import type { Ctx } from '../../lib/context.js';
import { blocksRefund } from '../chargebacks/service.js';
import { holdSaleReserve } from '../reserves/service.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newSaleId } from '../../lib/ids.js';
import { feeForPayment } from '../fees/resolve.js';
import { addLedgerEntry, settlementMs } from './ledger.js';
import { decodeCursor, pageOf } from './cursor.js';
import { paymentsWhere, type PaymentFilters } from './search.js';
import { emitPaymentEvent, emitRefundEvent } from '../webhooks/events.js';
import { withPixStatus } from '../checkout/pix-status.js';

export interface PaymentRow {
  id: string;
  account_id: string;
  mode: Mode;
  amount: number;
  currency: Currency;
  fee: number;
  net: number;
  status: PaymentStatus;
  method: PaymentMethod;
  card_brand: CardBrand | null;
  description: string | null;
  customer_email: string | null;
  failure_code: string | null;
  created_at: string;
  /** MB WAY: the VAT the customer paid on top of `amount` (0 for every other method). */
  vat_amount?: number | string | null;
  customer_total?: number | string | null;
}
export const toPaymentDto = (r: PaymentRow): PaymentDto => ({
  id: r.id,
  mode: r.mode,
  amount: Number(r.amount),
  currency: r.currency,
  fee: Number(r.fee),
  net: Number(r.net),
  status: r.status,
  method: r.method,
  cardBrand: r.card_brand,
  description: r.description,
  customerEmail: r.customer_email,
  failureCode: r.failure_code,
  createdAt: r.created_at,
  ...(r.method === 'mbway' && r.customer_total != null
    ? { vatAmount: Number(r.vat_amount ?? 0), customerTotal: Number(r.customer_total) }
    : {}),
});

/**
 * The platform's BUILT-IN rate (USD 2.9% + 30¢, EUR 1.5% + 25¢, BRL 1.99%): the seed of the default fee rules and their last-resort fallback. What a merchant
 * is really charged comes from its configured rules (modules/fees, ADR-0015); this helper only exists for code and tests that need the built-in number.
 */
export function calcFee(amount: number, currency: Currency): number {
  return computeFee(amount, FALLBACK_FEE_RATES[currency]).fee;
}

export const FAILURE_CODES = ['card_declined', 'insufficient_funds', 'expired_card'] as const;
const pick = <T>(xs: readonly T[]): T => xs[randomInt(xs.length)]!;
/** Methods used for NEW (simulated) payments: only what Cash.ew processes today. BRL can only be paid with Pix; the other currencies with the card family. */
export const methodsFor = (currency: Currency): PaymentMethod[] => (currency === 'BRL' ? ['pix'] : [...SUPPORTED_PAYMENT_METHODS]);

const CUSTOMERS = [
  'maria.garcia',
  'liam.oconnor',
  'sophie.martin',
  'noah.schmidt',
  'emma.rossi',
  'lucas.dubois',
  'olivia.jansen',
  'ethan.walker',
  'ava.thompson',
  'mia.fischer',
  'leo.moreau',
  'zoe.kim',
];
export const randomCustomerEmail = () => `${pick(CUSTOMERS)}${randomInt(10, 99)}@example.com`;

export interface NewPayment {
  accountId: string;
  mode: Mode;
  amount: number;
  currency: Currency;
  outcome: 'succeeded' | 'failed';
  method?: PaymentMethod;
  cardBrand?: CardBrand | null;
  description?: string | null;
  customerEmail?: string | null;
  failureCode?: string | null;
  /** 1 = a single payment (the default). Rules can differ per number of installments (ADR-0015). */
  installments?: number;
  at?: Date;
}

/**
 * Single entry point that writes a payment and its ledger entries in one transaction (used by the sandbox route AND the seed script).
 * Succeeded → +amount (payment) and −fee (fee), both settling in SETTLEMENT_DAYS. Failed → no money moves.
 */
export async function recordPayment(ctx: Ctx, p: NewPayment): Promise<PaymentDto> {
  const at = p.at ?? new Date();
  const ok = p.outcome === 'succeeded';
  const method = p.method ?? pick(methodsFor(p.currency));
  const installments = p.installments ?? 1;
  const id = newSaleId();
  let row!: PaymentRow;
  await ctx.db.tx(async () => {
    // The fee is looked up INSIDE the transaction that books the payment, and the rate that produced it is frozen on the row (a rule changed
    // later never rewrites this payment). A failed payment charges nothing and has no rate.
    const f = ok ? await feeForPayment(ctx, p.accountId, { amount: p.amount, currency: p.currency, method, installments }) : null;
    row = {
      id,
      account_id: p.accountId,
      mode: p.mode,
      amount: p.amount,
      currency: p.currency,
      fee: f?.fee ?? 0,
      net: f?.net ?? 0,
      status: ok ? 'succeeded' : 'failed',
      method,
      card_brand: method === 'card' ? (p.cardBrand ?? pick(['visa', 'mastercard'] as const)) : null,
      description: p.description ?? null,
      customer_email: p.customerEmail ?? null,
      failure_code: ok ? null : (p.failureCode ?? pick(FAILURE_CODES)),
      created_at: at.toISOString(),
    };
    await ctx.db.run(
      'INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, card_brand, description, customer_email, failure_code, created_at, installments, fee_percent_bps, fee_fixed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      row.id,
      row.account_id,
      row.mode,
      row.amount,
      row.currency,
      row.fee,
      row.net,
      row.status,
      row.method,
      row.card_brand,
      row.description,
      row.customer_email,
      row.failure_code,
      row.created_at,
      installments,
      f?.percentBps ?? null,
      f?.fixedAmount ?? null,
    );
    if (f) {
      const availableOn = new Date(at.getTime() + settlementMs(p.mode));
      const base = { accountId: p.accountId, mode: p.mode, currency: p.currency, refId: row.id, availableOn, createdAt: at };
      await addLedgerEntry(ctx.db, { ...base, amount: row.amount, type: 'payment' });
      await addLedgerEntry(ctx.db, { ...base, amount: -f.fee, type: 'fee' });
      await holdSaleReserve(ctx, {
        accountId: p.accountId,
        mode: p.mode,
        currency: p.currency,
        paymentId: row.id,
        amount: row.amount,
        fee: f.fee,
        at,
        availableOn,
      });
    }
    await emitPaymentEvent(ctx, ok ? 'payment.succeeded' : 'payment.failed', row.account_id, row.id); // same transaction as the payment
  });
  return toPaymentDto(row);
}

export async function createTestPayment(ctx: Ctx, accountId: string, body: CreateTestPaymentRequest): Promise<PaymentDto> {
  await assertAccountActive(ctx.db, accountId); // a blocked account creates no payments (ADR-0016)
  const outcome = body.outcome === 'random' ? (randomInt(100) < 90 ? 'succeeded' : 'failed') : body.outcome;
  return recordPayment(ctx, {
    accountId,
    mode: 'test',
    amount: body.amount,
    currency: body.currency,
    outcome,
    description: body.description || null,
    customerEmail: randomCustomerEmail(),
  });
}

/** Refund a succeeded TEST payment in full: −amount hits the ledger immediately; the processing fee is not returned. */
export function refundPayment(ctx: Ctx, accountId: string, id: string, at: Date = new Date()): Promise<PaymentDto> {
  return ctx.db.tx(async () => {
    // The conditional UPDATE below is the race guard: its row lock makes a concurrent second refund wait, then re-check status = 'succeeded' and match nothing.
    const p = await ctx.db.one<PaymentRow>('SELECT * FROM payments WHERE id = ? AND account_id = ?', id, accountId);
    if (!p) throw Errors.notFound('Payment not found.');
    if (p.mode !== 'test') throw Errors.conflict('Only test payments can be refunded here.');
    if (await blocksRefund(ctx, id)) throw Errors.conflict('This payment has a chargeback, so it cannot be refunded.');
    const r = await ctx.db.run(
      "UPDATE payments SET status = 'refunded', net = 0 WHERE id = ? AND account_id = ? AND status = 'succeeded'",
      id,
      accountId,
    );
    if (r.changes !== 1) throw Errors.conflict('Only succeeded payments can be refunded.');
    await addLedgerEntry(ctx.db, {
      accountId,
      mode: 'test',
      currency: p.currency,
      amount: -Number(p.amount),
      type: 'refund',
      refId: id,
      availableOn: at,
      createdAt: at,
    });
    await emitRefundEvent(ctx, {
      accountId,
      mode: 'test',
      paymentId: id,
      currency: p.currency,
      amount: Number(p.amount),
      totalRefunded: Number(p.amount),
      fullyRefunded: true,
    });
    return toPaymentDto({ ...p, status: 'refunded', net: 0 });
  });
}

export async function getPayment(ctx: Ctx, accountId: string, id: string): Promise<PaymentDto> {
  const p = await ctx.db.one<PaymentRow>('SELECT * FROM payments WHERE id = ? AND account_id = ?', id, accountId);
  if (!p) throw Errors.notFound('Payment not found.');
  return (await withPixStatus(ctx, [toPaymentDto(p)]))[0]!;
}

/**
 * One page of payments, newest first, for one account and mode, narrowed by the optional filters (see search.ts).
 * With `includeTotal`, the first page (no cursor) also reports how many payments match: exact up to PAYMENT_TOTAL_CAP, then `totalCapped`.
 */
export async function listPayments(
  ctx: Ctx,
  accountId: string,
  q: PaymentFilters & { mode: Mode; limit: number; cursor?: string | undefined; includeTotal?: boolean | undefined },
): Promise<PaymentPageDto> {
  const cur = decodeCursor(q.cursor);
  const w = paymentsWhere(accountId, q.mode, q, cur);
  const rows = await ctx.db.all<PaymentRow>(
    `SELECT * FROM payments WHERE ${w.sql} ORDER BY created_at DESC, id DESC LIMIT ?`,
    ...w.args,
    q.limit + 1,
  );
  const { page, nextCursor } = pageOf(rows, q.limit);
  const out: PaymentPageDto = { data: await withPixStatus(ctx, page.map(toPaymentDto)), nextCursor };
  if (q.includeTotal && !cur) {
    if (!nextCursor) {
      out.total = page.length; // everything fits on this page: no second query
      out.totalCapped = false;
    } else {
      // Bounded count over the same filters (never the cursor): stops reading after PAYMENT_TOTAL_CAP + 1 matches.
      const t = paymentsWhere(accountId, q.mode, q);
      const n = Number(
        (await ctx.db.one<{ n: number }>(
          `SELECT COUNT(*) AS n FROM (SELECT 1 FROM payments WHERE ${t.sql} LIMIT ?) AS capped`,
          ...t.args,
          PAYMENT_TOTAL_CAP + 1,
        ))!.n,
      );
      out.total = Math.min(n, PAYMENT_TOTAL_CAP);
      out.totalCapped = n > PAYMENT_TOTAL_CAP;
    }
  }
  return out;
}

export const assertModeAllowed = (kycStatus: string, mode: Mode): void => {
  if (mode === 'live' && kycStatus !== 'approved')
    throw new AppError('live_mode_unavailable', 'Live mode unlocks after your identity verification is approved.', 403);
};
