import { hash, verify } from '@node-rs/argon2';
import { hmacSha256 } from './crypto.js';

/** Argon2id parameters follow the OWASP Password Storage Cheat Sheet (m=19 MiB, t=2, p=1 minimum). We use more. */
const PARAMS = { algorithm: 2 /* Argon2id */, memoryCost: 47_104, timeCost: 3, parallelism: 1 } as const;

const prehash = (pepper: string, password: string) => hmacSha256(pepper, password).toString('base64');

export const hashPassword = (pepper: string, password: string) => hash(prehash(pepper, password), PARAMS);
export const verifyPassword = async (pepper: string, stored: string, password: string) => {
  try {
    return await verify(stored, prehash(pepper, password));
  } catch {
    return false;
  }
};

/** Verified against when the account does not exist, so response time does not reveal account existence. */
let dummy: Promise<string> | null = null;
export const dummyVerify = async (pepper: string, password: string) => {
  dummy ??= hashPassword(pepper, 'not-a-real-password-just-burning-cpu');
  await verifyPassword(pepper, await dummy, password);
};

// ── password policy (NIST SP 800-63B: length over composition, block known-bad values) ──
const COMMON = new Set(
  `password,password1,password12,password123,password1234,passw0rd,p@ssw0rd,qwerty,qwerty123,qwertyuiop,qwertyuiop123,1q2w3e4r5t,1qaz2wsx3edc,letmein,letmein123,welcome,welcome1,welcome123,admin,administrator,admin123,admin1234,iloveyou,iloveyou123,monkey,dragon,football,baseball,sunshine,princess,trustno1,superman,batman,master,shadow,michael,jennifer,abc123,abc12345,abcd1234,abcdefgh,abcdefghijkl,123456,1234567,12345678,123456789,1234567890,12345678910,123456789012,000000000000,111111111111,aaaaaaaaaaaa,asdfghjkl,asdfghjkl123,zxcvbnm,zxcvbnm123,changeme,changeme123,default,secret,secret123,cashew,cashew123,cash.ew,cashew2026,stripe123,paypal123,bitcoin123,ilovecashew,hello12345,hello123456,test1234,test12345,testtest1234,summer2025,summer2026,winter2025,winter2026,spring2026,autumn2026`.split(
    ',',
  ),
);

const SEQUENCES = ['abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm', '0123456789', '9876543210'];

export function passwordProblem(password: string, context: { email?: string; firstName?: string; lastName?: string } = {}): string | null {
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'This password is too common. Choose something harder to guess.';
  if (/^(.)\1+$/.test(password)) return 'Avoid repeating a single character.';
  const stripped = lower.replace(/[^a-z0-9]/g, '');
  if (stripped.length >= 8 && SEQUENCES.some((s) => s.includes(stripped))) return 'Avoid keyboard or alphabet sequences.';
  const local = context.email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) return 'Your password should not contain your email address.';
  for (const n of [context.firstName, context.lastName])
    if (n && n.length >= 4 && lower.includes(n.toLowerCase())) return 'Your password should not contain your name.';
  if (new Set(password).size < 5) return 'Use a wider variety of characters.';
  return null;
}
