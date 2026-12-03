import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  StaffLoginRequestSchema,
  StaffMfaRequestSchema,
  StaffPasswordChangeSchema,
  StaffReauthRequestSchema,
  type StaffLoginResponse,
  type StaffSessionDto,
} from '@cashew/shared';
import { AppError, parse } from '../../../lib/errors.js';
import { randomToken, sha256 } from '../../../lib/crypto.js';
import { dummyVerify, hashPassword, passwordProblem, rehashIfStale, verifyPassword } from '../../../lib/password.js';
import { LoginGuard } from '../../auth/service.js';
import { SHARED_CEILING, isKnownNetwork, staffBucketKey, staffChangeKey, staffPasswordSubject, staffSharedKey } from './lockout.js';
import { requireStaff, staffActor, staffId } from '../guards.js';
import { staffKey, verifyStaffCode } from '../second-factor.js';
import { canSignIn, clearStaffCookie, setStaffCookie, toStaffSessionDto, type StaffRow, type StaffSessionService } from '../session.js';

const ORIGIN_ONLY = { csrf: 'origin-only' as const };
const CHALLENGE_MS = 5 * 60_000;
const MAX_CODE_ATTEMPTS = 5;

/**
 * Staff sign-in: password, THEN an authenticator code, always (there is no staff account without one). A correct password only yields a short
 * challenge; the session exists only after the code is accepted. Every failure answers the same way whether or not the account exists.
 */
export async function staffAuthRoutes(app: FastifyInstance, opts: { sessions: StaffSessionService }) {
  const { ctx } = app;
  const { sessions } = opts;
  const { db, env, audit } = ctx;
  const guard = new LoginGuard(db);
  // Tests exercise lockout directly; per-route IP limits are relaxed there.
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  /** A valid authenticator code that was not used before. The time step is claimed atomically: of two parallel requests with one code, one wins. */
  const verifyCode = (staff: StaffRow, code: string): Promise<boolean> => verifyStaffCode(ctx, staff, code);

  /** Opens the session for a member whose password AND authenticator code were just proven. */
  async function startSession(req: FastifyRequest, reply: FastifyReply, staff: StaffRow): Promise<StaffSessionDto> {
    if (req.staff) await sessions.revoke(req.staff.session.id);
    const s = await sessions.create(staff.id, req.ip, (req.headers['user-agent'] as string | undefined) ?? null);
    await db.run('UPDATE staff_users SET last_login_at = ? WHERE id = ?', new Date().toISOString(), staff.id);
    setStaffCookie(reply, ctx, s.token, s.expiresAt);
    return toStaffSessionDto((await sessions.resolve(s.token))!);
  }

  app.post('/login', { config: { ...ORIGIN_ONLY, ...lim(5, '1 minute') } }, async (req) => {
    const { email, password } = parse(StaffLoginRequestSchema, req.body);
    const key = staffKey(email);
    await guard.assertNotLocked(key); // the authenticator-code lock of this address (only someone who knew the password can have caused it)

    const staff = await db.one<StaffRow>('SELECT * FROM staff_users WHERE lower(email) = lower(?)', email);
    const usable = staff && canSignIn(staff) ? staff : null;
    // Password guesses are reserved BEFORE the comparison, per client network, with a shared ceiling that never locks out the member's known
    // networks (see ./lockout.ts). A stranger can lock his own network, not the member.
    const subject = staffPasswordSubject(email);
    const bucket = await guard.claim(staffBucketKey(email, req.ip), { subject });
    let shared: Awaited<ReturnType<LoginGuard['claim']>>;
    try {
      shared = await guard.claim(staffSharedKey(email), {
        subject,
        maxFailures: SHARED_CEILING,
        exempt: usable ? await isKnownNetwork(db, usable.id, req.ip) : false,
      });
    } catch (e) {
      await guard.release(bucket);
      throw e;
    }
    let ok = false;
    try {
      if (usable) ok = await verifyPassword(env.peppers, usable.password_hash, password);
      else await dummyVerify(env.peppers, password); // same work for an unknown address, a disabled member and one whose sign-in is being reset
    } catch (e) {
      await guard.release(bucket); // "service busy": never evaluated, so it does not count
      await guard.release(shared);
      throw e;
    }
    if (!usable || !ok) {
      // a wrong password is already counted by the two claims
      await audit.record('admin.login.failed', staffActor(req), { emailHash: key.slice(0, 12), ...(staff ? { staffId: staff.id } : {}) });
      throw new AppError('invalid_credentials', 'Incorrect email or password.', 401);
    }
    await rehashIfStale(db, 'staff_users', usable.id, env.peppers, usable.password_hash, password);
    // A correct password is not a failure: the reservations are handed back. The authenticator-code lock (`staffKey`) is NOT cleared here: only a
    // full sign-in (password + code) clears it, so a stolen password cannot be used to reset the budget of code guesses.
    await guard.release(bucket);
    await guard.release(shared);
    const challenge = randomToken(32);
    const expiresAt = new Date(Date.now() + CHALLENGE_MS).toISOString();
    await db.run(
      'INSERT INTO staff_login_challenges (id, staff_id, expires_at, ip, created_at) VALUES (?,?,?,?,?)',
      sha256(challenge),
      usable.id,
      expiresAt,
      req.ip,
      new Date().toISOString(),
    );
    await audit.record('admin.login.challenge', staffActor(req), { staffId: usable.id });
    return { status: 'mfa_required', challengeId: challenge, expiresAt } satisfies StaffLoginResponse;
  });

  app.post('/mfa', { config: { ...ORIGIN_ONLY, ...lim(10, '1 minute') } }, async (req, reply) => {
    const { challengeId, code } = parse(StaffMfaRequestSchema, req.body);
    const ch = await db.one<{ staff_id: string; expires_at: string }>(
      'SELECT staff_id, expires_at FROM staff_login_challenges WHERE id = ?',
      sha256(challengeId),
    );
    const expired = () => new AppError('token_invalid', 'This sign-in attempt expired. Please start again.', 401);
    if (!ch || Date.parse(ch.expires_at) <= Date.now()) throw expired();
    const staff = await db.one<StaffRow>('SELECT * FROM staff_users WHERE id = ?', ch.staff_id);
    if (!staff || !canSignIn(staff)) throw expired();
    const key = staffKey(staff.email);
    await guard.assertNotLocked(key);

    const fail = async (attemptsUsed: number): Promise<never> => {
      await guard.fail(key);
      if (attemptsUsed >= MAX_CODE_ATTEMPTS) await db.run('DELETE FROM staff_login_challenges WHERE id = ?', sha256(challengeId));
      await audit.record('admin.mfa.failed', staffActor(req), { staffId: staff.id });
      throw new AppError('mfa_invalid', 'That code is not valid. Try again.', 401);
    };
    // One attempt is claimed atomically BEFORE the code is looked at: any number of parallel guesses together never exceed the five allowed.
    const claimed = await db.one<{ attempts: number }>(
      'UPDATE staff_login_challenges SET attempts = attempts + 1 WHERE id = ? AND attempts < ? RETURNING attempts',
      sha256(challengeId),
      MAX_CODE_ATTEMPTS,
    );
    if (!claimed) return fail(MAX_CODE_ATTEMPTS);
    if (!(await verifyCode(staff, code))) return fail(claimed.attempts);

    await db.run('DELETE FROM staff_login_challenges WHERE id = ?', sha256(challengeId));
    await guard.reset(key);
    await guard.reset(staffBucketKey(staff.email, req.ip)); // a full sign-in clears the password counter of THIS network (never anybody else's)
    const dto = await startSession(req, reply, staff);
    await audit.record('admin.login.success', staffActor(req), { staffId: staff.id });
    return dto;
  });

  app.get('/session', { preHandler: requireStaff, config: { mustChangeOk: true } }, async (req) => toStaffSessionDto(req.staff!));

  app.post('/logout', { config: ORIGIN_ONLY }, async (req, reply) => {
    if (req.staff) {
      await sessions.revoke(req.staff.session.id);
      await audit.record('admin.logout', staffActor(req), { staffId: staffId(req) });
    }
    clearStaffCookie(reply, ctx);
    return { ok: true };
  });

  // Step-up: a fresh authenticator code unlocks decisions for a few minutes.
  app.post('/reauth', { preHandler: requireStaff, config: lim(10, '1 minute') }, async (req) => {
    const { code } = parse(StaffReauthRequestSchema, req.body);
    const a = req.staff!;
    const key = staffKey(a.staff.email);
    await guard.assertNotLocked(key);
    if (!(await verifyCode(a.staff, code))) {
      await guard.fail(key);
      await audit.record('admin.step_up.failed', staffActor(req), { staffId: a.staff.id });
      throw new AppError('mfa_invalid', 'That code is not valid. Try again.', 401);
    }
    await guard.reset(key);
    a.session.step_up_at = await sessions.markStepUp(a.session.id);
    await audit.record('admin.step_up', staffActor(req), { staffId: a.staff.id });
    return toStaffSessionDto(a);
  });

  // Replaces the password (the only thing a temporary password allows besides signing out). Needs the current password AND a fresh code.
  app.post('/password', { preHandler: requireStaff, config: { mustChangeOk: true, ...lim(5, '1 minute') } }, async (req) => {
    const { currentPassword, newPassword, code } = parse(StaffPasswordChangeSchema, req.body);
    const a = req.staff!;
    const key = staffKey(a.staff.email);
    await guard.assertNotLocked(key); // the authenticator-code lock
    // The current password is guessed at most 5 times per member (reserved before the comparison, AUDIT-HTTP-08); a correct one clears it below.
    const changeKey = staffChangeKey(a.staff.id);
    const claim = await guard.claim(changeKey, { subject: staffPasswordSubject(a.staff.email) });
    let right: boolean;
    try {
      right = await verifyPassword(env.peppers, a.staff.password_hash, currentPassword);
    } catch (e) {
      await guard.release(claim);
      throw e;
    }
    if (!right) {
      await audit.record('admin.password.failed', staffActor(req), { staffId: a.staff.id });
      throw new AppError('invalid_credentials', 'Incorrect current password.', 401);
    }
    await guard.reset(changeKey);
    const problem = passwordProblem(newPassword, { email: a.staff.email, firstName: a.staff.name.split(' ')[0] ?? '', lastName: '' });
    if (problem) throw new AppError('weak_password', problem, 400, { newPassword: problem });
    if (!(await verifyCode(a.staff, code))) {
      await guard.fail(key);
      await audit.record('admin.password.failed', staffActor(req), { staffId: a.staff.id });
      throw new AppError('mfa_invalid', 'That code is not valid. Try again.', 401);
    }
    await guard.reset(key);
    const hash = await hashPassword(env.peppers, newPassword);
    const now = new Date().toISOString();
    await db.tx(async () => {
      await db.run(
        'UPDATE staff_users SET password_hash = ?, password_changed_at = ?, must_change_password = 0 WHERE id = ?',
        hash,
        now,
        a.staff.id,
      );
      await sessions.revokeAllForStaff(a.staff.id, a.session.id); // every other device is signed out
      await audit.record('admin.password.changed', staffActor(req), { staffId: a.staff.id });
    });
    const fresh = (await db.one<StaffRow>('SELECT * FROM staff_users WHERE id = ?', a.staff.id))!;
    a.session.step_up_at = await sessions.markStepUp(a.session.id); // the code just entered counts as the step-up
    return toStaffSessionDto({ staff: fresh, session: a.session });
  });
}
