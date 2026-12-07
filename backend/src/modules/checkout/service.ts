import { queueSalePush } from '../push/service.js';
import {
  CURRENCIES,
  MBWAY_TEST_NUMBERS,
  PIX_REFUND_MESSAGE,
  PIX_TEST_DOCUMENTS,
  TEST_CARDS,
  offeredMethods,
  type CardBrand,
  type CheckoutPublicDto,
  type MbwayCustomer,
  type CreatePaymentSessionRequest,
  type Currency,
  type GatewayName,
  type Mode,
  type OfferedMethod,
  type PaymentMethod,
  type PaymentSessionDto,
  type PaymentStatus,
  type PixStartRequest,
  type RefundDto,
  type SessionStatus,
  CHARGEBACK_REASONS,
  PAYMENT_ID_RE,
  type ChargebackReason,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import type { AuditActor } from '../../lib/audit.js';
import { assertAccountActive, isAccountBlocked } from '../../lib/account-block.js';
import { decryptField } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId, newSaleId } from '../../lib/ids.js';
import { GatewayError, type GatewayEvent } from '../gateway/types.js';
import { addLedgerEntry, settlementMs } from '../payments/ledger.js';
import { blocksRefund, decideChargeback, openChargeback } from '../chargebacks/service.js';
import { holdSaleReserve, releaseOnFullRefund } from '../reserves/service.js';
import { decodeCursor, pageOf } from '../payments/cursor.js';
import { feeForPayment } from '../fees/resolve.js';
import { emitPaymentEvent, emitRefundEvent } from '../webhooks/events.js';
import { MBWAY_LATERAL, mbwayDtoOf, methodsColumn, methodsOf, type MbwayCols } from './mbway-dto.js';
import { reconcileIfDue, startMbway } from './mbway.js';
import { PIX_LATERAL, pixCheckoutDtoOf, pixDtoOf, type PixCols } from './pix-dto.js';
import { reconcilePixIfDue, requestPixRefund, startPix } from './pix.js';

export const SESSION_TTL_MS = 24 * 3_600_000;
export const IDEMPOTENCY_TTL_MS = 24 * 3_600_000;
const PROVIDER_EVENT_TTL_MS = 30 * 86_400_000;

/** The shapes a payment id can have (shared/sale-id.ts). Anything else cannot be a payment id, so it is rejected before the database is touched. */
export { PAYMENT_ID_RE };

/**
 * A checkout session (a payment LINK, never a payment) joined with its payment, if one exists. The payment created for a session
 * reuses the session's id, so `payment_*` / `failure_code` are NULL until the customer's card attempt has an outcome.
 */
export interface SessionRow extends Partial<MbwayCols>, Partial<PixCols> {
  id: string;
  account_id: string;
  mode: Mode;
  amount: number;
  currency: Currency;
  description: string | null;
  customer_email: string | null;
  metadata: string;
  return_url: string | null;
  provider: GatewayName;
  provider_ref: string | null;
  /** The session's own lifecycle: open (waiting for the customer) → completed (a payment row exists) | expired (never paid). */
  status: 'open' | 'completed' | 'expired';
  expires_at: string;
  created_at: string;
  /** Card network seen before the payment existed (display only). */
  card_brand: CardBrand | null;
  payment_status: PaymentStatus | null;
  payment_fee: number | null;
  failure_code: string | null;
  /** The ways this link can be paid: `card`, `mbway`, `card,mbway` or `pix`. */
  payment_methods: string;
  /** How the payment was made, once it exists (`card`, `mbway`, `pix`…). */
  payment_method: PaymentMethod | null;
}

/** The session plus what its payment says. Every query selects through this so the join (always by id AND account) lives in one place. */
const SELECT_SESSION = `SELECT s.id, s.account_id, s.mode, s.amount, s.currency, s.description, s.customer_email, s.metadata, s.return_url, s.provider,
       s.provider_ref, s.status, s.expires_at, s.created_at, COALESCE(p.card_brand, s.card_brand) AS card_brand,
       p.status AS payment_status, p.fee AS payment_fee, p.failure_code AS failure_code, s.payment_methods, p.method AS payment_method,
       mb.mb_id, mb.mb_status, mb.mb_failure_code, mb.mb_phone, mb.mb_amount, mb.mb_vat, mb.mb_total, mb.mb_rate, mb.mb_expires,
       px.px_id, px.px_status, px.px_failure_code, px.px_amount, px.px_expires, px.px_paid_at, px.px_refunded_at, px.px_copy_paste, px.px_qr
  FROM checkout_sessions s LEFT JOIN payments p ON p.id = s.id AND p.account_id = s.account_id
  ${MBWAY_LATERAL}
  ${PIX_LATERAL}`;

const gatewayDown = () =>
  new AppError('processor_unavailable', 'The card processing service is temporarily unavailable. Please try again.', 502);
const notRefundable = (m: string) => new AppError('payment_not_refundable', m, 409);
export const MBWAY_REFUND_MESSAGE =
  'MB WAY payments cannot be refunded through the API. The money is returned outside Cash.ew: contact support to arrange it.';
const isCurrency = (c: string): c is Currency => (CURRENCIES as readonly string[]).includes(c);

export const checkoutUrl = (ctx: Ctx, id: string) => `${ctx.env.origins[0]}/pay/${id}`;

export async function loadSession(ctx: Ctx, id: string, scope?: { accountId: string; mode: Mode }): Promise<SessionRow | null> {
  const row = scope
    ? await ctx.db.one<SessionRow>(`${SELECT_SESSION} WHERE s.id = ? AND s.account_id = ? AND s.mode = ?`, id, scope.accountId, scope.mode)
    : await ctx.db.one<SessionRow>(`${SELECT_SESSION} WHERE s.id = ?`, id);
  return row ?? null;
}

const metadataOf = (row: SessionRow): Record<string, string> => {
  try {
    const m = JSON.parse(row.metadata ?? '{}') as unknown;
    return m && typeof m === 'object' ? (m as Record<string, string>) : {};
  } catch {
    return {};
  }
};
export const isExpired = (row: SessionRow, now = Date.now()) => Date.parse(row.expires_at) <= now;
/** Can still be paid: open (no card attempt has an outcome yet) and not past its expiry. */
export const isPayable = (row: SessionRow, now = Date.now()) => row.status === 'open' && !row.payment_status && !isExpired(row, now);
/** What the merchant and the hosted page see: the payment's status once it exists, otherwise open | expired. */
export const sessionStatusOf = (row: SessionRow, now = Date.now()): SessionStatus =>
  row.payment_status ?? (row.status === 'expired' ? 'expired' : hasLivePixCode(row, now) || !isExpired(row, now) ? 'open' : 'expired');

/**
 * A Pix code that can still be paid keeps its link open even when the link's own 24 h are over: the customer has a valid code in hand, and a payment
 * that arrives is booked. The link closes when the code does (paid, expired or cancelled).
 */
export const hasLivePixCode = (row: SessionRow, now = Date.now()): boolean =>
  row.px_status === 'pending' && !!row.px_expires && Date.parse(row.px_expires) > now;

/**
 * The merchant's view of a session. Deliberately processor-agnostic: no provider name, token, key or secret ever appears here
 * (the hosted checkout page gets what it needs from its own public endpoint).
 */
export const toSessionDto = (ctx: Ctx, row: SessionRow): PaymentSessionDto => ({
  id: row.id,
  object: 'payment_session' as const,
  mode: row.mode,
  amount: Number(row.amount),
  currency: row.currency,
  status: sessionStatusOf(row),
  description: row.description,
  customerEmail: row.customer_email,
  metadata: metadataOf(row),
  checkoutUrl: checkoutUrl(ctx, row.id),
  expiresAt: row.expires_at,
  createdAt: row.created_at,
  // Only links that offer MB WAY carry these: card-only links keep exactly the shape they always had.
  ...(methodsOf(row.payment_methods).includes('mbway')
    ? {
        paymentMethods: methodsOf(row.payment_methods),
        ...(row.payment_method === 'card' || row.payment_method === 'mbway' ? { paymentMethod: row.payment_method } : {}),
        mbway: mbwayDtoOf(row),
      }
    : {}),
  // Links paid with Pix (BRL) carry the charge: its state, and the code while it can be paid.
  ...(methodsOf(row.payment_methods).includes('pix')
    ? {
        paymentMethods: methodsOf(row.payment_methods),
        ...(row.payment_method === 'pix' ? { paymentMethod: 'pix' as const } : {}),
        pix: pixDtoOf(row),
      }
    : {}),
});

/** Can an MB WAY payment be (re)started on this link now? It must offer MB WAY, be unexpired and unpaid, and have no attempt still waiting for the customer. */
export const canStartMbway = (row: SessionRow, now = Date.now()): boolean =>
  methodsOf(row.payment_methods).includes('mbway') &&
  row.status !== 'expired' &&
  !isExpired(row, now) &&
  row.payment_status !== 'succeeded' &&
  row.payment_status !== 'refunded' &&
  row.mb_status !== 'awaiting_approval';

/** Can a Pix code be (re)generated on this link now? It must offer Pix, be unexpired and unpaid, and have no code still waiting to be paid. */
export const canStartPix = (row: SessionRow, now = Date.now()): boolean =>
  methodsOf(row.payment_methods).includes('pix') &&
  row.status !== 'expired' &&
  !isExpired(row, now) &&
  row.payment_status !== 'succeeded' &&
  row.payment_status !== 'refunded' &&
  row.px_status !== 'pending';

// ── create ──────────────────────────────────────────────────────────────────
/**
 * Creates a checkout session (an open payment link, NOT a payment). Shared by the API-key endpoint and the dashboard. A link that offers CARD gets a
 * gateway intent; a link that offers MB WAY (EUR only) needs the MB WAY gateway of the mode, and with `paymentMethod: 'mbway'` the customer is asked in
 * their MB WAY app right away. The payment row only appears once an attempt has an outcome. The session row is written first so the provider reference
 * can always be traced back to it; if a gateway fails the row is removed again and the caller gets a clean error (nothing from the provider is forwarded).
 */
export async function createSession(
  ctx: Ctx,
  p: {
    accountId: string;
    mode: Mode;
    body: CreatePaymentSessionRequest;
    via: 'api' | 'dashboard';
    keyId?: string | null;
    actor: AuditActor;
  },
): Promise<PaymentSessionDto> {
  await assertAccountActive(ctx.db, p.accountId); // a blocked account creates no payment links (ADR-0016), whatever route got here
  const { body } = p;
  const methods: OfferedMethod[] = offeredMethods(body);
  // Both gateways are resolved BEFORE anything is written: live without keys fails here (payments_unavailable), and MB WAY never falls back to the simulator in live.
  const gateway = methods.includes('card') ? ctx.gateways.forMode(p.mode) : null;
  const mbwayGateway = methods.includes('mbway') ? ctx.gateways.mbway(p.mode) : null;
  const pixGateway = methods.includes('pix') ? ctx.gateways.pix(p.mode) : null; // live without credentials: payments_unavailable (503), never the simulator
  const provider: GatewayName = gateway ? gateway.name : mbwayGateway ? mbwayGateway.name : pixGateway!.name;
  const now = new Date();
  const id = newSaleId();
  await ctx.db.run(
    `INSERT INTO checkout_sessions (id, account_id, mode, amount, currency, description, customer_email, metadata, return_url, provider, provider_ref,
                                    status, expires_at, created_at, payment_methods)
     VALUES (?,?,?,?,?,?,?,?,?,?,NULL,'open',?,?,?)`,
    id,
    p.accountId,
    p.mode,
    body.amount,
    body.currency,
    body.description || null,
    body.customerEmail ?? null,
    JSON.stringify(body.metadata ?? {}),
    body.returnUrl ?? null,
    provider,
    new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
    now.toISOString(),
    methodsColumn(methods),
  );
  const remove = () =>
    ctx.db.run('DELETE FROM checkout_sessions WHERE id = ? AND account_id = ? AND provider_ref IS NULL', id, p.accountId);
  if (gateway) {
    let intent;
    try {
      // A card intent exists only for USD and EUR (the request rules refuse BRL with a card): this guard is for the compiler, and a belt for the braces.
      if (body.currency === 'BRL') throw new GatewayError('rejected', 'Card payments are not available in BRL.', 'currency');
      intent = await gateway.createIntent({
        paymentId: id,
        accountId: p.accountId,
        mode: p.mode,
        amount: body.amount,
        currency: body.currency,
        description: body.description || null,
        metadata: body.metadata ?? {},
      });
    } catch (e) {
      await remove();
      ctx.log.error(
        { gateway: gateway.name, mode: p.mode, detail: e instanceof GatewayError ? e.detail : 'unexpected' },
        'payment session: gateway failed',
      );
      throw gatewayDown();
    }
    await ctx.db.run('UPDATE checkout_sessions SET provider_ref = ? WHERE id = ? AND account_id = ?', intent.providerRef, id, p.accountId);
  }
  if (body.paymentMethod === 'mbway') {
    try {
      const row = (await loadSession(ctx, id))!;
      await startMbway(ctx, row, body.customer as MbwayCustomer, { via: p.via, actor: p.actor });
    } catch (e) {
      await ctx.db.run('DELETE FROM checkout_sessions WHERE id = ? AND account_id = ?', id, p.accountId); // nothing was created
      throw e;
    }
  }
  if (body.paymentMethod === 'pix') {
    try {
      const row = (await loadSession(ctx, id))!;
      await startPix(ctx, row, body.customer as PixStartRequest, { via: p.via, actor: p.actor });
    } catch (e) {
      await ctx.db.run('DELETE FROM checkout_sessions WHERE id = ? AND account_id = ?', id, p.accountId); // nothing was created
      throw e;
    }
  }
  await ctx.audit.record('payment_session.created', p.actor, {
    sessionId: id,
    mode: p.mode,
    currency: body.currency,
    amount: body.amount,
    gateway: provider,
    methods,
    via: p.via,
    ...(p.keyId ? { keyId: p.keyId } : {}),
  });
  return toSessionDto(ctx, (await loadSession(ctx, id))!);
}

// ── state changes (webhook, sandbox confirm, expiry): idempotent, one transaction each ──────────────────────────
export interface Evidence {
  provider: GatewayName;
  providerRef: string;
  mode: Mode;
  /** Amount of the payment as the provider reports it. Must equal ours. */
  amount: number;
  currency: string;
  /** The mode our own metadata on the provider object claims (cashew_mode), if any. Must equal the payment's mode. */
  claimedMode?: string | null;
  /** Our payment id echoed back by the provider (metadata), if any. Must equal ours. */
  paymentId?: string | null;
  /** Provider event id: processed at most once. */
  eventId?: string | null;
  eventType?: string;
}
export type Outcome = 'applied' | 'noop' | 'duplicate' | 'unknown' | 'mismatch';

const systemActor = (row: SessionRow): AuditActor => ({ accountId: row.account_id });

/**
 * Dedupe + lookup + verification, all inside one transaction.
 *  - The provider event id is claimed with INSERT … ON CONFLICT DO NOTHING: of two concurrent deliveries of one event, the second waits for the
 *    first to commit and then reports a duplicate.
 *  - The session row is LOCKED (FOR UPDATE) in its own statement before it is read through the join: concurrent state changes of one payment
 *    (a webhook, the sandbox confirmation, a refund) run one after the other, and the read that follows (a NEW statement, hence a new snapshot
 *    under READ COMMITTED) sees what the previous one committed. The lock is released at COMMIT, after the ledger rows are written.
 */
function withSession(ctx: Ctx, ev: Evidence, fn: (row: SessionRow) => Promise<Outcome>): Promise<Outcome> {
  return ctx.db.tx(async () => {
    if (ev.eventId) {
      const r = await ctx.db.run(
        'INSERT INTO provider_events (id, provider, type, received_at) VALUES (?,?,?,?) ON CONFLICT (id) DO NOTHING',
        ev.eventId,
        ev.provider,
        ev.eventType ?? 'unknown',
        new Date().toISOString(),
      );
      if (r.changes !== 1) return 'duplicate';
    }
    await ctx.db.run('SELECT id FROM checkout_sessions WHERE provider = ? AND provider_ref = ? FOR UPDATE', ev.provider, ev.providerRef);
    const row = await ctx.db.one<SessionRow>(`${SELECT_SESSION} WHERE s.provider = ? AND s.provider_ref = ?`, ev.provider, ev.providerRef);
    if (!row) return 'unknown'; // not ours (a Stripe account can carry other PaymentIntents)
    const problems: string[] = [];
    if (row.mode !== ev.mode || (ev.claimedMode && ev.claimedMode !== row.mode)) problems.push('mode');
    if (Number(row.amount) !== ev.amount) problems.push('amount');
    if (row.currency !== ev.currency.toUpperCase()) problems.push('currency');
    if (ev.paymentId && ev.paymentId !== row.id) problems.push('payment_id');
    if (problems.length) {
      await ctx.audit.record('payment.mismatch', systemActor(row), { paymentId: row.id, mismatch: problems, event: ev.eventType ?? null });
      return 'mismatch';
    }
    return fn(row);
  });
}

/**
 * The payment of a session is created here, the first time a card attempt has an outcome, with the SAME id as the session. The
 * session is marked completed in the same transaction (always call this inside one).
 */
async function createPayment(
  ctx: Ctx,
  s: SessionRow,
  o: {
    status: 'succeeded' | 'failed';
    fee: number;
    net: number;
    /** The rate that produced `fee`, frozen on the payment (null for a failed payment: it charges nothing). */
    rate: { percentBps: number; fixedAmount: number; installments: number } | null;
    brand: CardBrand | null;
    failureCode: string | null;
    at: Date;
    /** How the customer paid. */
    method: PaymentMethod;
    /** MB WAY: the VAT the customer paid on top of the (base) amount, and the total they paid. */
    vat?: { vatAmount: number; customerTotal: number } | undefined;
  },
): Promise<void> {
  await ctx.db.run(
    `INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, card_brand, description, customer_email, failure_code, created_at, installments, fee_percent_bps, fee_fixed, vat_amount, customer_total)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    s.id,
    s.account_id,
    s.mode,
    s.amount,
    s.currency,
    o.fee,
    o.net,
    o.status,
    o.method,
    o.method === 'card' ? (o.brand ?? s.card_brand) : null,
    s.description,
    s.customer_email,
    o.failureCode,
    o.at.toISOString(),
    o.rate?.installments ?? 1,
    o.rate?.percentBps ?? null,
    o.rate?.fixedAmount ?? null,
    o.vat?.vatAmount ?? 0,
    o.vat?.customerTotal ?? null,
  );
  await ctx.db.run("UPDATE checkout_sessions SET status = 'completed' WHERE id = ? AND account_id = ?", s.id, s.account_id);
}

/** How a payment is booked: the method, the card network (cards), and for MB WAY the VAT the customer paid on top of the base amount. */
export interface BookOptions {
  method: PaymentMethod;
  brand: CardBrand | null;
  vat?: { vatAmount: number; customerTotal: number } | undefined;
}

/**
 * Books a payment as `succeeded` (call inside a transaction, with the session row locked): fee, net and the two ledger entries are written together.
 * The payment row is created now, or a `failed` one (an earlier declined attempt of the same session) is flipped. Replays and late duplicates change
 * nothing. A success reported by the provider is always booked, even on an expired session: the money has moved. The fee comes from the merchant's
 * rules (read in THIS transaction) and is calculated on the payment's `amount`, which for MB WAY is the BASE amount (the VAT is not the merchant's money).
 */
export async function bookSucceeded(ctx: Ctx, row: SessionRow, o: BookOptions): Promise<Outcome> {
  if (row.payment_status === 'succeeded' || row.payment_status === 'refunded') return 'noop';
  const { fee, net, ...rate } = await feeForPayment(ctx, row.account_id, {
    amount: Number(row.amount),
    currency: row.currency,
    method: o.method,
  });
  const at = new Date();
  if (row.payment_status === 'failed') {
    const r = await ctx.db.run(
      `UPDATE payments SET status = 'succeeded', fee = ?, net = ?, fee_percent_bps = ?, fee_fixed = ?, installments = ?, failure_code = NULL,
              method = ?, vat_amount = ?, customer_total = ?,
              card_brand = CASE WHEN ? = 'card' THEN COALESCE(?, card_brand) ELSE NULL END
        WHERE id = ? AND account_id = ? AND status = 'failed'`,
      fee,
      net,
      rate.percentBps,
      rate.fixedAmount,
      rate.installments,
      o.method,
      o.vat?.vatAmount ?? 0,
      o.vat?.customerTotal ?? null,
      o.method,
      o.brand ?? null,
      row.id,
      row.account_id,
    );
    if (r.changes !== 1) return 'noop';
  } else {
    await createPayment(ctx, row, {
      status: 'succeeded',
      fee,
      net,
      rate,
      brand: o.brand,
      failureCode: null,
      at,
      method: o.method,
      vat: o.vat,
    });
  }
  const base = {
    accountId: row.account_id,
    mode: row.mode,
    currency: row.currency,
    refId: row.id,
    availableOn: new Date(at.getTime() + settlementMs(row.mode)),
    createdAt: at,
  };
  await addLedgerEntry(ctx.db, { ...base, amount: Number(row.amount), type: 'payment' });
  await addLedgerEntry(ctx.db, { ...base, amount: -fee, type: 'fee' });
  // After the standard fee: the merchant's rolling reserve (0 % unless staff set one; live sales only), held from the ticket (ADR-0030).
  await holdSaleReserve(ctx, {
    accountId: row.account_id,
    mode: row.mode,
    currency: row.currency,
    paymentId: row.id,
    amount: Number(row.amount),
    fee,
    at,
    availableOn: base.availableOn,
  });
  await ctx.audit.record('payment.succeeded', systemActor(row), {
    paymentId: row.id,
    mode: row.mode,
    currency: row.currency,
    amount: Number(row.amount),
    method: o.method,
    gateway: row.provider,
  });
  await emitPaymentEvent(ctx, 'payment.succeeded', row.account_id, row.id); // same transaction: announced if and only if booked
  await queueSalePush(ctx, { id: row.id, accountId: row.account_id, mode: row.mode, currency: row.currency, amount: Number(row.amount) }); // the phone alert (ADR-0045)
  return 'applied';
}

/** Card charged → payment `succeeded` (see {@link bookSucceeded}). */
export function applyPaymentSucceeded(ctx: Ctx, ev: Evidence & { brand?: CardBrand | null }): Promise<Outcome> {
  return withSession(ctx, ev, (row) => bookSucceeded(ctx, row, { method: 'card', brand: ev.brand ?? null }));
}

/**
 * Books a payment as `failed` (created now; call inside a transaction with the session row locked). Any later attempt, or a payment that already has an
 * outcome, is a no-op: a success is never downgraded. An earlier FAILED attempt only remembers the latest MB WAY reason (the merchant was told once).
 */
export async function bookFailed(
  ctx: Ctx,
  row: SessionRow,
  o: { failureCode: string; method: PaymentMethod; vat?: { vatAmount: number; customerTotal: number } | undefined },
): Promise<Outcome> {
  if (row.payment_status === 'failed' && o.method === 'mbway') {
    await ctx.db.run(
      "UPDATE payments SET failure_code = ? WHERE id = ? AND account_id = ? AND status = 'failed'",
      o.failureCode,
      row.id,
      row.account_id,
    );
    return 'noop';
  }
  if (row.payment_status) return 'noop';
  await createPayment(ctx, row, {
    status: 'failed',
    fee: 0,
    net: 0,
    rate: null,
    brand: null,
    failureCode: o.failureCode,
    at: new Date(),
    method: o.method,
    vat: o.vat,
  });
  await ctx.audit.record('payment.failed', systemActor(row), {
    paymentId: row.id,
    mode: row.mode,
    method: o.method,
    failureCode: o.failureCode,
  });
  await emitPaymentEvent(ctx, 'payment.failed', row.account_id, row.id);
  return 'applied';
}

/** Card declined → payment `failed` (see {@link bookFailed}). */
export function applyPaymentFailed(ctx: Ctx, ev: Evidence & { failureCode: string }): Promise<Outcome> {
  return withSession(ctx, ev, (row) => bookFailed(ctx, row, { failureCode: ev.failureCode, method: 'card' }));
}

/** The provider cancelled the payment attempt before any charge: an open session is closed (`expired`) and NO payment is created. */
export function applySessionCanceled(ctx: Ctx, ev: Evidence): Promise<Outcome> {
  return withSession(ctx, ev, async (row) => {
    if (row.payment_status) return 'noop';
    const r = await ctx.db.run(
      "UPDATE checkout_sessions SET status = 'expired' WHERE id = ? AND account_id = ? AND status = 'open'",
      row.id,
      row.account_id,
    );
    if (r.changes !== 1) return 'noop';
    await ctx.audit.record('payment_session.expired', systemActor(row), { sessionId: row.id, mode: row.mode, reason: 'canceled' });
    return 'applied';
  });
}

/** Display-only: remembers the card network (visa | mastercard) once the provider tells us, on the payment or, if it does not exist yet, on the session. */
export function applyCardDetails(ctx: Ctx, ev: Evidence & { brand: CardBrand | null }): Promise<Outcome> {
  return withSession(ctx, ev, async (row) => {
    if (!ev.brand || row.card_brand) return 'noop';
    const table = row.payment_status ? 'payments' : 'checkout_sessions';
    await ctx.db.run(
      `UPDATE ${table} SET card_brand = ? WHERE id = ? AND account_id = ? AND card_brand IS NULL`,
      ev.brand,
      row.id,
      row.account_id,
    );
    return 'applied';
  });
}

/** Total already refunded on a payment, derived from the ledger (the single source of truth for money). */
export async function refundedSoFar(ctx: Ctx, row: Pick<SessionRow, 'id' | 'account_id' | 'mode'>): Promise<number> {
  return Number(
    (await ctx.db.one<{ n: number }>(
      "SELECT COALESCE(-SUM(amount), 0) AS n FROM ledger_entries WHERE account_id = ? AND mode = ? AND type = 'refund' AND ref_id = ?",
      row.account_id,
      row.mode,
      row.id,
    ))!.n,
  );
}

/**
 * Records a refund. `refundedTotal` is the TOTAL refunded on the payment so far (the provider's view); only the part we have not
 * booked yet is written, so the same refund arriving through the API response AND the webhook is booked exactly once, in any order.
 */
export function applyRefund(
  ctx: Ctx,
  ev: Evidence & { refundedTotal: number; source: 'api' | 'dashboard' | 'webhook'; refundId?: string },
): Promise<Outcome> {
  return withSession(ctx, ev, (row) => bookRefund(ctx, row, ev));
}

/**
 * Books the part of a refund that is not booked yet (call inside a transaction, with the session row locked). Shared by the card webhook and the Pix
 * confirmation: the same refund arriving twice, or through two paths, is booked once.
 */
export async function bookRefund(
  ctx: Ctx,
  row: SessionRow,
  ev: { refundedTotal: number; source: 'api' | 'dashboard' | 'webhook'; refundId?: string | undefined },
): Promise<Outcome> {
  if (row.payment_status !== 'succeeded' && row.payment_status !== 'refunded') return 'noop';
  const done = await refundedSoFar(ctx, row);
  const delta = Math.min(ev.refundedTotal, Number(row.amount)) - done;
  if (delta <= 0) return 'noop';
  const at = new Date();
  // Like the simulated refund: the money leaves immediately and the processing fee is not returned.
  await addLedgerEntry(ctx.db, {
    accountId: row.account_id,
    mode: row.mode,
    currency: row.currency,
    amount: -delta,
    type: 'refund',
    refId: row.id,
    availableOn: at,
    createdAt: at,
  });
  const total = done + delta;
  const full = total >= Number(row.amount);
  await ctx.db.run(
    'UPDATE payments SET status = ?, net = ? WHERE id = ? AND account_id = ?',
    full ? 'refunded' : row.payment_status,
    full ? 0 : Math.max(0, Number(row.amount) - Number(row.payment_fee) - total),
    row.id,
    row.account_id,
  );
  if (full) await releaseOnFullRefund(ctx, row.id); // the sale is void: what was held back from it goes back to the merchant
  await ctx.audit.record('payment.refunded', systemActor(row), { paymentId: row.id, amount: delta, total, full, source: ev.source });
  await emitRefundEvent(ctx, {
    accountId: row.account_id,
    mode: row.mode,
    paymentId: row.id,
    currency: row.currency,
    amount: delta,
    totalRefunded: total,
    fullyRefunded: full,
    ...(ev.refundId ? { refundId: ev.refundId } : {}),
  });
  return 'applied';
}

/** Maps a verified gateway event onto the state functions above. */
export async function handleGatewayEvent(ctx: Ctx, provider: GatewayName, mode: Mode, ev: GatewayEvent): Promise<Outcome> {
  if (ev.type === 'ignored' || !ev.providerRef) return 'noop';
  const base: Evidence = {
    provider,
    mode,
    claimedMode: ev.mode,
    providerRef: ev.providerRef,
    amount: ev.amount,
    currency: ev.currency,
    paymentId: ev.paymentId,
    eventId: ev.id,
    eventType: ev.rawType,
  };
  switch (ev.type) {
    case 'payment_succeeded':
      return applyPaymentSucceeded(ctx, { ...base, brand: ev.brand });
    case 'payment_failed':
      return applyPaymentFailed(ctx, { ...base, failureCode: ev.failureCode ?? 'card_declined' });
    case 'payment_canceled':
      return applySessionCanceled(ctx, base);
    case 'card_details':
      return applyCardDetails(ctx, { ...base, brand: ev.brand });
    case 'payment_refunded':
      return applyRefund(ctx, { ...base, refundedTotal: ev.refundedAmount, source: 'webhook' });
    case 'dispute_opened':
      return applyDisputeOpened(ctx, {
        provider,
        mode,
        providerRef: ev.providerRef,
        eventId: ev.id,
        eventType: ev.rawType,
        disputeId: ev.disputeId,
        reason: ev.disputeReason,
        amount: ev.amount,
        currency: ev.currency,
      });
    case 'dispute_closed':
      return applyDisputeClosed(ctx, {
        provider,
        mode,
        providerRef: ev.providerRef,
        eventId: ev.id,
        eventType: ev.rawType,
        disputeId: ev.disputeId,
        outcome: ev.disputeOutcome,
      });
  }
}

/**
 * A cardholder disputed a payment (the provider's webhook). The dispute is looked up by the provider's reference of the payment, in the mode of the
 * endpoint that received it, and must be about the same currency and an amount within the payment's. Anything else is recorded as a mismatch for staff
 * and changes nothing. The same dispute delivered twice (same event, or same provider dispute id) creates one chargeback.
 */
async function applyDisputeOpened(
  ctx: Ctx,
  d: {
    provider: GatewayName;
    mode: Mode;
    providerRef: string;
    eventId: string;
    eventType: string;
    disputeId: string | null;
    reason: string | null;
    amount: number;
    currency: string;
  },
): Promise<Outcome> {
  // ONE transaction: "this event was seen" and "the chargeback exists" commit together. If anything fails the event is NOT remembered, so the provider's
  // retry (or a re-delivery) can still open the chargeback; it is never lost between the two.
  return ctx.db.tx(async () => {
    const seen = await ctx.db.run(
      'INSERT INTO provider_events (id, provider, type, received_at) VALUES (?,?,?,?) ON CONFLICT (id) DO NOTHING',
      d.eventId,
      d.provider,
      d.eventType,
      new Date().toISOString(),
    );
    if (seen.changes !== 1) return 'duplicate';
    const row = await ctx.db.one<SessionRow>(`${SELECT_SESSION} WHERE s.provider = ? AND s.provider_ref = ?`, d.provider, d.providerRef);
    if (!row || !row.payment_status) return 'unknown'; // not ours, or nothing was ever charged
    const problems: string[] = [];
    if (row.mode !== d.mode) problems.push('mode');
    if (row.currency !== d.currency.toUpperCase()) problems.push('currency');
    if (!(d.amount >= 1 && d.amount <= Number(row.amount))) problems.push('amount');
    if (problems.length) {
      await ctx.audit.record('payment.mismatch', systemActor(row), { paymentId: row.id, mismatch: problems, event: d.eventType });
      return 'mismatch';
    }
    const reason = (CHARGEBACK_REASONS as readonly string[]).includes(d.reason ?? '') ? (d.reason as ChargebackReason) : 'general';
    const { created } = await openChargeback(ctx, {
      accountId: row.account_id,
      paymentId: row.id,
      mode: row.mode,
      reason,
      amount: d.amount,
      source: 'provider',
      provider: d.provider,
      providerRef: d.disputeId,
      actor: {},
    });
    return created ? 'applied' : 'noop';
  });
}

/** The provider decided a dispute: recorded for the chargeback it belongs to (by the provider's dispute id), and only once. */
async function applyDisputeClosed(
  ctx: Ctx,
  d: {
    provider: GatewayName;
    mode: Mode;
    providerRef: string;
    eventId: string;
    eventType: string;
    disputeId: string | null;
    outcome: 'won' | 'lost' | null;
  },
): Promise<Outcome> {
  if (!d.outcome || !d.disputeId) return 'noop';
  // The decision of a dispute we do not know yet (it can arrive before the "opened" event) is NOT remembered as seen: when the provider sends it again
  // it will find the chargeback. Seen-ness and the decision commit together.
  return ctx.db.tx(async () => {
    const cb = await ctx.db.one<{ id: string; mode: Mode }>(
      'SELECT id, mode FROM chargebacks WHERE provider = ? AND provider_ref = ?',
      d.provider,
      d.disputeId,
    );
    if (!cb || cb.mode !== d.mode) return 'unknown';
    const seen = await ctx.db.run(
      'INSERT INTO provider_events (id, provider, type, received_at) VALUES (?,?,?,?) ON CONFLICT (id) DO NOTHING',
      d.eventId,
      d.provider,
      d.eventType,
      new Date().toISOString(),
    );
    if (seen.changes !== 1) return 'duplicate';
    try {
      await decideChargeback(ctx, { id: null }, { ip: null, userAgent: null }, cb.id, { outcome: d.outcome! });
    } catch (e) {
      if (e instanceof AppError && e.status === 409) return 'noop'; // already decided
      throw e;
    }
    return 'applied';
  });
}

const evidenceOf = (row: SessionRow): Evidence => ({
  provider: row.provider,
  providerRef: row.provider_ref!,
  mode: row.mode,
  amount: Number(row.amount),
  currency: row.currency,
  paymentId: row.id,
});

/** Test mode, sandbox gateway only: the hosted page "pays" with a simulated card. Goes through the same state functions as a webhook. */
export async function confirmSandbox(
  ctx: Ctx,
  row: SessionRow,
  scenario: 'success' | 'requires_authentication' | 'declined_funds' | 'declined',
): Promise<Outcome> {
  // The sandbox "charge" is the START of a payment: a blocked merchant's link cannot be paid any more (ADR-0016). Provider webhooks of charges that are
  // already in flight do not come through here (they call the apply* functions directly), so a result that exists is always booked.
  if (await isAccountBlocked(ctx.db, row.account_id)) throw Errors.notFound('Payment not found.');
  const ev = evidenceOf(row);
  if (scenario === 'success' || scenario === 'requires_authentication') return applyPaymentSucceeded(ctx, { ...ev, brand: 'visa' });
  return applyPaymentFailed(ctx, { ...ev, failureCode: scenario === 'declined_funds' ? 'insufficient_funds' : 'card_declined' });
}

// ── refunds ─────────────────────────────────────────────────────────────────
const locks = new Map<string, Promise<unknown>>();
/** Serialises work per payment inside this process (two refunds of one payment never interleave their provider calls). */
async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  locks.set(key, run);
  try {
    return await run;
  } finally {
    if (locks.get(key) === run) locks.delete(key);
  }
}

/** Full (no amount) or partial refund of a succeeded provider payment, through the gateway it was paid with. */
export function refundSession(
  ctx: Ctx,
  p: { accountId: string; mode: Mode; paymentId: string; amount?: number; via: 'api' | 'dashboard' },
): Promise<RefundDto> {
  return withLock(p.paymentId, async () => {
    const row = await loadSession(ctx, p.paymentId, { accountId: p.accountId, mode: p.mode });
    if (!row) throw Errors.notFound('Payment not found.');
    if (row.payment_method === 'mbway') throw notRefundable(MBWAY_REFUND_MESSAGE);
    if (row.payment_status !== 'succeeded') throw notRefundable('Only succeeded payments that are not fully refunded can be refunded.');
    if (await blocksRefund(ctx, row.id)) throw notRefundable('This payment has a chargeback, so it cannot be refunded.');
    const done = await refundedSoFar(ctx, row);
    const remaining = Number(row.amount) - done;
    if (row.payment_method === 'pix') {
      // Pix is refunded in full only, and the bank confirms later: the money leaves the balance when the confirmation arrives (see pix.ts).
      if (p.amount !== undefined && p.amount !== remaining)
        throw Errors.validation(PIX_REFUND_MESSAGE, { amount: 'A Pix payment can only be refunded in full' });
      return requestPixRefund(ctx, row, p.via);
    }
    const amount = p.amount ?? remaining;
    if (amount < 1 || amount > remaining) throw notRefundable(`The refund exceeds the refundable amount (${remaining} remaining).`);
    if (!row.provider_ref) throw notRefundable('This payment has no provider reference.');
    const gateway = ctx.gateways.byName(row.provider, row.mode);
    let refund;
    try {
      refund = await gateway.refund({
        providerRef: row.provider_ref,
        paymentId: row.id,
        amount,
        // Same refund retried → same key (the provider returns the first result); a different refund has a different key.
        idempotencyKey: `cashew_refund_${row.id}_${done}_${amount}`,
      });
    } catch (e) {
      ctx.log.error({ gateway: row.provider, detail: e instanceof GatewayError ? e.detail : 'unexpected' }, 'refund failed');
      if (e instanceof GatewayError && e.kind === 'rejected') throw notRefundable('This refund could not be processed.');
      throw gatewayDown();
    }
    const refundId = newId('ref'); // our own id: processor ids never leave the server
    await applyRefund(ctx, { ...evidenceOf(row), refundedTotal: done + refund.amount, source: p.via, refundId });
    return {
      id: refundId,
      paymentId: row.id,
      amount: refund.amount,
      currency: row.currency,
      status: refund.status,
      createdAt: new Date().toISOString(),
    };
  });
}

// ── expiry ──────────────────────────────────────────────────────────────────
/**
 * Open session past expires_at → `expired`; NO payment is created (nothing was charged). The provider payment is cancelled so the
 * customer can no longer pay it. A session whose card attempt already has an outcome (a payment exists) is never touched.
 */
export async function expireSession(ctx: Ctx, row: SessionRow): Promise<void> {
  if (row.status !== 'open' || row.payment_status) return;
  if (row.mb_status === 'awaiting_approval') return; // the customer is being asked in their MB WAY app: that attempt ends first, then the link can expire
  if (hasLivePixCode(row)) return; // a Pix code that can still be paid keeps the link open: when the code ends, the link can expire
  if (row.provider_ref) {
    try {
      const r = await ctx.gateways.byName(row.provider, row.mode).cancel(row.provider_ref);
      if (r === 'already_succeeded') return; // paid in the meantime: the webhook will book it
    } catch (e) {
      // Provider unreachable: still expire (we no longer hand out the client secret); a late payment is booked by its webhook.
      ctx.log.warn({ gateway: row.provider, detail: e instanceof GatewayError ? e.detail : 'unexpected' }, 'cancel on expiry failed');
    }
  }
  await ctx.db.tx(async () => {
    const r = await ctx.db.run(
      "UPDATE checkout_sessions SET status = 'expired' WHERE id = ? AND account_id = ? AND status = 'open' AND expires_at <= ?",
      row.id,
      row.account_id,
      new Date().toISOString(),
    );
    if (r.changes === 1)
      await ctx.audit.record('payment_session.expired', systemActor(row), { sessionId: row.id, mode: row.mode, reason: 'timeout' });
  });
}

/** Lazy expiry on access: returns the up-to-date row. */
export async function freshSession(ctx: Ctx, row: SessionRow): Promise<SessionRow> {
  if (row.mb_status === 'awaiting_approval') {
    // Somebody is looking at a link whose customer is being asked in their MB WAY app: check the attempt now if it is due (never a flood of calls).
    await reconcileIfDue(ctx, row);
    row = (await loadSession(ctx, row.id)) ?? row;
  }
  if (row.px_status === 'pending' || row.px_status === 'paid' || row.px_status === 'refund_requested') {
    // Same for a Pix code that is waiting to be paid, and for a refund that is being processed.
    await reconcilePixIfDue(ctx, row);
    row = (await loadSession(ctx, row.id)) ?? row;
  }
  if (row.status !== 'open' || row.payment_status || !isExpired(row)) return row;
  await expireSession(ctx, row);
  return (await loadSession(ctx, row.id)) ?? row;
}

/** Expires every due open session (optionally only one account's). Returns how many were due. */
export async function expireDue(ctx: Ctx, o: { now?: Date; limit?: number; accountId?: string } = {}): Promise<number> {
  const due = await ctx.db.all<SessionRow>(
    `${SELECT_SESSION} WHERE s.status = 'open' AND s.expires_at <= ?${o.accountId ? ' AND s.account_id = ?' : ''} ORDER BY s.expires_at ASC LIMIT ?`,
    (o.now ?? new Date()).toISOString(),
    ...(o.accountId ? [o.accountId] : []),
    o.limit ?? 100,
  );
  for (const row of due) await expireSession(ctx, row);
  return due.length;
}

/** Periodic sweep (see app.ts): expires due sessions and deletes old idempotency keys / processed webhook events. */
export async function sweepExpired(ctx: Ctx, now: Date = new Date()): Promise<number> {
  const n = await expireDue(ctx, { now });
  await ctx.db.run('DELETE FROM idempotency_keys WHERE created_at < ?', new Date(now.getTime() - IDEMPOTENCY_TTL_MS).toISOString());
  await ctx.db.run('DELETE FROM provider_events WHERE received_at < ?', new Date(now.getTime() - PROVIDER_EVENT_TTL_MS).toISOString());
  return n;
}

export async function listSessions(
  ctx: Ctx,
  accountId: string,
  mode: Mode,
  q: { status?: SessionStatus; currency?: string; limit: number; cursor?: string },
) {
  const cur = decodeCursor(q.cursor);
  const nowIso = new Date().toISOString();
  const where = ['s.account_id = ?', 's.mode = ?'];
  const args: (string | number)[] = [accountId, mode];
  if (q.status) {
    // Same rule as sessionStatusOf(): the payment's status if it exists, else expired (flagged or past its expiry) or open.
    where.push("COALESCE(p.status, CASE WHEN s.status = 'expired' OR s.expires_at <= ? THEN 'expired' ELSE 'open' END) = ?");
    args.push(nowIso, q.status);
  }
  if (q.currency) {
    where.push('s.currency = ?');
    args.push(q.currency);
  }
  if (cur) {
    where.push('(s.created_at < ? OR (s.created_at = ? AND s.id < ?))');
    args.push(cur.at, cur.at, cur.id);
  }
  const rows = await ctx.db.all<SessionRow>(
    `${SELECT_SESSION} WHERE ${where.join(' AND ')} ORDER BY s.created_at DESC, s.id DESC LIMIT ?`,
    ...args,
    q.limit + 1,
  );
  return pageOf(rows, q.limit);
}

// ── hosted checkout (public) ────────────────────────────────────────────────
/** Company legal name from the (encrypted) KYC details when there is one, else the owner's name. Decryption failures are swallowed. */
export async function merchantName(ctx: Ctx, accountId: string): Promise<string> {
  const acct = await ctx.db.one<{ kyc_details_enc: string | null }>('SELECT kyc_details_enc FROM accounts WHERE id = ?', accountId);
  if (acct?.kyc_details_enc) {
    try {
      const d = JSON.parse(decryptField(ctx.env.encryptionKey, acct.kyc_details_enc, `account:${accountId}:kyc`)) as {
        legalName?: unknown;
      };
      if (typeof d.legalName === 'string' && d.legalName.trim()) return d.legalName.trim().slice(0, 120);
    } catch {
      /* fall back to the owner's name */
    }
  }
  const u = await ctx.db.one<{ first_name: string; last_name: string }>(
    'SELECT first_name, last_name FROM users WHERE account_id = ? ORDER BY created_at ASC, id ASC LIMIT 1',
    accountId,
  );
  return u ? `${u.first_name} ${u.last_name}`.trim() : 'Merchant';
}

/** What the customer's browser may know. No email, no account/key identifiers; secrets only while the payment can still be completed. */
export async function toCheckoutDto(ctx: Ctx, row: SessionRow): Promise<CheckoutPublicDto> {
  // A link that can still be paid is withdrawn while its merchant is blocked (ADR-0016): to the customer it is simply not there, and nothing about the
  // merchant or the reason is revealed. Links that are already settled keep rendering (the receipt page, the status after a payment in flight).
  if ((isPayable(row) || canStartMbway(row) || canStartPix(row)) && (await isAccountBlocked(ctx.db, row.account_id)))
    throw Errors.notFound('Payment not found.');
  const methods = methodsOf(row.payment_methods);
  let publishableKey: string | null = null;
  let clientSecret: string | null = null;
  if (isPayable(row) && row.provider_ref && methods.includes('card')) {
    const gw = ctx.gateways.byName(row.provider, row.mode);
    try {
      clientSecret = await gw.retrieveClientSecret(row.provider_ref);
    } catch (e) {
      ctx.log.error(
        { gateway: row.provider, detail: e instanceof GatewayError ? e.detail : 'unexpected' },
        'checkout: client secret unavailable',
      );
      throw gatewayDown();
    }
    publishableKey = gw.publishableKey;
  }
  return {
    id: row.id,
    mode: row.mode,
    gateway: row.provider,
    merchantName: await merchantName(ctx, row.account_id),
    amount: Number(row.amount),
    currency: isCurrency(row.currency) ? row.currency : 'USD',
    description: row.description,
    status: sessionStatusOf(row),
    failureCode: row.failure_code,
    publishableKey,
    clientSecret,
    returnUrl: row.return_url,
    expiresAt: row.expires_at,
    testCards: row.mode === 'test' && methods.includes('card') ? TEST_CARDS : null,
    paymentMethods: methods,
    mbway: mbwayDtoOf(row),
    mbwayTestNumbers:
      row.mode === 'test' && methods.includes('mbway')
        ? MBWAY_TEST_NUMBERS.map((t) => ({ phone: t.phone, outcome: t.outcome, timing: t.timing }))
        : null,
    pix: pixCheckoutDtoOf(row),
    pixTestDocuments:
      row.mode === 'test' && methods.includes('pix')
        ? PIX_TEST_DOCUMENTS.map((t) => ({ document: t.document, outcome: t.outcome, timing: t.timing }))
        : null,
    hasCustomerEmail: !!row.customer_email,
  };
}
