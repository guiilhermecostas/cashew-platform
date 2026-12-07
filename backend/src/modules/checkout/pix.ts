import type { PixCheckoutDto, PixStartRequest, PixStatus, PixFailureCode, RefundDto } from '@cashew/shared';
import { PIX_LIMITS, normalizeBrMobile } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import type { AuditActor } from '../../lib/audit.js';
import { isAccountBlocked } from '../../lib/account-block.js';
import { hmacSha256 } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { openChargeback } from '../chargebacks/service.js';
import { GatewayError } from '../gateway/types.js';
import type { PixLookup } from '../gateway/pix/types.js';
import { pixCheckoutDtoOf } from './pix-dto.js';
import { pixWebhookToken } from './pix-token.js';
import { bookRefund, bookSucceeded, canStartPix, expireSession, isExpired, loadSession, type SessionRow } from './service.js';

/**
 * Pix payments (ADR-0032). The customer gives a name, a CPF or CNPJ and an e-mail, the payment partner returns a QR code and a "copia e cola" code, and the
 * customer pays it in their bank app, usually within seconds. The result is booked ONLY after the partner's lookup says so (a webhook is just a trigger, see
 * `handlePixWebhook`), and a sweeper keeps asking until the charge is final, so a lost webhook never leaves money unbooked.
 *
 * A charge is not a payment (ADR-0010): the payment row exists only once money moved (`paid`). `pending` and `expired` charges live in `pix_charges` alone.
 * What is stored: the amount, the state and, while the charge waits, the code. The payer's name, CPF/CNPJ and e-mail are passed to the partner and never
 * stored, logged or audited; only a keyed hash of the document is kept, to limit how often one document can ask for a code.
 */
const HOUR_MS = 3_600_000;
/** The partner may answer a little after `expiresAt`; after this grace an unpaid charge is closed as expired. */
const EXPIRY_GRACE_MS = 10 * 60_000;
const EARLY_WINDOW_MS = 5 * 60_000;
const EARLY_INTERVAL_MS = 15_000;
const LATE_INTERVAL_MS = 60_000;
/**
 * A PAID live charge is looked at when its postback arrives, and, as a safety net for a postback that never came, every 12 hours for 90 days (the bank's
 * MED window is shorter than that): a refund or a MED the partner did not tell us about is found within half a day.
 */
const PAID_RECHECK_MS = 12 * HOUR_MS;
const PAID_RECHECK_WINDOW_MS = 90 * 24 * HOUR_MS;

type Provider = 'pix' | 'sandbox';
interface ChargeRow {
  id: string;
  session_id: string;
  account_id: string;
  mode: 'test' | 'live';
  provider: Provider;
  provider_ref: string;
  status: PixStatus;
  failure_code: PixFailureCode | null;
  amount: number | string;
  scenario: string | null;
  expires_at: string;
  paid_at: string | null;
  refund_requested_at: string | null;
  refund_id: string | null;
  created_at: string;
  next_check_at: string | null;
}
const CHARGE_COLUMNS =
  'id, session_id, account_id, mode, provider, provider_ref, status, failure_code, amount, scenario, expires_at, paid_at, refund_requested_at, refund_id, created_at, next_check_at';

/** The states a charge can still leave: everything but the three that end it. */
const OPEN_STATES: readonly PixStatus[] = ['pending', 'paid', 'refund_requested'];

const tooMany = (what: string) =>
  new AppError('rate_limited', `Too many Pix requests ${what}. Please wait a while and try again.`, 429, undefined, {
    'retry-after': '600',
  });

/** HMAC of the normalised CPF/CNPJ under the server's secret: lets us count attempts per document without keeping it. */
export const documentHash = (ctx: Ctx, taxId: string): string =>
  hmacSha256(ctx.env.PASSWORD_PEPPER, `pix-document:${taxId}`).toString('hex');

/**
 * The payer's details a refusal pointed at (`pix:http_422:customer.document,customer.email` → `customer.taxId`, `customer.email`). Anything else the partner
 * named (the amount, the items) is not something the payer can fix and marks nothing.
 */
export function customerFieldsOf(detail: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of (detail?.split(':')[2] ?? '').split(',')) {
    const parts = name.toLowerCase().split('.');
    const last = parts[parts.length - 1] ?? '';
    if (['document', 'cpf', 'cnpj', 'tax_id', 'taxid'].includes(last)) out['customer.taxId'] = 'Check the CPF or CNPJ';
    else if (last === 'email' || last === 'e-mail') out['customer.email'] = 'Check the e-mail';
    else if (['phone', 'mobile'].includes(last)) out['customer.phone'] = 'Check the mobile number';
    else if (last === 'name' && parts.includes('customer')) out['customer.name'] = 'Check the name';
  }
  return out;
}

/**
 * Generates the Pix code of a session: the customer is given a QR code and a "copia e cola" code. Used by the API (`paymentMethod: 'pix'`) and by the hosted
 * page (`POST /api/checkout/:id/pix`). One code can wait at a time (a unique index also guarantees it); once it expired or was cancelled, a new one can
 * follow. Everything that can refuse does so BEFORE the partner is called; the charge row and the partner's call share one transaction, so an attempt the
 * partner refused leaves no trace.
 */
export async function startPix(
  ctx: Ctx,
  row: SessionRow,
  customer: PixStartRequest,
  meta: { via: 'api' | 'dashboard' | 'checkout'; actor: AuditActor },
): Promise<PixCheckoutDto> {
  if (row.currency !== 'BRL')
    throw new AppError('pix_currency_must_be_brl', 'Pix is only available in BRL.', 400, { currency: 'Pix is only available in BRL' });
  if (await isAccountBlocked(ctx.db, row.account_id)) throw Errors.notFound('Payment not found.'); // withdrawn like a card link (ADR-0016)
  if (row.mode === 'live' && Number(row.amount) < PIX_LIMITS.minAmount)
    throw Errors.validation('The minimum Pix payment is R$5.00.', { amount: 'The minimum Pix payment is R$5.00' }); // the partner would refuse it
  if (row.px_status === 'pending') throw new AppError('conflict', 'A Pix code is already waiting to be paid on this link.', 409);
  if (!canStartPix(row)) throw new AppError('conflict', 'This payment link can no longer be paid with Pix.', 409);
  const email = customer.email ?? row.customer_email;
  if (!email) throw Errors.validation('Enter an e-mail address.', { 'customer.email': 'E-mail is required' });
  const gateway = ctx.gateways.pix(row.mode); // live without credentials: payments_unavailable (503), never the simulator

  const hash = documentHash(ctx, customer.taxId);
  const since = new Date(Date.now() - HOUR_MS).toISOString();
  const count = async (column: 'session_id' | 'document_hash', value: string) =>
    Number(
      (await ctx.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM pix_charges WHERE ${column} = ? AND created_at > ?`, value, since))!.n,
    );
  if ((await count('session_id', row.id)) >= PIX_LIMITS.maxPerSessionPerHour) throw tooMany('for this payment link');
  if ((await count('document_hash', hash)) >= PIX_LIMITS.maxPerDocumentPerHour) throw tooMany('for this document');

  // The partner may insist on a phone the API never asked for: the store owner's own mobile number stands in, and only when the payer gave none.
  const fallbackPhone = customer.phone
    ? null
    : normalizeBrMobile(
        (
          await ctx.db.one<{ phone: string }>(
            `SELECT phone FROM users WHERE account_id = ? AND team_role = 'owner' ORDER BY created_at LIMIT 1`,
            row.account_id,
          )
        )?.phone ?? '',
      );
  const now = new Date();
  const id = newId('pxc');
  return ctx.db.tx(async () => {
    await ctx.db.run('SELECT id FROM checkout_sessions WHERE id = ? FOR UPDATE', row.id);
    const fresh = await loadSession(ctx, row.id); // after the lock: a new snapshot
    if (!fresh || !canStartPix(fresh)) throw new AppError('conflict', 'This payment link can no longer be paid with Pix.', 409);
    let created;
    try {
      created = await gateway.createCharge({
        sessionId: row.id,
        accountId: row.account_id,
        mode: row.mode,
        amount: Number(row.amount),
        description: row.description,
        customer: { name: customer.name, email, taxId: customer.taxId, phone: customer.phone ?? null },
        fallbackPhone,
        fallbackIp: meta.actor.ip ?? null,
        ip: meta.via === 'checkout' ? (meta.actor.ip ?? null) : null, // only the payer's own address is worth sending (an API call comes from the merchant's server)
        postbackUrl: `${ctx.env.origins[0]}/webhooks/pix/${pixWebhookToken(ctx, id)}`,
        expiresInDays: PIX_LIMITS.expiresInDays,
        now,
      });
    } catch (e) {
      if (!(e instanceof GatewayError)) throw e;
      ctx.log.error({ gateway: gateway.name, mode: row.mode, detail: e.detail }, 'pix: could not start the charge');
      if (e.kind === 'unavailable')
        throw new AppError('processor_unavailable', 'Pix is temporarily unavailable. Please try again in a moment.', 503);
      const fields = customerFieldsOf(e.detail);
      if (Object.keys(fields).length === 0)
        // The partner refused without saying which detail: nothing is marked wrong (the CPF and the e-mail may well be right).
        throw Errors.validation(
          'Pix could not start this payment. Please try again in a moment. If it keeps happening, contact the store.',
        );
      throw Errors.validation('Pix could not start this payment. Check the details marked below and try again.', fields);
    }
    const nowIso = now.toISOString();
    await ctx.db.run(
      `INSERT INTO pix_charges (id, session_id, account_id, mode, provider, provider_ref, status, amount, copy_paste, qr_image, document_hash, scenario,
                                expires_at, created_at, updated_at, next_check_at)
       VALUES (?,?,?,?,?,?,'pending',?,?,?,?,?,?,?,?,?)`,
      id,
      row.id,
      row.account_id,
      row.mode,
      gateway.name,
      created.providerRef,
      Number(row.amount),
      created.copyPaste,
      created.qrImage,
      hash,
      created.scenario ?? null,
      created.expiresAt,
      nowIso,
      nowIso,
      new Date(now.getTime() + EARLY_INTERVAL_MS).toISOString(),
    );
    await ctx.audit.record(
      'pix.started',
      { ...meta.actor, accountId: row.account_id },
      { sessionId: row.id, chargeId: id, mode: row.mode, gateway: gateway.name, amount: Number(row.amount), via: meta.via },
    );
    return pixCheckoutDtoOf({
      px_id: id,
      px_status: 'pending',
      px_failure_code: null,
      px_amount: Number(row.amount),
      px_expires: created.expiresAt,
      px_paid_at: null,
      px_refunded_at: null,
      px_copy_paste: created.copyPaste,
      px_qr: created.qrImage,
    })!;
  });
}

// ── reconciling with the payment partner ─────────────────────────────────────
export type PixReconcileResult =
  'final' | 'waiting' | 'retry' | 'paid' | 'expired' | 'refund_requested' | 'refunded' | 'med' | 'flagged' | 'reversed';

const intervalFor = (createdAt: string, now: Date) =>
  now.getTime() - Date.parse(createdAt) < EARLY_WINDOW_MS ? EARLY_INTERVAL_MS : LATE_INTERVAL_MS;

async function schedule(ctx: Ctx, c: ChargeRow, now: Date): Promise<void> {
  await ctx.db.run(
    "UPDATE pix_charges SET next_check_at = ?, updated_at = ? WHERE id = ? AND status IN ('pending','refund_requested')",
    new Date(now.getTime() + intervalFor(c.created_at, now)).toISOString(),
    now.toISOString(),
    c.id,
  );
  // A paid charge has no "next check": `updated_at` is when it was last looked at (the sweeper's slow safety net, see PAID_RECHECK_MS).
  await ctx.db.run("UPDATE pix_charges SET updated_at = ? WHERE id = ? AND status = 'paid'", now.toISOString(), c.id);
}

/**
 * One transaction: the session row is locked, the charge is re-read under ITS lock (a webhook and the sweeper can meet here: the second one finds the
 * state already moved and does nothing), the amount the partner reports is compared with ours, and the money is booked through the SAME functions cards use
 * (fee on the amount, ledger, outbound webhook, audit).
 *
 * The partner's answer is a state, not an event, so a transition can skip steps (a webhook we missed): a charge we still hold as `pending` that the partner says
 * is refunded was paid first, so the payment is booked before the refund.
 */
async function finish(ctx: Ctx, charge: ChargeRow, look: PixLookup, now: Date): Promise<PixReconcileResult> {
  const result = await ctx.db.tx(async (): Promise<PixReconcileResult> => {
    await ctx.db.run('SELECT id FROM checkout_sessions WHERE id = ? FOR UPDATE', charge.session_id);
    const c = await ctx.db.one<ChargeRow>(`SELECT ${CHARGE_COLUMNS} FROM pix_charges WHERE id = ? FOR UPDATE`, charge.id);
    if (!c || !OPEN_STATES.includes(c.status)) return 'final';
    const row = await loadSession(ctx, c.session_id);
    if (!row) return 'final';
    const nowIso = now.toISOString();
    const amount = Number(c.amount);
    const audit = (type: string, extra: Record<string, unknown> = {}) =>
      ctx.audit.record(
        type,
        { accountId: c.account_id },
        { sessionId: c.session_id, chargeId: c.id, mode: c.mode, gateway: c.provider, ...extra },
      );
    const set = (cols: string, ...args: (string | number | null)[]) =>
      ctx.db.run(`UPDATE pix_charges SET ${cols}, checks = checks + 1, updated_at = ? WHERE id = ?`, ...args, nowIso, c.id);
    /** The code is only kept while the charge waits. */
    const CLEAR = 'copy_paste = NULL, qr_image = NULL';
    let status: PixStatus = c.status;

    const flag = async (
      kind: 'provider_reversal' | 'amount_mismatch' | 'refund_failed',
      type: string,
      extra: Record<string, unknown> = {},
    ) => {
      await ctx.db.run('UPDATE pix_charges SET flag = ?, updated_at = ? WHERE id = ?', kind, nowIso, c.id);
      await audit(type, extra);
    };

    // 1. money received: pending → paid
    const learnedPaid = look.state === 'paid' || look.state === 'refund_requested' || look.state === 'refunded' || look.state === 'med';
    if (c.status === 'pending' && learnedPaid) {
      const reported = look.state === 'paid' ? look.paidAmount : null;
      if (reported !== null && reported !== amount) {
        // The partner says another amount was paid: the payment is NOT booked as a success and staff must look at it.
        await set(`status = 'expired', failure_code = 'pix_canceled', ${CLEAR}, next_check_at = NULL`);
        await flag('amount_mismatch', 'pix.amount_mismatch');
        await ctx.audit.record('payment.mismatch', { accountId: c.account_id }, { paymentId: row.id, mismatch: ['amount'], event: 'pix' });
        return 'flagged';
      }
      await set(`status = 'paid', paid_at = ?, ${CLEAR}, next_check_at = NULL`, nowIso);
      await bookSucceeded(ctx, row, { method: 'pix', brand: null });
      await audit('pix.paid', { amount });
      status = 'paid';
      if (look.state === 'paid') return 'paid';
    }

    switch (look.state) {
      case 'expired': {
        if (status !== 'pending') return 'waiting'; // money already moved: it does not un-happen because the code is "expired" now
        await set(`status = 'expired', failure_code = ?, ${CLEAR}, next_check_at = NULL`, look.reason);
        await audit('pix.expired', { failureCode: look.reason });
        return 'expired';
      }
      case 'refund_requested': {
        if (status === 'paid') {
          await set(
            "status = 'refund_requested', refund_requested_at = COALESCE(refund_requested_at, ?), next_check_at = ?",
            nowIso,
            new Date(now.getTime() + EARLY_INTERVAL_MS).toISOString(),
          );
          await audit('pix.refund_requested', { source: 'partner' });
        }
        return 'refund_requested';
      }
      case 'refunded': {
        if (status !== 'paid' && status !== 'refund_requested') return 'waiting';
        // The money leaves the balance now: the same ledger code as a card refund, the whole amount, once.
        const refundId = c.refund_id ?? newId('ref');
        await bookRefund(ctx, row.payment_status ? row : ((await loadSession(ctx, c.session_id)) ?? row), {
          refundedTotal: amount,
          source: 'webhook',
          refundId,
        });
        await set("status = 'refunded', refunded_at = ?, refund_id = ?, next_check_at = NULL", nowIso, refundId);
        await audit('pix.refunded', { amount });
        return 'refunded';
      }
      case 'refund_failed': {
        if (status !== 'refund_requested') return 'waiting';
        await set("status = 'paid', refund_requested_at = NULL, next_check_at = NULL");
        await flag('refund_failed', 'pix.refund_failed');
        return 'flagged';
      }
      case 'med': {
        if (status !== 'paid' && status !== 'refund_requested') return 'waiting';
        // The customer's bank took it back: a provider chargeback opens (the chargebacks module debits the ledger and tells the merchant).
        try {
          await openChargeback(ctx, {
            accountId: c.account_id,
            paymentId: row.id,
            mode: c.mode,
            reason: 'fraudulent',
            source: 'provider',
            provider: 'pix',
            providerRef: c.id,
            actor: {},
          });
        } catch (e) {
          if (!(e instanceof AppError && e.status === 409)) throw e; // the payment already has a chargeback: it stays, the charge is marked all the same
        }
        await set("status = 'med', next_check_at = NULL");
        await audit('pix.med');
        return 'med';
      }
      case 'partial_refund': {
        // Money moved outside our rules: staff are told; nothing is booked or changed silently.
        await flag('provider_reversal', 'pix.provider_reversal');
        await ctx.db.run('UPDATE pix_charges SET next_check_at = NULL WHERE id = ?', c.id);
        return 'reversed';
      }
      case 'awaiting':
      case 'paid':
      case 'unknown': {
        if (status === 'pending' && c.provider === 'pix' && now.getTime() > Date.parse(c.expires_at) + EXPIRY_GRACE_MS) {
          await set(`status = 'expired', failure_code = 'pix_expired', ${CLEAR}, next_check_at = NULL`);
          await audit('pix.expired', { failureCode: 'pix_expired' });
          return 'expired';
        }
        return 'waiting';
      }
    }
  });
  // A charge that ended without being paid on a link whose own time is over closes the link too (outside the transaction: the expiry path takes its own locks).
  if (result === 'expired') {
    const row = await loadSession(ctx, charge.session_id);
    if (row && isExpired(row)) await expireSession(ctx, row);
  }
  return result;
}

const UNKNOWN_SEEN = new Set<string>();

/**
 * Asks the payment partner about one charge and books what it says. The partner is called OUTSIDE any database transaction. A partner that cannot answer
 * (network, 5xx, 429) changes nothing: the charge is checked again later. Safe to call any number of times and from any number of processes.
 */
export async function reconcileCharge(ctx: Ctx, chargeId: string, now: Date = new Date()): Promise<PixReconcileResult> {
  const c = await ctx.db.one<ChargeRow>(`SELECT ${CHARGE_COLUMNS} FROM pix_charges WHERE id = ?`, chargeId);
  if (!c || !OPEN_STATES.includes(c.status)) return 'final';
  let look: PixLookup;
  try {
    look = await ctx.gateways.pixByName(c.provider, c.mode).lookup(c.provider_ref, {
      createdAt: c.created_at,
      expiresAt: c.expires_at,
      paidAt: c.paid_at,
      scenario: c.scenario,
      amount: Number(c.amount),
      status: c.status,
      refundRequestedAt: c.refund_requested_at,
      now,
    });
  } catch (e) {
    // The partner could not answer (or its credentials were removed): ask again later; never guess.
    ctx.log.warn(
      { mode: c.mode, gateway: c.provider, detail: e instanceof GatewayError ? e.detail : 'unexpected' },
      'pix: lookup failed, will retry',
    );
    await schedule(ctx, c, now);
    return 'retry';
  }
  // An answer that was not understood changes nothing, but it must not be silent: a partner that words things differently than documented would otherwise
  // leave paid charges "waiting" with nothing in the log. Once per charge and kind of answer per process, and only fixed words (see `whyUnknown`).
  if (look.state === 'unknown' && look.why && !UNKNOWN_SEEN.has(`${c.id}:${look.why}`)) {
    if (UNKNOWN_SEEN.size > 500) UNKNOWN_SEEN.clear();
    UNKNOWN_SEEN.add(`${c.id}:${look.why}`);
    ctx.log.warn(
      { mode: c.mode, gateway: c.provider, chargeId: c.id, why: look.why },
      'pix: the partner answer was not understood, the charge keeps waiting',
    );
  }
  const result = await finish(ctx, c, look, now);
  // Keep asking while something is still expected: a waiting code, a refund that is not confirmed yet.
  if (result === 'waiting' || result === 'refund_requested') await schedule(ctx, c, now);
  return result;
}

/**
 * Lazy check while somebody is looking (the hosted page polls, the merchant retrieves the session): the simulator answers at once; the real partner is asked
 * at most when the charge is due, so a page polling every few seconds does not become a flood of calls.
 */
export async function reconcilePixIfDue(ctx: Ctx, row: SessionRow, now: Date = new Date()): Promise<void> {
  if (!row.px_id || !row.px_status || !OPEN_STATES.includes(row.px_status)) return;
  const c = await ctx.db.one<Pick<ChargeRow, 'provider' | 'status' | 'next_check_at'>>(
    'SELECT provider, status, next_check_at FROM pix_charges WHERE id = ?',
    row.px_id,
  );
  if (!c) return;
  if (c.provider === 'pix') {
    // The real partner: a waiting code or a requested refund, and only when due. A paid charge is looked at when its webhook arrives.
    if (c.status === 'paid') return;
    if (c.next_check_at && Date.parse(c.next_check_at) > now.getTime()) return;
  }
  await reconcileCharge(ctx, row.px_id, now);
}

/** The periodic sweep (app.ts): every charge that still waits for something and is due is checked. Returns how many were checked. */
export async function sweepPix(ctx: Ctx, now: Date = new Date(), limit = 50): Promise<number> {
  const due = await ctx.db.all<{ id: string }>(
    // The simulator sends no webhooks, so its paid charges are followed too (its MED arrives some seconds after the payment).
    `SELECT id FROM pix_charges
      WHERE (status IN ('pending','refund_requested') AND (provider = 'sandbox' OR next_check_at IS NULL OR next_check_at <= ?))
         OR (provider = 'sandbox' AND status = 'paid' AND scenario = 'med')
         OR (provider = 'pix' AND status = 'paid' AND paid_at > ? AND updated_at <= ?)
      ORDER BY created_at ASC LIMIT ?`,
    now.toISOString(),
    new Date(now.getTime() - PAID_RECHECK_WINDOW_MS).toISOString(),
    new Date(now.getTime() - PAID_RECHECK_MS).toISOString(),
    limit,
  );
  for (const d of due)
    await reconcileCharge(ctx, d.id, now).catch((e) => ctx.log.warn({ err: (e as Error)?.name }, 'pix: reconcile failed'));
  return due.length;
}

/**
 * A call to the postback address (its token already verified: `chargeId` is ours). It only says WHICH charge to look at: the result is booked from the
 * lookup, never from the request, so a replayed or tampered call can change nothing. A paid charge is looked at too, to learn about a refund or a MED.
 */
export async function handlePixWebhook(ctx: Ctx, chargeId: string, now: Date = new Date()): Promise<'unknown' | PixReconcileResult> {
  const c = await ctx.db.one<Pick<ChargeRow, 'id' | 'status'>>('SELECT id, status FROM pix_charges WHERE id = ?', chargeId);
  if (!c) return 'unknown';
  if (!OPEN_STATES.includes(c.status)) return 'final';
  return reconcileCharge(ctx, c.id, now);
}

// ── refunds ──────────────────────────────────────────────────────────────────
/**
 * A refund of the whole amount, asked for by the merchant (call inside the per-payment lock of `refundSession`). The partner processes it later: the charge
 * becomes `refund_requested`, the payment stays `succeeded` and the money stays in the balance until the lookup confirms it (see `finish`).
 */
export async function requestPixRefund(ctx: Ctx, row: SessionRow, via: 'api' | 'dashboard'): Promise<RefundDto> {
  const c = await ctx.db.one<ChargeRow>(
    `SELECT ${CHARGE_COLUMNS} FROM pix_charges WHERE session_id = ? AND status IN ('paid','refund_requested') ORDER BY created_at DESC, id DESC LIMIT 1`,
    row.id,
  );
  if (!c) throw new AppError('payment_not_refundable', 'Only succeeded payments that are not fully refunded can be refunded.', 409);
  if (c.status === 'refund_requested')
    throw new AppError('payment_not_refundable', 'A refund of this payment was already requested and is being processed.', 409);
  const gateway = ctx.gateways.pixByName(c.provider, c.mode);
  let outcome: 'requested' | 'not_allowed';
  try {
    outcome = await gateway.refund(c.provider_ref, { status: c.status });
  } catch (e) {
    ctx.log.error({ gateway: c.provider, detail: e instanceof GatewayError ? e.detail : 'unexpected' }, 'pix: refund failed');
    if (e instanceof GatewayError && e.kind === 'rejected')
      throw new AppError('payment_not_refundable', 'This refund could not be processed.', 409);
    throw new AppError('processor_unavailable', 'Pix is temporarily unavailable. Please try again in a moment.', 502);
  }
  if (outcome === 'not_allowed') throw new AppError('payment_not_refundable', 'This payment cannot be refunded now.', 409);
  const id = newId('ref'); // our own id: the partner's ids never leave the server
  const now = new Date();
  const nowIso = now.toISOString();
  const r = await ctx.db.run(
    "UPDATE pix_charges SET status = 'refund_requested', refund_requested_at = ?, refund_id = ?, next_check_at = ?, updated_at = ? WHERE id = ? AND status = 'paid'",
    nowIso,
    id,
    new Date(now.getTime() + EARLY_INTERVAL_MS).toISOString(),
    nowIso,
    c.id,
  );
  if (r.changes !== 1)
    throw new AppError('payment_not_refundable', 'A refund of this payment was already requested and is being processed.', 409);
  await ctx.audit.record(
    'pix.refund_requested',
    { accountId: row.account_id },
    { sessionId: row.id, chargeId: c.id, mode: row.mode, gateway: c.provider, amount: Number(row.amount), via },
  );
  return { id, paymentId: row.id, amount: Number(row.amount), currency: row.currency, status: 'pending', createdAt: nowIso };
}
