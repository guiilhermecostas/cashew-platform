import { hash, verify } from '@node-rs/argon2';
import { runArgon } from './argon-gate.js';
import { hmacSha256 } from './crypto.js';
import { AppError } from './errors.js';
import type { Db } from '../db/client.js';
import { asPeppers, type PepperMaterial } from './peppers.js';

/** Argon2id parameters follow the OWASP Password Storage Cheat Sheet (m=19 MiB, t=2, p=1 minimum). We use more. */
const PARAMS = { algorithm: 2 /* Argon2id */, memoryCost: 47_104, timeCost: 3, parallelism: 1 } as const;
const PARAM_TEXT = `m=${PARAMS.memoryCost},t=${PARAMS.timeCost},p=${PARAMS.parallelism}`;

const prehash = (pepper: string, password: string) => hmacSha256(pepper, password).toString('base64');

/**
 * Stored form (ADR-0023): the plain Argon2id string when the pepper is `p1` (exactly what has always been stored), and `pw:<pepper id>:<argon2id string>`
 * for any other pepper, so a pepper can be rotated: a sign-in verifies with the pepper named in the hash and rehashes under the active one.
 * `pepper` is the ring, or one bare secret (read as `p1`).
 */
const PREFIX = /^pw:([a-z0-9_-]{1,16}):/;
const split = (stored: string): { id: string; argon: string } => {
  const m = PREFIX.exec(stored);
  return m ? { id: m[1]!, argon: stored.slice(m[0].length) } : { id: 'p1', argon: stored };
};

export async function hashPassword(pepper: PepperMaterial, password: string): Promise<string> {
  const ring = asPeppers(pepper);
  const argon = await runArgon(() => hash(prehash(ring.active, password), PARAMS));
  return ring.activeId === 'p1' ? argon : `pw:${ring.activeId}:${argon}`;
}
export const verifyPassword = async (pepper: PepperMaterial, stored: string, password: string): Promise<boolean> => {
  try {
    const { id, argon } = split(stored);
    const secret = asPeppers(pepper).get(id);
    if (secret === undefined) return false; // hashed with a pepper this deployment no longer has
    return await runArgon(() => verify(argon, prehash(secret, password)));
  } catch (e) {
    if (e instanceof AppError) throw e; // "the service is busy" is not "wrong password"
    return false;
  }
};
/** True when a stored hash was made with another pepper than the active one, or with weaker Argon2 parameters: rehash it after a successful sign-in. */
export function needsRehash(pepper: PepperMaterial, stored: string): boolean {
  const { id, argon } = split(stored);
  return id !== asPeppers(pepper).activeId || !argon.startsWith('$argon2id$') || !argon.includes(`$${PARAM_TEXT}$`);
}

/**
 * After a SUCCESSFUL password check: a hash made with an older pepper (or weaker Argon2 parameters) is replaced by one under the active pepper, so a
 * pepper rotation needs no reset and no flag day. Compare-and-swap on the old hash (a parallel password change wins); never fails the sign-in.
 */
export async function rehashIfStale(
  db: Db,
  table: 'users' | 'staff_users',
  id: string,
  pepper: PepperMaterial,
  stored: string,
  password: string,
): Promise<boolean> {
  if (!needsRehash(pepper, stored)) return false;
  try {
    const fresh = await hashPassword(pepper, password);
    return (await db.run(`UPDATE ${table} SET password_hash = ? WHERE id = ? AND password_hash = ?`, fresh, id, stored)).changes === 1;
  } catch {
    return false;
  }
}

/** Verified against when the account does not exist, so response time does not reveal account existence. */
let dummy: Promise<string> | null = null;
export const dummyVerify = async (pepper: PepperMaterial, password: string) => {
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
