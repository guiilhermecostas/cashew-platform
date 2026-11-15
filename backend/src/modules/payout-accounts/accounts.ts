import {
  MAX_ACTIVE_PAYOUT_ACCOUNTS,
  maskedWalletLabel,
  type PayoutAccountDto,
  type PayoutAccountRequestBody,
  type PayoutAccountStatus,
  type PayoutNetwork,
} from '@cashew/shared';
import type { Env } from '../../config/env.js';
import { isUniqueViolation, type Db } from '../../db/client.js';
import { assertAccountActive } from '../../lib/account-block.js';
import type { Ctx } from '../../lib/context.js';
import { decryptField, encryptField } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';

/**
 * Payout account (USDT wallet) storage rules shared by the verification wizard and Settings > Payouts, so nothing can create one any other way.
 * The table is still called `bank_accounts` and ids still start with `bank_` (historical names, ADR-0017): a row is a wallet.
 *  - The address is AES-256-GCM ciphertext (AAD `bank:<id>`, ADR-0006). Only the masked label (network + first 6 / last 4 characters) ever leaves
 *    the database, except to the staff member who must send the funds (the audited reveal of the withdrawal desk).
 *  - The same network + address cannot be registered twice while active: checked here for a helpful message AND enforced by a partial UNIQUE index on
 *    an HMAC of the pair, so two concurrent requests can never both succeed, and the check never needs to decrypt anything.
 *  - At most MAX_ACTIVE_PAYOUT_ACCOUNTS wallets are active (in review or approved) per account, counted under the account row's lock.
 */
export interface PayoutAccountRow {
  id: string;
  network: PayoutNetwork;
  /** The wallet's name, chosen by the merchant (the column keeps its old name). */
  account_holder: string;
  label: string;
  status: PayoutAccountStatus;
  rejection_reason: string | null;
  created_at: string;
}

export const ACCOUNT_COLUMNS = 'id, network, account_holder, label, status, rejection_reason, created_at';

export const toPayoutAccountDto = (b: PayoutAccountRow): PayoutAccountDto => ({
  id: b.id,
  network: b.network,
  name: b.account_holder,
  label: b.label,
  status: b.status,
  rejectionReason: b.status === 'rejected' ? b.rejection_reason : null,
  createdAt: b.created_at,
});

/**
 * HMAC of network + address under the `hmac/wallet-address` sub-key of the key ring (ADR-0023): stable, so duplicates are found by a unique index;
 * keyed, so a database leak does not confirm a known address. After a key rotation old rows keep the hash of the old key until `crypto:reencrypt`
 * recomputes it, so a duplicate is looked up under EVERY key of the ring (`addressHashes`).
 */
export const addressHash = (env: Pick<Env, 'encryptionKey'>, network: PayoutNetwork, address: string): string =>
  env.encryptionKey.hmac('wallet-address', `wallet:${network}:${address}`);
export const addressHashes = (env: Pick<Env, 'encryptionKey'>, network: PayoutNetwork, address: string): string[] =>
  env.encryptionKey.hmacAll('wallet-address', `wallet:${network}:${address}`);

export const encryptAddress = (env: Pick<Env, 'encryptionKey'>, rowId: string, address: string): string =>
  encryptField(env.encryptionKey, JSON.stringify({ address }), `bank:${rowId}`);
export const decryptAddress = (env: Pick<Env, 'encryptionKey'>, rowId: string, enc: string): string =>
  (JSON.parse(decryptField(env.encryptionKey, enc, `bank:${rowId}`)) as { address: string }).address;

export const duplicateError = () =>
  new AppError('payout_account_exists', 'This wallet is already registered on your account (in review or approved).', 409);
export const limitError = () =>
  new AppError(
    'payout_account_limit',
    `You can have up to ${MAX_ACTIVE_PAYOUT_ACCOUNTS} payout wallets at a time. Remove one to add another.`,
    409,
  );

const ACTIVE = "deleted_at IS NULL AND status IN ('in_review','approved')";

export const activeCount = async (db: Db, accountId: string): Promise<number> =>
  Number((await db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM bank_accounts WHERE account_id = ? AND ${ACTIVE}`, accountId))!.n);

export const findActiveDuplicate = async (
  db: Db,
  env: Pick<Env, 'encryptionKey'>,
  accountId: string,
  network: PayoutNetwork,
  address: string,
) => {
  const hashes = addressHashes(env, network, address);
  return (
    (await db.one<{ id: string }>(
      `SELECT id FROM bank_accounts WHERE account_id = ? AND network = ? AND address_hash IN (${hashes.map(() => '?').join(',')}) AND ${ACTIVE}`,
      accountId,
      network,
      ...hashes,
    )) ?? null
  );
};

/** Whether this wallet may be added now (advisory for the first step; `insertPayoutAccount` re-checks under the lock). */
export async function assertCanAdd(ctx: Ctx, accountId: string, network: PayoutNetwork, address: string): Promise<void> {
  if (await findActiveDuplicate(ctx.db, ctx.env, accountId, network, address)) throw duplicateError();
  if ((await activeCount(ctx.db, accountId)) >= MAX_ACTIVE_PAYOUT_ACCOUNTS) throw limitError();
}

export async function listPayoutAccounts(db: Db, accountId: string): Promise<PayoutAccountDto[]> {
  return (
    await db.all<PayoutAccountRow>(
      `SELECT ${ACCOUNT_COLUMNS} FROM bank_accounts WHERE account_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC`,
      accountId,
    )
  ).map(toPayoutAccountDto);
}

/** The only place that inserts into bank_accounts. */
export async function insertPayoutAccount(
  ctx: Ctx,
  p: { accountId: string; body: PayoutAccountRequestBody; status: PayoutAccountStatus; reviewedBy?: string; now?: Date },
): Promise<PayoutAccountDto> {
  const id = newId('bank');
  const now = (p.now ?? new Date()).toISOString();
  const { network, address, name } = p.body;
  const label = maskedWalletLabel(network, address);
  try {
    await ctx.db.tx(async () => {
      await assertAccountActive(ctx.db, p.accountId, { lock: true }); // ADR-0016: the same lock as a payout takes, so a block and an insert cannot interleave
      if (await findActiveDuplicate(ctx.db, ctx.env, p.accountId, network, address)) throw duplicateError();
      if ((await activeCount(ctx.db, p.accountId)) >= MAX_ACTIVE_PAYOUT_ACCOUNTS) throw limitError();
      await ctx.db.run(
        'INSERT INTO bank_accounts (id, account_id, network, address_hash, account_holder, details_enc, label, created_at, status, reviewed_at, reviewed_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        id,
        p.accountId,
        network,
        addressHash(ctx.env, network, address),
        name,
        encryptAddress(ctx.env, id, address),
        label,
        now,
        p.status,
        p.status === 'approved' ? now : null,
        p.status === 'approved' ? (p.reviewedBy ?? null) : null,
      );
    });
  } catch (e) {
    if (e instanceof AppError) throw e;
    // lost a race against a concurrent request for the same wallet: the unique index refused the second row
    if (isUniqueViolation(e)) throw duplicateError();
    throw e;
  }
  return { id, network, name, label, status: p.status, rejectionReason: null, createdAt: now };
}

/** Soft delete, scoped to the account (another account's id is a 404). Returns what was removed (masked) for the audit/notice. */
export function softDeletePayoutAccount(
  db: Db,
  accountId: string,
  id: string,
  allowed: readonly PayoutAccountStatus[] = ['in_review', 'approved', 'rejected'],
): Promise<Pick<PayoutAccountRow, 'network' | 'label' | 'status'>> {
  return db.tx(async () => {
    await assertAccountActive(db, accountId, { lock: true }); // ADR-0016
    const row = await db.one<Pick<PayoutAccountRow, 'network' | 'label' | 'status'>>(
      'SELECT network, label, status FROM bank_accounts WHERE id = ? AND account_id = ? AND deleted_at IS NULL',
      id,
      accountId,
    );
    if (!row || !allowed.includes(row.status)) throw Errors.notFound('Payout account not found.');
    await db.run(
      'UPDATE bank_accounts SET deleted_at = ? WHERE id = ? AND account_id = ? AND deleted_at IS NULL',
      new Date().toISOString(),
      id,
      accountId,
    );
    return row;
  });
}
