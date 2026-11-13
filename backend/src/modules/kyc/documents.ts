import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { KYC_ALLOWED_MIME, KYC_MAX_FILE_BYTES, type DocumentType } from '@cashew/shared';
import type { Env } from '../../config/env.js';
import type { Ctx } from '../../lib/context.js';
import { decryptBuffer, encryptBuffer, randomToken, sha256 } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { assertEditable, loadAccount, touchDraft } from './service.js';

export const MAX_DOCUMENTS = 8;

const reject = (message: string, status = 400) => new AppError('file_rejected', message, status);

/** Detects the real file type from its first bytes. The client-declared Content-Type is never trusted on its own. */
export function sniffMime(b: Buffer): (typeof KYC_ALLOWED_MIME)[number] | null {
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

/** Display-only name: basename, ASCII-safe charset, no leading dots, bounded length. Never used to build a path. */
export function sanitizeFileName(raw: string | undefined): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? '';
  const clean = base
    .normalize('NFKD')
    .replace(/[^\w.\- ()]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[.\s_]+/, '')
    .trim()
    .slice(0, 100);
  return clean || 'document';
}

const ACCOUNT_ID = /^acct_[A-Za-z0-9_-]{16,40}$/;
const STORAGE_KEY = /^[A-Za-z0-9_-]{20,64}\.enc$/;

/** Joins <UPLOAD_DIR>/<accountId>/<storageKey> and proves the result cannot escape the upload root. */
export function storagePath(env: Env, accountId: string, storageKey: string): string {
  if (!ACCOUNT_ID.test(accountId) || !STORAGE_KEY.test(storageKey)) throw new Error('invalid storage location');
  const root = resolve(env.UPLOAD_DIR);
  const p = resolve(root, accountId, storageKey);
  if (!p.startsWith(root + sep)) throw new Error('invalid storage location');
  return p;
}

export interface UploadInput {
  type: DocumentType;
  fileName: string | undefined;
  declaredMime: string;
  data: Buffer;
}

/** Validates, encrypts and stores a document. A newer upload of the same type replaces the previous one. */
export async function storeDocument(ctx: Ctx, accountId: string, input: UploadInput): Promise<string> {
  assertEditable(await loadAccount(ctx, accountId));
  const { data } = input;
  if (data.length === 0) throw reject('The file is empty.');
  if (data.length > KYC_MAX_FILE_BYTES) throw reject('The file is larger than 5 MB.', 413);
  if (!(KYC_ALLOWED_MIME as readonly string[]).includes(input.declaredMime)) throw reject('Only PDF, JPEG or PNG files are accepted.', 415);
  const real = sniffMime(data);
  if (real !== input.declaredMime) throw reject('The file content does not match its type.', 415);

  const id = newId('doc');
  const storageKey = `${randomToken(24)}.enc`;
  const path = storagePath(ctx.env, accountId, storageKey);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, encryptBuffer(ctx.env.encryptionKey, data, `doc:${id}`), { flag: 'wx', mode: 0o600 });

  let replaced: { storage_key: string }[] = [];
  try {
    await ctx.db.tx(async () => {
      assertEditable(await loadAccount(ctx, accountId, { lock: true })); // the account row lock also serialises the document count below
      const others = (await ctx.db.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM kyc_documents WHERE account_id = ? AND type != ?',
        accountId,
        input.type,
      ))!.n;
      if (Number(others) + 1 > MAX_DOCUMENTS) throw Errors.conflict(`You can upload at most ${MAX_DOCUMENTS} documents.`);
      replaced = await ctx.db.all<{ storage_key: string }>(
        'SELECT storage_key FROM kyc_documents WHERE account_id = ? AND type = ?',
        accountId,
        input.type,
      );
      await ctx.db.run('DELETE FROM kyc_documents WHERE account_id = ? AND type = ?', accountId, input.type);
      await ctx.db.run(
        'INSERT INTO kyc_documents (id, account_id, type, original_name, mime, size_bytes, storage_key, sha256, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?)',
        id,
        accountId,
        input.type,
        sanitizeFileName(input.fileName),
        real,
        data.length,
        storageKey,
        sha256(data),
        new Date().toISOString(),
      );
      await touchDraft(ctx, accountId);
    });
  } catch (e) {
    await rm(path, { force: true });
    throw e;
  }
  await Promise.all(replaced.map((r) => rm(storagePath(ctx.env, accountId, r.storage_key), { force: true })));
  return id;
}

export async function readDocument(ctx: Ctx, accountId: string, id: string): Promise<{ data: Buffer; mime: string; name: string }> {
  // Scoped by account_id: a foreign id is indistinguishable from a missing one (no IDOR, no enumeration).
  const d = await ctx.db.one<{ id: string; mime: string; original_name: string; storage_key: string }>(
    'SELECT id, mime, original_name, storage_key FROM kyc_documents WHERE id = ? AND account_id = ?',
    id,
    accountId,
  );
  if (!d) throw Errors.notFound('Document not found.');
  const blob = await readFile(storagePath(ctx.env, accountId, d.storage_key));
  return { data: decryptBuffer(ctx.env.encryptionKey, blob, `doc:${d.id}`), mime: d.mime, name: d.original_name };
}

export async function removeDocument(ctx: Ctx, accountId: string, id: string): Promise<void> {
  assertEditable(await loadAccount(ctx, accountId));
  const d = await ctx.db.one<{ storage_key: string }>(
    'SELECT storage_key FROM kyc_documents WHERE id = ? AND account_id = ?',
    id,
    accountId,
  );
  if (!d) throw Errors.notFound('Document not found.');
  await ctx.db.run('DELETE FROM kyc_documents WHERE id = ? AND account_id = ?', id, accountId);
  await rm(storagePath(ctx.env, accountId, d.storage_key), { force: true });
}
