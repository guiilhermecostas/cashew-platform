import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import {
  KYC_ALLOWED_MIME,
  KYC_MAX_FILE_BYTES,
  validateUpload,
  type BusinessType,
  type DocumentSide,
  type DocumentType,
} from '@cashew/shared';
import type { Env } from '../../config/env.js';
import type { Ctx } from '../../lib/context.js';
import { encryptField, openFile, randomToken, sealFile } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { documentName } from './requirements.js';
import { assertEditable, loadAccount, touchDraft } from './service.js';

/** Files per application: the largest rule set needs 4, the rest is room for files that no longer fit after a change of country. */
export const MAX_DOCUMENTS = 16;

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
export function storagePath(env: Pick<Env, 'UPLOAD_DIR'>, accountId: string, storageKey: string): string {
  if (!ACCOUNT_ID.test(accountId) || !STORAGE_KEY.test(storageKey)) throw new Error('invalid storage location');
  const root = resolve(env.UPLOAD_DIR);
  const p = resolve(root, accountId, storageKey);
  if (!p.startsWith(root + sep)) throw new Error('invalid storage location');
  return p;
}

export interface UploadInput {
  /** The slot (identity document, proof of address…), the kind of document and the side: all checked against the account's country rules. */
  type: DocumentType;
  kind: string;
  side: DocumentSide;
  fileName: string | undefined;
  declaredMime: string;
  data: Buffer;
}

/** The country rules judge the upload, using the account's STORED country and business type (never the request's). */
const checkChoice = (a: { kyc_country: string | null; kyc_business_type: string | null }, input: UploadInput): void => {
  const problem = validateUpload(a.kyc_country, (a.kyc_business_type as BusinessType | null) ?? null, {
    slot: input.type,
    kind: input.kind,
    side: input.side,
  });
  if (problem) throw reject(problem);
};

/**
 * Validates, encrypts and stores a document for ONE slot / kind / side. Replacement rules (one choice per slot): a newer file for the same
 * kind and side replaces the older one; a file of ANOTHER kind for the slot replaces the files of the kinds it is not (the person changed
 * their mind: RG instead of CNH); the other side of the same kind is kept. All in one transaction under the account row lock.
 */
export async function storeDocument(ctx: Ctx, accountId: string, input: UploadInput): Promise<string> {
  const account = await loadAccount(ctx, accountId);
  assertEditable(account);
  checkChoice(account, input);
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
  // Envelope encryption: a data key of its own per file, wrapped under the key ring (rotation re-wraps 60 bytes, never rewrites the file).
  const sealed = sealFile(ctx.env.encryptionKey, data, id);
  await writeFile(path, sealed.blob, { flag: 'wx', mode: 0o600 });

  let replaced: { storage_key: string }[] = [];
  try {
    await ctx.db.tx(async () => {
      const locked = await loadAccount(ctx, accountId, { lock: true }); // the account row lock also serialises the document count below
      assertEditable(locked);
      checkChoice(locked, input); // judged again under the lock: the country may have changed since the first look
      // Files this one replaces: the same kind and side, any other kind of the slot (and old files without a kind).
      replaced = await ctx.db.all<{ storage_key: string }>(
        'SELECT storage_key FROM kyc_documents WHERE account_id = ? AND type = ? AND (kind IS NULL OR kind != ? OR side = ?)',
        accountId,
        input.type,
        input.kind,
        input.side,
      );
      const total = Number((await ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM kyc_documents WHERE account_id = ?', accountId))!.n);
      if (total - replaced.length + 1 > MAX_DOCUMENTS) throw Errors.conflict(`You can upload at most ${MAX_DOCUMENTS} documents.`);
      await ctx.db.run(
        'DELETE FROM kyc_documents WHERE account_id = ? AND type = ? AND (kind IS NULL OR kind != ? OR side = ?)',
        accountId,
        input.type,
        input.kind,
        input.side,
      );
      await ctx.db.run(
        'INSERT INTO kyc_documents (id, account_id, type, kind, side, original_name, name_enc, dek_enc, mime, size_bytes, storage_key, sha256, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id,
        accountId,
        input.type,
        input.kind,
        input.side,
        'document', // the person's file name is often a person's name: it is kept ENCRYPTED, never in this column
        encryptField(ctx.env.encryptionKey, sanitizeFileName(input.fileName), `docname:${id}`),
        sealed.dekEnc,
        real,
        data.length,
        storageKey,
        null, // no digest of the plaintext identity document is kept (the GCM tag already proves integrity)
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
  const d = await ctx.db.one<{
    id: string;
    mime: string;
    original_name: string;
    name_enc: string | null;
    dek_enc: string | null;
    storage_key: string;
  }>('SELECT id, mime, original_name, name_enc, dek_enc, storage_key FROM kyc_documents WHERE id = ? AND account_id = ?', id, accountId);
  if (!d) throw Errors.notFound('Document not found.');
  const blob = await readFile(storagePath(ctx.env, accountId, d.storage_key));
  return { data: openFile(ctx.env.encryptionKey, blob, d.dek_enc, d.id), mime: d.mime, name: documentName(ctx.env.encryptionKey, d) };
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
