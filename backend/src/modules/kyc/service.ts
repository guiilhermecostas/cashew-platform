import {
  type BankAccountDto,
  type BankAccountRequest,
  type BusinessType,
  type DocumentType,
  type KycBusinessStep,
  type KycDetailsRequest,
  type KycDocumentDto,
  type KycStateDto,
  type KycStatus,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { decryptField, encryptField } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { kycDecisionMail } from '../../lib/mail-templates.js';
import type { AccountRow, UserRow } from '../../lib/session.js';
import { BANK_COLUMNS, insertBankAccount, softDeleteBankAccount, toBankDto, type BankRow } from '../payout-accounts/accounts.js';
import { approveWizardPayoutAccounts } from '../payout-accounts/review.js';

export const EDITABLE_STATUSES: readonly KycStatus[] = ['not_started', 'in_progress', 'rejected'];

interface DocRow {
  id: string;
  type: DocumentType;
  original_name: string;
  size_bytes: number;
  uploaded_at: string;
}

export const requiredDocuments = (bt: BusinessType | null): DocumentType[] =>
  bt === 'individual' ? ['identity_document', 'proof_of_address'] : bt === 'company' ? ['company_registration', 'identity_document'] : [];

/** `lock: true` (inside a transaction) takes the row lock: concurrent state changes of one account queue up instead of interleaving. */
export async function loadAccount(ctx: Ctx, accountId: string, opts: { lock?: boolean } = {}): Promise<AccountRow> {
  const a = await ctx.db.one<AccountRow>(`SELECT * FROM accounts WHERE id = ?${opts.lock ? ' FOR UPDATE' : ''}`, accountId);
  if (!a) throw Errors.notFound();
  return a;
}

/** KYC data may only be changed before review, or after a rejection. */
export function assertEditable(a: AccountRow): void {
  if (!EDITABLE_STATUSES.includes(a.kyc_status)) {
    throw new AppError(
      'kyc_invalid_state',
      a.kyc_status === 'approved'
        ? 'Your account is already verified.'
        : 'Your verification is under review and cannot be changed right now.',
      409,
    );
  }
}

/** First edit of a draft (or of a rejected application) moves the account to `in_progress`. */
export async function touchDraft(ctx: Ctx, accountId: string): Promise<void> {
  await ctx.db.run("UPDATE accounts SET kyc_status = 'in_progress' WHERE id = ? AND kyc_status IN ('not_started','rejected')", accountId);
}

// ── step 1 & 2 ─────────────────────────────────────────────────────────────
export async function saveBusiness(ctx: Ctx, accountId: string, body: KycBusinessStep): Promise<void> {
  await ctx.db.tx(async () => {
    const a = await loadAccount(ctx, accountId, { lock: true });
    assertEditable(a);
    const changed = a.kyc_business_type !== null && a.kyc_business_type !== body.businessType;
    await ctx.db.run(
      'UPDATE accounts SET kyc_business_type = ?, kyc_country = ?, kyc_details_enc = CASE WHEN ?::boolean THEN NULL ELSE kyc_details_enc END WHERE id = ?',
      body.businessType,
      body.country,
      changed,
      accountId,
    );
    await touchDraft(ctx, accountId);
  });
}

export async function saveDetails(ctx: Ctx, accountId: string, body: KycDetailsRequest): Promise<void> {
  await ctx.db.tx(async () => {
    const a = await loadAccount(ctx, accountId, { lock: true });
    assertEditable(a);
    if (!a.kyc_business_type || !a.kyc_country) throw new AppError('kyc_invalid_state', 'Complete the business step first.', 409);
    if (a.kyc_business_type !== body.businessType)
      throw Errors.validation('Business type does not match step 1.', { businessType: 'Does not match the business type you selected' });
    await ctx.db.run(
      'UPDATE accounts SET kyc_details_enc = ? WHERE id = ?',
      encryptField(ctx.env.encryptionKey, JSON.stringify(body), `account:${accountId}:kyc`),
      accountId,
    );
    await touchDraft(ctx, accountId);
  });
}

/** Whitelist of fields that may be echoed back. National / tax / registration numbers are deliberately NOT in this list. */
const ECHO_FIELDS = [
  'businessType',
  'legalFirstName',
  'legalLastName',
  'dateOfBirth',
  'legalName',
  'website',
  'addressLine1',
  'addressLine2',
  'city',
  'state',
  'postalCode',
  'representativeFirstName',
  'representativeLastName',
  'representativeTitle',
  'representativeDateOfBirth',
] as const;

function echoDetails(ctx: Ctx, a: AccountRow & { kyc_details_enc?: string | null }): Record<string, string> | null {
  if (!a.kyc_details_enc) return null;
  const full = JSON.parse(decryptField(ctx.env.encryptionKey, a.kyc_details_enc, `account:${a.id}:kyc`)) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const k of ECHO_FIELDS) if (typeof full[k] === 'string' && full[k] !== '') out[k] = full[k] as string;
  return out;
}

// ── step 4: bank accounts ──────────────────────────────────────────────────
// Verification-wizard path (BEFORE approval). Rows are created `in_review` and are approved together with the business (see approveKyc).
// After approval, accounts are managed in Settings > Payouts (modules/payout-accounts) with an authenticator code and an e-mail code.
export function addBankAccount(ctx: Ctx, accountId: string, body: BankAccountRequest): Promise<BankAccountDto> {
  return insertBankAccount(ctx, { accountId, body, status: 'in_review' });
}

export async function removeBankAccount(ctx: Ctx, accountId: string, id: string): Promise<void> {
  await softDeleteBankAccount(ctx.db, accountId, id);
}

// ── state ──────────────────────────────────────────────────────────────────
export async function buildKycState(ctx: Ctx, accountId: string): Promise<KycStateDto> {
  const a = await ctx.db.one<AccountRow & { kyc_details_enc: string | null }>('SELECT * FROM accounts WHERE id = ?', accountId);
  if (!a) throw Errors.notFound();
  const docs = await ctx.db.all<DocRow>(
    'SELECT id, type, original_name, size_bytes, uploaded_at FROM kyc_documents WHERE account_id = ? ORDER BY uploaded_at ASC, id ASC',
    accountId,
  );
  const banks = await ctx.db.all<BankRow>(
    `SELECT ${BANK_COLUMNS} FROM bank_accounts WHERE account_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC`,
    accountId,
  );
  const bt = (a.kyc_business_type as BusinessType | null) ?? null;
  const required = requiredDocuments(bt);
  const have = new Set(docs.map((d) => d.type));
  const documents: KycDocumentDto[] = docs.map((d) => ({
    id: d.id,
    type: d.type,
    originalName: d.original_name,
    sizeBytes: Number(d.size_bytes),
    uploadedAt: d.uploaded_at,
  }));
  return {
    status: a.kyc_status,
    businessType: bt,
    country: (a.kyc_country as KycStateDto['country']) ?? null,
    submittedAt: a.kyc_submitted_at,
    reviewedAt: a.kyc_reviewed_at,
    rejectionReason: a.kyc_rejection_reason,
    steps: {
      business: !!bt && !!a.kyc_country,
      details: !!a.kyc_details_enc,
      documents: required.length > 0 && required.every((t) => have.has(t)),
      payout: banks.some((b) => b.status !== 'rejected'),
    },
    details: echoDetails(ctx, a),
    documents,
    bankAccounts: banks.map(toBankDto),
    requiredDocuments: required,
  };
}

// ── submit / review ────────────────────────────────────────────────────────
export async function submitKyc(ctx: Ctx, accountId: string): Promise<void> {
  await ctx.db.tx(async () => {
    const a = await loadAccount(ctx, accountId, { lock: true });
    if (a.kyc_status !== 'in_progress' && a.kyc_status !== 'rejected') {
      throw new AppError(
        'kyc_invalid_state',
        a.kyc_status === 'approved'
          ? 'Your account is already verified.'
          : a.kyc_status === 'pending_review'
            ? 'Your application is already under review.'
            : 'Start by completing the first step.',
        409,
      );
    }
    const { steps } = await buildKycState(ctx, accountId);
    const missing = (Object.keys(steps) as (keyof typeof steps)[]).filter((k) => !steps[k]);
    if (missing.length)
      throw new AppError(
        'kyc_invalid_state',
        'Complete every step before submitting.',
        409,
        Object.fromEntries(missing.map((k) => [k, 'Incomplete'])),
      );
    await ctx.db.run(
      "UPDATE accounts SET kyc_status = 'pending_review', kyc_submitted_at = ?, kyc_reviewed_at = NULL, kyc_rejection_reason = NULL WHERE id = ?",
      new Date().toISOString(),
      accountId,
    );
  });
}

async function notifyUsers(ctx: Ctx, accountId: string, approved: boolean, reason?: string | null): Promise<void> {
  for (const u of await ctx.db.all<Pick<UserRow, 'email' | 'first_name'>>(
    'SELECT email, first_name FROM users WHERE account_id = ?',
    accountId,
  )) {
    void ctx.mailer.send(kycDecisionMail(u.email, u.first_name, approved, reason)).catch(() => undefined); // email failures never block a review
  }
}

/**
 * Marks the account as verified. Idempotent: returns false when nothing changed.
 * `via: 'review'` WITH a `reviewerId` is the staff console: the decision is taken ONLY on an application that is waiting for review (the UPDATE
 * itself checks it, so an approval can never overwrite a rejection that was decided a moment earlier), it records who decided and the audit entry
 * is the `admin.` one. The other callers (dev routes, scripts, the auto-approve timer, `review` without a reviewer) keep their original,
 * unconditional behaviour.
 */
export async function approveKyc(
  ctx: Ctx,
  accountId: string,
  via: 'auto' | 'dev' | 'script' | 'review' = 'dev',
  reviewerId: string | null = null,
): Promise<boolean> {
  const review = via === 'review' && reviewerId !== null;
  const changed = await ctx.db.tx(async () => {
    const r = await ctx.db.run(
      `UPDATE accounts SET kyc_status = 'approved', kyc_reviewed_at = ?, kyc_reviewed_by = ?, kyc_rejection_reason = NULL
        WHERE id = ? AND ${review ? "kyc_status = 'pending_review'" : "kyc_status != 'approved'"}`,
      new Date().toISOString(),
      reviewerId,
      accountId,
    );
    if (r.changes !== 1) return false;
    await approveWizardPayoutAccounts(ctx, accountId); // the identity review covers the accounts added in the wizard: same transaction
    await ctx.audit.record(
      review ? 'admin.kyc.approved' : 'kyc.approved',
      { accountId },
      { via, ...(reviewerId ? { staffId: reviewerId } : {}) },
    );
    return true;
  });
  if (changed) await notifyUsers(ctx, accountId, true);
  return changed;
}

/** Rejects an application that is waiting for review. The reason is shown to the user, so keep it free of internal notes. */
export async function rejectKyc(
  ctx: Ctx,
  accountId: string,
  reason: string,
  via: 'dev' | 'script' | 'review' = 'dev',
  reviewerId: string | null = null,
): Promise<void> {
  const text = reason.trim().slice(0, 300) || 'We could not verify the information you provided.';
  await ctx.db.tx(async () => {
    const r = await ctx.db.run(
      "UPDATE accounts SET kyc_status = 'rejected', kyc_reviewed_at = ?, kyc_reviewed_by = ?, kyc_rejection_reason = ? WHERE id = ? AND kyc_status = 'pending_review'",
      new Date().toISOString(),
      reviewerId,
      text,
      accountId,
    );
    if (r.changes !== 1) throw new AppError('kyc_invalid_state', 'Only applications that are under review can be rejected.', 409);
    await ctx.audit.record(
      via === 'review' && reviewerId !== null ? 'admin.kyc.rejected' : 'kyc.rejected',
      { accountId },
      { via, ...(reviewerId ? { staffId: reviewerId } : {}) },
    );
  });
  await notifyUsers(ctx, accountId, false, text);
}

/** Dev convenience (KYC_AUTO_APPROVE): approve ~3 s after submission. The timer never keeps the process alive. */
export function scheduleAutoApprove(ctx: Ctx, accountId: string, timers: Set<NodeJS.Timeout>): void {
  const t = setTimeout(() => {
    timers.delete(t);
    void (async () => {
      try {
        if ((await loadAccount(ctx, accountId)).kyc_status === 'pending_review') await approveKyc(ctx, accountId, 'auto');
      } catch {
        /* db closed or account removed */
      }
    })();
  }, 3000);
  t.unref();
  timers.add(t);
}
