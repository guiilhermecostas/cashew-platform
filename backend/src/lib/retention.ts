import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Ctx } from './context.js';
import { storagePath } from '../modules/kyc/documents.js';

/**
 * Retention and cleanup (ADR-0023, docs/privacy-operations.md): what the platform keeps is what it needs, for as long as it needs it.
 *
 *  - `login_attempts`: counters of failed sign-ins are dropped a week after their window ended (unless a lock is still running). Anonymous traffic
 *    could otherwise grow the table without bound.
 *  - identity documents of accounts that never SUBMITTED their verification: removed (rows and files) after KYC_DRAFT_TTL_DAYS without a new upload.
 *    A person who started a verification and walked away does not leave an identity document on the disk for ever. Audited.
 *  - orphan files: an encrypted file on the disk that no row points at (an identity document or a face recording: a failed removal, a crash between the
 *    file and the row) is deleted, after a grace period so that an upload in flight is never touched.
 *
 * Everything here is idempotent and safe to run on several instances at once.
 */
const DAY = 86_400_000;
export const ORPHAN_GRACE_MS = 3_600_000;

export async function purgeLoginAttempts(ctx: Ctx, now = Date.now()): Promise<number> {
  const cutoff = new Date(now - 7 * DAY).toISOString();
  return (
    await ctx.db.run(
      'DELETE FROM login_attempts WHERE window_start < ? AND (locked_until IS NULL OR locked_until < ?)',
      cutoff,
      new Date(now).toISOString(),
    )
  ).changes;
}

/** Removes the documents of accounts that never submitted and have not uploaded for `ttlDays`. Returns the number of accounts and files removed. */
export async function purgeDraftDocuments(ctx: Ctx, ttlDays: number, now = Date.now()): Promise<{ accounts: number; documents: number }> {
  if (!(ttlDays > 0)) return { accounts: 0, documents: 0 };
  const cutoff = new Date(now - ttlDays * DAY).toISOString();
  const stale = await ctx.db.all<{ account_id: string }>(
    `SELECT d.account_id FROM kyc_documents d JOIN accounts a ON a.id = d.account_id
     WHERE a.kyc_status IN ('not_started','in_progress')
     GROUP BY d.account_id HAVING MAX(d.uploaded_at) < ?`,
    cutoff,
  );
  let documents = 0;
  for (const { account_id } of stale) {
    const files = await ctx.db.tx(async () => {
      // Re-judged under the account's row lock: a verification submitted a moment ago keeps its documents.
      const a = await ctx.db.one<{ kyc_status: string }>('SELECT kyc_status FROM accounts WHERE id = ? FOR UPDATE', account_id);
      if (!a || !['not_started', 'in_progress'].includes(a.kyc_status)) return [];
      const rows = await ctx.db.all<{ storage_key: string; uploaded_at: string }>(
        'SELECT storage_key, uploaded_at FROM kyc_documents WHERE account_id = ?',
        account_id,
      );
      if (rows.some((r) => !(r.uploaded_at < cutoff))) return [];
      await ctx.db.run('DELETE FROM kyc_documents WHERE account_id = ?', account_id);
      await ctx.audit.record('kyc.drafts_purged', { accountId: account_id }, { documents: rows.length, ttlDays });
      return rows.map((r) => r.storage_key);
    });
    for (const key of files) await rm(storagePath(ctx.env, account_id, key), { force: true });
    documents += files.length;
  }
  return { accounts: stale.length, documents };
}

/** Deletes files that no `kyc_documents` row points at and that are older than the grace period. Returns the number removed. */
export async function sweepOrphanFiles(ctx: Ctx, now = Date.now()): Promise<number> {
  const root = ctx.env.UPLOAD_DIR;
  let removed = 0;
  let accounts: string[];
  try {
    accounts = await readdir(root);
  } catch {
    return 0; // no upload folder yet
  }
  for (const accountId of accounts) {
    if (!/^acct_[A-Za-z0-9_-]{16,40}$/.test(accountId)) continue;
    let files: string[];
    try {
      files = await readdir(join(root, accountId));
    } catch {
      continue;
    }
    const known = new Set(
      (
        await ctx.db.all<{ storage_key: string }>(
          'SELECT storage_key FROM kyc_documents WHERE account_id = ? UNION ALL SELECT video_storage_key FROM face_verifications WHERE account_id = ? AND video_storage_key IS NOT NULL',
          accountId,
          accountId,
        )
      ).map((r) => r.storage_key),
    );
    for (const f of files) {
      if (known.has(f) || !/^[A-Za-z0-9_-]{20,64}\.enc$/.test(f)) continue;
      const path = storagePath(ctx.env, accountId, f);
      try {
        if (now - (await stat(path)).mtimeMs < ORPHAN_GRACE_MS) continue;
        // judged again right before removing: a row may have been written since the listing
        if (await ctx.db.one('SELECT 1 FROM kyc_documents WHERE account_id = ? AND storage_key = ?', accountId, f)) continue;
        if (await ctx.db.one('SELECT 1 FROM face_verifications WHERE account_id = ? AND video_storage_key = ?', accountId, f)) continue;
        await rm(path, { force: true });
        removed++;
      } catch {
        /* vanished meanwhile */
      }
    }
  }
  return removed;
}

/** Runs the jobs above now and then daily. The timers never keep the process alive; a failing job logs a warning and never stops the others. */
export function startMaintenance(ctx: Ctx, opts: { draftTtlDays: number; firstRunMs?: number }): () => void {
  const run = async () => {
    const job = async (name: string, fn: () => Promise<unknown>) => {
      try {
        const r = await fn();
        ctx.log.info({ job: name, result: r }, 'maintenance job done');
      } catch (e) {
        ctx.log.warn({ job: name, err: e instanceof Error ? e.message : 'failed' }, 'maintenance job failed');
      }
    };
    await job('login_attempts purge', () => purgeLoginAttempts(ctx));
    await job('draft documents purge', () => purgeDraftDocuments(ctx, opts.draftTtlDays));
    await job('orphan files sweep', () => sweepOrphanFiles(ctx));
  };
  const first = setTimeout(() => void run(), opts.firstRunMs ?? 120_000);
  const daily = setInterval(() => void run(), DAY);
  first.unref();
  daily.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
