import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Env } from '../config/env.js';
import { decryptField, encryptField, isLegacyCiphertext, openFile, randomToken, rewrapDek, sealFile } from '../lib/crypto.js';
import { addressHash, pixKeyHash } from '../modules/payout-accounts/accounts.js';
import { credentialAad } from '../modules/acquirer/store.js';
import { storagePath } from '../modules/kyc/documents.js';
import type { Db } from './client.js';

/**
 * Re-encryption under the ACTIVE key of the ring (ADR-0023): the job behind `npm run crypto:reencrypt`. Run it after a key rotation (add the new key, make
 * it active, deploy, run this, check the report shows 0 rows left on the old key, then remove the old key) and once after the upgrade that introduced the
 * ring (it rewrites every `v1` value as `v2`).
 *
 * It needs the ADMIN role (`DATABASE_ADMIN_URL`): the integrity triggers of migration 0011 forbid the application role to touch a wallet's address or a
 * withdrawal's snapshot, and this job must. Properties:
 *  - idempotent and resumable: a row already under the active key is skipped, so a second run (or a run after a crash) only finishes what is left;
 *  - safe next to the running server: rows are claimed `FOR UPDATE SKIP LOCKED` in small batches, and every write is a compare-and-swap on the value that
 *    was read, so a concurrent change made by the application always wins and the row is simply picked up by the next run;
 *  - files are never rewritten in place: a legacy file is re-encrypted into a NEW file, the row is switched to it in one statement, and only then is the
 *    old file removed (a crash leaves an orphan that the sweeper deletes, never a row that points at a missing or unreadable file).
 */
export interface ReencryptOptions {
  dryRun?: boolean;
  batch?: number;
  log?: (line: string) => void;
}
export interface TargetReport {
  target: string;
  scanned: number;
  rewritten: number;
  /** Rows that could not be rewritten (the reason is a short code, never a value). */
  failed: number;
  /** Rows still not under the active key after the run. */
  remaining: number;
}

type Row = Record<string, string | number | null>;
interface Target {
  name: string;
  table: string;
  idCol?: string;
  /** Columns of the table the SELECT needs besides the id and the encrypted column(s). */
  extra?: string[];
  /** One encrypted column and how to build its AAD from the row. */
  columns: { col: string; aad: (r: Row) => string }[];
  /** Extra values to recompute together with the rewrite (e.g. the keyed hash of the address). */
  after?: (env: Pick<Env, 'encryptionKey'>, r: Row, plain: Record<string, string>) => Record<string, string>;
}

const TARGETS: Target[] = [
  { name: 'users.mfa_secret_enc', table: 'users', columns: [{ col: 'mfa_secret_enc', aad: (r) => `user:${r.id}:mfa` }] },
  { name: 'users.mfa_pending_enc', table: 'users', columns: [{ col: 'mfa_pending_enc', aad: (r) => `user:${r.id}:mfa` }] },
  { name: 'staff_users.mfa_secret_enc', table: 'staff_users', columns: [{ col: 'mfa_secret_enc', aad: (r) => `staff:${r.id}:mfa` }] },
  { name: 'accounts.kyc_details_enc', table: 'accounts', columns: [{ col: 'kyc_details_enc', aad: (r) => `account:${r.id}:kyc` }] },
  {
    name: 'bank_accounts.details_enc',
    table: 'bank_accounts',
    extra: ['kind', 'network', 'pix_key_type', 'address_hash'],
    columns: [{ col: 'details_enc', aad: (r) => `bank:${r.id}` }],
    after: (env, r, plain) => {
      const addr = (JSON.parse(plain.details_enc!) as { address?: string }).address;
      const out: Record<string, string> = {};
      if (addr && r.kind === 'pix' && r.pix_key_type) out.address_hash = pixKeyHash(env, String(r.pix_key_type) as never, addr);
      else if (addr && r.network) out.address_hash = addressHash(env, String(r.network) as never, addr);
      return out;
    },
  },
  { name: 'payouts.address_enc', table: 'payouts', columns: [{ col: 'address_enc', aad: (r) => `payout:${r.id}` }] },
  {
    name: 'payout_account_requests.details_enc',
    table: 'payout_account_requests',
    columns: [{ col: 'details_enc', aad: (r) => `payout-request:${r.id}` }],
  },
  {
    name: 'webhooks.secret_enc',
    table: 'webhooks',
    columns: [{ col: 'secret_enc', aad: (r) => `webhook:${r.id}` }],
  },
  {
    name: 'webhooks.secret_enc_previous',
    table: 'webhooks',
    columns: [{ col: 'secret_enc_previous', aad: (r) => `webhook:${r.id}:previous` }],
  },
];

const needsWork = (activeKid: string, v: unknown): boolean => typeof v === 'string' && v !== '' && !v.startsWith(`v2.${activeKid}.`);

export type ReencryptEnv = Pick<Env, 'encryptionKey' | 'UPLOAD_DIR'>;

export async function reencryptAll(db: Db, env: ReencryptEnv, opts: ReencryptOptions = {}): Promise<TargetReport[]> {
  const ring = env.encryptionKey;
  const batch = opts.batch ?? 200;
  const log = opts.log ?? (() => undefined);
  const reports: TargetReport[] = [];
  const like = `v2.${ring.activeKid}.%`;

  // ── plain columns holding ciphertext ──────────────────────────────────────────────────────────────────────────────────────────────
  for (const t of TARGETS) {
    const c = t.columns[0]!;
    const rep: TargetReport = { target: t.name, scanned: 0, rewritten: 0, failed: 0, remaining: 0 };
    let after = '';
    for (;;) {
      const rows = await db.all<Row>(
        `SELECT id, ${c.col}${t.extra ? ', ' + t.extra.join(', ') : ''} FROM ${t.table}
         WHERE ${c.col} IS NOT NULL AND ${c.col} <> '' AND ${c.col} NOT LIKE ? AND id > ? ORDER BY id LIMIT ?`,
        like,
        after,
        batch,
      );
      if (rows.length === 0) break;
      for (const r of rows) {
        after = String(r.id);
        rep.scanned++;
        if (opts.dryRun) continue;
        try {
          await db.tx(async () => {
            const cur = await db.one<Row>(
              `SELECT ${c.col}${t.extra ? ', ' + t.extra.join(', ') : ''} FROM ${t.table} WHERE id = ? FOR UPDATE SKIP LOCKED`,
              r.id as string,
            );
            if (!cur || !needsWork(ring.activeKid, cur[c.col])) return;
            const plain = decryptField(ring, String(cur[c.col]), c.aad(r));
            const sets: Record<string, string> = { [c.col]: encryptField(ring, plain, c.aad(r)) };
            Object.assign(sets, t.after?.(env, { ...r, ...cur }, { [c.col]: plain }) ?? {});
            const cols = Object.keys(sets);
            const res = await db.run(
              `UPDATE ${t.table} SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND ${c.col} = ?`,
              ...cols.map((k) => sets[k]!),
              r.id as string,
              String(cur[c.col]),
            );
            if (res.changes === 1) rep.rewritten++;
          });
        } catch {
          rep.failed++;
        }
      }
    }
    rep.remaining = Number(
      (await db.one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM ${t.table} WHERE ${c.col} IS NOT NULL AND ${c.col} <> '' AND ${c.col} NOT LIKE ?`,
        like,
      ))!.n,
    );
    reports.push(rep);
    log(`${t.name}: ${rep.scanned} to do, ${rep.rewritten} rewritten, ${rep.failed} failed, ${rep.remaining} left`);
  }

  // ── acquirer credentials: the AAD carries the row version and a digest of public_fields ─────────────────────────────────────────────
  {
    const rep: TargetReport = { target: 'acquirer_credentials.secrets_enc', scanned: 0, rewritten: 0, failed: 0, remaining: 0 };
    const rows = await db.all<Row>(
      'SELECT provider, mode, secrets_enc, public_fields, version FROM acquirer_credentials WHERE secrets_enc NOT LIKE ?',
      like,
    );
    for (const r of rows) {
      rep.scanned++;
      if (opts.dryRun) continue;
      try {
        const legacy = isLegacyCiphertext(String(r.secrets_enc));
        const oldAad = legacy
          ? `acquirer:${r.provider}:${r.mode}`
          : credentialAad(String(r.provider), r.mode as never, Number(r.version), String(r.public_fields));
        const plain = decryptField(ring, String(r.secrets_enc), oldAad);
        // The version is NOT bumped: the content does not change, only its encryption (a bump would make every instance reload for nothing).
        const fresh = encryptField(
          ring,
          plain,
          credentialAad(String(r.provider), r.mode as never, Number(r.version), String(r.public_fields)),
        );
        const res = await db.run(
          'UPDATE acquirer_credentials SET secrets_enc = ? WHERE provider = ? AND mode = ? AND version = ? AND secrets_enc = ?',
          fresh,
          r.provider as string,
          r.mode as string,
          Number(r.version),
          String(r.secrets_enc),
        );
        if (res.changes === 1) rep.rewritten++;
      } catch {
        rep.failed++;
      }
    }
    rep.remaining = Number(
      (await db.one<{ n: number }>('SELECT COUNT(*) AS n FROM acquirer_credentials WHERE secrets_enc NOT LIKE ?', like))!.n,
    );
    reports.push(rep);
    log(`${rep.target}: ${rep.scanned} to do, ${rep.rewritten} rewritten, ${rep.failed} failed, ${rep.remaining} left`);
  }

  // ── identity documents: wrapped data keys, names, legacy files ──────────────────────────────────────────────────────────────────────
  {
    const rep: TargetReport = { target: 'kyc_documents', scanned: 0, rewritten: 0, failed: 0, remaining: 0 };
    let after = '';
    for (;;) {
      const rows = await db.all<Row>(
        `SELECT id, account_id, storage_key, dek_enc, name_enc, original_name FROM kyc_documents
         WHERE (dek_enc IS NULL OR dek_enc NOT LIKE ? OR name_enc IS NULL OR name_enc NOT LIKE ? OR sha256 IS NOT NULL) AND id > ? ORDER BY id LIMIT ?`,
        like,
        like,
        after,
        batch,
      );
      if (rows.length === 0) break;
      for (const r of rows) {
        after = String(r.id);
        rep.scanned++;
        if (opts.dryRun) continue;
        try {
          const id = String(r.id);
          let dekEnc = r.dek_enc as string | null;
          let storageKey = String(r.storage_key);
          let oldFile: string | null = null;
          if (!dekEnc) {
            // a file written before envelope encryption: re-encrypt it into a NEW file, then switch the row to it
            const oldPath = storagePath(env, String(r.account_id), storageKey);
            const plain = openFile(ring, await readFile(oldPath), null, id);
            const sealed = sealFile(ring, plain, id);
            storageKey = `${randomToken(24)}.enc`;
            const newPath = storagePath(env, String(r.account_id), storageKey);
            await mkdir(dirname(newPath), { recursive: true, mode: 0o700 });
            await writeFile(newPath, sealed.blob, { flag: 'wx', mode: 0o600 });
            dekEnc = sealed.dekEnc;
            oldFile = oldPath;
          } else if (needsWork(ring.activeKid, dekEnc)) {
            dekEnc = rewrapDek(ring, dekEnc, id);
          }
          const nameEnc = r.name_enc
            ? needsWork(ring.activeKid, r.name_enc)
              ? encryptField(ring, decryptField(ring, String(r.name_enc), `docname:${id}`), `docname:${id}`)
              : String(r.name_enc)
            : encryptField(ring, String(r.original_name), `docname:${id}`);
          const res = await db.run(
            `UPDATE kyc_documents SET dek_enc = ?, name_enc = ?, original_name = 'document', sha256 = NULL, storage_key = ?
             WHERE id = ? AND storage_key = ? AND dek_enc IS NOT DISTINCT FROM ?::text`,
            dekEnc,
            nameEnc,
            storageKey,
            id,
            String(r.storage_key),
            (r.dek_enc as string | null) ?? null,
          );
          if (res.changes === 1) {
            rep.rewritten++;
            if (oldFile) await rm(oldFile, { force: true });
          } else if (oldFile) await rm(storagePath(env, String(r.account_id), storageKey), { force: true }); // lost a race: drop the copy
        } catch {
          rep.failed++;
        }
      }
    }
    rep.remaining = Number(
      (await db.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM kyc_documents WHERE dek_enc IS NULL OR dek_enc NOT LIKE ? OR name_enc IS NULL OR name_enc NOT LIKE ? OR sha256 IS NOT NULL',
        like,
        like,
      ))!.n,
    );
    reports.push(rep);
    log(`${rep.target}: ${rep.scanned} to do, ${rep.rewritten} rewritten, ${rep.failed} failed, ${rep.remaining} left`);
  }

  // ── face-verification recordings (ADR-0031): the wrapped data key only (they were always envelope-encrypted, there is no legacy file) ─────────
  {
    const rep: TargetReport = { target: 'face_verifications.video_dek_enc', scanned: 0, rewritten: 0, failed: 0, remaining: 0 };
    let after = '';
    for (;;) {
      const rows = await db.all<Row>(
        'SELECT id, video_dek_enc FROM face_verifications WHERE video_dek_enc IS NOT NULL AND video_dek_enc NOT LIKE ? AND id > ? ORDER BY id LIMIT ?',
        like,
        after,
        batch,
      );
      if (rows.length === 0) break;
      for (const r of rows) {
        after = String(r.id);
        rep.scanned++;
        if (opts.dryRun) continue;
        try {
          const res = await db.run(
            'UPDATE face_verifications SET video_dek_enc = ? WHERE id = ? AND video_dek_enc = ?',
            rewrapDek(ring, String(r.video_dek_enc), String(r.id)),
            String(r.id),
            String(r.video_dek_enc),
          );
          if (res.changes === 1) rep.rewritten++;
        } catch {
          rep.failed++;
        }
      }
    }
    rep.remaining = Number(
      (await db.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM face_verifications WHERE video_dek_enc IS NOT NULL AND video_dek_enc NOT LIKE ?',
        like,
      ))!.n,
    );
    reports.push(rep);
    log(`${rep.target}: ${rep.scanned} to do, ${rep.rewritten} rewritten, ${rep.failed} failed, ${rep.remaining} left`);
  }

  // ── what cannot be migrated: legacy recovery codes (hashed without a key; they stay valid until used) ─────────────────────────────
  const legacyCodes = Number(
    (await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM mfa_backup_codes WHERE used_at IS NULL AND code_hash NOT LIKE 'h2:%'"))!.n,
  );
  log(`mfa_backup_codes: ${legacyCodes} unused legacy code(s) (valid until used; regenerate the codes to replace them)`);
  return reports;
}

/** True when a rewritten run left nothing behind: the old key can be removed (after the backups that contain it have expired). */
export const reencryptDone = (reports: readonly TargetReport[]): boolean => reports.every((r) => r.failed === 0 && r.remaining === 0);
