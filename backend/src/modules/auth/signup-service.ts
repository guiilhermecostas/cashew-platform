import { randomInt } from 'node:crypto';
import {
  PRIVACY_VERSION,
  SIGNUP_CODE_LENGTH,
  SIGNUP_CODE_TTL_MINUTES,
  TERMS_VERSION,
  type SignupRequest,
  type SignupStartResponse,
} from '@cashew/shared';
import { AppError } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { randomToken, safeEqual, sha256 } from '../../lib/crypto.js';
import { lockoutKey } from '../../lib/keyring.js';
import { hashPassword, passwordProblem } from '../../lib/password.js';
import { accountExistsMail, signupCodeMail } from '../../lib/mail-templates.js';
import type { Ctx } from '../../lib/context.js';
import { isUniqueViolation } from '../../db/client.js';
import type { LoginGuard } from './service.js';

const CODE_TTL_MS = SIGNUP_CODE_TTL_MINUTES * 60_000;
const ABSOLUTE_TTL_MS = 60 * 60_000; // a registration never lives longer than an hour, however often it is resent
const RESEND_COOLDOWN_MS = 30_000;
const MAX_SENDS = 5;
const MAX_ATTEMPTS = 5;
const START_PER_EMAIL = { max: 5, windowMs: 3_600_000 };

interface PendingRow {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string;
  password_hash: string;
  code_hash: string;
  attempts: number;
  sends: number;
  last_sent_at: string;
  decoy: number;
  terms_version: string;
  privacy_version: string;
  marketing_opt_in: number;
  expires_at: string;
  created_at: string;
}

export const maskEmail = (email: string): string => {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
};

/**
 * Sign-up with e-mail proof. The account is created only when the 6-digit code is verified (so nobody can park an address
 * they do not own). Design notes:
 *  - The password is hashed (argon2id) BEFORE it is stored, and the work is done even for decoys, so timing does not
 *    tell whether an address is already registered.
 *  - An already-registered (or throttled) address gets an identical response and a "decoy" registration that can never
 *    verify; the owner of the existing account receives an informational e-mail instead of a code. No enumeration.
 *  - The code is stored only as HMAC(pepper, registration:code). 5 wrong codes destroy the registration; resends are
 *    rate-limited (30 s cool-down, 5 per registration, 5 starts per address per hour); everything expires in 10 min / 1 h.
 */
export class SignupService {
  constructor(
    private ctx: Ctx,
    private guard: LoginGuard,
  ) {}

  private get origin() {
    return this.ctx.env.origins[0]!;
  }
  private mail(p: Promise<void>) {
    p.catch((e) => this.ctx.log.error({ e }, 'mail send failed')); // delivery problems never fail or slow the request
  }
  /** Keyed under the `hmac/signup-code` sub-key of the key ring (ADR-0023), not under the password pepper. */
  private codeHash(id: string, code: string) {
    return this.ctx.env.encryptionKey.hmac('signup-code', `${id}:${code}`);
  }
  /** A code is also accepted when it was hashed under an older key of the ring (a rotation in the middle of a sign-up). */
  private codeMatches(id: string, code: string, stored: string) {
    return this.ctx.env.encryptionKey.hmacAll('signup-code', `${id}:${code}`).some((h) => safeEqual(h, stored));
  }
  private newCode() {
    return randomInt(0, 10 ** SIGNUP_CODE_LENGTH)
      .toString()
      .padStart(SIGNUP_CODE_LENGTH, '0');
  }
  private response(registrationId: string, email: string, expiresAt: string, lastSentAt: string): SignupStartResponse {
    return {
      registrationId,
      expiresAt,
      resendAvailableAt: new Date(Date.parse(lastSentAt) + RESEND_COOLDOWN_MS).toISOString(),
      codeLength: SIGNUP_CODE_LENGTH,
      emailMasked: maskEmail(email),
    };
  }
  private async load(registrationId: string): Promise<PendingRow> {
    const row = await this.ctx.db.one<PendingRow>('SELECT * FROM pending_registrations WHERE id = ?', sha256(registrationId));
    if (!row || !(Date.parse(row.expires_at) > Date.now()))
      throw new AppError('registration_expired', 'This sign-up expired. Please start again.', 410);
    return row;
  }

  /** Step 1. Validates, stores the pending registration and e-mails the code. Never reveals whether the address is registered. */
  async start(body: SignupRequest, actor: { ip: string }): Promise<SignupStartResponse> {
    const { db } = this.ctx;
    const problem = passwordProblem(body.password, body);
    if (problem) throw new AppError('weak_password', problem, 400, { password: problem });

    const now = Date.now();
    await db.run('DELETE FROM pending_registrations WHERE expires_at < ?', new Date(now - 60 * 60_000).toISOString());

    const existing = await db.one<{ first_name: string }>('SELECT first_name FROM users WHERE lower(email) = lower(?)', body.email);
    const withinLimit = await this.guard.throttle('signup', body.email, START_PER_EMAIL.max, START_PER_EMAIL.windowMs);
    const decoy = Boolean(existing) || !withinLimit;
    const passwordHash = await hashPassword(this.ctx.env.peppers, body.password); // same cost for every outcome

    const registrationId = randomToken(32);
    const id = sha256(registrationId);
    const code = decoy ? null : this.newCode();
    const sent = new Date(now).toISOString();
    const expiresAt = new Date(now + CODE_TTL_MS).toISOString();
    await db.run(
      `INSERT INTO pending_registrations
         (id, email, first_name, last_name, phone, password_hash, code_hash, attempts, sends, last_sent_at, decoy, terms_version, privacy_version, ip, expires_at, created_at, marketing_opt_in)
       VALUES (?,?,?,?,?,?,?,0,1,?,?,?,?,?,?,?,?)`,
      id,
      body.email,
      body.firstName,
      body.lastName,
      body.phone,
      passwordHash,
      code ? this.codeHash(id, code) : randomToken(32), // a decoy has no valid code at all
      sent,
      decoy ? 1 : 0,
      TERMS_VERSION,
      PRIVACY_VERSION,
      actor.ip,
      expiresAt,
      sent,
      body.marketingOptIn ? 1 : 0,
    );

    if (code) this.mail(this.ctx.mailer.send(signupCodeMail(body.email, body.firstName, code, this.origin)));
    else if (existing && withinLimit) this.mail(this.ctx.mailer.send(accountExistsMail(body.email, existing.first_name, this.origin)));
    await this.ctx.audit.record('signup.started', { ip: actor.ip }, { emailHash: lockoutKey(`email:${body.email}`).slice(0, 12) });
    return this.response(registrationId, body.email, expiresAt, sent);
  }

  /** Step 3 (resend). Fresh code, cool-down and caps enforced. A decoy answers the same way without sending anything. */
  async resend(registrationId: string): Promise<SignupStartResponse> {
    const { db } = this.ctx;
    const row = await this.load(registrationId);
    const now = Date.now();
    const wait = Date.parse(row.last_sent_at) + RESEND_COOLDOWN_MS - now;
    if (wait > 0) {
      const secs = Math.ceil(wait / 1000);
      throw new AppError('rate_limited', `Please wait ${secs} seconds before asking for another code.`, 429, undefined, {
        'retry-after': String(secs),
      });
    }
    if (row.sends >= MAX_SENDS) {
      await db.run('DELETE FROM pending_registrations WHERE id = ?', row.id);
      throw new AppError('registration_expired', 'Too many codes were requested. Please start again.', 410);
    }
    const sent = new Date(now).toISOString();
    const expiresAt = new Date(Math.min(now + CODE_TTL_MS, Date.parse(row.created_at) + ABSOLUTE_TTL_MS)).toISOString();
    if (Date.parse(expiresAt) <= now) throw new AppError('registration_expired', 'This sign-up expired. Please start again.', 410);
    const code = row.decoy ? null : this.newCode();
    // Optimistic guard: only the request that still sees the last_sent_at it read may send (parallel resends cannot skip the cool-down).
    const upd = await db.run(
      'UPDATE pending_registrations SET code_hash = ?, attempts = 0, sends = sends + 1, last_sent_at = ?, expires_at = ? WHERE id = ? AND last_sent_at = ?',
      code ? this.codeHash(row.id, code) : row.code_hash,
      sent,
      expiresAt,
      row.id,
      row.last_sent_at,
    );
    if (upd.changes !== 1)
      throw new AppError('rate_limited', 'Please wait a moment before asking for another code.', 429, undefined, { 'retry-after': '30' });
    if (code) this.mail(this.ctx.mailer.send(signupCodeMail(row.email, row.first_name, code, this.origin)));
    return this.response(registrationId, row.email, expiresAt, sent);
  }

  /** Step 2. Checks the code and creates the account + user (e-mail already verified). Returns the new ids. */
  async verify(
    registrationId: string,
    code: string,
    actor: { ip: string; userAgent?: string },
  ): Promise<{ userId: string; accountId: string }> {
    const { db } = this.ctx;
    const row = await this.load(registrationId);
    // Claim one attempt atomically BEFORE comparing the code: any number of parallel guesses together can never exceed MAX_ATTEMPTS.
    const claimed = await db.one<{ attempts: number }>(
      'UPDATE pending_registrations SET attempts = attempts + 1 WHERE id = ? AND attempts < ? RETURNING attempts',
      row.id,
      MAX_ATTEMPTS,
    );
    const ok = !!claimed && !row.decoy && this.codeMatches(row.id, code, row.code_hash); // always computed: same work for decoys
    if (!ok) {
      const attempts = claimed?.attempts ?? MAX_ATTEMPTS;
      if (attempts >= MAX_ATTEMPTS) {
        await db.run('DELETE FROM pending_registrations WHERE id = ?', row.id);
        await this.ctx.audit.record('signup.code_locked', { ip: actor.ip }, { emailHash: lockoutKey(`email:${row.email}`).slice(0, 12) });
        throw new AppError('registration_expired', 'Too many incorrect codes. Please start again.', 410);
      }
      throw new AppError('code_invalid', 'That code is not correct.', 400, { code: 'That code is not correct' });
    }

    const now = new Date().toISOString();
    const accountId = newId('acct'),
      userId = newId('usr');
    try {
      await db.tx(async () => {
        if (await db.one('SELECT 1 FROM users WHERE lower(email) = lower(?)', row.email))
          throw new AppError('registration_expired', 'This sign-up expired. Please start again.', 410);
        await db.run('INSERT INTO accounts (id, kyc_status, created_at) VALUES (?, ?, ?)', accountId, 'not_started', now);
        await db.run(
          `INSERT INTO users (id, account_id, email, first_name, last_name, phone, password_hash, password_changed_at, email_verified_at,
                              terms_accepted_at, terms_version, privacy_version, created_at, updated_at, marketing_opt_in_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          userId,
          accountId,
          row.email,
          row.first_name,
          row.last_name,
          row.phone,
          row.password_hash,
          now,
          now,
          row.created_at,
          row.terms_version,
          row.privacy_version,
          now,
          now,
          row.marketing_opt_in ? now : null, // consent is stored with the moment it was given
        );
        await db.run('DELETE FROM pending_registrations WHERE lower(email) = lower(?)', row.email); // single use; also clears any decoys/duplicates
      });
    } catch (e) {
      if (e instanceof AppError) throw e;
      if (isUniqueViolation(e))
        // a parallel verification of the same address won the race on uq_users_email_lower
        throw new AppError('registration_expired', 'This sign-up expired. Please start again.', 410);
      throw e;
    }
    await this.ctx.audit.record(
      'user.signup',
      { accountId, userId, ip: actor.ip, ...(actor.userAgent ? { userAgent: actor.userAgent } : {}) },
      { emailVerified: true, terms: row.terms_version, privacy: row.privacy_version, marketingOptIn: !!row.marketing_opt_in },
    );
    return { userId, accountId };
  }
}
