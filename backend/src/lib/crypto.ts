import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { asRing, type KeyKind, type KeyMaterial, type Keyring, type EncPurpose } from './keyring.js';

export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');
export const sha256 = (input: string | Buffer): string => createHash('sha256').update(input).digest('hex');
export const hmacSha256 = (key: string | Buffer, data: string): Buffer => createHmac('sha256', key).update(data).digest();

/** Constant-time string comparison (length differences leak only the length, never content). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Field encryption (ADR-0006, ADR-0023). AES-256-GCM with a fresh random 96-bit nonce under a SUB-KEY of the purpose, output
 * `v2.<kid>.<iv>.<tag>.<ciphertext>` (base64url). The authenticated data is `cashew|v2|<purpose>|<context>`: the purpose picks the sub-key AND is
 * authenticated, and `context` (e.g. "user:usr_123:mfa", "bank:bank_9") binds the ciphertext to its row, so a value copied to another row or
 * purpose fails to decrypt. The key id says which master key of the ring encrypted it, so two keys can coexist while data is re-encrypted.
 *
 * Callers keep passing `aad` = the row context; the purpose is read from its shape (see `purposeOfAad`). `key` is the ring, or a bare 32-byte key.
 *
 * Reading is strict: exactly 12-byte nonces and 16-byte tags (Node would accept a truncated tag, which cuts the cost of a forgery from 2^128 to
 * 2^32). The old `v1.<iv>.<tag>.<ciphertext>` values (raw master key, AAD = context) stay readable until `npm run crypto:reencrypt` has rewritten them.
 */
export function purposeOfAad(aad: string): EncPurpose | 'kyc-doc' {
  if (/^(user|staff|staff-invite):[^:]+:mfa$/.test(aad)) return 'mfa';
  if (/^(bank|payout|payout-request):/.test(aad)) return 'wallet';
  if (/^account:[^:]+:kyc$/.test(aad) || /^docname:/.test(aad)) return 'kyc';
  if (/^webhook:/.test(aad)) return 'webhook';
  if (/^acquirer:/.test(aad)) return 'acquirer';
  if (/^doc:/.test(aad)) return 'kyc-doc';
  return 'misc';
}
const kindOf = (purpose: string): KeyKind => (purpose === 'kyc-doc' ? 'kek' : 'enc');
const aadV2 = (purpose: string, context: string) => Buffer.from(`cashew|v2|${purpose}|${context}`);

const b64 = (b: Buffer) => b.toString('base64url');
/** base64url that round-trips exactly (no stray characters, no padding games): anything else is not something we wrote. */
function unb64(s: string | undefined, what: string): Buffer {
  if (s === undefined) throw new Error(`Malformed ciphertext (${what})`);
  const buf = Buffer.from(s, 'base64url');
  if (buf.toString('base64url') !== s) throw new Error(`Malformed ciphertext (${what})`);
  return buf;
}

export function encryptField(key: KeyMaterial, plaintext: string, aad: string): string {
  const ring = asRing(key);
  const purpose = purposeOfAad(aad);
  const iv = randomBytes(IV_BYTES);
  const c = createCipheriv('aes-256-gcm', ring.sub(kindOf(purpose), purpose), iv, { authTagLength: TAG_BYTES });
  c.setAAD(aadV2(purpose, aad));
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return ['v2', ring.activeKid, b64(iv), b64(c.getAuthTag()), b64(ct)].join('.');
}

/** The key id a stored ciphertext was written under (`null` for the old `v1` format, which has none). */
export function ciphertextKid(payload: string): string | null {
  const p = payload.split('.');
  return p[0] === 'v2' && p.length === 5 ? (p[1] ?? null) : null;
}
export const isLegacyCiphertext = (payload: string): boolean => payload.startsWith('v1.');

export function decryptField(key: KeyMaterial, payload: string, aad: string): string {
  const ring = asRing(key);
  const p = payload.split('.');
  if (p[0] === 'v2' && p.length === 5) {
    const kid = p[1]!;
    if (!ring.has(kid)) throw new Error('Unknown key id');
    const iv = unb64(p[2], 'iv');
    const tag = unb64(p[3], 'tag');
    const ct = unb64(p[4], 'ciphertext');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('Malformed ciphertext (lengths)');
    const purpose = purposeOfAad(aad);
    const d = createDecipheriv('aes-256-gcm', ring.sub(kindOf(purpose), purpose, kid), iv, { authTagLength: TAG_BYTES });
    d.setAAD(aadV2(purpose, aad));
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
  }
  if (p[0] === 'v1' && p.length === 4) {
    const iv = unb64(p[1], 'iv');
    const tag = unb64(p[2], 'tag');
    const ct = unb64(p[3], 'ciphertext');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('Malformed ciphertext (lengths)');
    return legacyOpen(ring, iv, tag, ct, Buffer.from(aad)).toString('utf8');
  }
  throw new Error('Unsupported ciphertext format');
}

/** The original format used the master key directly, with no key id: try each master key of the ring (in practice one or two). */
function legacyOpen(ring: Keyring, iv: Buffer, tag: Buffer, ct: Buffer, aad: Buffer): Buffer {
  let last: unknown = new Error('Unsupported ciphertext format');
  for (const kid of ring.kids()) {
    try {
      const d = createDecipheriv('aes-256-gcm', ring.master(kid), iv, { authTagLength: TAG_BYTES });
      d.setAAD(aad);
      d.setAuthTag(tag);
      return Buffer.concat([d.update(ct), d.final()]);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

// ── buffers and identity documents ────────────────────────────────────────────────────────────────────────────────────────────────────
/** Old low-level form of a file: `iv(12) | tag(16) | ciphertext` under a master key. New files use `sealFile` (a key of their own per file). */
export function encryptBuffer(key: KeyMaterial, data: Buffer, aad: string): Buffer {
  const ring = asRing(key);
  const iv = randomBytes(IV_BYTES);
  const c = createCipheriv('aes-256-gcm', ring.master(ring.activeKid), iv, { authTagLength: TAG_BYTES });
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
export function decryptBuffer(key: KeyMaterial, blob: Buffer, aad: string): Buffer {
  if (blob.length < IV_BYTES + TAG_BYTES) throw new Error('Malformed ciphertext (too short)');
  return legacyOpen(
    asRing(key),
    blob.subarray(0, IV_BYTES),
    blob.subarray(IV_BYTES, IV_BYTES + TAG_BYTES),
    blob.subarray(IV_BYTES + TAG_BYTES),
    Buffer.from(aad),
  );
}

/**
 * Envelope encryption of a stored file (ADR-0023): a random 256-bit DATA KEY per file encrypts the content (`CWD2 | iv | tag | ciphertext`, AAD
 * `cashew|doc|<id>`); the data key is wrapped under the `kek/kyc-doc` sub-key and kept in the database row (`kyc_documents.dek_enc`). Rotating the master
 * key re-wraps 60-byte values and never rewrites a file; destroying the wrapped key makes the file unreadable everywhere, backups included.
 */
const FILE_MAGIC = Buffer.from('CWD2');
export interface SealedFile {
  /** What goes on disk. */
  blob: Buffer;
  /** What goes in `kyc_documents.dek_enc`. */
  dekEnc: string;
}
export function sealFile(key: KeyMaterial, data: Buffer, docId: string): SealedFile {
  const dek = randomBytes(32);
  const iv = randomBytes(IV_BYTES);
  const c = createCipheriv('aes-256-gcm', dek, iv, { authTagLength: TAG_BYTES });
  c.setAAD(Buffer.from(`cashew|doc|${docId}`));
  const ct = Buffer.concat([c.update(data), c.final()]);
  return {
    blob: Buffer.concat([FILE_MAGIC, iv, c.getAuthTag(), ct]),
    dekEnc: encryptField(key, dek.toString('base64'), `doc:${docId}`),
  };
}
export function openFile(key: KeyMaterial, blob: Buffer, dekEnc: string | null, docId: string): Buffer {
  if (!dekEnc) return decryptBuffer(key, blob, `doc:${docId}`); // a file written before envelope encryption: master key, no data key
  if (blob.length < FILE_MAGIC.length + IV_BYTES + TAG_BYTES || !blob.subarray(0, FILE_MAGIC.length).equals(FILE_MAGIC))
    throw new Error('Malformed ciphertext (file)');
  const dek = Buffer.from(decryptField(key, dekEnc, `doc:${docId}`), 'base64');
  const o = FILE_MAGIC.length;
  const d = createDecipheriv('aes-256-gcm', dek, blob.subarray(o, o + IV_BYTES), { authTagLength: TAG_BYTES });
  d.setAAD(Buffer.from(`cashew|doc|${docId}`));
  d.setAuthTag(blob.subarray(o + IV_BYTES, o + IV_BYTES + TAG_BYTES));
  return Buffer.concat([d.update(blob.subarray(o + IV_BYTES + TAG_BYTES)), d.final()]);
}
/** Re-wraps the data key of a file under the active master key (the file itself is untouched). */
export const rewrapDek = (key: KeyMaterial, dekEnc: string, docId: string): string =>
  encryptField(key, decryptField(key, dekEnc, `doc:${docId}`), `doc:${docId}`);
export const isEnvelopeBlob = (blob: Buffer): boolean => blob.length >= 4 && blob.subarray(0, 4).equals(FILE_MAGIC);

// ── recovery codes ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // 31 symbols: no look-alikes (i, l, o, 0, 1)
/** One recovery code: 16 symbols (about 79 bits) in four groups, drawn with `randomInt` (no modulo bias), e.g. "k3x9-q7m2-p4wd-h8ns". */
export function generateRecoveryCode(): string {
  const pick = () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]!;
  return Array.from({ length: 4 }, () => Array.from({ length: 4 }, pick).join('')).join('-');
}
export const normalizeRecoveryCode = (code: string): string => code.trim().toLowerCase();
/**
 * What is stored for a recovery code: `h2:<kid>:<HMAC-SHA256(sub-key hmac/backup-code, user:code)>`. The key id says which master key of the ring made
 * the HMAC, so a rotation never invalidates a code. A dump of the table alone cannot be attacked offline (the key never leaves the server).
 */
export const recoveryCodeStored = (ring: Keyring, userId: string, code: string): string =>
  `h2:${ring.activeKid}:${ring.hmac('backup-code', `${userId}:${normalizeRecoveryCode(code)}`)}`;
/** True when `stored` is the hash of `code`: the keyed form, or the old bare SHA-256 of the code (codes issued before ADR-0023, valid until used). */
export function recoveryCodeMatches(ring: Keyring, userId: string, code: string, stored: string): boolean {
  const norm = normalizeRecoveryCode(code);
  if (stored.startsWith('h2:')) {
    const [, kid, mac] = stored.split(':');
    return !!kid && !!mac && ring.has(kid) && safeEqual(ring.hmac('backup-code', `${userId}:${norm}`, kid), mac);
  }
  return safeEqual(stored, sha256(norm));
}
