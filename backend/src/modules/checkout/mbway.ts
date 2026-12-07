import {
  MBWAY_FAILURE_CODES,
  PAYMENT_ID_RE,
  maskPtMobile,
  type MbwayCustomer,
  type MbwayDto,
  type MbwayFailureCode,
  type MbwayStatus,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import type { AuditActor } from '../../lib/audit.js';
import { isAccountBlocked } from '../../lib/account-block.js';
import { hmacSha256 } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { GatewayError } from '../gateway/types.js';
import type { MbwayLookup, MbwayWebhookTrigger } from '../gateway/mbway/types.js';
import { mbwayDtoOf } from './mbway-dto.js';
import { bookFailed, bookSucceeded, canStartMbway, loadSession, type SessionRow } from './service.js';

/**
 * MB WAY payments (ADR-0022). The customer gives a Portuguese mobile number and a NIF, the payment partner asks them in the MB WAY app, and the
 * customer approves within a few minutes. The result is booked ONLY after the partner's lookup says so (a webhook is just a trigger, see
 * `handleMbwayWebhook`), and a sweeper keeps asking until the charge is final, so a lost webhook never leaves money unbooked.
 *
 * What is stored: the base amount, the VAT, the total, the masked phone and a keyed hash of it (to limit how often one phone can be asked). The NIF
 * and the customer's name are passed to the partner and never stored, logged or audited.
 */
const HOUR_MS = 3_600_000;
const MAX_PER_SESSION_PER_HOUR = 5;
const MAX_PER_PHONE_PER_HOUR = 3;
/** The partner may answer a little after `expiresAt`; after this grace an unpaid charge is closed as expired. */
const EXPIRY_GRACE_MS = 10 * 60_000;
const EARLY_WINDOW_MS = 5 * 60_000;
const EARLY_INTERVAL_MS = 20_000;
const LATE_INTERVAL_MS = 60_000;

interface ChargeRow {
  id: string;
  session_id: string;
  account_id: string;
  mode: 'test' | 'live';
  provider: 'eaglepay' | 'sandbox';
  provider_ref: string;
  status: MbwayStatus;
  failure_code: MbwayFailureCode | null;
  amount: number | string;
  vat_amount: number | string;
  total_amount: number | string;
  vat_rate_bps: number;
  phone_masked: string;
  scenario: string | null;
  expires_at: string;
  created_at: string;
  next_check_at: string | null;
}
const CHARGE_COLUMNS =
  'id, session_id, account_id, mode, provider, provider_ref, status, failure_code, amount, vat_amount, total_amount, vat_rate_bps, phone_masked, scenario, expires_at, created_at, next_check_at';

const tooMany = (what: string) =>
  new AppError('rate_limited', `Too many MB WAY requests ${what}. Please wait a while and try again.`, 429, undefined, {
    'retry-after': '600',
  });

/** HMAC of the normalised number under the server's secret: lets us count attempts per phone without keeping the number. */
export const phoneHash = (ctx: Ctx, phone: string): string => hmacSha256(ctx.env.PASSWORD_PEPPER, `mbway-phone:${phone}`).toString('hex');

/**
 * Starts an MB WAY payment on a session: the customer is asked in their app. Used by the API (`paymentMethod: 'mbway'`), and by the hosted page
 * (`POST /api/checkout/:id/mbway`). One attempt can wait at a time (a unique index also guarantees it); a failed or expired attempt can be followed by a new
 * one. Everything that can refuse does so BEFORE the partner is called; the charge row and the partner's call share one transaction, so an attempt the
 * partner refused leaves no trace.
 */
export async function startMbway(
  ctx: Ctx,
  row: SessionRow,
  customer: MbwayCustomer,
  meta: { via: 'api' | 'dashboard' | 'checkout'; actor: AuditActor },
): Promise<MbwayDto> {
  if (row.currency !== 'EUR')
    throw new AppError('mbway_currency_must_be_eur', 'MB WAY is only available in EUR.', 400, {
      currency: 'MB WAY is only available in EUR',
    });
  if (await isAccountBlocked(ctx.db, row.account_id)) throw Errors.notFound('Payment not found.'); // withdrawn like a card link (ADR-0016)
  if (row.mb_status === 'awaiting_approval')
    throw new AppError('conflict', 'An MB WAY payment is already waiting for the customer’s approval on this link.', 409);
  if (!canStartMbway(row)) throw new AppError('conflict', 'This payment link can no longer be paid with MB WAY.', 409);
  const gateway = ctx.gateways.mbway(row.mode); // live without credentials: payments_unavailable (503), never the simulator

  const hash = phoneHash(ctx, customer.phone);
  const since = new Date(Date.now() - HOUR_MS).toISOString();
  const count = async (column: 'session_id' | 'phone_hash', value: string) =>
    Number(
      (await ctx.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM mbway_charges WHERE ${column} = ? AND created_at > ?`, value, since))!.n,
    );
  if ((await count('session_id', row.id)) >= MAX_PER_SESSION_PER_HOUR) throw tooMany('for this payment link');
  if ((await count('phone_hash', hash)) >= MAX_PER_PHONE_PER_HOUR) throw tooMany('for this phone number');

  const now = new Date();
  const id = newId('mbw');
  return ctx.db.tx(async () => {
    await ctx.db.run('SELECT id FROM checkout_sessions WHERE id = ? FOR UPDATE', row.id);
    const fresh = await loadSession(ctx, row.id); // after the lock: a new snapshot
    if (!fresh || !canStartMbway(fresh)) throw new AppError('conflict', 'This payment link can no longer be paid with MB WAY.', 409);
    let created;
    try {
      created = await gateway.createCharge({
        sessionId: row.id,
        accountId: row.account_id,
        mode: row.mode,
        amount: Number(row.amount),
        description: row.description,
        customer: { name: customer.name, email: row.customer_email, phone: customer.phone, taxId: customer.taxId },
        postbackUrl: `${ctx.env.origins[0]}/webhooks/eaglepay`,
        now,
      });
    } catch (e) {
      if (!(e instanceof GatewayError)) throw e;
      ctx.log.error({ gateway: gateway.name, mode: row.mode, detail: e.detail }, 'mbway: could not start the charge');
      if (e.kind === 'unavailable')
        throw new AppError('processor_unavailable', 'MB WAY is temporarily unavailable. Please try again in a moment.', 503);
      throw Errors.validation('MB WAY could not start this payment. Check the phone number and NIF and try again.', {
        'customer.phone': 'Check the phone number',
        'customer.taxId': 'Check the NIF',
      });
    }
    const nowIso = now.toISOString();
    await ctx.db.run(
      `INSERT INTO mbway_charges (id, session_id, account_id, mode, provider, provider_ref, status, amount, vat_amount, total_amount, vat_rate_bps,
                                  phone_masked, phone_hash, scenario, expires_at, created_at, updated_at, next_check_at)
       VALUES (?,?,?,?,?,?,'awaiting_approval',?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      row.id,
      row.account_id,
      row.mode,
      gateway.name,
      created.providerRef,
      Number(row.amount),
      created.vatAmount,
      created.totalAmount,
      created.vatRateBps,
      maskPtMobile(customer.phone),
      hash,
      created.scenario ?? null,
      created.expiresAt,
      nowIso,
      nowIso,
      new Date(now.getTime() + EARLY_INTERVAL_MS).toISOString(),
    );
    await ctx.audit.record(
      'mbway.started',
      { ...meta.actor, accountId: row.account_id },
      {
        sessionId: row.id,
        chargeId: id,
        mode: row.mode,
        gateway: gateway.name,
        amount: Number(row.amount),
        totalAmount: created.totalAmount,
        via: meta.via,
      },
    );
    return mbwayDtoOf({
      mb_id: id,
      mb_status: 'awaiting_approval',
      mb_failure_code: null,
      mb_phone: maskPtMobile(customer.phone),
      mb_amount: Number(row.amount),
      mb_vat: created.vatAmount,
      mb_total: created.totalAmount,
      mb_rate: created.vatRateBps,
      mb_expires: created.expiresAt,
    })!;
  });
}

// ── reconciling with the payment partner ─────────────────────────────────────
export type ReconcileResult = 'final' | 'waiting' | 'retry' | 'succeeded' | 'failed' | 'expired' | 'flagged' | 'reversed';

const intervalFor = (createdAt: string, now: Date) =>
  now.getTime() - Date.parse(createdAt) < EARLY_WINDOW_MS ? EARLY_INTERVAL_MS : LATE_INTERVAL_MS;

async function schedule(ctx: Ctx, c: ChargeRow, now: Date): Promise<void> {
  await ctx.db.run(
    "UPDATE mbway_charges SET next_check_at = ?, updated_at = ? WHERE id = ? AND status = 'awaiting_approval'",
    new Date(now.getTime() + intervalFor(c.created_at, now)).toISOString(),
    now.toISOString(),
    c.id,
  );
}

type Final =
  | { kind: 'succeeded'; grossAmount: number | null }
  | { kind: 'failed'; failureCode: MbwayFailureCode }
  | { kind: 'expired' }
  | { kind: 'reversed'; reversal: 'refunded' | 'chargeback' };

/**
 * One transaction: the session row is locked, the charge is re-read under ITS lock (a webhook and the sweeper can meet here: the second one finds it
 * final and does nothing), the amount the partner reports is compared with ours, and the payment is booked through the SAME functions cards use
 * (fee on the base amount, ledger, outbound webhook, audit).
 */
async function finish(ctx: Ctx, charge: ChargeRow, f: Final, now: Date): Promise<ReconcileResult> {
  return ctx.db.tx(async () => {
    await ctx.db.run('SELECT id FROM checkout_sessions WHERE id = ? FOR UPDATE', charge.session_id);
    const c = await ctx.db.one<ChargeRow>(`SELECT ${CHARGE_COLUMNS} FROM mbway_charges WHERE id = ? FOR UPDATE`, charge.id);
    if (!c || c.status !== 'awaiting_approval') return 'final';
    const row = await loadSession(ctx, c.session_id);
    if (!row) return 'final';
    const amount = Number(c.amount);
    const vat = { vatAmount: Number(c.vat_amount), customerTotal: Number(c.total_amount) };
    const nowIso = now.toISOString();
    const close = (status: MbwayStatus, code: MbwayFailureCode | null, flag: string | null = null) =>
      ctx.db.run(
        'UPDATE mbway_charges SET status = ?, failure_code = ?, flag = COALESCE(?, flag), next_check_at = NULL, checks = checks + 1, updated_at = ? WHERE id = ?',
        status,
        code,
        flag,
        nowIso,
        c.id,
      );
    const audit = (type: string, extra: Record<string, unknown> = {}) =>
      ctx.audit.record(
        type,
        { accountId: c.account_id },
        { sessionId: c.session_id, chargeId: c.id, mode: c.mode, gateway: c.provider, ...extra },
      );

    if (f.kind === 'reversed') {
      // The partner refunded it or the customer disputed it: money moved outside our API. Staff are told; nothing is booked or changed silently.
      await ctx.db.run(
        "UPDATE mbway_charges SET flag = 'provider_reversal', next_check_at = NULL, updated_at = ? WHERE id = ?",
        nowIso,
        c.id,
      );
      await audit('mbway.provider_reversal', { reversal: f.reversal });
      return 'reversed';
    }
    if (f.kind === 'succeeded') {
      if (f.grossAmount !== null && f.grossAmount !== amount && f.grossAmount !== vat.customerTotal) {
        // The partner says another amount was paid: the payment is NOT booked as a success and staff must look at it.
        await close('failed', 'mbway_rejected', 'amount_mismatch');
        await bookFailed(ctx, row, { failureCode: 'mbway_rejected', method: 'mbway', vat });
        await ctx.audit.record(
          'payment.mismatch',
          { accountId: c.account_id },
          { paymentId: row.id, mismatch: ['amount'], event: 'mbway' },
        );
        await audit('mbway.amount_mismatch');
        return 'flagged';
      }
      await close('succeeded', null);
      await bookSucceeded(ctx, row, { method: 'mbway', brand: null, vat });
      await audit('mbway.succeeded', { amount, totalAmount: vat.customerTotal });
      return 'succeeded';
    }
    const code: MbwayFailureCode = f.kind === 'expired' ? 'mbway_expired' : f.failureCode;
    await close(f.kind === 'expired' ? 'expired' : 'failed', code);
    await bookFailed(ctx, row, { failureCode: code, method: 'mbway', vat });
    await audit(f.kind === 'expired' ? 'mbway.expired' : 'mbway.failed', { failureCode: code });
    return f.kind === 'expired' ? 'expired' : 'failed';
  });
}

/**
 * Asks the payment partner about one charge and books what it says. The partner is called OUTSIDE any database transaction. A partner that cannot
 * answer (network, 5xx, 429) changes nothing: the charge is checked again later. Safe to call any number of times and from any number of processes.
 */
export async function reconcileCharge(ctx: Ctx, chargeId: string, now: Date = new Date()): Promise<ReconcileResult> {
  const c = await ctx.db.one<ChargeRow>(`SELECT ${CHARGE_COLUMNS} FROM mbway_charges WHERE id = ?`, chargeId);
  if (!c || c.status !== 'awaiting_approval') return 'final';
  let look: MbwayLookup;
  try {
    look = await ctx.gateways
      .mbwayByName(c.provider, c.mode)
      .lookup(c.provider_ref, { createdAt: c.created_at, expiresAt: c.expires_at, scenario: c.scenario, amount: Number(c.amount), now });
  } catch (e) {
    // The partner could not answer (or its credentials were removed): ask again later; never guess.
    ctx.log.warn(
      { mode: c.mode, gateway: c.provider, detail: e instanceof GatewayError ? e.detail : 'unexpected' },
      'mbway: lookup failed, will retry',
    );
    await schedule(ctx, c, now);
    return 'retry';
  }
  switch (look.state) {
    case 'paid':
      return finish(ctx, c, { kind: 'succeeded', grossAmount: look.grossAmount }, now);
    case 'failed':
      return finish(ctx, c, { kind: 'failed', failureCode: look.failureCode }, now);
    case 'expired':
      return finish(ctx, c, { kind: 'expired' }, now);
    case 'reversed':
      return finish(ctx, c, { kind: 'reversed', reversal: look.kind }, now);
    case 'awaiting':
    case 'unknown':
      if (c.provider === 'eaglepay' && now.getTime() > Date.parse(c.expires_at) + EXPIRY_GRACE_MS)
        return finish(ctx, c, { kind: 'expired' }, now);
      await schedule(ctx, c, now);
      return 'waiting';
  }
}

/**
 * Lazy check while somebody is looking (the hosted page polls, the merchant retrieves the session): the simulator answers at once; the real partner is asked
 * at most when the charge is due, so a page polling every few seconds does not become a flood of calls.
 */
export async function reconcileIfDue(ctx: Ctx, row: SessionRow, now: Date = new Date()): Promise<void> {
  if (row.mb_status !== 'awaiting_approval' || !row.mb_id) return;
  const c = await ctx.db.one<Pick<ChargeRow, 'provider' | 'next_check_at'>>(
    'SELECT provider, next_check_at FROM mbway_charges WHERE id = ?',
    row.mb_id,
  );
  if (!c) return;
  if (c.provider === 'eaglepay' && c.next_check_at && Date.parse(c.next_check_at) > now.getTime()) return;
  await reconcileCharge(ctx, row.mb_id, now);
}

/** The periodic sweep (app.ts): every charge that is still waiting and due is checked. Returns how many were checked. */
export async function sweepMbway(ctx: Ctx, now: Date = new Date(), limit = 50): Promise<number> {
  const due = await ctx.db.all<{ id: string }>(
    "SELECT id FROM mbway_charges WHERE status = 'awaiting_approval' AND (provider = 'sandbox' OR next_check_at IS NULL OR next_check_at <= ?) ORDER BY created_at ASC LIMIT ?",
    now.toISOString(),
    limit,
  );
  for (const d of due)
    await reconcileCharge(ctx, d.id, now).catch((e) => ctx.log.warn({ err: (e as Error)?.name }, 'mbway: reconcile failed'));
  return due.length;
}

/**
 * A verified webhook from the payment partner. It only says WHICH transaction to look at: the result is booked from the lookup, never from the webhook
 * body, so a replayed, forged-but-validly-signed-by-someone-else or tampered body can change nothing. A transaction that is not ours is ignored.
 */
export async function handleMbwayWebhook(ctx: Ctx, t: MbwayWebhookTrigger, now: Date = new Date()): Promise<'unknown' | ReconcileResult> {
  const c = await ctx.db.one<Pick<ChargeRow, 'id' | 'status'>>(
    "SELECT id, status FROM mbway_charges WHERE provider = 'eaglepay' AND provider_ref = ?",
    t.transactionId,
  );
  if (!c) {
    // Not one of ours (or the start never committed). Only a reference that looks like ours is worth a line for staff; nothing is booked.
    if (t.externalId && PAYMENT_ID_RE.test(t.externalId))
      ctx.log.warn({ sessionId: t.externalId }, 'mbway webhook for a transaction we have no charge for');
    return 'unknown';
  }
  if (c.status !== 'awaiting_approval') return 'final';
  return reconcileCharge(ctx, c.id, now);
}

export { MBWAY_FAILURE_CODES };
