import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { WEBHOOK_LIMITS, WEBHOOK_ROTATION_VECTOR, WEBHOOK_TEST_VECTORS } from '@cashew/shared';
import { buildSignatureHeader, computeSignature, parseSignatureHeader, verifySignature } from '../src/modules/webhooks/signing.js';

/** The documented algorithm, written out independently of signing.ts (this is what a merchant's code does). */
const referenceV1 = (secret: string, t: number, rawBody: Buffer) =>
  createHmac('sha256', Buffer.from(secret, 'utf8'))
    .update(Buffer.concat([Buffer.from(`${t}.`, 'utf8'), rawBody]))
    .digest('hex');

describe('published test vectors (the documentation renders these)', () => {
  it.each(WEBHOOK_TEST_VECTORS.map((v) => [v.name, v] as const))('%s: the real signer produces the documented signature', (_n, v) => {
    expect(computeSignature(v.secret, v.timestamp, v.body)).toBe(v.signature);
    expect(referenceV1(v.secret, v.timestamp, Buffer.from(v.body, 'utf8'))).toBe(v.signature);
    expect(buildSignatureHeader([v.secret], v.timestamp, v.body)).toBe(`t=${v.timestamp},v1=${v.signature}`);
  });

  it('the rotation vector carries one v1 per active secret, current first', () => {
    const r = WEBHOOK_ROTATION_VECTOR;
    expect(buildSignatureHeader([r.currentSecret, r.previousSecret], r.timestamp, r.body)).toBe(r.header);
    // Either secret alone is enough to verify.
    expect(verifySignature(r.header, r.currentSecret, r.body, r.timestamp)).toBe('ok');
    expect(verifySignature(r.header, r.previousSecret, r.body, r.timestamp)).toBe('ok');
    expect(verifySignature(r.header, 'cwhs_some_other_secret', r.body, r.timestamp)).toBe('mismatch');
  });

  it('is the documented openssl one-liner', () => {
    const v = WEBHOOK_TEST_VECTORS[0];
    const viaOpenssl = createHmac('sha256', v.secret).update(`${v.timestamp}.${v.body}`).digest('hex'); // printf '%s.%s' t body | openssl dgst -sha256 -hmac secret
    expect(viaOpenssl).toBe(v.signature);
  });
});

describe('signing', () => {
  it('matches the reference algorithm for arbitrary secrets, timestamps and bodies (including binary-ish UTF-8)', () => {
    for (let i = 0; i < 50; i++) {
      const secret = `cwhs_${randomBytes(32).toString('base64url')}`;
      const t = 1_700_000_000 + i * 12_345;
      const body = Buffer.from(JSON.stringify({ n: i, s: randomBytes(20).toString('base64'), u: 'héllo ✓ 日本語\n\t"q"' }), 'utf8');
      expect(computeSignature(secret, t, body)).toBe(referenceV1(secret, t, body));
      expect(computeSignature(secret, t, body.toString('utf8'))).toBe(referenceV1(secret, t, body));
    }
  });

  it('a different secret, timestamp or body (even one byte or whitespace) changes the signature', () => {
    const v = WEBHOOK_TEST_VECTORS[0];
    const base = computeSignature(v.secret, v.timestamp, v.body);
    expect(computeSignature(`${v.secret}x`, v.timestamp, v.body)).not.toBe(base);
    expect(computeSignature(v.secret, v.timestamp + 1, v.body)).not.toBe(base);
    expect(computeSignature(v.secret, v.timestamp, `${v.body} `)).not.toBe(base);
    expect(computeSignature(v.secret, v.timestamp, JSON.stringify(JSON.parse(v.body), null, 2))).not.toBe(base); // re-serialised JSON breaks it
  });

  it('keeps working for secrets stored before the cwhs_ prefix existed (the whole string is the key)', () => {
    const legacy = 'whsec_legacy_secret_from_before';
    const h = buildSignatureHeader([legacy], 1_700_000_000, '{}');
    expect(verifySignature(h, legacy, '{}', 1_700_000_000)).toBe('ok');
  });
});

describe('header parsing and verification', () => {
  const v = WEBHOOK_TEST_VECTORS[0];
  const header = `t=${v.timestamp},v1=${v.signature}`;

  it('parses t and every v1, ignores unknown schemes, tolerates spaces', () => {
    expect(parseSignatureHeader(`t=1767225600, v1=${v.signature} ,v2=abc,v1=${'A'.repeat(64)}`)).toEqual({
      timestamp: 1767225600,
      v1: [v.signature, 'a'.repeat(64)],
    });
  });

  it.each([
    ['empty', ''],
    ['no timestamp', `v1=${'a'.repeat(64)}`],
    ['no v1', 't=1767225600'],
    ['short signature', 't=1767225600,v1=abcd'],
    ['non-hex signature', `t=1767225600,v1=${'z'.repeat(64)}`],
    ['negative timestamp', `t=-5,v1=${'a'.repeat(64)}`],
    ['non-numeric timestamp', `t=abc,v1=${'a'.repeat(64)}`],
    ['duplicate t', `t=1,t=2,v1=${'a'.repeat(64)}`],
    ['junk', 'hello'],
    ['oversized', `t=1,v1=${'a'.repeat(64)},${'x=1,'.repeat(400)}`],
  ])('rejects a malformed header: %s', (_n, h) => {
    expect(parseSignatureHeader(h)).toBeNull();
    expect(verifySignature(h, v.secret, v.body, v.timestamp)).toBe('malformed');
  });
  it('missing header', () => {
    expect(verifySignature(undefined, v.secret, v.body, v.timestamp)).toBe('malformed');
  });

  it('accepts a valid signature, rejects tampering and the wrong secret', () => {
    expect(verifySignature(header, v.secret, v.body, v.timestamp)).toBe('ok');
    expect(verifySignature(header, v.secret, Buffer.from(v.body), v.timestamp)).toBe('ok');
    expect(verifySignature(header, v.secret, v.body.replace('test', 'live'), v.timestamp)).toBe('mismatch');
    expect(verifySignature(header, 'cwhs_wrong', v.body, v.timestamp)).toBe('mismatch');
    expect(verifySignature(`t=${v.timestamp + 1},v1=${v.signature}`, v.secret, v.body, v.timestamp)).toBe('mismatch'); // moving the timestamp
  });

  it(`enforces the ${WEBHOOK_LIMITS.toleranceSeconds}s tolerance in both directions`, () => {
    const tol = WEBHOOK_LIMITS.toleranceSeconds;
    expect(verifySignature(header, v.secret, v.body, v.timestamp + tol)).toBe('ok');
    expect(verifySignature(header, v.secret, v.body, v.timestamp + tol + 1)).toBe('stale');
    expect(verifySignature(header, v.secret, v.body, v.timestamp - tol)).toBe('ok');
    expect(verifySignature(header, v.secret, v.body, v.timestamp - tol - 1)).toBe('stale');
  });
});
