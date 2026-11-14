import { AppError } from '../../lib/errors.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import type { Db } from '../../db/client.js';

const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;
const BASE_LOCK_MS = 15 * 60_000;
const MAX_LOCK_MS = 24 * 3_600_000;

/**
 * Brute-force protection. Keyed by sha256(email) and updated for unknown emails too, so the response for
 * "locked" is identical whether or not the account exists. 5 failures / 15 min → lock 15 min, doubling each time (max 24 h).
 */
export class LoginGuard {
  constructor(private db: Db) {}
  static key(email: string) {
    return sha256(`login:${email.trim().toLowerCase()}`);
  }
  /**
   * The failure budget of the SECOND factor of one user, shared by every place that asks for an authenticator code (sign-in, withdrawals, payout
   * wallets, two-factor settings). It is deliberately NOT the sign-in key above: that one is cleared whenever the password is typed correctly
   * (re-confirmation, password change), and an attacker who owns the password and a session could use that to renew his guesses for ever. This
   * counter is cleared only by a CORRECT code (`reset`), exactly like the staff console's.
   */
  static secondFactorKey(userId: string) {
    return sha256(`second-factor:${userId}`);
  }

  async assertNotLocked(key: string) {
    const r = await this.db.one<{ locked_until: string | null }>('SELECT locked_until FROM login_attempts WHERE key = ?', key);
    if (r?.locked_until && Date.parse(r.locked_until) > Date.now()) {
      const secs = Math.ceil((Date.parse(r.locked_until) - Date.now()) / 1000);
      throw new AppError(
        'account_locked',
        `Too many failed attempts. Try again in ${Math.ceil(secs / 60)} minute${secs > 90 ? 's' : ''}.`,
        429,
        undefined,
        { 'retry-after': String(secs) },
      );
    }
  }
  /**
   * Counts a failure. The counter row is created if missing (ON CONFLICT DO NOTHING, so two first failures cannot collide) and then LOCKED
   * (FOR UPDATE) for the read-modify-write: parallel guesses are counted one after the other, none is lost.
   */
  async fail(key: string) {
    await this.db.tx(async () => {
      const now = Date.now();
      await this.db.run(
        'INSERT INTO login_attempts (key, failures, window_start, lock_level) VALUES (?,0,?,0) ON CONFLICT (key) DO NOTHING',
        key,
        new Date(now).toISOString(),
      );
      const r = (await this.db.one<{ failures: number; window_start: string; lock_level: number; locked_until: string | null }>(
        'SELECT failures, window_start, lock_level, locked_until FROM login_attempts WHERE key = ? FOR UPDATE',
        key,
      ))!;
      let failures = now - Date.parse(r.window_start) > WINDOW_MS ? 1 : r.failures + 1;
      const windowStart = failures === 1 ? new Date(now).toISOString() : r.window_start;
      // A failure that was already in flight when the lock was set must not lift it: keep the current lock unless this failure sets a new one.
      let level = r.lock_level,
        lockedUntil: string | null = r.locked_until;
      if (failures >= MAX_FAILURES) {
        level++;
        failures = 0;
        lockedUntil = new Date(now + Math.min(BASE_LOCK_MS * 2 ** (level - 1), MAX_LOCK_MS)).toISOString();
      }
      await this.db.run(
        'UPDATE login_attempts SET failures = ?, window_start = ?, lock_level = ?, locked_until = ? WHERE key = ?',
        failures,
        windowStart,
        level,
        lockedUntil,
        key,
      );
    });
  }
  async reset(key: string) {
    await this.db.run('DELETE FROM login_attempts WHERE key = ?', key);
  }

  /** Generic hourly throttle used for "forgot password" emails (silently skips instead of erroring). Same locking as `fail`. */
  async throttle(scope: string, id: string, max: number, windowMs: number): Promise<boolean> {
    const key = sha256(`${scope}:${id.toLowerCase()}`);
    return this.db.tx(async () => {
      const now = Date.now();
      await this.db.run(
        'INSERT INTO login_attempts (key, failures, window_start, lock_level) VALUES (?,0,?,0) ON CONFLICT (key) DO NOTHING',
        key,
        new Date(now).toISOString(),
      );
      const r = (await this.db.one<{ failures: number; window_start: string }>(
        'SELECT failures, window_start FROM login_attempts WHERE key = ? FOR UPDATE',
        key,
      ))!;
      if (now - Date.parse(r.window_start) > windowMs) {
        await this.db.run(
          'UPDATE login_attempts SET failures = 1, window_start = ?, lock_level = 0 WHERE key = ?',
          new Date(now).toISOString(),
          key,
        );
        return true;
      }
      if (r.failures >= max) return false;
      await this.db.run('UPDATE login_attempts SET failures = failures + 1 WHERE key = ?', key);
      return true;
    });
  }
}

type TokenPurpose = 'verify_email' | 'reset_password';
export const TOKEN_TTL: Record<TokenPurpose, number> = { verify_email: 24 * 3_600_000, reset_password: 30 * 60_000 };

export class EmailTokens {
  constructor(private db: Db) {}
  /** Issues a fresh single-use token and invalidates any earlier unused token of the same purpose. */
  async issue(userId: string, purpose: TokenPurpose): Promise<string> {
    const token = randomToken(32);
    const now = new Date();
    await this.db.tx(async () => {
      await this.db.run(
        'UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL',
        now.toISOString(),
        userId,
        purpose,
      );
      await this.db.run(
        'INSERT INTO email_tokens (id, user_id, purpose, expires_at, created_at) VALUES (?,?,?,?,?)',
        sha256(token),
        userId,
        purpose,
        new Date(now.getTime() + TOKEN_TTL[purpose]).toISOString(),
        now.toISOString(),
      );
    });
    return token;
  }
  /** Looks up a valid token without consuming it. */
  async peek(token: string, purpose: TokenPurpose): Promise<{ userId: string } | null> {
    const r = await this.db.one<{ user_id: string; expires_at: string; used_at: string | null }>(
      'SELECT user_id, expires_at, used_at FROM email_tokens WHERE id = ? AND purpose = ?',
      sha256(token),
      purpose,
    );
    if (!r || r.used_at || Date.parse(r.expires_at) <= Date.now()) return null;
    return { userId: r.user_id };
  }
  /** Atomically marks the token as used. Returns false if someone else already consumed it. */
  async consume(token: string, purpose: TokenPurpose): Promise<boolean> {
    return (
      (
        await this.db.run(
          'UPDATE email_tokens SET used_at = ? WHERE id = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?',
          new Date().toISOString(),
          sha256(token),
          purpose,
          new Date().toISOString(),
        )
      ).changes === 1
    );
  }
}
