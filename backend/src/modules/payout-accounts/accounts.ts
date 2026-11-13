import type { BankAccountDto, BankAccountRequest, BankAccountStatus, Currency } from '@cashew/shared';
import { isUniqueViolation, type Db } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { encryptField } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';

/**
 * Payout (bank) account storage rules shared by the verification wizard and Settings > Payouts, so nothing can create a bank account any other way.
 *  - Bank details are AES-256-GCM ciphertext (AAD `bank:<id>`, ADR-0006); only the masked label ever leaves the database.
 *  - One ACTIVE (in_review or approved, not removed) account per account and currency: checked here for a helpful message AND enforced by a
 *    partial UNIQUE index, so two concurrent requests can never both succeed.
 */
export interface BankRow {
  id: string;
  currency: Currency;
  account_holder: string;
  label: string;
  status: BankAccountStatus;
  rejection_reason: string | null;
  created_at: string;
}

export const BANK_COLUMNS = 'id, currency, account_holder, label, status, rejection_reason, created_at';
const last4 = (s: string) => s.slice(-4);

export const toBankDto = (b: BankRow): BankAccountDto => ({
  id: b.id,
  currency: b.currency,
  accountHolder: b.account_holder,
  label: b.label,
  status: b.status,
  rejectionReason: b.status === 'rejected' ? b.rejection_reason : null,
  createdAt: b.created_at,
});

/** What is stored (secret) and shown (masked) for a validated bank form. */
export function bankDetails(body: BankAccountRequest): { secret: Record<string, string>; label: string } {
  return body.currency === 'EUR'
    ? { secret: { iban: body.iban }, label: `IBAN •••• ${last4(body.iban)}` }
    : {
        secret: { routingNumber: body.routingNumber, accountNumber: body.accountNumber },
        label: `Account •••• ${last4(body.accountNumber)}`,
      };
}
export const bankFromDetails = (currency: Currency, holder: string, secret: Record<string, string>): BankAccountRequest =>
  currency === 'EUR'
    ? { currency, accountHolder: holder, iban: secret.iban ?? '' }
    : { currency, accountHolder: holder, routingNumber: secret.routingNumber ?? '', accountNumber: secret.accountNumber ?? '' };

export const activeAccount = async (
  db: Db,
  accountId: string,
  currency: Currency,
): Promise<Pick<BankRow, 'id' | 'status' | 'label'> | null> =>
  (await db.one<Pick<BankRow, 'id' | 'status' | 'label'>>(
    "SELECT id, status, label FROM bank_accounts WHERE account_id = ? AND currency = ? AND deleted_at IS NULL AND status IN ('in_review','approved')",
    accountId,
    currency,
  )) ?? null;

export const existsError = (currency: Currency, status: BankAccountStatus) =>
  new AppError(
    'payout_account_exists',
    `You already have a ${currency} payout account (${status === 'approved' ? 'approved' : 'in review'}). Remove it first to add another.`,
    409,
  );

export async function listBankAccounts(db: Db, accountId: string): Promise<BankAccountDto[]> {
  return (
    await db.all<BankRow>(
      `SELECT ${BANK_COLUMNS} FROM bank_accounts WHERE account_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC`,
      accountId,
    )
  ).map(toBankDto);
}

/** The only place that inserts into bank_accounts. */
export async function insertBankAccount(
  ctx: Ctx,
  p: { accountId: string; body: BankAccountRequest; status: BankAccountStatus; reviewedBy?: string; now?: Date },
): Promise<BankAccountDto> {
  const id = newId('bank');
  const now = (p.now ?? new Date()).toISOString();
  const { secret, label } = bankDetails(p.body);
  try {
    await ctx.db.tx(async () => {
      const have = await activeAccount(ctx.db, p.accountId, p.body.currency);
      if (have) throw existsError(p.body.currency, have.status);
      await ctx.db.run(
        'INSERT INTO bank_accounts (id, account_id, currency, account_holder, details_enc, label, created_at, status, reviewed_at, reviewed_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
        id,
        p.accountId,
        p.body.currency,
        p.body.accountHolder,
        encryptField(ctx.env.encryptionKey, JSON.stringify(secret), `bank:${id}`),
        label,
        now,
        p.status,
        p.status === 'approved' ? now : null,
        p.status === 'approved' ? (p.reviewedBy ?? null) : null,
      );
    });
  } catch (e) {
    if (e instanceof AppError) throw e;
    // lost a race against a concurrent request for the same currency: the unique index refused the second row
    if (isUniqueViolation(e)) throw existsError(p.body.currency, 'in_review');
    throw e;
  }
  return {
    id,
    currency: p.body.currency,
    accountHolder: p.body.accountHolder,
    label,
    status: p.status,
    rejectionReason: null,
    createdAt: now,
  };
}

/** Soft delete, scoped to the account (another account's id is a 404). Returns what was removed (masked) for the audit/notice. */
export function softDeleteBankAccount(
  db: Db,
  accountId: string,
  id: string,
  allowed: readonly BankAccountStatus[] = ['in_review', 'approved', 'rejected'],
): Promise<Pick<BankRow, 'currency' | 'label' | 'status'>> {
  return db.tx(async () => {
    const row = await db.one<Pick<BankRow, 'currency' | 'label' | 'status'>>(
      'SELECT currency, label, status FROM bank_accounts WHERE id = ? AND account_id = ? AND deleted_at IS NULL',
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
