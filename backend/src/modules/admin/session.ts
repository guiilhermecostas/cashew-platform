import type { FastifyReply } from 'fastify';
import { STAFF_STEP_UP_MINUTES, type StaffRole, type StaffSessionDto } from '@cashew/shared';
import type { Db } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { staffPermissions } from './access.js';

/** The staff realm (ADR-0014): its own cookie, its own session table, shorter lifetimes than the merchants'. */
export const STAFF_IDLE_MS = 15 * 60_000;
export const STAFF_ABSOLUTE_MS = 8 * 3_600_000;
export const STEP_UP_MS = STAFF_STEP_UP_MINUTES * 60_000;

export interface StaffRow {
  id: string;
  email: string;
  name: string;
  role: StaffRole;
  /** JSON array of permission names: the source of truth (see ./access.ts). */
  permissions: string;
  password_hash: string;
  password_changed_at: string;
  must_change_password: number;
  mfa_secret_enc: string;
  mfa_last_step: number | null;
  disabled_at: string | null;
  /** Set while a reset of the member's sign-in is open (ADR-0041): their password and authenticator sign nobody in until it ends. */
  reset_pending_at: string | null;
  last_login_at: string | null;
  created_at: string;
  created_by: string | null;
}

/** Whether a member's own credentials may open a session: not disabled, and no reset of their sign-in in progress. */
export const canSignIn = (s: Pick<StaffRow, 'disabled_at' | 'reset_pending_at'>): boolean => !s.disabled_at && !s.reset_pending_at;
export interface StaffSessionRow {
  id: string;
  staff_id: string;
  csrf_secret: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  step_up_at: string | null;
  ip: string | null;
  user_agent: string | null;
  revoked_at: string | null;
}
export interface StaffAuth {
  staff: StaffRow;
  session: StaffSessionRow;
}

export const staffCookieName = (isProd: boolean) => (isProd ? '__Host-cw_admin' : 'cw_admin');
export function setStaffCookie(reply: FastifyReply, ctx: Ctx, token: string, expiresAt: string) {
  reply.setCookie(staffCookieName(ctx.env.isProd), token, {
    httpOnly: true,
    secure: ctx.env.cookieSecure,
    sameSite: 'strict',
    path: '/',
    expires: new Date(expiresAt),
  });
}
export const clearStaffCookie = (reply: FastifyReply, ctx: Ctx) =>
  reply.clearCookie(staffCookieName(ctx.env.isProd), { httpOnly: true, secure: ctx.env.cookieSecure, sameSite: 'strict', path: '/' });

/** The end of the step-up window of a session (an authenticator code entered within the last STAFF_STEP_UP_MINUTES), or null. */
export function stepUpUntil(s: StaffSessionRow, now = Date.now()): string | null {
  if (!s.step_up_at) return null;
  const until = Date.parse(s.step_up_at) + STEP_UP_MS;
  return until > now ? new Date(until).toISOString() : null;
}

export const toStaffSessionDto = (a: StaffAuth): StaffSessionDto => ({
  staff: { id: a.staff.id, email: a.staff.email, name: a.staff.name, role: a.staff.role },
  permissions: staffPermissions(a.staff),
  mustChangePassword: a.staff.must_change_password === 1,
  stepUpUntil: stepUpUntil(a.session),
  csrfToken: a.session.csrf_secret,
  expiresAt: a.session.expires_at,
});

export class StaffSessionService {
  constructor(private db: Db) {}

  /** Always a brand-new random token (never reuses an incoming one: no session fixation). A session starts with a fresh step-up (a code was just entered). */
  async create(staffId: string, ip: string | null, userAgent: string | null): Promise<{ token: string; expiresAt: string }> {
    const token = randomToken(32);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + STAFF_ABSOLUTE_MS).toISOString();
    await this.db.run(
      'INSERT INTO staff_sessions (id, staff_id, csrf_secret, created_at, last_seen_at, expires_at, step_up_at, ip, user_agent) VALUES (?,?,?,?,?,?,?,?,?)',
      sha256(token),
      staffId,
      randomToken(32),
      now.toISOString(),
      now.toISOString(),
      expiresAt,
      now.toISOString(),
      ip,
      userAgent?.slice(0, 300) ?? null,
    );
    return { token, expiresAt };
  }

  /** The live session behind a cookie value, or null (unknown, revoked, idle, expired, or the staff member was disabled). */
  async resolve(token: string): Promise<StaffAuth | null> {
    const s = await this.db.one<StaffSessionRow>('SELECT * FROM staff_sessions WHERE id = ?', sha256(token));
    if (!s || s.revoked_at) return null;
    const now = Date.now();
    // Fail closed: an expiry or a last-seen instant that cannot be read counts as expired.
    if (!(Date.parse(s.expires_at) > now) || !(now - Date.parse(s.last_seen_at) <= STAFF_IDLE_MS)) {
      await this.revoke(s.id);
      return null;
    }
    const staff = await this.db.one<StaffRow>('SELECT * FROM staff_users WHERE id = ?', s.staff_id);
    if (!staff || !canSignIn(staff)) {
      await this.revoke(s.id);
      return null;
    }
    if (now - Date.parse(s.last_seen_at) > 30_000) {
      s.last_seen_at = new Date(now).toISOString(); // throttle writes
      await this.db.run('UPDATE staff_sessions SET last_seen_at = ? WHERE id = ?', s.last_seen_at, s.id);
    }
    return { staff, session: s };
  }

  /**
   * Whether a session is still valid, WITHOUT counting as activity (`resolve` does): the meetings use it to take somebody out of a call whose session ended,
   * was revoked, went idle, or whose member was disabled, while an open stream alone never keeps a session alive.
   */
  async isLive(id: string): Promise<boolean> {
    const s = await this.db.one<StaffSessionRow>('SELECT * FROM staff_sessions WHERE id = ?', id);
    if (!s || s.revoked_at) return false;
    const now = Date.now();
    if (!(Date.parse(s.expires_at) > now) || !(now - Date.parse(s.last_seen_at) <= STAFF_IDLE_MS)) return false;
    const staff = await this.db.one<Pick<StaffRow, 'disabled_at' | 'reset_pending_at'>>(
      'SELECT disabled_at, reset_pending_at FROM staff_users WHERE id = ?',
      s.staff_id,
    );
    return !!staff && canSignIn(staff);
  }

  async revoke(id: string) {
    await this.db.run('UPDATE staff_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', new Date().toISOString(), id);
  }
  async revokeAllForStaff(staffId: string, exceptId?: string) {
    await this.db.run(
      'UPDATE staff_sessions SET revoked_at = ? WHERE staff_id = ? AND revoked_at IS NULL AND id != ?',
      new Date().toISOString(),
      staffId,
      exceptId ?? '',
    );
  }
  async markStepUp(id: string): Promise<string> {
    const at = new Date().toISOString();
    await this.db.run('UPDATE staff_sessions SET step_up_at = ? WHERE id = ?', at, id);
    return at;
  }
  async purgeExpired() {
    const cutoff = new Date(Date.now() - 7 * 86_400_000).toISOString();
    await this.db.run('DELETE FROM staff_sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)', cutoff, cutoff);
    await this.db.run('DELETE FROM staff_login_challenges WHERE expires_at < ?', new Date().toISOString());
    // Invitations that ended (accepted, revoked or expired) more than 90 days ago; so do the resets that were completed or cancelled (one that is still open
    // is never deleted: its member is locked until it ends).
    const old = new Date(Date.now() - 90 * 86_400_000).toISOString();
    await this.db.run('DELETE FROM staff_resets WHERE COALESCE(completed_at, revoked_at) < ?', old);
    await this.db.run(
      'DELETE FROM staff_invites WHERE COALESCE(accepted_at, revoked_at, expires_at) < ? AND (accepted_at IS NOT NULL OR revoked_at IS NOT NULL OR expires_at < ?)',
      old,
      old,
    );
  }
}
