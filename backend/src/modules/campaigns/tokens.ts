import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Env } from '../../config/env.js';

/**
 * The unsubscribe link of a marketing e-mail (ADR-0021). It must work without signing in and keep working for as long as the e-mail exists, so it
 * carries no expiry; what protects it is that it is an HMAC of the user id under a server secret (a forged or edited token is refused) and that the
 * ONLY thing it can do is switch that user's marketing e-mail OFF. It reveals nothing: the user id is already opaque.
 */
const signature = (env: Env, userId: string): Buffer =>
  createHmac('sha256', env.PASSWORD_PEPPER).update(`unsubscribe:v1:${userId}`).digest().subarray(0, 16);

export const unsubscribeToken = (env: Env, userId: string): string => `${userId}.${signature(env, userId).toString('base64url')}`;

const TOKEN = /^(usr_[A-Za-z0-9_-]{16,40})\.([A-Za-z0-9_-]{22})$/;

/** The user a valid token belongs to, or null (malformed, edited or signed with another secret). Constant-time comparison. */
export function userOfUnsubscribeToken(env: Env, token: string): string | null {
  const m = TOKEN.exec(token);
  if (!m) return null;
  const given = Buffer.from(m[2]!, 'base64url');
  // Canonical form only: the last base64 character carries two padding bits, so two different strings could decode to the same bytes.
  if (given.toString('base64url') !== m[2]) return null;
  const expected = signature(env, m[1]!);
  return given.length === expected.length && timingSafeEqual(given, expected) ? m[1]! : null;
}
