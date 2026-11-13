import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { randomBytes } from 'node:crypto';

authenticator.options = { digits: 6, step: 30, window: 1 };

export const generateTotpSecret = () => authenticator.generateSecret(20);
export const totpUri = (email: string, secret: string) => authenticator.keyuri(email, 'Cash.ew', secret);
export const totpQr = (uri: string) => QRCode.toDataURL(uri, { margin: 1, width: 220, errorCorrectionLevel: 'M' });

/** Returns the matched time-step (for replay protection) or null. A step may be used only once. */
export function checkTotp(secret: string, code: string, lastUsedStep: number | null): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = Math.floor(Date.now() / 1000 / 30);
  for (const step of [now, now - 1, now + 1]) {
    if (lastUsedStep !== null && step <= lastUsedStep) continue;
    const at = authenticator.clone({ epoch: step * 30 * 1000, window: 0 });
    if (at.check(code, secret)) return step;
  }
  return null;
}

/** 10 single-use recovery codes, e.g. "k3x9a-q7m2p" (50 bits each). */
export function generateBackupCodes(n = 10): string[] {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const pick = () => Array.from(randomBytes(5), (b) => alphabet[b % alphabet.length]).join('');
  return Array.from({ length: n }, () => `${pick()}-${pick()}`);
}
