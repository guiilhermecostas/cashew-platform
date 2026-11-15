import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { timingSafeEqual } from 'node:crypto';
import { generateRecoveryCode } from './crypto.js';

authenticator.options = { digits: 6, step: 30, window: 1 };

export const generateTotpSecret = () => authenticator.generateSecret(20);
export const totpUri = (email: string, secret: string) => authenticator.keyuri(email, 'Cash.ew', secret);
/** The staff console shows up under its own name in the authenticator app, apart from a merchant entry for the same address. */
export const staffTotpUri = (email: string, secret: string) => authenticator.keyuri(email, 'Cash.ew Staff', secret);
export const totpQr = (uri: string) => QRCode.toDataURL(uri, { margin: 1, width: 220, errorCorrectionLevel: 'M' });

/**
 * Returns the matched time-step (for replay protection) or null. A step may be used only once.
 * The code of each candidate step is GENERATED for that exact step and compared: otplib's `check` ignores a custom `epoch`, so it would validate
 * the same code against the current time for every candidate and a code that was just used would be accepted once more as the "next" step.
 */
export function checkTotp(secret: string, code: string, lastUsedStep: number | null): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = Math.floor(Date.now() / 1000 / 30);
  for (const step of [now, now - 1, now + 1]) {
    if (lastUsedStep !== null && step <= lastUsedStep) continue;
    const expected = authenticator.clone({ epoch: step * 30 * 1000, window: 0 }).generate(secret);
    if (timingSafeEqual(Buffer.from(expected), Buffer.from(code))) return step;
  }
  return null;
}

/** 10 single-use recovery codes, e.g. "k3x9-q7m2-p4wd-h8ns" (16 symbols, about 79 bits each, drawn without modulo bias). */
export function generateBackupCodes(n = 10): string[] {
  return Array.from({ length: n }, () => generateRecoveryCode());
}
