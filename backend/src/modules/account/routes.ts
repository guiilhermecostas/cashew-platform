import type { FastifyInstance } from 'fastify';
import {
  ChangePasswordRequestSchema,
  MfaDisableRequestSchema,
  MfaEnableRequestSchema,
  UpdateProfileRequestSchema,
  type AuditEventDto,
  type SessionInfoDto,
} from '@cashew/shared';
import { AppError, Errors, parse } from '../../lib/errors.js';
import { decryptField, encryptField, recoveryCodeMatches, recoveryCodeStored } from '../../lib/crypto.js';
import { hashPassword, passwordProblem, verifyPassword } from '../../lib/password.js';
import { checkTotp, generateBackupCodes, generateTotpSecret, totpQr, totpUri } from '../../lib/totp.js';
import { securityNoticeMail } from '../../lib/mail-templates.js';
import { toSessionDto, toUserDto, type UserRow } from '../../lib/session.js';
import { actorOf, requireAuth, requireRecentAuth, setSessionCookie } from '../../plugins/guards.js';
import { LoginGuard } from '../auth/service.js';
import { merchantPricing } from '../fees/rules.js';

/** Profile, password, two-factor authentication, sessions and security activity of the signed-in user. */
export async function accountRoutes(app: FastifyInstance) {
  const { ctx, sessions } = app;
  const { db, env, audit, mailer } = ctx;
  const guard = new LoginGuard(db);
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  const notify = (u: UserRow, what: string) => void mailer.send(securityNoticeMail(u.email, u.first_name, what)).catch(() => undefined);
  const aad = (u: UserRow) => `user:${u.id}:mfa`;

  app.addHook('preHandler', requireAuth);

  /** The rates this account is charged (read-only): never anyone else's, never rule ids. Staff change them in the staff console (ADR-0015). */
  app.get('/pricing', async (req) => merchantPricing(ctx, req.auth!.account.id));

  app.patch('/profile', async (req) => {
    const b = parse(UpdateProfileRequestSchema, req.body);
    const a = req.auth!;
    await db.run(
      'UPDATE users SET first_name = ?, last_name = ?, phone = ?, updated_at = ? WHERE id = ?',
      b.firstName,
      b.lastName,
      b.phone,
      new Date().toISOString(),
      a.user.id,
    );
    await audit.record('profile.updated', actorOf(req));
    return { user: toUserDto((await db.one<UserRow>('SELECT * FROM users WHERE id = ?', a.user.id))!) };
  });

  /** Changes the password, then rotates the session and signs out every other device. */
  app.post('/password', { config: lim(5, '15 minutes') }, async (req, reply) => {
    const { currentPassword, newPassword } = parse(ChangePasswordRequestSchema, req.body);
    const a = req.auth!;
    const key = LoginGuard.key(a.user.email);
    const claim = await guard.claim(key); // reserved before the comparison (AUDIT-HTTP-08)
    let right: boolean;
    try {
      right = await verifyPassword(env.peppers, a.user.password_hash, currentPassword);
    } catch (e) {
      await guard.release(claim);
      throw e;
    }
    if (!right)
      throw new AppError('invalid_credentials', 'Your current password is incorrect.', 401, { currentPassword: 'Incorrect password' });
    await guard.reset(key);
    const problem = passwordProblem(newPassword, { email: a.user.email, firstName: a.user.first_name, lastName: a.user.last_name });
    if (problem) throw new AppError('weak_password', problem, 400, { newPassword: problem });
    if (currentPassword === newPassword)
      throw new AppError('weak_password', 'Choose a password you have not used before.', 400, { newPassword: 'Must be different' });
    const hash = await hashPassword(env.peppers, newPassword);
    const now = new Date().toISOString();
    await db.run('UPDATE users SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?', hash, now, now, a.user.id);
    await sessions.revokeAllForUser(a.user.id);
    const s = await sessions.create(a.user.id, req.ip, (req.headers['user-agent'] as string | undefined) ?? null, { reauthed: true });
    setSessionCookie(reply, ctx, s.token, s.expiresAt);
    await audit.record('password.changed', actorOf(req));
    notify(a.user, 'your password was changed');
    return toSessionDto((await sessions.resolve(s.token))!);
  });

  // ── two-factor authentication (TOTP) ────────────────────────────────────
  app.post('/mfa/setup', { preHandler: requireRecentAuth, config: lim(10, '1 hour') }, async (req) => {
    const u = req.auth!.user;
    if (u.mfa_enabled_at) throw Errors.conflict('Two-factor authentication is already enabled.');
    const secret = generateTotpSecret();
    await db.run('UPDATE users SET mfa_pending_enc = ? WHERE id = ?', encryptField(env.encryptionKey, secret, aad(u)), u.id);
    const otpauthUrl = totpUri(u.email, secret);
    return { secret, otpauthUrl, qrDataUrl: await totpQr(otpauthUrl) };
  });

  app.post('/mfa/enable', { preHandler: requireRecentAuth, config: lim(10, '15 minutes') }, async (req, reply) => {
    const { code } = parse(MfaEnableRequestSchema, req.body);
    const u = req.auth!.user;
    if (u.mfa_enabled_at) throw Errors.conflict('Two-factor authentication is already enabled.');
    if (!u.mfa_pending_enc) throw new AppError('mfa_invalid', 'Start the setup again to get a new QR code.', 400);
    const secret = decryptField(env.encryptionKey, u.mfa_pending_enc, aad(u));
    const step = checkTotp(secret, code, null);
    if (step === null)
      throw new AppError('mfa_invalid', 'That code is not valid. Check your authenticator app and try again.', 400, {
        code: 'Invalid code',
      });
    const backupCodes = generateBackupCodes();
    await db.tx(async () => {
      await db.run(
        'UPDATE users SET mfa_secret_enc = ?, mfa_pending_enc = NULL, mfa_enabled_at = ?, mfa_last_step = ?, updated_at = ? WHERE id = ?',
        u.mfa_pending_enc,
        new Date().toISOString(),
        step,
        new Date().toISOString(),
        u.id,
      );
      await db.run('DELETE FROM mfa_backup_codes WHERE user_id = ?', u.id);
      for (const c of backupCodes)
        await db.run(
          'INSERT INTO mfa_backup_codes (user_id, code_hash) VALUES (?,?)',
          u.id,
          recoveryCodeStored(env.encryptionKey, u.id, c),
        );
      await sessions.revokeAllForUser(u.id);
    });
    const s = await sessions.create(u.id, req.ip, (req.headers['user-agent'] as string | undefined) ?? null, { reauthed: true });
    setSessionCookie(reply, ctx, s.token, s.expiresAt);
    await audit.record('mfa.enabled', actorOf(req));
    notify(u, 'two-factor authentication was turned on');
    return { backupCodes, session: toSessionDto((await sessions.resolve(s.token))!) };
  });

  /**
   * The second factor of a security setting (turn two-factor off, new recovery codes): a one-time code or a recovery code. Wrong answers are counted
   * (sign-in lockout + the second-factor budget that a password cannot renew) and a locked user is refused before the code is even looked at, so the
   * six digits cannot be guessed here either, from however many addresses.
   */
  async function assertSecondFactor(u: UserRow, code: string) {
    if (!u.mfa_enabled_at || !u.mfa_secret_enc) throw Errors.conflict('Two-factor authentication is not enabled.');
    const key = LoginGuard.key(u.email);
    const codeKey = LoginGuard.secondFactorKey(u.id);
    await guard.assertNotLocked(key);
    await guard.assertNotLocked(codeKey);
    const invalid = async (): Promise<never> => {
      await guard.fail(key);
      await guard.fail(codeKey);
      throw new AppError('mfa_invalid', 'That code is not valid.', 400, { code: 'Invalid code' });
    };
    if (/^\d{6}$/.test(code)) {
      const step = checkTotp(decryptField(env.encryptionKey, u.mfa_secret_enc, aad(u)), code, u.mfa_last_step);
      if (step === null) return invalid();
      // Claim the time step atomically: of two parallel requests with the same code only one changes the row; the other is a replay.
      const claim = await db.run(
        'UPDATE users SET mfa_last_step = ? WHERE id = ? AND (mfa_last_step IS NULL OR mfa_last_step < ?)',
        step,
        u.id,
        step,
      );
      if (claim.changes !== 1) return invalid();
      await guard.reset(codeKey);
      return;
    }
    const hit = (
      await db.all<{ id: number; code_hash: string }>(
        'SELECT id, code_hash FROM mfa_backup_codes WHERE user_id = ? AND used_at IS NULL',
        u.id,
      )
    ).find((r) => recoveryCodeMatches(env.encryptionKey, u.id, code, r.code_hash));
    if (!hit) return invalid();
    const used = await db.run('UPDATE mfa_backup_codes SET used_at = ? WHERE id = ? AND used_at IS NULL', new Date().toISOString(), hit.id);
    if (used.changes !== 1) return invalid();
    await guard.reset(codeKey);
  }

  app.post('/mfa/disable', { preHandler: requireRecentAuth, config: lim(10, '15 minutes') }, async (req) => {
    const { code } = parse(MfaDisableRequestSchema, req.body);
    const u = req.auth!.user;
    await assertSecondFactor(u, code);
    await db.tx(async () => {
      await db.run(
        'UPDATE users SET mfa_secret_enc = NULL, mfa_pending_enc = NULL, mfa_enabled_at = NULL, mfa_last_step = NULL, updated_at = ? WHERE id = ?',
        new Date().toISOString(),
        u.id,
      );
      await db.run('DELETE FROM mfa_backup_codes WHERE user_id = ?', u.id);
      // Turning the second factor OFF is the moment a stolen session is most dangerous: every other device is signed out (AUDIT-HTTP-07).
      await sessions.revokeAllForUser(u.id, req.auth!.session.id);
    });
    await audit.record('mfa.disabled', actorOf(req));
    notify(u, 'two-factor authentication was turned off');
    return { ok: true };
  });

  app.post('/mfa/backup-codes', { preHandler: requireRecentAuth, config: lim(5, '1 hour') }, async (req) => {
    const { code } = parse(MfaDisableRequestSchema, req.body);
    const u = req.auth!.user;
    await assertSecondFactor(u, code);
    const backupCodes = generateBackupCodes();
    await db.tx(async () => {
      await db.run('DELETE FROM mfa_backup_codes WHERE user_id = ?', u.id);
      for (const c of backupCodes)
        await db.run(
          'INSERT INTO mfa_backup_codes (user_id, code_hash) VALUES (?,?)',
          u.id,
          recoveryCodeStored(env.encryptionKey, u.id, c),
        );
      await sessions.revokeAllForUser(u.id, req.auth!.session.id); // new recovery codes: other devices must prove themselves again (AUDIT-HTTP-07)
    });
    await audit.record('mfa.backup_codes_regenerated', actorOf(req));
    return { backupCodes };
  });

  app.get('/mfa/status', async (req) => {
    const u = req.auth!.user;
    const remaining = u.mfa_enabled_at
      ? (await db.one<{ n: number }>('SELECT COUNT(*) AS n FROM mfa_backup_codes WHERE user_id = ? AND used_at IS NULL', u.id))!.n
      : 0;
    return { enabled: !!u.mfa_enabled_at, backupCodesRemaining: Number(remaining) };
  });

  // ── devices & activity ──────────────────────────────────────────────────
  app.get('/sessions', async (req) => {
    const a = req.auth!;
    const data: SessionInfoDto[] = (await sessions.listForUser(a.user.id)).map((s) => ({
      id: s.id,
      current: s.id === a.session.id,
      createdAt: s.created_at,
      lastSeenAt: s.last_seen_at,
      ip: s.ip,
      userAgent: s.user_agent,
    }));
    return { data };
  });
  app.delete('/sessions/:id', async (req) => {
    const { id } = req.params as { id: string };
    // Session ids are SHA-256 hex digests: anything else (a NUL byte, a long string) is "not found" and never reaches the database (AUDIT-HTTP-03).
    if (!/^[0-9a-f]{64}$/.test(id)) throw Errors.notFound('Session not found.');
    const row = await db.one<{ id: string }>('SELECT id FROM sessions WHERE id = ? AND user_id = ?', id, req.auth!.user.id); // ownership check → no IDOR
    if (!row) throw Errors.notFound('Session not found.');
    await sessions.revoke(row.id);
    await audit.record('session.revoked', actorOf(req));
    return { ok: true };
  });
  app.post('/sessions/revoke-others', async (req) => {
    await sessions.revokeAllForUser(req.auth!.user.id, req.auth!.session.id);
    await audit.record('session.revoked_others', actorOf(req));
    return { ok: true };
  });
  app.get('/activity', async (req) => {
    const data: AuditEventDto[] = (await audit.recentForUser(req.auth!.user.id, 30)).map((r) => ({
      id: String(r.id),
      type: r.type,
      createdAt: r.ts,
      ip: r.ip,
      userAgent: r.user_agent,
    }));
    return { data };
  });
}
