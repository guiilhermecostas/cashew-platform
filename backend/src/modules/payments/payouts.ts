import { createHash, randomBytes } from 'node:crypto';
import {
  formatRate,
  formatWithdrawalAmount,
  isConvertedForWithdrawal,
  normalizeEndToEndId,
  normalizeTxHash,
  quoteWithdrawal,
  type Currency,
  type Mode,
  type PayoutDto,
  type PayoutNetwork,
  type PixKeyType,
  type WithdrawalQuote,
} from '@cashew/shared';
import { assertAccountActive, isAccountBlocked } from '../../lib/account-block.js';
import { hasFaceHold } from '../../lib/face-hold.js';
import type { AuditActor } from '../../lib/audit.js';
import type { Ctx } from '../../lib/context.js';
import { decryptField, encryptField } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import type { MailMessage } from '../../lib/mailer.js';
import {
  withdrawalCanceledMail,
  withdrawalFailedMail,
  withdrawalPaidMail,
  withdrawalRequestedMail,
  type WithdrawalMailContext,
} from '../../lib/withdrawal-mails.js';
import { DAY_MS, addLedgerEntry, availableBalance } from './ledger.js';
import { decodeCursor, pageOf } from './cursor.js';
import { withdrawalTermsFor } from './payout-settings.js';
import { emitPayoutEvent } from '../webhooks/events.js';
import { systemNotify } from '../notifications/system.js';
import { accountRecipients } from '../team/access.js';

/** Where a TEST withdrawal that names no wallet "goes". Test withdrawals are simulated: nothing is sent anywhere. */
export const TEST_DESTINATION = 'Test wallet (simulated)';

export interface PayoutRow {
  id: string;
  account_id: string;
  mode: Mode;
  currency: Currency;
  amount: number;
  status: PayoutDto['status'];
  bank_account_id: string | null;
  destination_label: string;
  arrival_date: string;
  failure_reason: string | null;
  created_at: string;
  network: PayoutNetwork | null;
  address_enc: string | null;
  fee: number;
  usdt_amount: number;
  fx_rate_ppm: number;
  tx_hash: string | null;
  processed_at: string | null;
  processed_by: string | null;
  idempotency_key: string | null;
  request_hash: string | null;
  // The Pix rail (ADR-0034). Absent or 'usdt' on a USDT withdrawal.
  rail?: 'usdt' | 'pix';
  source?: 'dashboard' | 'api';
  pix_key_type?: PixKeyType | null;
  destination_hash?: string | null;
  net_amount?: number | null;
  end_to_end_id?: string | null;
  description?: string | null;
  metadata?: string | null;
  needs_approval?: boolean;
  approved_by?: string | null;
  approved_at?: string | null;
  api_key_id?: string | null;
}

/**
 * Withdrawals (payouts), paid in USDT (ADR-0017).
 *
 *  - Requesting one takes the whole amount (fee included) from the balance through an append-only ledger entry, under the account row's lock, and
 *    FREEZES everything that decides what is sent: the flat fee, the exchange rate, the USDT amount, the network and the (encrypted) address.
 *  - LIVE withdrawals are moved by staff, never by a timer: `pending` → `in_transit` → `paid` (with the transaction hash) | `failed`. A failure, or a
 *    cancellation by the merchant while still `pending`, credits the WHOLE amount back through another ledger entry linked to the payout.
 *  - TEST withdrawals are simulated: the status follows the clock (`payoutStatusAt`), a fake hash appears when it is `paid`, and no one is paid.
 *  - Every transition locks the payout row AND is a conditional UPDATE (`WHERE status = <the status that was read>`), so two staff members (or a staff
 *    member and the merchant) can never both decide it. Repeating the same decision is a no-op, a contradicting one is a 409.
 */
export const toPayoutDto = (r: PayoutRow): PayoutDto => ({
  id: r.id,
  mode: r.mode,
  currency: r.currency,
  amount: Number(r.amount),
  status: r.status,
  destination: r.destination_label,
  network: r.network,
  fee: Number(r.fee),
  usdtAmount: Number(r.usdt_amount),
  exchangeRate: r.rail !== 'pix' && isConvertedForWithdrawal(r.currency) ? formatRate(Number(r.fx_rate_ppm)) : null,
  txHash: r.tx_hash,
  createdAt: r.created_at,
  failureReason: r.failure_reason,
  ...(r.rail === 'pix'
    ? {
        rail: 'pix' as const,
        pixKeyType: r.pix_key_type ?? null,
        netAmount: r.net_amount == null ? null : Number(r.net_amount),
        endToEndId: r.end_to_end_id ?? null,
        source: r.source ?? 'dashboard',
        awaitingApproval: !!r.needs_approval && !r.approved_at,
      }
    : {}),
});

/** A refused quote as the API tells it. */
export function quoteError(q: Extract<WithdrawalQuote, { ok: false }>, currency: Currency): AppError {
  if (q.reason === 'rate_unavailable')
    return new AppError(
      'fx_rate_unavailable',
      `${currency} balances cannot be withdrawn yet: the exchange rate has not been set. Please contact support.`,
      409,
    );
  if (q.reason === 'below_minimum') {
    const message = `The minimum withdrawal is ${formatWithdrawalAmount(q.minimum, currency)}`;
    return Errors.validation(`${message}.`, { amount: message });
  }
  return Errors.validation('The amount must be larger than the withdrawal fee.', { amount: 'Must be larger than the withdrawal fee' });
}

// ── e-mail to the account's users (never blocks, never fails a request) ─────
export function notifyOwners(ctx: Ctx, accountId: string, build: (to: string, name: string, origin: string) => MailMessage): void {
  void (async () => {
    try {
      const origin = ctx.env.origins[0]!;
      for (const u of await accountRecipients(ctx.db, accountId, 'balances:read'))
        await ctx.mailer.send(build(u.email, u.first_name, origin)).catch(() => undefined);
    } catch {
      /* mail problems never block money */
    }
  })();
}
export const notifyLive = (
  ctx: Ctx,
  p: PayoutDto,
  accountId: string,
  mail: (to: string, name: string, origin: string, w: PayoutDto, c: WithdrawalMailContext) => MailMessage,
  c: WithdrawalMailContext,
) => {
  if (p.mode === 'live') notifyOwners(ctx, accountId, (to, name, origin) => mail(to, name, origin, p, c));
};

// ── creating a withdrawal ───────────────────────────────────────────────────
export interface NewPayout {
  accountId: string;
  mode: Mode;
  currency: Currency;
  /** What leaves the balance (the fee is deducted from it). */
  amount: number;
  /** The payout account to send to: required in live mode (it must be approved), optional in test mode. */
  walletId?: string | null;
  /** What the merchant was shown they would receive (USDT cents): a different result is refused. */
  expectedUsdtAmount?: number;
  /** The client's idempotency key and the hash of what it asked for: the same key + the same request returns the first withdrawal, another request is a 409. */
  idempotencyKey?: string;
  requestHash?: string;
  /** The authenticator time step that proved this request: it is CLAIMED (single use) inside the transaction, after every rule has passed. */
  totp?: { userId: string; step: number };
  /** The address the request came from (shown in the e-mail to the account's users). */
  ip?: string | null;
  at?: Date;
}
export interface Created {
  payout: PayoutDto;
  /** true = the same idempotency key and request were seen before: the FIRST withdrawal is returned and nothing was created. */
  replayed: boolean;
}

/** The hash of what a request asks for (not the authenticator code or the preview, which differ between retries). */
export const requestHashOf = (r: { mode: Mode; currency: Currency; amount: number; walletId?: string | null }): string =>
  createHash('sha256')
    .update(JSON.stringify([r.mode, r.currency, r.amount, r.walletId ?? '']))
    .digest('hex');

const idempotencyConflict = () =>
  new AppError(
    'idempotency_conflict',
    'This Idempotency-Key was already used for a different withdrawal request. Use a new key for a new request.',
    409,
  );

/** The withdrawal this key already created for this account (same request), or null. A key reused for another request is a 409. */
export async function findIdempotent(ctx: Ctx, accountId: string, key: string, hash: string): Promise<PayoutDto | null> {
  const prior = await ctx.db.one<PayoutRow>('SELECT * FROM payouts WHERE account_id = ? AND idempotency_key = ?', accountId, key);
  if (!prior) return null;
  if (prior.request_hash !== hash) throw idempotencyConflict();
  return toPayoutDto(prior);
}

interface WalletRow {
  id: string;
  kind: 'wallet' | 'pix';
  network: PayoutNetwork;
  label: string;
  status: 'in_review' | 'approved' | 'rejected';
  rejection_reason: string | null;
  details_enc: string;
  approved_at: string;
}

const utcText = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

/**
 * Creates a withdrawal. The idempotency key, the terms, the pauses and limits, the wallet, the balance check and BOTH inserts happen inside one
 * transaction that first LOCKS the owning accounts row (SELECT … FOR UPDATE): concurrent withdrawals of one account queue up, so each one reads the
 * balance and the 24-hour total left by the previous one and two requests can never spend the same funds; a block that commits first is seen here
 * (ADR-0016) and one that comes later waits for this transaction. The wallet row is locked too (FOR UPDATE), so a review or a removal cannot slip in
 * between the check and the debit.
 */
export async function createPayout(ctx: Ctx, p: NewPayout): Promise<Created> {
  const created = await ctx.db.tx(async (): Promise<Created> => {
    await assertAccountActive(ctx.db, p.accountId, { lock: true, moneyOut: true });

    if (p.idempotencyKey) {
      const prior = await findIdempotent(ctx, p.accountId, p.idempotencyKey, p.requestHash ?? '');
      if (prior) return { payout: prior, replayed: true };
    }

    const terms = await withdrawalTermsFor(ctx.db, p.accountId);
    const quote = quoteWithdrawal({ amount: p.amount, currency: p.currency, terms });
    if (!quote.ok) throw quoteError(quote, p.currency);
    if (p.expectedUsdtAmount !== undefined && p.expectedUsdtAmount !== quote.usdtAmount)
      throw Errors.conflict('The fee or the exchange rate changed. Review the new amount and try again.');

    let wallet: WalletRow | null = null;
    if (p.walletId) {
      // FOR UPDATE: the wallet cannot be reviewed, rejected or removed by a concurrent request until this transaction ends. The account id is part of the
      // query, so another merchant's wallet is exactly "not found".
      wallet =
        (await ctx.db.one<WalletRow>(
          `SELECT id, kind, network, label, status, rejection_reason, details_enc, COALESCE(reviewed_at, created_at) AS approved_at
             FROM bank_accounts WHERE id = ? AND account_id = ? AND deleted_at IS NULL FOR UPDATE`,
          p.walletId,
          p.accountId,
        )) ?? null;
      if (!wallet) throw Errors.notFound('Payout account not found.');
      // A Pix key is paid by the Pix rail (createPixPayout), never as a USDT withdrawal.
      if (wallet.kind === 'pix') throw Errors.validation('This payout account is a Pix key.', { payoutAccountId: 'Choose a wallet' });
    }
    const nowMs = Date.now();
    if (p.mode === 'live') {
      if (!wallet) throw Errors.conflict('Add a payout wallet in Settings > Payouts and choose it before requesting a withdrawal.');
      if (wallet.status === 'in_review')
        throw new AppError(
          'payout_account_not_approved',
          'This wallet is still in review. Live withdrawals unlock once it is approved.',
          409,
        );
      if (wallet.status === 'rejected')
        throw new AppError(
          'payout_account_not_approved',
          `This wallet was not approved${wallet.rejection_reason ? `: ${wallet.rejection_reason}` : ''}. Add a different wallet in Settings > Payouts.`,
          409,
        );
      // ── anti-takeover: a recent password / two-factor change pauses withdrawals; a recently approved wallet cannot receive one yet ──
      if (terms.pausedUntil)
        throw new AppError(
          'withdrawals_paused',
          `Withdrawals are paused until ${utcText(terms.pausedUntil)} because your password or two-factor authentication changed recently. This protects your money.`,
          403,
        );
      // An approval date that cannot be read counts as "approved just now": the wallet waits the whole period (never an open door).
      const approvedMs = Date.parse(wallet.approved_at);
      const coolUntil = (Number.isFinite(approvedMs) ? approvedMs : nowMs) + terms.walletCooloffHours * 3_600_000;
      if (terms.walletCooloffHours > 0 && coolUntil > nowMs)
        throw new AppError(
          'wallet_cooling_off',
          `This wallet was approved recently. For your security it can receive withdrawals from ${utcText(new Date(coolUntil).toISOString())}.`,
          409,
        );
      // ── limits (the USD value of the withdrawal; pending ones count) ──
      if (quote.grossUsd > terms.maxWithdrawalUsd)
        throw new AppError(
          'withdrawal_limit_exceeded',
          `The most you can withdraw at once is ${formatWithdrawalAmount(terms.maxWithdrawalUsd, 'USD')}.`,
          403,
          { amount: `The most you can withdraw at once is ${formatWithdrawalAmount(terms.maxWithdrawalUsd, 'USD')}` },
        );
      const since = new Date(nowMs - DAY_MS).toISOString();
      const used = Number(
        (await ctx.db.one<{ n: number }>(
          "SELECT COALESCE(SUM(usdt_amount + fee), 0) AS n FROM payouts WHERE account_id = ? AND mode = 'live' AND status IN ('pending','in_transit','paid') AND created_at >= ?",
          p.accountId,
          since,
        ))!.n,
      );
      if (used + quote.grossUsd > terms.maxDailyUsd)
        throw new AppError(
          'withdrawal_limit_exceeded',
          `Your limit is ${formatWithdrawalAmount(terms.maxDailyUsd, 'USD')} every 24 hours. You can still withdraw ${formatWithdrawalAmount(Math.max(0, terms.maxDailyUsd - used), 'USD')} now.`,
          403,
        );
    }

    // The instant is taken AFTER the lock and never earlier than the last debit of this balance (payout or refund): the debit of the payout that
    // ran just before counts as available at OUR instant - even with a few milliseconds of clock difference between two API instances - so a
    // payout can never be admitted against funds that an earlier, concurrent one already spent.
    let at = p.at ?? new Date();
    if (!p.at) {
      const last = await ctx.db.one<{ t: string | null }>(
        "SELECT MAX(available_on) AS t FROM ledger_entries WHERE account_id = ? AND mode = ? AND currency = ? AND type IN ('payout','refund')",
        p.accountId,
        p.mode,
        p.currency,
      );
      if (last?.t && Date.parse(last.t) > at.getTime()) at = new Date(last.t);
    }
    if ((await availableBalance(ctx.db, p.accountId, p.mode, p.currency, at)) < p.amount)
      throw new AppError('insufficient_funds', 'Your available balance is too low for this withdrawal.', 409);

    // Every rule has passed: only now is the authenticator code spent (a refusal above never burns a good code).
    if (p.totp) {
      const claim = await ctx.db.run(
        'UPDATE users SET mfa_last_step = ? WHERE id = ? AND (mfa_last_step IS NULL OR mfa_last_step < ?)',
        p.totp.step,
        p.totp.userId,
        p.totp.step,
      );
      if (claim.changes !== 1)
        throw new AppError('code_invalid', 'That code is not correct.', 400, { totpCode: 'That code is not correct' });
    }

    const id = newId('po');
    let addressEnc: string | null = null;
    if (p.mode === 'live') {
      // The address is copied (re-encrypted under THIS payout) so the withdrawal still knows where to go if the wallet is removed later.
      const address = (JSON.parse(decryptField(ctx.env.encryptionKey, wallet!.details_enc, `bank:${wallet!.id}`)) as { address: string })
        .address;
      addressEnc = encryptField(ctx.env.encryptionKey, JSON.stringify({ address }), `payout:${id}`);
    }
    const row: PayoutRow = {
      id,
      account_id: p.accountId,
      mode: p.mode,
      currency: p.currency,
      amount: p.amount,
      status: 'pending',
      bank_account_id: wallet?.id ?? null,
      destination_label: wallet?.label ?? TEST_DESTINATION,
      failure_reason: null,
      created_at: at.toISOString(),
      // Only the TEST simulation uses this: it "arrives" within minutes. A live withdrawal arrives when staff complete it.
      arrival_date: new Date(at.getTime() + (p.mode === 'live' ? 2 * DAY_MS : 90_000)).toISOString(),
      network: wallet?.network ?? null,
      address_enc: addressEnc,
      fee: quote.feeUsd,
      usdt_amount: quote.usdtAmount,
      fx_rate_ppm: quote.ratePpm,
      tx_hash: null,
      processed_at: null,
      processed_by: null,
      idempotency_key: p.idempotencyKey ?? null,
      request_hash: p.idempotencyKey ? (p.requestHash ?? null) : null,
    };
    await ctx.db.run(
      `INSERT INTO payouts (id, account_id, mode, currency, amount, status, bank_account_id, destination_label, arrival_date, failure_reason, created_at,
                            network, address_enc, fee, usdt_amount, fx_rate_ppm, idempotency_key, request_hash)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      row.id,
      row.account_id,
      row.mode,
      row.currency,
      row.amount,
      row.status,
      row.bank_account_id,
      row.destination_label,
      row.arrival_date,
      row.failure_reason,
      row.created_at,
      row.network,
      row.address_enc,
      row.fee,
      row.usdt_amount,
      row.fx_rate_ppm,
      row.idempotency_key,
      row.request_hash,
    );
    await addLedgerEntry(ctx.db, {
      accountId: p.accountId,
      mode: p.mode,
      currency: p.currency,
      amount: -p.amount,
      type: 'payout',
      refId: row.id,
      availableOn: at,
      createdAt: at,
    });
    return { payout: toPayoutDto(row), replayed: false };
  });
  if (!created.replayed)
    notifyLive(ctx, created.payout, p.accountId, withdrawalRequestedMail, { ip: p.ip ?? null, at: created.payout.createdAt });
  return created;
}

/**
 * The status of a payout at `nowMs`. TEST payouts follow the clock (simulation). LIVE payouts are exactly what is stored: only staff move them, so
 * no amount of time makes a live withdrawal `paid`.
 */
export function payoutStatusAt(p: Pick<PayoutRow, 'mode' | 'status' | 'created_at' | 'arrival_date'>, nowMs: number): PayoutDto['status'] {
  if (p.mode === 'live') return p.status;
  if (p.status !== 'pending' && p.status !== 'in_transit') return p.status;
  const age = nowMs - Date.parse(p.created_at);
  return age < 20_000 ? 'pending' : age < 90_000 ? 'in_transit' : 'paid';
}

/** Persists the simulated status change of a TEST payout. Reaching `paid` announces it (webhook outbox) in the same transaction, exactly once. */
async function advancePayout(ctx: Ctx, p: PayoutRow, now: Date): Promise<void> {
  const next = payoutStatusAt(p, now.getTime());
  if (next === p.status) return;
  await ctx.db.tx(async () => {
    // a fake transaction hash (or, on the Pix rail, a fake end-to-end id): the simulation has to look like the real thing, and carries no money
    const pix = p.rail === 'pix';
    const hash = next === 'paid' && !pix ? randomBytes(32).toString('hex') : null;
    const e2e = next === 'paid' && pix ? fakeEndToEndId(now) : null;
    const r = await ctx.db.run(
      "UPDATE payouts SET status = ?, tx_hash = COALESCE(?, tx_hash), end_to_end_id = COALESCE(?, end_to_end_id) WHERE id = ? AND account_id = ? AND status = ? AND mode = 'test'",
      next,
      hash,
      e2e,
      p.id,
      p.account_id,
      p.status,
    );
    if (r.changes === 1 && next === 'paid')
      await emitPayoutEvent(ctx, 'payout.paid', p.account_id, toPayoutDto({ ...p, status: next, tx_hash: hash, end_to_end_id: e2e }));
  });
}

/** The end-to-end id of a SIMULATED Pix payment: the right shape (`E`, an ISPB of zeros, the minute, 11 random characters) and obviously nobody's bank. */
export function fakeEndToEndId(now: Date): string {
  const stamp = now.toISOString().replace(/\D/g, '').slice(0, 12);
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const alphabet = letters + letters.toLowerCase() + '0123456789';
  const bytes = randomBytes(11);
  let tail = '';
  for (const b of bytes) tail += alphabet[b % alphabet.length];
  return `E00000000${stamp}${tail}`;
}

export async function syncPayoutStatuses(ctx: Ctx, accountId: string, now: Date = new Date()): Promise<void> {
  const open = await ctx.db.all<PayoutRow>(
    "SELECT * FROM payouts WHERE account_id = ? AND mode = 'test' AND status IN ('pending','in_transit')",
    accountId,
  );
  for (const p of open) await advancePayout(ctx, p, now);
}

/** Every account's open TEST payouts (background sweep): without it `payout.paid` would only fire when somebody happened to open the payouts page. */
export async function syncOpenPayouts(ctx: Ctx, now: Date = new Date()): Promise<void> {
  for (const p of await ctx.db.all<PayoutRow>(
    "SELECT * FROM payouts WHERE mode = 'test' AND status IN ('pending','in_transit') ORDER BY created_at ASC LIMIT 500",
  ))
    await advancePayout(ctx, p, now);
}

export async function listPayouts(ctx: Ctx, accountId: string, q: { mode: Mode; limit: number; cursor?: string }) {
  await syncPayoutStatuses(ctx, accountId);
  const cur = decodeCursor(q.cursor);
  const rows = await ctx.db.all<PayoutRow>(
    `SELECT * FROM payouts WHERE account_id = ? AND mode = ?${cur ? ' AND (created_at < ? OR (created_at = ? AND id < ?))' : ''} ORDER BY created_at DESC, id DESC LIMIT ?`,
    accountId,
    q.mode,
    ...(cur ? [cur.at, cur.at, cur.id] : []),
    q.limit + 1,
  );
  const { page, nextCursor } = pageOf(rows, q.limit);
  return { data: page.map(toPayoutDto), nextCursor };
}

// ── transitions ─────────────────────────────────────────────────────────────
export interface Mover {
  /** The staff member's id (null for the merchant's own cancellation). */
  staffId: string | null;
  actor: AuditActor;
}
export interface Moved {
  payout: PayoutDto;
  /** false = the payout was already in the state asked for (nothing was written, nothing was announced). */
  changed: boolean;
}

async function lockPayout(ctx: Ctx, id: string, where: { live: true } | { accountId: string }): Promise<PayoutRow> {
  const r =
    'live' in where
      ? await ctx.db.one<PayoutRow>("SELECT * FROM payouts WHERE id = ? AND mode = 'live' FOR UPDATE", id)
      : await ctx.db.one<PayoutRow>('SELECT * FROM payouts WHERE id = ? AND account_id = ? FOR UPDATE', id, where.accountId);
  if (!r) throw Errors.notFound('Withdrawal not found.');
  return r;
}

/** The whole amount (fee included) goes back to the balance, linked to the payout, at once. Append-only: the debit stays in the history. */
async function creditBack(ctx: Ctx, p: PayoutRow, at: Date): Promise<void> {
  await addLedgerEntry(ctx.db, {
    accountId: p.account_id,
    mode: p.mode,
    currency: p.currency,
    amount: Number(p.amount),
    type: 'payout',
    refId: p.id,
    availableOn: at,
    createdAt: at,
  });
}

const stateConflict = (message: string) => new AppError('conflict', message, 409);

/** A large Pix withdrawal waits for a staff member's approval: it cannot be started or paid before (the database refuses it too). */
function assertApproved(r: Pick<PayoutRow, 'needs_approval' | 'approved_at'>): void {
  if (r.needs_approval && !r.approved_at)
    throw new AppError('approval_required', 'This withdrawal is large and needs to be approved first.', 409);
}

/**
 * A blocked merchant (ADR-0016) is paid nothing: staff cannot START a withdrawal, send its address out or record it as paid while the account is
 * blocked. They can still FAIL it (the whole amount goes back to the balance), and one that was already started may be completed, because the USDT
 * may be on its way and the record has to be able to say so.
 */
async function assertMerchantNotBlocked(ctx: Ctx, accountId: string): Promise<void> {
  if (await isAccountBlocked(ctx.db, accountId))
    throw new AppError(
      'account_blocked',
      'This merchant is blocked. Unblock it first, or fail the withdrawal to return the amount to its balance.',
      409,
    );
  // The same for a merchant that owes a face verification (ADR-0036): nothing is started or paid until it is recorded (or staff cancel it).
  if (await hasFaceHold(ctx.db, accountId))
    throw new AppError(
      'face_verification_pending',
      'This merchant owes a face verification. Wait for it or cancel it first, or fail the withdrawal to return the amount to its balance.',
      409,
    );
}

/**
 * `UPDATE … WHERE id = ? AND status = <the status that was read>`: a transition only happens if the row is still in the state it was decided from.
 * (The row is locked, so this never fires in practice; it is the second line of defence, and it keeps the machine correct if the lock is ever removed.)
 */
async function transition(
  ctx: Ctx,
  id: string,
  from: PayoutRow['status'],
  set: string,
  ...params: (string | number | null)[]
): Promise<void> {
  const r = await ctx.db.run(`UPDATE payouts SET ${set} WHERE id = ? AND status = ?`, ...params, id, from);
  if (r.changes !== 1) throw stateConflict('This withdrawal was changed by someone else. Reload and try again.');
}

/** Staff: `pending` → `in_transit` (the USDT is being sent). */
export function startPayout(ctx: Ctx, id: string, by: Mover): Promise<Moved> {
  return ctx.db.tx(async () => {
    const r = await lockPayout(ctx, id, { live: true });
    if (r.status === 'in_transit') return { payout: toPayoutDto(r), changed: false };
    if (r.status !== 'pending') throw stateConflict('Only a pending withdrawal can be started.');
    assertApproved(r);
    await assertMerchantNotBlocked(ctx, r.account_id);
    const now = new Date().toISOString();
    await transition(ctx, id, 'pending', "status = 'in_transit', processed_at = ?, processed_by = ?", now, by.staffId);
    await ctx.audit.record('admin.withdrawal.started', { ...by.actor, accountId: r.account_id }, { staffId: by.staffId, payoutId: id });
    return { payout: toPayoutDto({ ...r, status: 'in_transit', processed_at: now, processed_by: by.staffId }), changed: true };
  });
}

/** Staff: `pending` | `in_transit` → `paid`, with the transaction hash (checked for the withdrawal's network, shape only). Announces `payout.paid`. */
export async function completePayout(ctx: Ctx, id: string, proofRaw: string, by: Mover): Promise<Moved> {
  const moved = await ctx.db.tx(async () => {
    const r = await lockPayout(ctx, id, { live: true });
    // The proof of payment: a transaction hash (USDT) or the bank's end-to-end id (Pix). Both are checked for their SHAPE only, never against the chain or the bank.
    const pix = r.rail === 'pix';
    const hash = pix ? normalizeEndToEndId(proofRaw) : r.network ? normalizeTxHash(r.network, proofRaw) : null;
    if (!hash)
      throw pix
        ? Errors.validation('Enter a valid end-to-end id of the Pix payment.', { endToEndId: 'Not a valid end-to-end id' })
        : Errors.validation('Enter a valid transaction hash for this network.', {
            txHash: 'Not a valid transaction hash for this network',
          });
    const proofColumn = pix ? 'end_to_end_id' : 'tx_hash';
    const current = pix ? r.end_to_end_id : r.tx_hash;
    if (r.status === 'paid') {
      if (current === hash) return { payout: toPayoutDto(r), changed: false };
      throw stateConflict(`This withdrawal was already completed with a different ${pix ? 'end-to-end id' : 'transaction hash'}.`);
    }
    if (r.status !== 'pending' && r.status !== 'in_transit')
      throw stateConflict('Only a pending or in-transit withdrawal can be completed.');
    assertApproved(r);
    if (r.status === 'pending') await assertMerchantNotBlocked(ctx, r.account_id); // never started: nothing may have been sent
    if (await ctx.db.one(`SELECT 1 FROM payouts WHERE ${proofColumn} = ? AND id <> ?`, hash, id))
      throw stateConflict(
        pix
          ? 'This end-to-end id is already attached to another withdrawal.'
          : 'This transaction hash is already attached to another withdrawal.',
      );
    const now = new Date().toISOString();
    await transition(
      ctx,
      id,
      r.status,
      `status = 'paid', ${proofColumn} = ?, processed_at = ?, processed_by = ?, failure_reason = NULL`,
      hash,
      now,
      by.staffId,
    );
    const paid: PayoutRow = {
      ...r,
      status: 'paid',
      ...(pix ? { end_to_end_id: hash } : { tx_hash: hash }),
      processed_at: now,
      processed_by: by.staffId,
    };
    await ctx.audit.record(
      'admin.withdrawal.paid',
      { ...by.actor, accountId: r.account_id },
      {
        staffId: by.staffId,
        payoutId: id,
        ...(pix ? { rail: 'pix' } : {}),
        network: r.network,
        ...(pix ? { endToEndId: hash } : { txHash: hash }),
      },
    );
    await emitPayoutEvent(ctx, 'payout.paid', r.account_id, toPayoutDto(paid));
    if (r.mode === 'live') await systemNotify(ctx, r.account_id, pix ? 'pix_payout.paid' : 'payout.paid'); // the bell, in the same transaction
    return { payout: toPayoutDto(paid), changed: true, accountId: r.account_id };
  });
  if (moved.changed)
    notifyLive(ctx, moved.payout, (moved as { accountId: string }).accountId, withdrawalPaidMail, { at: new Date().toISOString() });
  return { payout: moved.payout, changed: moved.changed };
}

/** Staff: `pending` | `in_transit` → `failed`, the whole amount (fee included) goes back to the balance. The reason is shown to the merchant. Announces `payout.failed`. */
export async function failPayout(ctx: Ctx, id: string, reason: string, by: Mover): Promise<Moved> {
  const text = reason.trim().slice(0, 300);
  const moved = await ctx.db.tx(async () => {
    const r = await lockPayout(ctx, id, { live: true });
    if (r.status === 'failed') return { payout: toPayoutDto(r), changed: false, accountId: r.account_id };
    if (r.status !== 'pending' && r.status !== 'in_transit') throw stateConflict('Only a pending or in-transit withdrawal can be failed.');
    const at = new Date();
    await transition(
      ctx,
      id,
      r.status,
      "status = 'failed', failure_reason = ?, processed_at = ?, processed_by = ?",
      text,
      at.toISOString(),
      by.staffId,
    );
    await creditBack(ctx, r, at);
    const failed: PayoutRow = { ...r, status: 'failed', failure_reason: text, processed_at: at.toISOString(), processed_by: by.staffId };
    await ctx.audit.record(
      'admin.withdrawal.failed',
      { ...by.actor, accountId: r.account_id },
      { staffId: by.staffId, payoutId: id, amount: Number(r.amount), currency: r.currency },
    );
    await emitPayoutEvent(ctx, 'payout.failed', r.account_id, toPayoutDto(failed));
    if (r.mode === 'live') await systemNotify(ctx, r.account_id, r.rail === 'pix' ? 'pix_payout.failed' : 'payout.failed');
    return { payout: toPayoutDto(failed), changed: true, accountId: r.account_id };
  });
  if (moved.changed) notifyLive(ctx, moved.payout, moved.accountId, withdrawalFailedMail, { at: new Date().toISOString() });
  return { payout: moved.payout, changed: moved.changed };
}

/**
 * The merchant: `pending` → `canceled`, the whole amount goes back. Only while nobody has started it (a TEST withdrawal: while the simulated clock still
 * says pending). Canceling is the merchant's own decision, so no webhook is sent; the payout object now says `canceled`. The account id is part of
 * every query: another merchant's withdrawal is exactly "not found".
 */
export async function cancelPayout(
  ctx: Ctx,
  accountId: string,
  id: string,
  actor: AuditActor & { requestId?: string },
  totp?: { userId: string; step: number },
): Promise<Moved> {
  await syncPayoutStatuses(ctx, accountId);
  const moved = await ctx.db.tx(async () => {
    const r = await lockPayout(ctx, id, { accountId });
    if (r.status === 'canceled') return { payout: toPayoutDto(r), changed: false };
    if (payoutStatusAt(r, Date.now()) !== 'pending' || r.status !== 'pending')
      throw stateConflict('This withdrawal can no longer be canceled: it is already being processed.');
    if (totp) {
      const claim = await ctx.db.run(
        'UPDATE users SET mfa_last_step = ? WHERE id = ? AND (mfa_last_step IS NULL OR mfa_last_step < ?)',
        totp.step,
        totp.userId,
        totp.step,
      );
      if (claim.changes !== 1)
        throw new AppError('code_invalid', 'That code is not correct.', 400, { totpCode: 'That code is not correct' });
    }
    const at = new Date();
    await transition(ctx, id, 'pending', "status = 'canceled', processed_at = ?", at.toISOString());
    await creditBack(ctx, r, at);
    await ctx.audit.record(
      'payout.canceled',
      { ...actor, accountId },
      {
        payoutId: id,
        mode: r.mode,
        amount: Number(r.amount),
        currency: r.currency,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
    );
    return { payout: toPayoutDto({ ...r, status: 'canceled', processed_at: at.toISOString() }), changed: true };
  });
  if (moved.changed)
    notifyLive(ctx, moved.payout, accountId, withdrawalCanceledMail, { ip: actor.ip ?? null, at: new Date().toISOString() });
  return moved;
}

/**
 * Staff: a held (large) Pix withdrawal is approved, so it can be started and paid. Only `pending`, only one that needs it, once: repeating the approval is a no-op.
 * A blocked merchant's withdrawal is never approved (fail it instead). The approval is a separate act from sending, so a second pair of eyes can be asked for.
 */
export function approvePayout(ctx: Ctx, id: string, by: Mover): Promise<Moved> {
  return ctx.db.tx(async () => {
    const r = await lockPayout(ctx, id, { live: true });
    if (r.rail !== 'pix' || !r.needs_approval) throw stateConflict('This withdrawal does not need an approval.');
    if (r.approved_at) return { payout: toPayoutDto(r), changed: false };
    if (r.status !== 'pending') throw stateConflict('Only a pending withdrawal can be approved.');
    await assertMerchantNotBlocked(ctx, r.account_id);
    const now = new Date().toISOString();
    const res = await ctx.db.run(
      "UPDATE payouts SET approved_at = ?, approved_by = ? WHERE id = ? AND status = 'pending' AND approved_at IS NULL",
      now,
      by.staffId,
      id,
    );
    if (res.changes !== 1) throw stateConflict('This withdrawal was changed by someone else. Reload and try again.');
    await ctx.audit.record(
      'admin.withdrawal.approved',
      { ...by.actor, accountId: r.account_id },
      { staffId: by.staffId, payoutId: id, amount: Number(r.amount), currency: r.currency },
    );
    return { payout: toPayoutDto({ ...r, approved_at: now, approved_by: by.staffId }), changed: true };
  });
}

/** Staff: the address to send the USDT to. Decrypted only here, and every reveal is an audit event (the address itself is never written to the audit trail). */
export async function revealWithdrawalAddress(
  ctx: Ctx,
  id: string,
  by: Mover,
): Promise<{ network: PayoutNetwork | null; address: string; pixKeyType?: PixKeyType }> {
  return ctx.db.tx(async () => {
    const r = await ctx.db.one<PayoutRow>("SELECT * FROM payouts WHERE id = ? AND mode = 'live'", id);
    if (!r || !r.address_enc || (!r.network && r.rail !== 'pix')) throw Errors.notFound('Withdrawal not found.');
    // Only a withdrawal that still has to be sent needs its address: a finished one (paid, failed, canceled) has nothing left to show.
    if (r.status !== 'pending' && r.status !== 'in_transit')
      throw stateConflict('Only a pending or in-transit withdrawal has an address to send to.');
    // A large Pix withdrawal's key is shown only once it has been approved: nobody pays something that was not cleared.
    assertApproved(r);
    if (r.status === 'pending') await assertMerchantNotBlocked(ctx, r.account_id);
    const address = (JSON.parse(decryptField(ctx.env.encryptionKey, r.address_enc, `payout:${id}`)) as { address: string }).address;
    await ctx.audit.record(
      'admin.withdrawal.address_revealed',
      { ...by.actor, accountId: r.account_id },
      { staffId: by.staffId, payoutId: id, ...(r.rail === 'pix' ? { rail: 'pix' } : {}), network: r.network },
    );
    return { network: r.network, address, ...(r.rail === 'pix' && r.pix_key_type ? { pixKeyType: r.pix_key_type } : {}) };
  });
}
