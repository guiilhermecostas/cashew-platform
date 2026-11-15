import { createCipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ciphertextKid,
  decryptBuffer,
  decryptField,
  encryptBuffer,
  encryptField,
  generateRecoveryCode,
  isEnvelopeBlob,
  isLegacyCiphertext,
  openFile,
  purposeOfAad,
  recoveryCodeMatches,
  recoveryCodeStored,
  rewrapDek,
  sealFile,
  sha256,
} from '../src/lib/crypto.js';
import { Keyring } from '../src/lib/keyring.js';
import { hashPassword, needsRehash, verifyPassword } from '../src/lib/password.js';
import { PepperRing } from '../src/lib/peppers.js';
import { generateBackupCodes } from '../src/lib/totp.js';

const key = () => randomBytes(32);
const b64 = (k: Buffer) => k.toString('base64');
const ring = (...ids: string[]) => new Keyring(Object.fromEntries(ids.map((i) => [i, key()])), ids[0]!);

/** The format that was stored before the key ring existed: `v1.<iv>.<tag>.<ct>` under the raw master key, AAD = the row context. */
const legacyEncrypt = (k: Buffer, plaintext: string, aad: string) => {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
};

describe('the key ring: parsing', () => {
  it('reads the original single ENCRYPTION_KEY as the key k1 (a deployment with only that variable needs no change)', () => {
    const k = key();
    const r = Keyring.parse({ legacy: b64(k) }) as Keyring;
    expect(r.kids()).toEqual(['k1']);
    expect(r.activeKid).toBe('k1');
    expect(r.master('k1').equals(k)).toBe(true);
  });

  it('reads a list with the first key active by default, or the one named by ENCRYPTION_ACTIVE; the legacy key joins as k1', () => {
    const [k1, k2, k3] = [key(), key(), key()];
    const list = Keyring.parse({ keyring: `k3:${b64(k3)},k2:${b64(k2)}`, legacy: b64(k1) }) as Keyring;
    expect(list.kids().sort()).toEqual(['k1', 'k2', 'k3']);
    expect(list.activeKid).toBe('k3');
    expect((Keyring.parse({ keyring: `k3:${b64(k3)},k2:${b64(k2)}`, active: 'k2' }) as Keyring).activeKid).toBe('k2');
  });

  it.each([
    ['nothing at all', {}],
    ['a key that is not 32 bytes', { legacy: Buffer.alloc(16, 7).toString('base64') }],
    ['a key with a repeated byte', { legacy: Buffer.alloc(32, 'a').toString('base64') }],
    ['a pattern of few distinct bytes', { legacy: Buffer.from('abcdabcdabcdabcdabcdabcdabcdabcd').toString('base64') }],
    ['a malformed entry', { keyring: 'k2' }],
    ['an invalid id', { keyring: `K 2:${b64(key())}` }],
    ['a duplicated id', { keyring: `k2:${b64(key())},k2:${b64(key())}` }],
    ['an active id that is not in the ring', { keyring: `k2:${b64(key())}`, active: 'k9' }],
    ['ENCRYPTION_KEY that contradicts the k1 of the list', { keyring: `k1:${b64(key())}`, legacy: b64(key()) }],
  ])('refuses %s, with a message that never contains a key', (_name, spec) => {
    const r = Keyring.parse(spec);
    expect(typeof r).toBe('string');
    for (const v of Object.values(spec)) if (typeof v === 'string' && v.length > 20) expect(String(r)).not.toContain(v.split(':').pop()!);
  });

  it('derives a different sub-key per purpose and per kind, deterministically, from the same master key', () => {
    const r = ring('k1');
    const a = r.sub('enc', 'mfa');
    expect(a).toHaveLength(32);
    expect(a.equals(r.sub('enc', 'mfa'))).toBe(true);
    expect(a.equals(r.sub('enc', 'wallet'))).toBe(false);
    expect(a.equals(r.sub('hmac', 'mfa'))).toBe(false);
    expect(a.equals(r.master('k1'))).toBe(false); // the master key itself never encrypts anything in the new format
    expect(a.equals(new Keyring({ k1: key() }, 'k1').sub('enc', 'mfa'))).toBe(false);
  });
});

describe('field encryption v2', () => {
  it('writes `v2.<kid>.<iv>.<tag>.<ct>` and round-trips every kind of text, the empty string included', () => {
    const r = ring('k2', 'k1');
    for (const plain of ['', 'x', 'TX7NHqtj6tnorm...', 'ação ✓ 日本語', '{"address":"0xabc"}', 'a'.repeat(10_000)]) {
      const enc = encryptField(r, plain, 'bank:bank_1');
      const parts = enc.split('.');
      expect(parts).toHaveLength(5);
      expect(parts.slice(0, 2)).toEqual(['v2', 'k2']);
      expect(Buffer.from(parts[2]!, 'base64url')).toHaveLength(12);
      expect(Buffer.from(parts[3]!, 'base64url')).toHaveLength(16);
      expect(decryptField(r, enc, 'bank:bank_1')).toBe(plain);
      expect(ciphertextKid(enc)).toBe('k2');
      expect(isLegacyCiphertext(enc)).toBe(false);
    }
  });

  it('uses a fresh nonce every time', () => {
    const r = ring('k1');
    const seen = new Set(Array.from({ length: 200 }, () => encryptField(r, 'same', 'bank:b').split('.')[2]));
    expect(seen.size).toBe(200);
  });

  it('is bound to its row: another context, another purpose or another key fails, as does any change of a byte', () => {
    const r = ring('k1');
    const enc = encryptField(r, 'secret', 'bank:bank_1');
    expect(() => decryptField(r, enc, 'bank:bank_2')).toThrow(); // another row
    expect(() => decryptField(r, enc, 'payout:bank_1')).toThrow(); // another context of the same purpose
    expect(() => decryptField(r, enc, 'webhook:bank_1')).toThrow(); // another purpose
    expect(() => decryptField(ring('k1'), enc, 'bank:bank_1')).toThrow(); // another key under the same id
    const p = enc.split('.');
    for (const i of [2, 3, 4]) {
      const bad = [...p];
      const buf = Buffer.from(bad[i]!, 'base64url');
      buf[0] = buf[0]! ^ 1;
      bad[i] = buf.toString('base64url');
      expect(() => decryptField(r, bad.join('.'), 'bank:bank_1'), `byte of part ${i}`).toThrow();
    }
  });

  it('maps every context to the purpose that picks its sub-key', () => {
    expect(purposeOfAad('user:usr_1:mfa')).toBe('mfa');
    expect(purposeOfAad('staff:stf_1:mfa')).toBe('mfa');
    for (const a of ['bank:bank_1', 'payout:po_1', 'payout-request:abc']) expect(purposeOfAad(a)).toBe('wallet');
    expect(purposeOfAad('account:acct_1:kyc')).toBe('kyc');
    expect(purposeOfAad('docname:doc_1')).toBe('kyc');
    expect(purposeOfAad('webhook:wh_1:previous')).toBe('webhook');
    expect(purposeOfAad('acquirer:stripe:live:v3:abcd')).toBe('acquirer');
    expect(purposeOfAad('doc:doc_1')).toBe('kyc-doc');
    expect(purposeOfAad('anything else')).toBe('misc');
  });

  it('refuses a truncated tag, a wrong nonce length, an unknown key id, non-canonical base64 and unknown formats (AUDIT-DB-06)', () => {
    const r = ring('k1');
    const [v, kid, iv, tag, ct] = encryptField(r, 'tron-address', 'bank:bank_x').split('.') as [string, string, string, string, string];
    const cut = (s: string, n: number) => Buffer.from(s, 'base64url').subarray(0, n).toString('base64url');
    expect(() => decryptField(r, [v, kid, iv, cut(tag, 4), ct].join('.'), 'bank:bank_x')).toThrow(/lengths/);
    expect(() => decryptField(r, [v, kid, cut(iv, 8), tag, ct].join('.'), 'bank:bank_x')).toThrow(/lengths/);
    expect(() => decryptField(r, [v, 'k9', iv, tag, ct].join('.'), 'bank:bank_x')).toThrow(/Unknown key id/);
    expect(() => decryptField(r, [v, kid, iv + '=', tag, ct].join('.'), 'bank:bank_x')).toThrow(/Malformed/);
    expect(() => decryptField(r, [v, kid, iv, tag].join('.'), 'bank:bank_x')).toThrow();
    expect(() => decryptField(r, ['v3', kid, iv, tag, ct].join('.'), 'bank:bank_x')).toThrow(/Unsupported/);
    expect(() => decryptField(r, '', 'bank:bank_x')).toThrow();
  });
});

describe('legacy values stay readable until they are re-encrypted', () => {
  it('reads a v1 value written under the raw ENCRYPTION_KEY (a bare key is the ring {k1})', () => {
    const k = key();
    const old = legacyEncrypt(k, 'JBSWY3DPEHPK3PXP', 'user:usr_1:mfa');
    expect(isLegacyCiphertext(old)).toBe(true);
    expect(ciphertextKid(old)).toBeNull();
    expect(decryptField(k, old, 'user:usr_1:mfa')).toBe('JBSWY3DPEHPK3PXP');
    expect(decryptField(Keyring.single(k), old, 'user:usr_1:mfa')).toBe('JBSWY3DPEHPK3PXP');
    expect(() => decryptField(k, old, 'user:usr_2:mfa')).toThrow(); // the context is still authenticated
  });

  it('reads it through a ring that holds the old key under any id, and not through a ring that lacks it', () => {
    const k = key();
    const old = legacyEncrypt(k, 'x', 'a');
    expect(decryptField(new Keyring({ k2: key(), k1: k }, 'k2'), old, 'a')).toBe('x');
    expect(() => decryptField(ring('k2'), old, 'a')).toThrow();
  });

  it('refuses a legacy value with a truncated tag too', () => {
    const k = key();
    const [v, iv, tag, ct] = legacyEncrypt(k, 'x', 'a').split('.') as [string, string, string, string];
    expect(() => decryptField(k, [v, iv, Buffer.from(tag, 'base64url').subarray(0, 4).toString('base64url'), ct].join('.'), 'a')).toThrow();
  });
});

describe('rotation', () => {
  it('new writes use the new key; old values stay readable while the old key is in the ring; they are not once it is removed', () => {
    const k1 = key();
    const k2 = key();
    const before = Keyring.single(k1);
    const old = encryptField(before, 'secret', 'bank:b1');
    const during = new Keyring({ k2, k1 }, 'k2');
    expect(decryptField(during, old, 'bank:b1')).toBe('secret');
    const fresh = encryptField(during, 'secret', 'bank:b1');
    expect(ciphertextKid(fresh)).toBe('k2');
    const after = new Keyring({ k2 }, 'k2');
    expect(decryptField(after, fresh, 'bank:b1')).toBe('secret');
    expect(() => decryptField(after, old, 'bank:b1')).toThrow();
  });

  it('HMACs of an older key are still accepted through hmacAll', () => {
    const k1 = key();
    const before = Keyring.single(k1);
    const h = before.hmac('signup-code', 'id:123456');
    const during = new Keyring({ k2: key(), k1 }, 'k2');
    expect(during.hmac('signup-code', 'id:123456')).not.toBe(h);
    expect(during.hmacAll('signup-code', 'id:123456')).toContain(h);
    expect(during.hmac('payout-code', 'id:123456', 'k1')).not.toBe(h); // purposes are separate
  });
});

describe('files: envelope encryption', () => {
  const data = Buffer.from('%PDF-1.7 an identity document');

  it('gives every file a data key of its own, wrapped under the ring, and round-trips', () => {
    const r = ring('k1');
    const a = sealFile(r, data, 'doc_1');
    const b = sealFile(r, data, 'doc_1');
    expect(a.blob.equals(b.blob)).toBe(false);
    expect(a.dekEnc).not.toBe(b.dekEnc);
    expect(isEnvelopeBlob(a.blob)).toBe(true);
    expect(a.blob.includes(data)).toBe(false);
    expect(openFile(r, a.blob, a.dekEnc, 'doc_1').equals(data)).toBe(true);
    expect(ciphertextKid(a.dekEnc)).toBe('k1');
  });

  it('is bound to the document id and fails on any tampering', () => {
    const r = ring('k1');
    const s = sealFile(r, data, 'doc_1');
    expect(() => openFile(r, s.blob, s.dekEnc, 'doc_2')).toThrow();
    const bad = Buffer.from(s.blob);
    bad[bad.length - 1] = bad[bad.length - 1]! ^ 1;
    expect(() => openFile(r, bad, s.dekEnc, 'doc_1')).toThrow();
    expect(() => openFile(r, s.blob.subarray(0, 20), s.dekEnc, 'doc_1')).toThrow();
    expect(() => openFile(r, Buffer.concat([Buffer.from('XXXX'), s.blob.subarray(4)]), s.dekEnc, 'doc_1')).toThrow();
    expect(() => openFile(ring('k1'), s.blob, s.dekEnc, 'doc_1')).toThrow(); // another master key
  });

  it('survives a key rotation by re-wrapping the data key only (the file is untouched)', () => {
    const k1 = key();
    const s = sealFile(Keyring.single(k1), data, 'doc_1');
    const during = new Keyring({ k2: key(), k1 }, 'k2');
    const wrapped = rewrapDek(during, s.dekEnc, 'doc_1');
    expect(ciphertextKid(wrapped)).toBe('k2');
    const after = new Keyring({ k2: during.master('k2') }, 'k2');
    expect(openFile(after, s.blob, wrapped, 'doc_1').equals(data)).toBe(true); // k1 is gone: the old wrapped key would not open, the new one does
    expect(() => openFile(after, s.blob, s.dekEnc, 'doc_1')).toThrow();
  });

  it('still reads a file written before envelope encryption (iv | tag | ciphertext under the master key)', () => {
    const k = key();
    const legacy = encryptBuffer(k, data, 'doc:doc_1');
    expect(isEnvelopeBlob(legacy)).toBe(false);
    expect(openFile(k, legacy, null, 'doc_1').equals(data)).toBe(true);
    expect(decryptBuffer(k, legacy, 'doc:doc_1').equals(data)).toBe(true);
    expect(() => decryptBuffer(k, legacy.subarray(0, 10), 'doc:doc_1')).toThrow(/short/);
  });
});

describe('recovery codes', () => {
  it('have 16 symbols from the 31-letter alphabet in four groups (about 79 bits), and no look-alike characters', () => {
    const seen = new Set<string>();
    const symbols = new Set<string>();
    for (const c of generateBackupCodes(300)) {
      expect(c).toMatch(/^[a-hj-km-np-z2-9]{4}(-[a-hj-km-np-z2-9]{4}){3}$/);
      seen.add(c);
      for (const ch of c.replace(/-/g, '')) symbols.add(ch);
    }
    expect(seen.size).toBe(300);
    expect(symbols.size).toBe(31); // every symbol of the alphabet shows up: no symbol is unreachable
    expect(generateBackupCodes()).toHaveLength(10);
    expect(generateRecoveryCode()).toHaveLength(19);
  });

  it('are stored as `h2:<kid>:<HMAC>` bound to the user, and match case-insensitively; a wrong code, another user or an unknown key id do not', () => {
    const r = ring('k1');
    const code = 'k3x9-q7m2-p4wd-h8ns';
    const stored = recoveryCodeStored(r, 'usr_1', code);
    expect(stored).toMatch(/^h2:k1:[0-9a-f]{64}$/);
    expect(stored).not.toContain(sha256(code));
    expect(recoveryCodeMatches(r, 'usr_1', code, stored)).toBe(true);
    expect(recoveryCodeMatches(r, 'usr_1', ' K3X9-Q7M2-P4WD-H8NS ', stored)).toBe(true);
    expect(recoveryCodeMatches(r, 'usr_1', 'k3x9-q7m2-p4wd-h8nt', stored)).toBe(false);
    expect(recoveryCodeMatches(r, 'usr_2', code, stored)).toBe(false);
    expect(recoveryCodeMatches(r, 'usr_1', code, stored.replace(':k1:', ':k7:'))).toBe(false);
    expect(recoveryCodeMatches(ring('k1'), 'usr_1', code, stored)).toBe(false); // another master key
  });

  it('still accepts a code issued before (a bare SHA-256), and keeps working after a rotation', () => {
    const k1 = key();
    const r1 = Keyring.single(k1);
    expect(recoveryCodeMatches(r1, 'usr_1', 'abcde-fghjk', sha256('abcde-fghjk'))).toBe(true);
    expect(recoveryCodeMatches(r1, 'usr_1', 'abcde-fghjk', sha256('other'))).toBe(false);
    const stored = recoveryCodeStored(r1, 'usr_1', 'k3x9-q7m2-p4wd-h8ns');
    expect(recoveryCodeMatches(new Keyring({ k2: key(), k1 }, 'k2'), 'usr_1', 'k3x9-q7m2-p4wd-h8ns', stored)).toBe(true);
  });
});

describe('the pepper ring and password hashes', () => {
  const secret = (n: string) => n.repeat(40);

  it('parses a list, keeps PASSWORD_PEPPER as p1, and refuses contradictions and short secrets', () => {
    const r = PepperRing.parse({ legacy: secret('a') }) as PepperRing;
    expect(r.ids()).toEqual(['p1']);
    expect(r.activeId).toBe('p1');
    const l = PepperRing.parse({ peppers: `p2:${secret('b')},p1:${secret('a')}`, legacy: secret('a') }) as PepperRing;
    expect(l.activeId).toBe('p2');
    expect(typeof PepperRing.parse({ peppers: `p1:${secret('b')}`, legacy: secret('a') })).toBe('string');
    expect(typeof PepperRing.parse({ peppers: 'p2:short' })).toBe('string');
    expect(typeof PepperRing.parse({})).toBe('string');
    expect(typeof PepperRing.parse({ peppers: `p2:${secret('b')}`, active: 'p9' })).toBe('string');
  });

  it('a bare secret hashes exactly as before (a plain Argon2id string); another pepper marks its id inside the hash', async () => {
    const p1 = await hashPassword(secret('a'), 'correct horse battery');
    expect(p1.startsWith('$argon2id$')).toBe(true);
    const ring2 = PepperRing.parse({ peppers: `p2:${secret('b')},p1:${secret('a')}` }) as PepperRing;
    const p2 = await hashPassword(ring2, 'correct horse battery');
    expect(p2.startsWith('pw:p2:$argon2id$')).toBe(true);
    // verification picks the pepper named by the hash
    expect(await verifyPassword(ring2, p1, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(ring2, p2, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(ring2, p2, 'wrong horse battery')).toBe(false);
    expect(await verifyPassword(secret('a'), p1, 'correct horse battery')).toBe(true);
    // the old pepper alone cannot verify a hash made under p2, and a ring without a pepper cannot verify its hashes
    expect(await verifyPassword(secret('a'), p2, 'correct horse battery')).toBe(false);
    expect(await verifyPassword(PepperRing.single(secret('c')), p1, 'correct horse battery')).toBe(false);
  });

  it('flags a hash for rehash when its pepper is not the active one or its parameters are weaker', async () => {
    const ring2 = PepperRing.parse({ peppers: `p2:${secret('b')},p1:${secret('a')}` }) as PepperRing;
    const old = await hashPassword(secret('a'), 'pw-for-rehash-1');
    expect(needsRehash(ring2, old)).toBe(true);
    expect(needsRehash(secret('a'), old)).toBe(false);
    expect(needsRehash(ring2, await hashPassword(ring2, 'pw-for-rehash-1'))).toBe(false);
    expect(needsRehash(secret('a'), old.replace('m=47104', 'm=19456'))).toBe(true);
    expect(needsRehash(secret('a'), '$argon2i$v=19$m=47104,t=3,p=1$abc$def')).toBe(true);
  });
});
