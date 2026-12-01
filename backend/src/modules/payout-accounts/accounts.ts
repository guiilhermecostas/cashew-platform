import {
  MAX_ACTIVE_PAYOUT_ACCOUNTS,
  maskedPixLabel,
  maskedWalletLabel,
  type AnyPayoutAccountRequestBody,
  type PayoutAccountDto,
  type PayoutAccountStatus,
  type PayoutNetwork,
  type PixKeyType,
} from '@cashew/shared';
import type { Env } from '../../config/env.js';
import { isUniqueViolation, type Db } from '../../db/client.js';
import { assertAccountActive } from '../../lib/account-block.js';
import type { Ctx } from '../../lib/context.js';
import { decryptField, encryptField } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';

/**
 * Payout account (a USDT wallet, or a Pix key since ADR-0034) storage rules shared by the verification wizard and Settings > Payouts, so nothing can create
 * one any other way. The table is still called `bank_accounts` and ids still start with `bank_` (historical names, ADR-0017): a row is a wallet or a Pix key
 * (`kind`). A Pix key is read as the "address" of the row: `address_hash` is the keyed hash of its type and canonical text, `details_enc` the encrypted key.
 *  - The address is AES-256-GCM ciphertext (AAD `bank:<id>`, ADR-0006). Only the masked label (network + first 6 / last 4 characters) ever leaves
 *    the database, except to the staff member who must send the funds (the audited reveal of the withdrawal desk).
 *  - The same network + address cannot be registered twice while active: checked here for a helpful message AND enforced by a partial UNIQUE index on
 *    an HMAC of the pair, so two concurrent requests can never both succeed, and the check never needs to decrypt anything.
 *  - At most MAX_ACTIVE_PAYOUT_ACCOUNTS wallets are active (in review or approved) per account, counted under the account row's lock.
 */
export interface PayoutAccountRow {
  id: string;
  kind: 'wallet' | 'pix';
  network: PayoutNetwork | null;
  pix_key_type: PixKeyType | null;
  /** The wallet's name, chosen by the merchant (the column keeps its old name). */
  account_holder: string;
  label: string;
  status: PayoutAccountStatus;
  rejection_reason: string | null;
  created_at: string;
}

/**
 * What an audit event says about WHICH payout account: a wallet keeps the field it always had (`network`), a Pix key says `kind: 'pix'` and the kind of key,
 * never the key. One function, so every event of the family is shaped alike.
 */
export const auditSubject = (a: { kind?: 'wallet' | 'pix' | null; network?: PayoutNetwork | null; pixKeyType?: PixKeyType | null }) =>
  a.kind === 'pix' ? { kind: 'pix' as const, keyType: a.pixKeyType ?? null } : { network: a.network ?? null };

export const ACCOUNT_COLUMNS = 'id, kind, network, pix_key_type, account_holder, label, status, rejection_reason, created_at';

export const toPayoutAccountDto = (b: PayoutAccountRow): PayoutAccountDto => ({
  id: b.id,
  // A wallet keeps the shape it always had; only a Pix key says what it is.
  ...(b.kind === 'pix' ? { kind: 'pix' as const, pixKeyType: b.pix_key_type } : {}),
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

/** What a payout account points at, however it was typed: a wallet (network + address) or a Pix key (type + canonical key). */
export type AccountTarget = { kind: 'wallet'; network: PayoutNetwork; address: string } | { kind: 'pix'; keyType: PixKeyType; key: string };
export const targetOf = (body: AnyPayoutAccountRequestBody): AccountTarget =>
  'keyType' in body
    ? { kind: 'pix', keyType: body.keyType, key: body.key }
    : { kind: 'wallet', network: body.network, address: body.address };
/** The masked line the owner sees. */
export const labelOf = (t: AccountTarget): string =>
  t.kind === 'pix' ? maskedPixLabel(t.keyType, t.key) : maskedWalletLabel(t.network, t.address);
/** The text that is hashed, encrypted and (for a withdrawal) sent: a wallet's address or a Pix key. */
export const secretOf = (t: AccountTarget): string => (t.kind === 'pix' ? t.key : t.address);

/** HMAC of a Pix key and its type under the same sub-key as the wallet addresses (a different prefix: a wallet and a key can never collide). */
export const pixKeyHash = (env: Pick<Env, 'encryptionKey'>, keyType: PixKeyType, key: string): string =>
  env.encryptionKey.hmac('wallet-address', `pixkey:${keyType}:${key}`);
export const pixKeyHashes = (env: Pick<Env, 'encryptionKey'>, keyType: PixKeyType, key: string): string[] =>
  env.encryptionKey.hmacAll('wallet-address', `pixkey:${keyType}:${key}`);
const hashOf = (env: Pick<Env, 'encryptionKey'>, t: AccountTarget): string =>
  t.kind === 'pix' ? pixKeyHash(env, t.keyType, t.key) : addressHash(env, t.network, t.address);
const hashesOf = (env: Pick<Env, 'encryptionKey'>, t: AccountTarget): string[] =>
  t.kind === 'pix' ? pixKeyHashes(env, t.keyType, t.key) : addressHashes(env, t.network, t.address);

export const encryptAddress = (env: Pick<Env, 'encryptionKey'>, rowId: string, address: string): string =>
  encryptField(env.encryptionKey, JSON.stringify({ address }), `bank:${rowId}`);
export const decryptAddress = (env: Pick<Env, 'encryptionKey'>, rowId: string, enc: string): string =>
  (JSON.parse(decryptField(env.encryptionKey, enc, `bank:${rowId}`)) as { address: string }).address;

export const duplicateError = (kind: 'wallet' | 'pix' = 'wallet') =>
  new AppError(
    'payout_account_exists',
    kind === 'pix'
      ? 'This Pix key is already registered on your account (in review or approved).'
      : 'This wallet is already registered on your account (in review or approved).',
    409,
  );
const MAX_PIX_KEYS = MAX_ACTIVE_PAYOUT_ACCOUNTS;
export const limitError = (kind: 'wallet' | 'pix' = 'wallet') =>
  new AppError(
    'payout_account_limit',
    kind === 'pix'
      ? `You can have up to ${MAX_PIX_KEYS} Pix keys at a time. Remove one to add another.`
      : `You can have up to ${MAX_ACTIVE_PAYOUT_ACCOUNTS} payout wallets at a time. Remove one to add another.`,
    409,
  );

const ACTIVE = "deleted_at IS NULL AND status IN ('in_review','approved')";

/** Wallets and Pix keys are counted apart: adding a key never uses up a wallet's place (each kind has its own MAX_ACTIVE_PAYOUT_ACCOUNTS). */
export const activeCount = async (db: Db, accountId: string, kind: 'wallet' | 'pix' = 'wallet'): Promise<number> =>
  Number(
    (await db.one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM bank_accounts WHERE account_id = ? AND kind = ? AND ${ACTIVE}`,
      accountId,
      kind,
    ))!.n,
  );

export const findActiveDuplicate = async (db: Db, env: Pick<Env, 'encryptionKey'>, accountId: string, target: AccountTarget) => {
  const hashes = hashesOf(env, target);
  const where = target.kind === 'pix' ? "kind = 'pix'" : "kind = 'wallet' AND network = ?";
  return (
    (await db.one<{ id: string }>(
      `SELECT id FROM bank_accounts WHERE account_id = ? AND ${where} AND address_hash IN (${hashes.map(() => '?').join(',')}) AND ${ACTIVE}`,
      accountId,
      ...(target.kind === 'pix' ? [] : [target.network]),
      ...hashes,
    )) ?? null
  );
};

/** Whether this wallet or key may be added now (advisory for the first step; `insertPayoutAccount` re-checks under the lock). */
export async function assertCanAdd(ctx: Ctx, accountId: string, target: AccountTarget): Promise<void> {
  if (await findActiveDuplicate(ctx.db, ctx.env, accountId, target)) throw duplicateError(target.kind);
  if ((await activeCount(ctx.db, accountId, target.kind)) >= MAX_ACTIVE_PAYOUT_ACCOUNTS) throw limitError(target.kind);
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
  p: { accountId: string; body: AnyPayoutAccountRequestBody; status: PayoutAccountStatus; reviewedBy?: string; now?: Date },
): Promise<PayoutAccountDto> {
  const id = newId('bank');
  const now = (p.now ?? new Date()).toISOString();
  const target = targetOf(p.body);
  const name = p.body.name;
  const label = labelOf(target);
  try {
    await ctx.db.tx(async () => {
      await assertAccountActive(ctx.db, p.accountId, { lock: true, moneyOut: true }); // ADR-0016, ADR-0036: the same lock as a payout takes, so a block and an insert cannot interleave
      if (await findActiveDuplicate(ctx.db, ctx.env, p.accountId, target)) throw duplicateError(target.kind);
      if ((await activeCount(ctx.db, p.accountId, target.kind)) >= MAX_ACTIVE_PAYOUT_ACCOUNTS) throw limitError(target.kind);
      await ctx.db.run(
        'INSERT INTO bank_accounts (id, account_id, kind, network, pix_key_type, address_hash, account_holder, details_enc, label, created_at, status, reviewed_at, reviewed_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id,
        p.accountId,
        target.kind,
        target.kind === 'wallet' ? target.network : null,
        target.kind === 'pix' ? target.keyType : null,
        hashOf(ctx.env, target),
        name,
        encryptAddress(ctx.env, id, secretOf(target)),
        label,
        now,
        p.status,
        p.status === 'approved' ? now : null,
        p.status === 'approved' ? (p.reviewedBy ?? null) : null,
      );
    });
  } catch (e) {
    if (e instanceof AppError) throw e;
    // lost a race against a concurrent request for the same wallet or key: the unique index refused the second row
    if (isUniqueViolation(e)) throw duplicateError(target.kind);
    throw e;
  }
  return {
    id,
    ...(target.kind === 'pix' ? { kind: 'pix' as const, pixKeyType: target.keyType } : {}),
    network: target.kind === 'wallet' ? target.network : null,
    name,
    label,
    status: p.status,
    rejectionReason: null,
    createdAt: now,
  };
}

/** Soft delete, scoped to the account (another account's id is a 404). Returns what was removed (masked) for the audit/notice. */
export function softDeletePayoutAccount(
  db: Db,
  accountId: string,
  id: string,
  allowed: readonly PayoutAccountStatus[] = ['in_review', 'approved', 'rejected'],
): Promise<Pick<PayoutAccountRow, 'kind' | 'network' | 'label' | 'status'>> {
  return db.tx(async () => {
    await assertAccountActive(db, accountId, { lock: true, moneyOut: true }); // ADR-0016, ADR-0036
    const row = await db.one<Pick<PayoutAccountRow, 'kind' | 'network' | 'label' | 'status'>>(
      'SELECT kind, network, label, status FROM bank_accounts WHERE id = ? AND account_id = ? AND deleted_at IS NULL',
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
