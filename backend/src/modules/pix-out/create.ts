import {
  PIX_OUT_DUPLICATE_WINDOW_SECONDS,
  formatWithdrawalAmount,
  maskedPixLabel,
  quotePixPayout,
  type Mode,
  type PayoutDto,
  type PixKeyType,
} from '@cashew/shared';
import { assertAccountActive } from '../../lib/account-block.js';
import type { Ctx } from '../../lib/context.js';
import { encryptField } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { decryptAddress, pixKeyHash, pixKeyHashes } from '../payout-accounts/accounts.js';
import { DAY_MS, addLedgerEntry, availableBalance } from '../payments/ledger.js';
import { notifyLive, toPayoutDto, type PayoutRow } from '../payments/payouts.js';
import { withdrawalRequestedMail } from '../../lib/withdrawal-mails.js';
import { pixOutStateFor, pixTermsFor } from './terms.js';

/**
 * Creating a Pix withdrawal (ADR-0034, docs/pix-out.md). ONE function for both ways in: the dashboard (a saved, approved Pix key) and PIX OUT (any key, a secret
 * API key). Everything that decides whether money may leave happens inside ONE transaction that first LOCKS the owning account row (the same lock a block, a
 * USDT withdrawal and a switch of PIX OUT take), in this order:
 *
 *   account not blocked → an Idempotency-Key already used? (same request: the first withdrawal; another request: 409) → [API, live] PIX OUT is on (both
 *   switches, the cool-off, the owner's two-step, no pause) and this very key carries the capability and is not in its cool-off → the terms and the quote (the
 *   fee and the minimum) → [dashboard] the saved key (locked): approved, past its waiting period → the pause after a password / two-factor change → the limits
 *   (one transfer, the rolling 24 hours, the transfers per hour) → a repeated recipient and amount → the balance → [dashboard, live] the authenticator code is
 *   spent → the debit (`amount + fee`) and the withdrawal row, together.
 *
 * Money is integer centavos. The debit is an append-only ledger entry equal to the withdrawal's `amount`; the database refuses a different one, a second
 * one, and any debit that would take the balance below zero (`cashew_pix_balance_guard`). A refusal anywhere above writes nothing.
 */
export interface NewPixPayout {
  accountId: string;
  mode: Mode;
  /** What the RECIPIENT must receive, in centavos. The fee is added on top. */
  net: number;
  destination: { via: 'account'; payoutAccountId: string | null } | { via: 'key'; keyType: PixKeyType; key: string };
  source: 'dashboard' | 'api';
  /** The secret API key that asked (API only): it must carry the capability. */
  apiKeyId?: string;
  description?: string | null;
  metadata?: Record<string, string>;
  idempotencyKey: string;
  requestHash: string;
  /** What the merchant was shown they would pay in total (`net + fee`): a different result is refused rather than debit something else. */
  expectedTotal?: number;
  /** The authenticator time step that proved a dashboard request: CLAIMED (single use) inside the transaction, after every rule has passed. */
  totp?: { userId: string; step: number };
  ip?: string | null;
  at?: Date;
}
export interface PixCreated {
  row: PayoutRow;
  payout: PayoutDto;
  /** true = the same Idempotency-Key and request were seen before: the FIRST withdrawal is returned and nothing was created. */
  replayed: boolean;
}

export const TEST_PIX_DESTINATION = 'Test Pix key (simulated)';
const utcText = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;
const idempotencyConflict = () =>
  new AppError(
    'idempotency_conflict',
    'This Idempotency-Key was already used for a different withdrawal request. Use a new key for a new request.',
    409,
  );

/**
 * What a request asks for, as a KEYED hash (the recipient is part of it, the authenticator code and the preview are not): the same Idempotency-Key + the same
 * request is a replay. Keyed (HMAC), because the recipient is a CPF, a phone or an e-mail: a plain hash stored next to the withdrawal could be guessed.
 */
export const pixRequestHash = (
  env: Pick<Ctx['env'], 'encryptionKey'>,
  r: { mode: Mode; net: number; destination: string; description?: string | null; metadata?: Record<string, string> },
): string =>
  env.encryptionKey.hmac(
    'pix-request',
    JSON.stringify([
      'pix',
      r.mode,
      r.net,
      r.destination,
      r.description ?? '',
      Object.entries(r.metadata ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ]),
  );

/** A payout that this Idempotency-Key already created for the account, or null; a different request under the same key is a 409. */
export async function findPixIdempotent(ctx: Ctx, accountId: string, key: string, hash: string): Promise<PayoutRow | null> {
  const prior = await ctx.db.one<PayoutRow>(
    "SELECT * FROM payouts WHERE account_id = ? AND idempotency_key = ? AND rail = 'pix'",
    accountId,
    key,
  );
  if (prior) {
    if (prior.request_hash !== hash) throw idempotencyConflict();
    return prior;
  }
  // The same key used for something that is not a Pix withdrawal (a USDT one) is never "the same request".
  if (await ctx.db.one('SELECT 1 FROM payouts WHERE account_id = ? AND idempotency_key = ?', accountId, key)) throw idempotencyConflict();
  return null;
}

const notEnabled = (message: string) => new AppError('pix_out_not_enabled', message, 403);
/** Why PIX OUT is not working, as the API says it: one literal per reason (the texts are translated by the web app from their English source). */
const notEnabledFor = (reason: string | null): AppError => {
  switch (reason) {
    case 'merchant_off':
      return notEnabled('PIX OUT is not switched on in Settings. The account owner has to switch it on.');
    case 'cooling_off':
      return notEnabled('PIX OUT was switched on recently. For your security it starts working after a short waiting period.');
    case 'paused':
      return notEnabled(
        'Withdrawals are paused because the password or two-factor authentication changed recently. This protects your money.',
      );
    case 'two_step':
      return notEnabled('PIX OUT needs two-factor authentication on the account owner’s sign-in.');
    case 'kyc':
      return notEnabled('Complete identity verification to use PIX OUT.');
    case 'blocked':
      return notEnabled('This account is blocked.');
    default:
      return notEnabled('PIX OUT is not enabled for this account. Contact support to ask for it.');
  }
};

export async function createPixPayout(ctx: Ctx, p: NewPixPayout): Promise<PixCreated> {
  const live = p.mode === 'live';
  const created = await ctx.db.tx(async (): Promise<PixCreated> => {
    await assertAccountActive(ctx.db, p.accountId, { lock: true, moneyOut: true });

    const prior = await findPixIdempotent(ctx, p.accountId, p.idempotencyKey, p.requestHash);
    if (prior) return { row: prior, payout: toPayoutDto(prior), replayed: true };

    const nowMs = Date.now();

    // ── PIX OUT: the capability (API, live only; a test key is a simulation and moves no money) ──
    const terms = await pixTermsFor(ctx.db, p.accountId, nowMs);
    if (p.source === 'api' && live) {
      const state = await pixOutStateFor(ctx.db, p.accountId, nowMs);
      if (!state.active) throw notEnabledFor(state.inactiveReason);
      const key = await ctx.db.one<{ pix_out: boolean; mode: Mode; created_at: string; revoked_at: string | null }>(
        'SELECT pix_out, mode, created_at, revoked_at FROM api_keys WHERE id = ? AND account_id = ?',
        p.apiKeyId ?? '',
        p.accountId,
      );
      if (!key || key.revoked_at || key.mode !== 'live' || !key.pix_out)
        throw notEnabled('This API key cannot request Pix withdrawals. Create a key with the PIX OUT permission in Developers.');
      const at = Date.parse(key.created_at);
      const until = (Number.isFinite(at) ? at : nowMs) + terms.outCooloffHours * 3_600_000;
      if (terms.outCooloffHours > 0 && until > nowMs)
        throw notEnabled(
          `This API key was created recently. For your security it can request Pix withdrawals from ${utcText(new Date(until).toISOString())}.`,
        );
    }

    // ── the amount ──
    const quote = quotePixPayout({ net: p.net, terms });
    if (!quote.ok) {
      if (quote.reason === 'below_minimum') {
        const message = `The smallest amount a recipient can receive is ${formatWithdrawalAmount(quote.minimum, 'BRL')}`;
        throw Errors.validation(`${message}.`, { amount: message });
      }
      throw Errors.validation('The amount is not valid.', { amount: 'The amount is not valid' });
    }
    if (p.expectedTotal !== undefined && p.expectedTotal !== quote.total)
      throw Errors.conflict('The fee changed. Review the new amount and try again.');

    // ── the destination ──
    let keyType: PixKeyType;
    let key: string | null = null; // the key in the clear: only inside this transaction, only to be encrypted under the withdrawal
    let label: string;
    let bankAccountId: string | null = null;
    let hashes: string[];
    let destinationHash: string;
    if (p.destination.via === 'key') {
      keyType = p.destination.keyType;
      key = p.destination.key;
      label = maskedPixLabel(keyType, key);
      destinationHash = pixKeyHash(ctx.env, keyType, key);
      hashes = pixKeyHashes(ctx.env, keyType, key);
    } else if (p.destination.payoutAccountId) {
      // FOR UPDATE: the key cannot be reviewed, rejected or removed by a concurrent request until this transaction ends. The account id is part of the
      // query, so another merchant's key is exactly "not found".
      const acct = await ctx.db.one<{
        id: string;
        kind: string;
        pix_key_type: PixKeyType | null;
        label: string;
        status: 'in_review' | 'approved' | 'rejected';
        rejection_reason: string | null;
        approved_at: string;
      }>(
        `SELECT id, kind, pix_key_type, label, status, rejection_reason, COALESCE(reviewed_at, created_at) AS approved_at
           FROM bank_accounts WHERE id = ? AND account_id = ? AND deleted_at IS NULL FOR UPDATE`,
        p.destination.payoutAccountId,
        p.accountId,
      );
      if (!acct || acct.kind !== 'pix' || !acct.pix_key_type) throw Errors.notFound('Pix key not found.');
      if (live) {
        if (acct.status === 'in_review')
          throw new AppError(
            'payout_account_not_approved',
            'This Pix key is still in review. Live withdrawals unlock once it is approved.',
            409,
          );
        if (acct.status === 'rejected')
          throw new AppError(
            'payout_account_not_approved',
            `This Pix key was not approved${acct.rejection_reason ? `: ${acct.rejection_reason}` : ''}. Add a different one in Settings > Withdrawals.`,
            409,
          );
        // An approval date that cannot be read counts as "approved just now": the key waits the whole period (never an open door).
        const approvedMs = Date.parse(acct.approved_at);
        const coolUntil = (Number.isFinite(approvedMs) ? approvedMs : nowMs) + terms.keyCooloffHours * 3_600_000;
        if (terms.keyCooloffHours > 0 && coolUntil > nowMs)
          throw new AppError(
            'pix_key_cooling_off',
            `This Pix key was approved recently. For your security it can receive withdrawals from ${utcText(new Date(coolUntil).toISOString())}.`,
            409,
          );
      }
      keyType = acct.pix_key_type;
      label = acct.label;
      bankAccountId = acct.id;
      const stored = await ctx.db.one<{ details_enc: string; address_hash: string }>(
        'SELECT details_enc, address_hash FROM bank_accounts WHERE id = ?',
        acct.id,
      );
      destinationHash = stored!.address_hash;
      hashes = [destinationHash];
      if (live) {
        key = decryptAddress(ctx.env, acct.id, stored!.details_enc);
        destinationHash = pixKeyHash(ctx.env, keyType, key); // under the CURRENT key of the ring, like a key typed into the API
        hashes = pixKeyHashes(ctx.env, keyType, key);
      }
    } else {
      // A TEST withdrawal from the dashboard may name no key: it is simulated and goes nowhere.
      if (live) throw Errors.conflict('Add a Pix key in Settings > Withdrawals and choose it before requesting a withdrawal.');
      keyType = 'random';
      label = TEST_PIX_DESTINATION;
      destinationHash = pixKeyHash(ctx.env, 'random', 'test-destination-simulated');
      hashes = [destinationHash];
    }

    // ── the pauses and limits (live only; the USD limits of the USDT rail do not apply here) ──
    let needsApproval = false;
    if (live) {
      if (terms.pausedUntil)
        throw new AppError(
          'withdrawals_paused',
          `Withdrawals are paused until ${utcText(terms.pausedUntil)} because your password or two-factor authentication changed recently. This protects your money.`,
          403,
        );
      if (quote.total > terms.maxPerTransfer)
        throw new AppError(
          'withdrawal_limit_exceeded',
          `The most you can withdraw at once is ${formatWithdrawalAmount(terms.maxPerTransfer, 'BRL')}.`,
          403,
          { amount: `The most you can withdraw at once is ${formatWithdrawalAmount(terms.maxPerTransfer, 'BRL')}` },
        );
      const since = new Date(nowMs - DAY_MS).toISOString();
      const usedDay = Number(
        (await ctx.db.one<{ n: number }>(
          "SELECT COALESCE(SUM(amount), 0) AS n FROM payouts WHERE account_id = ? AND mode = 'live' AND rail = 'pix' AND status IN ('pending','in_transit','paid') AND created_at >= ?",
          p.accountId,
          since,
        ))!.n,
      );
      if (usedDay + quote.total > terms.maxDaily)
        throw new AppError(
          'withdrawal_limit_exceeded',
          `Your limit is ${formatWithdrawalAmount(terms.maxDaily, 'BRL')} every 24 hours. You can still withdraw ${formatWithdrawalAmount(Math.max(0, terms.maxDaily - usedDay), 'BRL')} now.`,
          403,
        );
      const hourAgo = new Date(nowMs - 3_600_000).toISOString();
      const lastHour = Number(
        (await ctx.db.one<{ n: number }>(
          "SELECT COUNT(*) AS n FROM payouts WHERE account_id = ? AND mode = 'live' AND rail = 'pix' AND status <> 'canceled' AND created_at >= ?",
          p.accountId,
          hourAgo,
        ))!.n,
      );
      if (lastHour >= terms.maxPerHour)
        throw new AppError(
          'pix_velocity_exceeded',
          `You can request up to ${terms.maxPerHour} Pix withdrawals per hour. Please wait a while and try again.`,
          429,
          undefined,
          { 'retry-after': '600' },
        );
      needsApproval = quote.total >= terms.approvalThreshold;
    }

    // ── the balance ──
    // The instant is taken AFTER the lock and never earlier than the last debit of this balance (payout or refund), so a debit that ran just before counts as
    // available at OUR instant: a withdrawal can never be admitted against funds that an earlier, concurrent one already spent.
    let at = p.at ?? new Date();
    if (!p.at) {
      const last = await ctx.db.one<{ t: string | null }>(
        "SELECT MAX(available_on) AS t FROM ledger_entries WHERE account_id = ? AND mode = ? AND currency = 'BRL' AND type IN ('payout','refund')",
        p.accountId,
        p.mode,
      );
      if (last?.t && Date.parse(last.t) > at.getTime()) at = new Date(last.t);
    }
    if ((await availableBalance(ctx.db, p.accountId, p.mode, 'BRL', at)) < quote.total)
      throw new AppError('insufficient_funds', 'Your available balance is too low for this withdrawal.', 409);

    if (live) {
      // The same recipient and amount a moment ago under ANOTHER key: a retry that forgot its key is a duplicate, never a second payment.
      const dupSince = new Date(nowMs - PIX_OUT_DUPLICATE_WINDOW_SECONDS * 1000).toISOString();
      const dup = await ctx.db.one(
        `SELECT 1 FROM payouts WHERE account_id = ? AND mode = 'live' AND rail = 'pix' AND status <> 'canceled' AND net_amount = ? AND created_at >= ?
            AND destination_hash IN (${hashes.map(() => '?').join(',')})`,
        p.accountId,
        quote.net,
        dupSince,
        ...hashes,
      );
      const minutes = PIX_OUT_DUPLICATE_WINDOW_SECONDS / 60;
      if (dup)
        throw new AppError(
          'duplicate_payout',
          `The same amount was just requested for the same Pix key. If you meant to send it again, try again in ${minutes} minutes.`,
          409,
        );
    }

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
    const row: PayoutRow = {
      id,
      account_id: p.accountId,
      mode: p.mode,
      currency: 'BRL',
      amount: quote.total,
      status: 'pending',
      bank_account_id: bankAccountId,
      destination_label: label,
      failure_reason: null,
      created_at: at.toISOString(),
      // Only the TEST simulation uses this: it "arrives" within minutes. A live withdrawal is paid when staff complete it.
      arrival_date: new Date(at.getTime() + (live ? 2 * DAY_MS : 90_000)).toISOString(),
      network: null,
      // The key is copied (re-encrypted under THIS withdrawal) so it still knows where to go if the saved key is removed later. A test one keeps nothing.
      address_enc: live && key ? encryptField(ctx.env.encryptionKey, JSON.stringify({ address: key }), `payout:${id}`) : null,
      fee: quote.fee,
      usdt_amount: 0,
      fx_rate_ppm: 1_000_000, // BRL stays BRL: no exchange
      tx_hash: null,
      processed_at: null,
      processed_by: null,
      idempotency_key: p.idempotencyKey,
      request_hash: p.requestHash,
      rail: 'pix',
      source: p.source,
      pix_key_type: keyType,
      destination_hash: destinationHash,
      net_amount: quote.net,
      end_to_end_id: null,
      description: p.description ?? null,
      metadata: p.metadata && Object.keys(p.metadata).length ? JSON.stringify(p.metadata) : null,
      needs_approval: needsApproval,
      approved_by: null,
      approved_at: null,
      api_key_id: p.source === 'api' ? (p.apiKeyId ?? null) : null,
    };
    await ctx.db.run(
      `INSERT INTO payouts (id, account_id, mode, currency, amount, status, bank_account_id, destination_label, arrival_date, failure_reason, created_at,
                            network, address_enc, fee, usdt_amount, fx_rate_ppm, idempotency_key, request_hash,
                            rail, source, pix_key_type, destination_hash, net_amount, description, metadata, needs_approval, api_key_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
      null,
      row.address_enc,
      row.fee,
      0,
      row.fx_rate_ppm,
      row.idempotency_key,
      row.request_hash,
      'pix',
      p.source,
      keyType,
      destinationHash,
      quote.net,
      row.description ?? null,
      row.metadata ?? null,
      needsApproval,
      row.api_key_id ?? null,
    );
    await addLedgerEntry(ctx.db, {
      accountId: p.accountId,
      mode: p.mode,
      currency: 'BRL',
      amount: -quote.total,
      type: 'payout',
      refId: row.id,
      availableOn: at,
      createdAt: at,
    });
    return { row, payout: toPayoutDto(row), replayed: false };
  });
  if (!created.replayed)
    notifyLive(ctx, created.payout, p.accountId, withdrawalRequestedMail, { ip: p.ip ?? null, at: created.payout.createdAt });
  return created;
}
