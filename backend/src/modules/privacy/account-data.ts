import { rm } from 'node:fs/promises';
import type { Ctx } from '../../lib/context.js';
import { decryptField } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { balancesFor } from '../payments/ledger.js';
import { storagePath } from '../kyc/documents.js';
import { documentName } from '../kyc/requirements.js';
import { eraseFaceVerifications, removeVideoFiles } from '../face-verification/service.js';

/**
 * Data-subject operations (GDPR / LGPD; docs/privacy-operations.md), run by an operator with the `account:export` and `account:anonymize` commands.
 *
 *  - `exportAccount`: everything the platform holds ABOUT an account, as plain JSON: the contact data, the verification data (decrypted), the files'
 *    names, payments, withdrawals and recent security events. Never a secret: no password hash, authenticator secret, API key, address ciphertext.
 *  - `anonymizeAccount`: ends the person's presence in the data without breaking the books. Contact data, verification data, identity documents (rows AND
 *    files: destroying the wrapped data key makes any copy in a backup unreadable) and sign-in material are erased or replaced; the account is blocked so
 *    nothing can happen on it again. What the law makes the platform keep stays: the append-only ledger, payments and withdrawals (amounts, dates, fees,
 *    the encrypted destination address) and the audit trail (truncated addresses, no names). It refuses while there is money left or a withdrawal is open.
 *    The face-verification recordings (ADR-0031) follow the identity documents: the wrapped data key is destroyed and the file removed; the rows stay
 *    as history without the file, the timings, the browser and the masked address.
 */
const DELETED = (userId: string) => `deleted-${userId}@anonymized.invalid`;

export async function exportAccount(ctx: Ctx, accountId: string): Promise<Record<string, unknown>> {
  const key = ctx.env.encryptionKey;
  const account = await ctx.db.one<Record<string, string | number | null>>('SELECT * FROM accounts WHERE id = ?', accountId);
  if (!account) throw Errors.notFound('Account not found.');
  let verification: unknown = null;
  if (typeof account.kyc_details_enc === 'string') {
    try {
      verification = JSON.parse(decryptField(key, account.kyc_details_enc, `account:${accountId}:kyc`));
    } catch {
      verification = { error: 'unreadable with the current keys' };
    }
  }
  const users = await ctx.db.all(
    'SELECT id, email, first_name, last_name, phone, email_verified_at, mfa_enabled_at, last_login_at, created_at, terms_accepted_at, terms_version, privacy_version, marketing_opt_in_at, marketing_opt_out_at FROM users WHERE account_id = ? ORDER BY created_at',
    accountId,
  );
  const docs = await ctx.db.all<{
    id: string;
    original_name: string;
    name_enc: string | null;
    type: string;
    kind: string | null;
    side: string | null;
    mime: string;
    size_bytes: number;
    uploaded_at: string;
  }>(
    'SELECT id, type, kind, side, original_name, name_enc, mime, size_bytes, uploaded_at FROM kyc_documents WHERE account_id = ? ORDER BY uploaded_at',
    accountId,
  );
  const faceVerifications = await ctx.db.all<{
    id: string;
    email_masked: string;
    status: string;
    created_at: string;
    expires_at: string;
    opened_at: string | null;
    recorded_at: string | null;
    consent_at: string | null;
    privacy_version: string | null;
    video_mime: string | null;
    video_size: number | null;
    meta_json: string | null;
    erased_at: string | null;
  }>(
    'SELECT id, email_masked, status, created_at, expires_at, opened_at, recorded_at, consent_at, privacy_version, video_mime, video_size, meta_json, erased_at FROM face_verifications WHERE account_id = ? ORDER BY created_at',
    accountId,
  );
  return {
    exportedAt: new Date().toISOString(),
    account: {
      id: accountId,
      createdAt: account.created_at,
      kycStatus: account.kyc_status,
      kycBusinessType: account.kyc_business_type,
      kycCountry: account.kyc_country,
      kycSubmittedAt: account.kyc_submitted_at,
      kycReviewedAt: account.kyc_reviewed_at,
      blockedAt: account.blocked_at ?? null,
    },
    users,
    verification,
    documents: docs.map((d) => ({
      id: d.id,
      type: d.type,
      kind: d.kind,
      side: d.side,
      name: documentName(key, d),
      mime: d.mime,
      sizeBytes: Number(d.size_bytes),
      uploadedAt: d.uploaded_at,
    })),
    // The metadata of each face verification (the recording itself is a video file: it is handed over on request, not embedded here).
    faceVerifications: faceVerifications.map((f) => ({
      id: f.id,
      status: f.status,
      email: f.email_masked,
      sentAt: f.created_at,
      linkExpiresAt: f.expires_at,
      openedAt: f.opened_at,
      recordedAt: f.recorded_at,
      consentAt: f.consent_at,
      privacyVersion: f.privacy_version,
      video: f.video_mime && !f.erased_at ? { mime: f.video_mime, sizeBytes: Number(f.video_size) } : null,
      steps: f.meta_json && !f.erased_at ? ((JSON.parse(f.meta_json) as { steps?: unknown }).steps ?? null) : null,
      erasedAt: f.erased_at,
    })),
    payoutWallets: await ctx.db.all(
      'SELECT id, kind, network, pix_key_type, account_holder AS name, label, status, created_at, reviewed_at, deleted_at FROM bank_accounts WHERE account_id = ? ORDER BY created_at',
      accountId,
    ),
    payments: await ctx.db.all(
      'SELECT id, mode, amount, currency, fee, net, status, method, customer_email, created_at FROM payments WHERE account_id = ? ORDER BY created_at',
      accountId,
    ),
    withdrawals: await ctx.db.all(
      'SELECT id, mode, rail, currency, amount, fee, net_amount, usdt_amount, network, pix_key_type, destination_label, status, tx_hash, end_to_end_id, created_at FROM payouts WHERE account_id = ? ORDER BY created_at',
      accountId,
    ),
    apiKeys: await ctx.db.all(
      'SELECT id, name, mode, prefix, last4, created_at, last_used_at, revoked_at FROM api_keys WHERE account_id = ? ORDER BY created_at',
      accountId,
    ),
    webhookEndpoints: await ctx.db.all(
      'SELECT id, url, events, enabled, mode, created_at FROM webhooks WHERE account_id = ? ORDER BY created_at',
      accountId,
    ),
    securityEvents: await ctx.db.all('SELECT ts, type, ip FROM audit_log WHERE account_id = ? ORDER BY id DESC LIMIT 500', accountId),
  };
}

export interface AnonymizeResult {
  users: number;
  documents: number;
  faceRecordings: number;
  apiKeysRevoked: number;
  webhookEndpointsRemoved: number;
}

export async function anonymizeAccount(ctx: Ctx, accountId: string, opts: { force?: boolean } = {}): Promise<AnonymizeResult> {
  const files: string[] = [];
  let videos: string[] = [];
  const result = await ctx.db.tx(async () => {
    const acct = await ctx.db.one<{ id: string }>('SELECT id FROM accounts WHERE id = ? FOR UPDATE', accountId);
    if (!acct) throw Errors.notFound('Account not found.');
    if (!opts.force) {
      for (const mode of ['test', 'live'] as const)
        for (const b of await balancesFor(ctx.db, accountId, mode, new Date(Date.now() + 10 * 86_400_000)))
          if (mode === 'live' && (b.available !== 0 || b.pending !== 0))
            throw new AppError('conflict', 'The account still has a live balance: pay it out (or settle it) first, or pass --force.', 409);
      const open = await ctx.db.one(
        "SELECT 1 FROM payouts WHERE account_id = ? AND mode = 'live' AND status IN ('pending','in_transit')",
        accountId,
      );
      if (open) throw new AppError('conflict', 'The account has an open withdrawal: complete or fail it first.', 409);
    }
    const now = new Date().toISOString();
    const users = await ctx.db.all<{ id: string }>('SELECT id FROM users WHERE account_id = ?', accountId);
    for (const u of users) {
      await ctx.db.run(
        `UPDATE users SET email = ?, first_name = 'Deleted', last_name = 'User', phone = '', password_hash = '!', password_changed_at = ?, email_verified_at = NULL,
                mfa_secret_enc = NULL, mfa_pending_enc = NULL, mfa_enabled_at = NULL, mfa_last_step = NULL, marketing_opt_in_at = NULL, marketing_opt_out_at = ?, updated_at = ? WHERE id = ?`,
        DELETED(u.id),
        now,
        now,
        now,
        u.id,
      );
      await ctx.db.run('DELETE FROM sessions WHERE user_id = ?', u.id);
      await ctx.db.run('DELETE FROM email_tokens WHERE user_id = ?', u.id);
      await ctx.db.run('DELETE FROM mfa_backup_codes WHERE user_id = ?', u.id);
      await ctx.db.run('DELETE FROM login_challenges WHERE user_id = ?', u.id);
    }
    await ctx.db.run('UPDATE accounts SET kyc_details_enc = NULL, kyc_rejection_reason = NULL WHERE id = ?', accountId);
    const docs = await ctx.db.all<{ storage_key: string }>('SELECT storage_key FROM kyc_documents WHERE account_id = ?', accountId);
    await ctx.db.run('DELETE FROM kyc_documents WHERE account_id = ?', accountId); // the wrapped data keys go with the rows: copies are unreadable
    files.push(...docs.map((d) => d.storage_key));
    videos = await eraseFaceVerifications(ctx, accountId, now); // the recording's key is destroyed with the documents' keys
    await ctx.db.run('DELETE FROM payout_account_requests WHERE account_id = ?', accountId);
    await ctx.db.run('UPDATE bank_accounts SET deleted_at = ? WHERE account_id = ? AND deleted_at IS NULL', now, accountId);
    const keys = (await ctx.db.run('UPDATE api_keys SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL', now, accountId))
      .changes;
    const hooks = (await ctx.db.run('DELETE FROM webhooks WHERE account_id = ?', accountId)).changes;
    await ctx.db.run('DELETE FROM webhook_events WHERE account_id = ?', accountId);
    // Nothing can happen on the account any more: the staff console's block (ADR-0016) refuses payouts, the payments API and new checkout sessions.
    await ctx.db.run(
      "UPDATE accounts SET blocked_at = COALESCE(blocked_at, ?), blocked_by = COALESCE(blocked_by, 'privacy'), block_reason = COALESCE(block_reason, 'anonymized') WHERE id = ?",
      now,
      accountId,
    );
    await ctx.audit.record(
      'account.anonymized',
      { accountId },
      { users: users.length, documents: docs.length, faceRecordings: videos.length, force: !!opts.force },
    );
    return {
      users: users.length,
      documents: docs.length,
      faceRecordings: videos.length,
      apiKeysRevoked: keys,
      webhookEndpointsRemoved: hooks,
    };
  });
  for (const f of files) await rm(storagePath(ctx.env, accountId, f), { force: true });
  await removeVideoFiles(ctx, accountId, videos);
  return result;
}
