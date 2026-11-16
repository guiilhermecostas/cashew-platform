import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ForgotPasswordRequestSchema,
  LoginRequestSchema,
  MfaLoginRequestSchema,
  ReauthRequestSchema,
  ResetPasswordRequestSchema,
  SignupRequestSchema,
  SignupResendRequestSchema,
  SignupVerifyRequestSchema,
  VerifyEmailRequestSchema,
  type LoginResponse,
} from '@cashew/shared';
import { AppError, parse } from '../../lib/errors.js';
import { randomToken, recoveryCodeMatches, sha256, decryptField } from '../../lib/crypto.js';
import { dummyVerify, hashPassword, passwordProblem, rehashIfStale, verifyPassword } from '../../lib/password.js';
import { checkTotp } from '../../lib/totp.js';
import { resetPasswordMail, securityNoticeMail, verifyEmailMail } from '../../lib/mail-templates.js';
import { toSessionDto, type UserRow } from '../../lib/session.js';
import { actorOf, clearSessionCookie, requireAuth, setSessionCookie } from '../../plugins/guards.js';
import { EmailTokens, LoginGuard } from './service.js';
import { SignupService } from './signup-service.js';

const ORIGIN_ONLY = { csrf: 'origin-only' as const };

export async function authRoutes(app: FastifyInstance) {
  const { ctx, sessions } = app;
  const { db, env, audit, mailer } = ctx;
  const guard = new LoginGuard(db);
  const tokens = new EmailTokens(db);
  const signup = new SignupService(ctx, guard);
  // Tests exercise lockout directly; per-route IP limits are relaxed there.
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  // The token travels in the URL FRAGMENT: it never reaches a server, so it cannot be written to an edge / proxy access log (AUDIT-HTTP-16).
  const link = (path: string, token: string) => `${env.origins[0]}${path}#token=${encodeURIComponent(token)}`;
  const mail = (p: Promise<void>) => p.catch((e) => app.log.error({ e }, 'mail send failed')); // never block or fail a request on email delivery

  /** Creates the session, sets the cookie, records the login. Always a NEW session id (prevents fixation). */
  async function startSession(req: FastifyRequest, reply: FastifyReply, userId: string): Promise<LoginResponse> {
    if (req.auth) await sessions.revoke(req.auth.session.id);
    const alive = await db.one<{ disabled_at: string | null }>('SELECT disabled_at FROM users WHERE id = ?', userId);
    if (!alive || alive.disabled_at) throw new AppError('invalid_credentials', 'Incorrect email or password.', 401); // removed from the team
    const s = await sessions.create(userId, req.ip, (req.headers['user-agent'] as string | undefined) ?? null, { reauthed: true });
    await db.run('UPDATE users SET last_login_at = ? WHERE id = ?', new Date().toISOString(), userId);
    setSessionCookie(reply, ctx, s.token, s.expiresAt);
    const auth = (await sessions.resolve(s.token))!;
    return { status: 'ok', session: toSessionDto(auth) };
  }

  // ── sign up (e-mail proof): start → verify (creates the account and signs in) ↔ resend ──────────────────────────
  app.post('/signup/start', { config: { ...ORIGIN_ONLY, ...lim(10, '1 hour') } }, async (req, reply) => {
    const body = parse(SignupRequestSchema, req.body);
    return reply.status(201).send(await signup.start(body, { ip: req.ip }));
  });

  app.post('/signup/verify', { config: { ...ORIGIN_ONLY, ...lim(30, '10 minutes') } }, async (req, reply) => {
    const { registrationId, code } = parse(SignupVerifyRequestSchema, req.body);
    const { userId } = await signup.verify(registrationId, code, { ip: req.ip, userAgent: req.headers['user-agent'] as string });
    const res = await startSession(req, reply, userId); // the account exists and its e-mail is proven: sign in right away
    return reply.status(201).send(res);
  });

  app.post('/signup/resend', { config: { ...ORIGIN_ONLY, ...lim(10, '1 hour') } }, async (req) => {
    const { registrationId } = parse(SignupResendRequestSchema, req.body);
    return signup.resend(registrationId);
  });

  // ── log in ──────────────────────────────────────────────────────────────
  app.post('/login', { config: { ...ORIGIN_ONLY, ...lim(10, '1 minute') } }, async (req, reply) => {
    const { email, password } = parse(LoginRequestSchema, req.body);
    const key = LoginGuard.key(email);
    // The attempt is RESERVED before the password is compared (AUDIT-HTTP-08): a burst of parallel guesses can never get more than the budget compared,
    // and one that does not fit is refused with 429 without costing an Argon2 hash. Unknown addresses are counted the same way.
    const claim = await guard.claim(key);

    const user = await db.one<UserRow>('SELECT * FROM users WHERE lower(email) = lower(?)', email);
    let ok = false;
    try {
      if (user) ok = await verifyPassword(env.peppers, user.password_hash, password);
      else await dummyVerify(env.peppers, password); // same work whether or not the account exists
    } catch (e) {
      await guard.release(claim); // "service busy": the guess was never evaluated, so it does not count
      throw e;
    }
    if (!user || user.disabled_at || !ok) {
      // a wrong password is already counted by the claim; a person removed from the team gets the very same answer
      await audit.record(
        'login.failed',
        { ...actorOf(req), userId: user?.id ?? null, accountId: user?.account_id ?? null },
        { emailHash: key.slice(0, 12) },
      );
      throw new AppError('invalid_credentials', 'Incorrect email or password.', 401);
    }
    await rehashIfStale(db, 'users', user.id, env.peppers, user.password_hash, password); // a pepper rotation is completed one sign-in at a time
    if (user.mfa_enabled_at) {
      // The failure counter is NOT cleared here (the staff console does the same): a correct password only opens the second step, and only a full
      // sign-in clears the counter. Otherwise whoever knows the password could renew his budget of authenticator-code guesses at will.
      // The reservation of this attempt is handed back: a correct password is not a failure.
      await guard.release(claim);
      const challenge = randomToken(32);
      const expires = new Date(Date.now() + 5 * 60_000).toISOString();
      await db.run(
        'INSERT INTO login_challenges (id, user_id, expires_at, ip, created_at) VALUES (?,?,?,?,?)',
        sha256(challenge),
        user.id,
        expires,
        req.ip,
        new Date().toISOString(),
      );
      await audit.record('login.mfa_challenge', { ...actorOf(req), userId: user.id, accountId: user.account_id });
      return { status: 'mfa_required', challengeId: challenge, expiresAt: expires } satisfies LoginResponse;
    }
    await guard.reset(key);
    await audit.record('login.success', { ...actorOf(req), userId: user.id, accountId: user.account_id });
    return startSession(req, reply, user.id);
  });

  app.post('/login/mfa', { config: { ...ORIGIN_ONLY, ...lim(10, '1 minute') } }, async (req, reply) => {
    const { challengeId, code } = parse(MfaLoginRequestSchema, req.body);
    const ch = await db.one<{ user_id: string; expires_at: string; attempts: number }>(
      'SELECT user_id, expires_at, attempts FROM login_challenges WHERE id = ?',
      sha256(challengeId),
    );
    if (!ch || !(Date.parse(ch.expires_at) > Date.now()))
      // fail closed: an unreadable instant is an expired one
      throw new AppError('token_invalid', 'This sign-in attempt expired. Please start again.', 401);
    const user = (await db.one<UserRow>('SELECT * FROM users WHERE id = ?', ch.user_id))!;
    const key = LoginGuard.key(user.email);
    const codeKey = LoginGuard.secondFactorKey(user.id);
    await guard.assertNotLocked(key);
    await guard.assertNotLocked(codeKey); // the code budget of this user, which a correct password (re-confirmation, change, sign-in) never renews

    const fail = async (attemptsUsed: number): Promise<never> => {
      await guard.fail(key);
      await guard.fail(codeKey);
      if (attemptsUsed >= 5) await db.run('DELETE FROM login_challenges WHERE id = ?', sha256(challengeId));
      await audit.record('login.mfa_failed', { ...actorOf(req), userId: user.id, accountId: user.account_id });
      throw new AppError('mfa_invalid', 'That code is not valid. Try again.', 401);
    };
    // Claim one attempt atomically BEFORE looking at the code: any number of parallel guesses together can never exceed the 5 allowed.
    const claimed = await db.one<{ attempts: number }>(
      'UPDATE login_challenges SET attempts = attempts + 1 WHERE id = ? AND attempts < 5 RETURNING attempts',
      sha256(challengeId),
    );
    if (!claimed) return fail(5);

    if (!(await verifySecondFactor(user, code))) return fail(claimed.attempts);
    await db.run('DELETE FROM login_challenges WHERE id = ?', sha256(challengeId));
    await guard.reset(key);
    await guard.reset(codeKey);
    await audit.record('login.success', { ...actorOf(req), userId: user.id, accountId: user.account_id }, { mfa: true });
    return startSession(req, reply, user.id);
  });

  /** TOTP (with replay protection) or a single-use backup code. */
  async function verifySecondFactor(user: UserRow, code: string): Promise<boolean> {
    if (!user.mfa_secret_enc) return false;
    if (/^\d{6}$/.test(code)) {
      const step = checkTotp(decryptField(env.encryptionKey, user.mfa_secret_enc, `user:${user.id}:mfa`), code, user.mfa_last_step);
      if (step === null) return false;
      // Claim the time step atomically: of two parallel logins with the same code, only one changes the row, the other is a replay.
      const claim = await db.run(
        'UPDATE users SET mfa_last_step = ? WHERE id = ? AND (mfa_last_step IS NULL OR mfa_last_step < ?)',
        step,
        user.id,
        step,
      );
      return claim.changes === 1;
    }
    const rows = await db.all<{ id: number; code_hash: string }>(
      'SELECT id, code_hash FROM mfa_backup_codes WHERE user_id = ? AND used_at IS NULL',
      user.id,
    );
    const hit = rows.find((r) => recoveryCodeMatches(env.encryptionKey, user.id, code, r.code_hash));
    if (!hit) return false;
    const used = await db.run('UPDATE mfa_backup_codes SET used_at = ? WHERE id = ? AND used_at IS NULL', new Date().toISOString(), hit.id);
    if (used.changes !== 1) return false; // a parallel request spent this code first
    await audit.record('mfa.backup_code_used', { userId: user.id, accountId: user.account_id });
    return true;
  }

  // ── session ─────────────────────────────────────────────────────────────
  app.get('/session', { preHandler: requireAuth }, async (req) => toSessionDto(req.auth!));

  app.post('/logout', { config: ORIGIN_ONLY }, async (req, reply) => {
    if (req.auth) {
      await sessions.revoke(req.auth.session.id);
      await audit.record('logout', actorOf(req));
    }
    clearSessionCookie(reply, ctx);
    return { ok: true };
  });

  // Step-up authentication: confirm the password again before sensitive actions (MFA changes, payouts, API keys…).
  app.post('/reauth', { preHandler: requireAuth, config: lim(10, '1 minute') }, async (req) => {
    const { password } = parse(ReauthRequestSchema, req.body);
    const a = req.auth!;
    const key = LoginGuard.key(a.user.email);
    const claim = await guard.claim(key); // reserved before the comparison (AUDIT-HTTP-08)
    let right: boolean;
    try {
      right = await verifyPassword(env.peppers, a.user.password_hash, password);
    } catch (e) {
      await guard.release(claim);
      throw e;
    }
    if (!right) {
      await audit.record('reauth.failed', actorOf(req));
      throw new AppError('invalid_credentials', 'Incorrect password.', 401);
    }
    await guard.reset(key);
    await sessions.markReauth(a.session.id);
    await audit.record('reauth.success', actorOf(req));
    return { ok: true };
  });

  // ── email verification ──────────────────────────────────────────────────
  app.post('/verify-email', { config: { ...ORIGIN_ONLY, ...lim(20, '1 hour') } }, async (req) => {
    const { token } = parse(VerifyEmailRequestSchema, req.body);
    const t = await tokens.peek(token, 'verify_email');
    if (!t || !(await tokens.consume(token, 'verify_email')))
      throw new AppError('token_invalid', 'This verification link is invalid or has expired.', 400);
    await db.run(
      'UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?',
      new Date().toISOString(),
      new Date().toISOString(),
      t.userId,
    );
    await audit.record('email.verified', { userId: t.userId });
    return { ok: true };
  });

  app.post('/verify-email/resend', { preHandler: requireAuth, config: lim(3, '1 hour') }, async (req) => {
    const u = req.auth!.user;
    if (!u.email_verified_at)
      void mail(mailer.send(verifyEmailMail(u.email, u.first_name, link('/verify-email', await tokens.issue(u.id, 'verify_email')))));
    return { ok: true };
  });

  // ── password reset ──────────────────────────────────────────────────────
  // Always answers 200 so the endpoint cannot be used to discover which emails are registered.
  app.post('/forgot-password', { config: { ...ORIGIN_ONLY, ...lim(5, '1 hour') } }, async (req) => {
    const { email } = parse(ForgotPasswordRequestSchema, req.body);
    const u = await db.one<UserRow>('SELECT * FROM users WHERE lower(email) = lower(?)', email);
    // The SAME database work whether or not the address has an account (AUDIT-HTTP-02): the throttle, a token transaction (a decoy of the same shape
    // when nothing is issued) and one audit entry. How long the answer takes, and how much the database does, says nothing about who is registered.
    const allowed = await guard.throttle('forgot', email, 3, 3_600_000);
    const send = !!u && !u.disabled_at && allowed;
    if (send)
      void mail(mailer.send(resetPasswordMail(u.email, u.first_name, link('/reset-password', await tokens.issue(u.id, 'reset_password')))));
    else
      await db.tx(async () => {
        await db.run(
          "UPDATE email_tokens SET used_at = used_at WHERE user_id = ? AND purpose = 'reset_password' AND used_at IS NULL",
          'none',
        );
        await db.run('SELECT 1 WHERE FALSE');
      });
    await audit.record('password.reset_requested', { ...actorOf(req), userId: send ? u.id : null, accountId: send ? u.account_id : null });
    return { ok: true };
  });

  app.post('/reset-password', { config: { ...ORIGIN_ONLY, ...lim(10, '1 hour') } }, async (req, reply) => {
    const { token, password } = parse(ResetPasswordRequestSchema, req.body);
    const t = await tokens.peek(token, 'reset_password');
    if (!t) throw new AppError('token_invalid', 'This reset link is invalid or has expired.', 400);
    const user = (await db.one<UserRow>('SELECT * FROM users WHERE id = ?', t.userId))!;
    const problem = passwordProblem(password, { email: user.email, firstName: user.first_name, lastName: user.last_name });
    if (problem) throw new AppError('weak_password', problem, 400, { password: problem });
    const hash = await hashPassword(env.peppers, password);
    if (!(await tokens.consume(token, 'reset_password')))
      throw new AppError('token_invalid', 'This reset link is invalid or has expired.', 400);
    const now = new Date().toISOString();
    await db.tx(async () => {
      await db.run('UPDATE users SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?', hash, now, now, user.id);
      await sessions.revokeAllForUser(user.id); // a reset signs the account out everywhere
    });
    await guard.reset(LoginGuard.key(user.email));
    clearSessionCookie(reply, ctx);
    await audit.record('password.reset', { ...actorOf(req), userId: user.id, accountId: user.account_id });
    void mail(mailer.send(securityNoticeMail(user.email, user.first_name, 'your password was reset')));
    return { ok: true };
  });
}
