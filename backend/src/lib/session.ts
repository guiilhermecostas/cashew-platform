import {
  teamLabelFor,
  teamPermissionsFor,
  type AccessDto,
  type AccountDto,
  type SessionDto,
  type TeamPermission,
  type TeamRole,
  type UserDto,
} from '@cashew/shared';
import type { Db } from '../db/client.js';
import { randomToken, sha256 } from './crypto.js';

export const IDLE_MS = 30 * 60_000; // sign out after 30 minutes of inactivity
export const ABSOLUTE_MS = 12 * 3_600_000; // and never keep a session longer than 12 hours
export const REAUTH_WINDOW_MS = 10 * 60_000; // "recent password confirmation" window for sensitive actions

export interface UserRow {
  id: string;
  account_id: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string;
  password_hash: string;
  password_changed_at: string;
  email_verified_at: string | null;
  mfa_secret_enc: string | null;
  mfa_pending_enc: string | null;
  mfa_enabled_at: string | null;
  mfa_last_step: number | null;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
  /** The person's place on the account (ADR-0026): `owner`, `admin` (everything) or `member` (exactly `team_permissions`, a JSON array). */
  team_role: TeamRole;
  team_permissions: string;
  /** Set when the person was removed from the team: they cannot sign in and every session of theirs is refused. */
  disabled_at: string | null;
  invited_by: string | null;
}
export interface AccountRow {
  id: string;
  kyc_status: 'not_started' | 'in_progress' | 'pending_review' | 'approved' | 'rejected';
  kyc_business_type: string | null;
  kyc_country: string | null;
  kyc_submitted_at: string | null;
  kyc_reviewed_at: string | null;
  kyc_rejection_reason: string | null;
  /** Set while staff have blocked the account (ADR-0016). The reason (`block_reason`) is internal and stays out of every merchant-facing DTO. */
  blocked_at: string | null;
  blocked_by: string | null;
  /** Set while staff wait for a new face verification of this approved account (ADR-0036): money cannot leave. */
  face_hold_at: string | null;
  face_hold_by: string | null;
  created_at: string;
}
export interface SessionRow {
  id: string;
  user_id: string;
  csrf_secret: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  reauth_at: string | null;
  ip: string | null;
  user_agent: string | null;
  revoked_at: string | null;
}
export interface AuthContext {
  user: UserRow;
  account: AccountRow;
  session: SessionRow;
  /** What this person may do, read from the database on THIS request (a change of access, or a removal, applies at once). */
  permissions: TeamPermission[];
}

/** The permissions of a user row: everything for an owner and an admin, exactly the stored list for a member (an unreadable list grants nothing). */
export function permissionsOfUser(u: Pick<UserRow, 'team_role' | 'team_permissions'>): TeamPermission[] {
  let stored: unknown = [];
  try {
    stored = JSON.parse(u.team_permissions);
  } catch {
    stored = [];
  }
  return teamPermissionsFor(u.team_role, Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : []);
}
export const accessOf = (u: Pick<UserRow, 'team_role' | 'team_permissions'>): AccessDto => {
  const permissions = permissionsOfUser(u);
  return { role: u.team_role, label: teamLabelFor(u.team_role, permissions), permissions };
};

export const toUserDto = (u: UserRow): UserDto => ({
  id: u.id,
  email: u.email,
  firstName: u.first_name,
  lastName: u.last_name,
  phone: u.phone,
  emailVerified: !!u.email_verified_at,
  mfaEnabled: !!u.mfa_enabled_at,
  createdAt: u.created_at,
});
export const toAccountDto = (a: AccountRow): AccountDto => ({
  id: a.id,
  kycStatus: a.kyc_status,
  liveEnabled: a.kyc_status === 'approved',
  blocked: !!a.blocked_at,
  faceCheckPending: !!a.face_hold_at,
});
export const toSessionDto = (c: AuthContext): SessionDto => ({
  user: toUserDto(c.user),
  account: toAccountDto(c.account),
  access: accessOf(c.user),
  csrfToken: c.session.csrf_secret,
  expiresAt: c.session.expires_at,
});

export class SessionService {
  constructor(private db: Db) {}

  /** Always issues a brand-new random token (never reuses an incoming one → no session fixation). */
  async create(userId: string, ip: string | null, userAgent: string | null, opts: { reauthed?: boolean } = {}) {
    const token = randomToken(32);
    const now = new Date();
    const expires = new Date(now.getTime() + ABSOLUTE_MS).toISOString();
    await this.db.run(
      'INSERT INTO sessions (id, user_id, csrf_secret, created_at, last_seen_at, expires_at, reauth_at, ip, user_agent) VALUES (?,?,?,?,?,?,?,?,?)',
      sha256(token),
      userId,
      randomToken(32),
      now.toISOString(),
      now.toISOString(),
      expires,
      opts.reauthed ? now.toISOString() : null,
      ip,
      userAgent?.slice(0, 300) ?? null,
    );
    return { token, expiresAt: expires };
  }

  async resolve(token: string): Promise<AuthContext | null> {
    const s = await this.db.one<SessionRow>('SELECT * FROM sessions WHERE id = ?', sha256(token));
    if (!s || s.revoked_at) return null;
    const now = Date.now();
    // Fail closed: an expiry or a last-seen instant that cannot be read counts as expired (a malformed value must never make a session immortal).
    if (!(Date.parse(s.expires_at) > now) || !(now - Date.parse(s.last_seen_at) <= IDLE_MS)) {
      await this.revoke(s.id);
      return null;
    }
    const user = await this.db.one<UserRow>('SELECT * FROM users WHERE id = ?', s.user_id);
    if (!user) return null;
    if (user.disabled_at) {
      // Removed from the team: the session ends here, whatever its age.
      await this.revoke(s.id);
      return null;
    }
    const account = await this.db.one<AccountRow>('SELECT * FROM accounts WHERE id = ?', user.account_id);
    if (!account) return null;
    if (now - Date.parse(s.last_seen_at) > 60_000) {
      // throttle writes
      s.last_seen_at = new Date(now).toISOString();
      await this.db.run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', s.last_seen_at, s.id);
    }
    return { user, account, session: s, permissions: permissionsOfUser(user) };
  }

  /**
   * Whether a session is still valid, WITHOUT counting as activity (`resolve` does): a call (Meet) uses it to take somebody out of a meeting whose session
   * ended, was revoked, went idle, or whose user was removed, while an open stream alone never keeps a session alive.
   */
  async isLive(id: string): Promise<boolean> {
    const s = await this.db.one<SessionRow>('SELECT * FROM sessions WHERE id = ?', id);
    if (!s || s.revoked_at) return false;
    const now = Date.now();
    if (!(Date.parse(s.expires_at) > now) || !(now - Date.parse(s.last_seen_at) <= IDLE_MS)) return false;
    const user = await this.db.one<{ disabled_at: string | null }>('SELECT disabled_at FROM users WHERE id = ?', s.user_id);
    return !!user && !user.disabled_at;
  }

  async revoke(id: string) {
    await this.db.run('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', new Date().toISOString(), id);
  }
  async revokeAllForUser(userId: string, exceptId?: string) {
    await this.db.run(
      'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id != ?',
      new Date().toISOString(),
      userId,
      exceptId ?? '',
    );
  }
  async markReauth(id: string) {
    await this.db.run('UPDATE sessions SET reauth_at = ? WHERE id = ?', new Date().toISOString(), id);
  }
  listForUser(userId: string) {
    return this.db.all<SessionRow>(
      'SELECT * FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC',
      userId,
      new Date().toISOString(),
    );
  }
  async purgeExpired() {
    const cutoff = new Date(Date.now() - 7 * 86_400_000).toISOString();
    await this.db.run('DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)', cutoff, cutoff);
    await this.db.run('DELETE FROM login_challenges WHERE expires_at < ?', new Date().toISOString());
    await this.db.run('DELETE FROM email_tokens WHERE expires_at < ?', cutoff);
    // Team invitations that ended (accepted, revoked or expired) more than 90 days ago (ADR-0026): the audit trail keeps the story.
    const old = new Date(Date.now() - 90 * 86_400_000).toISOString();
    await this.db.run(
      'DELETE FROM team_invites WHERE COALESCE(accepted_at, revoked_at, expires_at) < ? AND (accepted_at IS NOT NULL OR revoked_at IS NOT NULL OR expires_at < ?)',
      old,
      old,
    );
  }
}
