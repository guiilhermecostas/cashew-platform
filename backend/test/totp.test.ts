import { describe, expect, it } from 'vitest';
import { authenticator } from 'otplib';
import { checkTotp, generateTotpSecret } from '../src/lib/totp.js';

const stepNow = () => Math.floor(Date.now() / 30_000);
const codeAt = (secret: string, step: number) => authenticator.clone({ epoch: step * 30_000, window: 0 }).generate(secret);

describe('checkTotp', () => {
  const secret = generateTotpSecret();

  it('accepts the current code and its two neighbours, and reports the step it matched', () => {
    const n = stepNow();
    for (const step of [n - 1, n, n + 1]) expect(checkTotp(secret, codeAt(secret, step), null)).toBe(step);
  });

  it('refuses codes outside the window and anything that is not six digits', () => {
    const n = stepNow();
    expect(checkTotp(secret, codeAt(secret, n - 3), null)).toBeNull();
    expect(checkTotp(secret, codeAt(secret, n + 3), null)).toBeNull();
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 456']) expect(checkTotp(secret, bad, null)).toBeNull();
  });

  it('a step that was used can never be used again, not even as the "next" step of the same code', () => {
    const n = stepNow();
    const code = codeAt(secret, n);
    expect(checkTotp(secret, code, n - 1)).toBe(n);
    expect(checkTotp(secret, code, n)).toBeNull(); // replay
    expect(checkTotp(secret, code, n + 1)).toBeNull();
    // an older code stays refused once a newer step was used
    expect(checkTotp(secret, codeAt(secret, n - 1), n)).toBeNull();
  });
});
