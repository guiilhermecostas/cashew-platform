import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { FACE_VIDEO_MIME, type FaceVideoMime } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { openFile, randomToken, sealFile, type SealedFile } from '../../lib/crypto.js';
import { storagePath } from '../kyc/documents.js';

/** The real container of a recording, read from its first bytes: WebM/Matroska starts with the EBML magic, MP4 has `ftyp` at offset 4. The declared type is never trusted. */
export function sniffVideo(b: Buffer): FaceVideoMime | null {
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (b.length >= 12 && b.subarray(4, 8).toString('latin1') === 'ftyp') return 'video/mp4';
  return null;
}

/** `video/webm;codecs=vp9` -> `video/webm`; anything else is null. */
export function baseVideoType(contentType: string | undefined): FaceVideoMime | null {
  const base = (contentType ?? '').split(';')[0]!.trim().toLowerCase();
  return (FACE_VIDEO_MIME as readonly string[]).includes(base) ? (base as FaceVideoMime) : null;
}

export interface StoredVideo {
  storageKey: string;
  sealed: SealedFile;
  remove: () => Promise<void>;
}

/** Encrypts the recording (envelope encryption, the same as the identity documents: a data key of its own, wrapped under the key ring) and writes it to the upload disk. */
export async function storeVideo(ctx: Ctx, accountId: string, verificationId: string, data: Buffer): Promise<StoredVideo> {
  const storageKey = `${randomToken(24)}.enc`;
  const path = storagePath(ctx.env, accountId, storageKey);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const sealed = sealFile(ctx.env.encryptionKey, data, verificationId);
  await writeFile(path, sealed.blob, { flag: 'wx', mode: 0o600 });
  return { storageKey, sealed, remove: () => rm(path, { force: true }) };
}

export async function readVideo(
  ctx: Ctx,
  row: { id: string; account_id: string; video_storage_key: string; video_dek_enc: string },
): Promise<Buffer> {
  const blob = await readFile(storagePath(ctx.env, row.account_id, row.video_storage_key));
  return openFile(ctx.env.encryptionKey, blob, row.video_dek_enc, row.id);
}

export type ByteRange = { start: number; end: number };
/**
 * One HTTP byte range (RFC 9110 14.1.2) against a body of `size` bytes: `bytes=a-b`, `bytes=a-`, `bytes=-n`.
 *  - null: no usable Range header (absent, another unit, several ranges, malformed): the whole body is served, as the RFC allows.
 *  - 'unsatisfiable': the range starts past the end (416).
 */
export function parseRange(header: string | undefined, size: number): ByteRange | 'unsatisfiable' | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  if (m[1] === '') {
    const n = Number(m[2]);
    if (!(n > 0)) return 'unsatisfiable';
    return { start: Math.max(size - n, 0), end: size - 1 };
  }
  const start = Number(m[1]);
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  if (!Number.isSafeInteger(start) || start >= size) return 'unsatisfiable';
  if (end < start) return null; // `bytes=5-2` is not a range at all
  return { start, end };
}
