import { randomInt } from 'node:crypto';
import {
  PAYOUT_CODE_LENGTH,
  PAYOUT_REQUEST_TTL_MINUTES,
  type AnyPayoutAccountRequestBody,
  type PayoutAccountConfirm,
  type PayoutNetwork,
  type PixKeyType,
  type PayoutAccountRemove,
  type PayoutAccountRequestResponse,
} from '@cashew/shared';
import { assertNotBlocked } from '../../lib/account-block.js';
import { assertNoFaceHold } from '../../lib/face-hold.js';
import type { Ctx } from '../../lib/context.js';
import { decryptField, encryptField, randomToken, safeEqual, sha256 } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import {
  payoutAccountCodeMail,
  payoutAccountReceivedMail,
  payoutAccountRemovedMail,
  type PayoutAccountInfo,
} from '../../lib/payout-account-mails.js';
import { checkTotp } from '../../lib/totp.js';
import type { AccountRow, UserRow } from '../../lib/session.js';
import { LoginGuard } from '../auth/service.js';
import { maskEmail } from '../auth/signup-service.js';
import { assertCanAdd, auditSubject, insertPayoutAccount, labelOf, secretOf, softDeletePayoutAccount, targetOf } from './accounts.js';

const CODE_TTL_MS = PAYOUT_REQUEST_TTL_MINUTES * 60_000;
const ABSOLUTE_TTL_MS = 30 * 60_000; // a request never lives longer than 30 minutes, however often it is resent
const RESEND_COOLDOWN_MS = 30_000;
const MAX_SENDS = 5;
const MAX_ATTEMPTS = 5;
const STARTS_PER_USER = { max: 10, windowMs: 3_600_000 };

export interface Principal {
  user: UserRow;
  account: Pick<AccountRow, 'id' | 'kyc_status' | 'blocked_at' | 'face_hold_at'>;
}
export interface Actor {
  accountId: string | null;
  userId: string | null;
  ip: string;
  userAgent: string | null;
}

interface RequestRow {
  id: string;
  account_id: string;
  user_id: string;
  kind: 'wallet' | 'pix';
  network: PayoutNetwork | null;
  pix_key_type: PixKeyType | null;
  /** The wallet's (or Pix key's) name. */
  account_holder: string;
  details_enc: string;
  label: string;
  code_hash: string;
  attempts: number;
  sends: number;
  last_sent_at: string;
  expires_at: string;
  created_at: string;
}

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{20,64}$/;

/**
 * Adding or removing a payout account (a USDT wallet or, since ADR-0034, a Pix key) after identity approval. Changing where money goes is the classic account-takeover payoff, so it needs
 * (1) KYC approved, (2) two-factor authentication enabled, (3) a recent password confirmation (checked by the route), and, to add,
 * (4) BOTH a code e-mailed to the user and a code from their authenticator app, in one call. The wallet then waits in `in_review`.
 * Reuses the sign-up code design (HMAC at rest, 30 s resend cool-down, 5 sends, 5 attempts) and the sign-in MFA throttle (`LoginGuard`).
 */
export class PayoutAccountService {
  private guard: LoginGuard;
  constructor(private ctx: Ctx) {
    this.guard = new LoginGuard(ctx.db);
  }

  private get origin() {
    return this.ctx.env.origins[0]!;
  }
  private send(p: Promise<void>) {
    p.catch((e) => this.ctx.log.error({ e }, 'mail send failed')); // delivery problems never fail or slow the request
  }
  /** Keyed under the `hmac/payout-code` sub-key of the key ring (ADR-0023), not under the password pepper. */
  private codeHash(id: string, code: string) {
    return this.ctx.env.encryptionKey.hmac('payout-code', `${id}:${code}`);
  }
  private codeMatches(id: string, code: string, stored: string) {
    return this.ctx.env.encryptionKey.hmacAll('payout-code', `${id}:${code}`).some((h) => safeEqual(h, stored));
  }
  private newCode() {
    return randomInt(0, 10 ** PAYOUT_CODE_LENGTH)
      .toString()
      .padStart(PAYOUT_CODE_LENGTH, '0');
  }
  private lockKey(u: Pick<UserRow, 'email'>) {
    return LoginGuard.key(u.email);
  }
  /** The second-factor budget of the user: only a correct code clears it, never the password (see `LoginGuard.secondFactorKey`). */
  private codeKey(u: Pick<UserRow, 'id'>) {
    return LoginGuard.secondFactorKey(u.id);
  }

  /** Throws unless this principal may change payout accounts at all. */
  assertAllowed(p: Principal): void {
    assertNotBlocked(p.account); // a blocked account cannot change where its money goes (ADR-0016)
    assertNoFaceHold(p.account); // nor can one that owes a face verification (ADR-0036)
    if (p.account.kyc_status !== 'approved')
      throw new AppError('kyc_required', 'Complete identity verification before changing payout accounts here.', 403);
    if (!p.user.mfa_enabled_at)
      throw new AppError('mfa_required', 'Turn on two-factor authentication before changing payout accounts.', 403);
  }

  /** Per-user limit (the routes also have per-IP limits). */
  private async throttle(scope: string, userId: string, max: number, windowMs: number) {
    if (!(await this.guard.throttle(`payout-account:${scope}`, userId, max, windowMs)))
      throw new AppError('rate_limited', 'Too many attempts. Please wait a while and try again.', 429, undefined, { 'retry-after': '600' });
  }

  /** TOTP check with replay protection state read from the database. Returns the matched time step, or null. Does NOT consume it. */
  private async totpStep(userId: string, code: string): Promise<number | null> {
    const u = await this.ctx.db.one<Pick<UserRow, 'mfa_secret_enc' | 'mfa_last_step' | 'mfa_enabled_at'>>(
      'SELECT mfa_secret_enc, mfa_last_step, mfa_enabled_at FROM users WHERE id = ?',
      userId,
    );
    if (!u?.mfa_enabled_at || !u.mfa_secret_enc) return null;
    return checkTotp(decryptField(this.ctx.env.encryptionKey, u.mfa_secret_enc, `user:${userId}:mfa`), code, u.mfa_last_step);
  }
  /** Consumes a time step (a step can be used once). False when it was already used meanwhile. */
  private async claimStep(userId: string, step: number): Promise<boolean> {
    const r = await this.ctx.db.run(
      'UPDATE users SET mfa_last_step = ? WHERE id = ? AND (mfa_last_step IS NULL OR mfa_last_step < ?)',
      step,
      userId,
      step,
    );
    return r.changes === 1;
  }

  private response(
    requestId: string,
    row: Pick<RequestRow, 'kind' | 'network' | 'pix_key_type' | 'label' | 'expires_at' | 'last_sent_at'>,
    email: string,
  ): PayoutAccountRequestResponse {
    return {
      requestId,
      ...(row.kind === 'pix' ? { kind: 'pix' as const, pixKeyType: row.pix_key_type } : {}),
      network: row.network,
      label: row.label,
      emailMasked: maskEmail(email),
      codeLength: PAYOUT_CODE_LENGTH,
      expiresAt: row.expires_at,
      resendAvailableAt: new Date(Date.parse(row.last_sent_at) + RESEND_COOLDOWN_MS).toISOString(),
    };
  }
  private async load(p: Principal, requestId: string): Promise<RequestRow> {
    if (!REQUEST_ID_RE.test(requestId)) throw Errors.notFound();
    const row = await this.ctx.db.one<RequestRow>('SELECT * FROM payout_account_requests WHERE id = ?', sha256(requestId));
    // another user's request is reported exactly like an unknown one
    if (!row || row.user_id !== p.user.id || row.account_id !== p.account.id) throw Errors.notFound();
    if (!(Date.parse(row.expires_at) > Date.now())) {
      await this.ctx.db.run('DELETE FROM payout_account_requests WHERE id = ?', row.id);
      throw new AppError('request_expired', 'This request expired. Please start again.', 410);
    }
    return row;
  }

  /** Step A: validate, store the wallet encrypted, e-mail the code. */
  async start(p: Principal, body: AnyPayoutAccountRequestBody, actor: Actor): Promise<PayoutAccountRequestResponse> {
    this.assertAllowed(p);
    await this.throttle('start', p.user.id, STARTS_PER_USER.max, STARTS_PER_USER.windowMs);
    const { db, env } = this.ctx;
    const target = targetOf(body);
    await assertCanAdd(this.ctx, p.account.id, target); // a duplicate or the limit is told now, not after the codes were typed

    const label = labelOf(target);
    const requestId = randomToken(32);
    const id = sha256(requestId);
    const code = this.newCode();
    const now = Date.now();
    const sent = new Date(now).toISOString();
    const expiresAt = new Date(now + CODE_TTL_MS).toISOString();
    await db.tx(async () => {
      await db.run('DELETE FROM payout_account_requests WHERE expires_at < ?', sent);
      await db.run('DELETE FROM payout_account_requests WHERE user_id = ?', p.user.id); // a new request replaces the previous one
      await db.run(
        'INSERT INTO payout_account_requests (id, account_id, user_id, kind, network, pix_key_type, account_holder, details_enc, label, code_hash, attempts, sends, last_sent_at, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,1,?,?,?)',
        id,
        p.account.id,
        p.user.id,
        target.kind,
        target.kind === 'wallet' ? target.network : null,
        target.kind === 'pix' ? target.keyType : null,
        body.name,
        encryptField(env.encryptionKey, JSON.stringify({ address: secretOf(target) }), `payout-request:${id}`),
        label,
        this.codeHash(id, code),
        sent,
        expiresAt,
        sent,
      );
    });
    this.send(this.ctx.mailer.send(payoutAccountCodeMail(p.user.email, p.user.first_name, code, this.origin, { label }, new Date(now))));
    await this.ctx.audit.record(
      'payout_account.code_sent',
      actor,
      target.kind === 'pix' ? { kind: 'pix', keyType: target.keyType } : { network: target.network },
    );
    return this.response(
      requestId,
      {
        kind: target.kind,
        network: target.kind === 'wallet' ? target.network : null,
        pix_key_type: target.kind === 'pix' ? target.keyType : null,
        label,
        expires_at: expiresAt,
        last_sent_at: sent,
      },
      p.user.email,
    );
  }

  /** A new e-mail code for the same request (30 s cool-down, 5 sends). */
  async resend(p: Principal, requestId: string, actor: Actor): Promise<PayoutAccountRequestResponse> {
    this.assertAllowed(p);
    const { db } = this.ctx;
    const row = await this.load(p, requestId);
    const now = Date.now();
    const wait = Date.parse(row.last_sent_at) + RESEND_COOLDOWN_MS - now;
    if (wait > 0) {
      const secs = Math.ceil(wait / 1000);
      throw new AppError('rate_limited', `Please wait ${secs} seconds before asking for another code.`, 429, undefined, {
        'retry-after': String(secs),
      });
    }
    if (row.sends >= MAX_SENDS) {
      await db.run('DELETE FROM payout_account_requests WHERE id = ?', row.id);
      throw new AppError('request_expired', 'Too many codes were requested. Please start again.', 410);
    }
    const sent = new Date(now).toISOString();
    const expiresAt = new Date(Math.min(now + CODE_TTL_MS, Date.parse(row.created_at) + ABSOLUTE_TTL_MS)).toISOString();
    if (Date.parse(expiresAt) <= now) {
      await db.run('DELETE FROM payout_account_requests WHERE id = ?', row.id);
      throw new AppError('request_expired', 'This request expired. Please start again.', 410);
    }
    const code = this.newCode();
    // Optimistic guard: only the request that still sees the last_sent_at it read may send (parallel resends cannot skip the cool-down).
    const upd = await db.run(
      'UPDATE payout_account_requests SET code_hash = ?, attempts = 0, sends = sends + 1, last_sent_at = ?, expires_at = ? WHERE id = ? AND last_sent_at = ?',
      this.codeHash(row.id, code),
      sent,
      expiresAt,
      row.id,
      row.last_sent_at,
    );
    if (upd.changes !== 1)
      throw new AppError('rate_limited', 'Please wait a moment before asking for another code.', 429, undefined, { 'retry-after': '30' });
    this.send(
      this.ctx.mailer.send(payoutAccountCodeMail(p.user.email, p.user.first_name, code, this.origin, { label: row.label }, new Date(now))),
    );
    await this.ctx.audit.record(
      'payout_account.code_resent',
      actor,
      auditSubject({ kind: row.kind, network: row.network, pixKeyType: row.pix_key_type }),
    );
    return this.response(requestId, { ...row, expires_at: expiresAt, last_sent_at: sent }, p.user.email);
  }

  /** Step B: BOTH factors must be right, in one call. The failure never says which one was wrong. */
  async confirm(
    p: Principal,
    requestId: string,
    body: PayoutAccountConfirm,
    actor: Actor,
  ): Promise<{ accountId: string; kind?: 'pix'; network: PayoutNetwork | null; label: string }> {
    this.assertAllowed(p);
    const { db, env } = this.ctx;
    const row = await this.load(p, requestId);
    const key = this.lockKey(p.user);
    await this.guard.assertNotLocked(key);
    await this.guard.assertNotLocked(this.codeKey(p.user));
    await this.throttle('confirm', p.user.id, 30, 3_600_000);
    // Claim one attempt atomically BEFORE comparing the codes: any number of parallel guesses together can never exceed MAX_ATTEMPTS.
    const claimed = await db.one<{ attempts: number }>(
      'UPDATE payout_account_requests SET attempts = attempts + 1 WHERE id = ? AND attempts < ? RETURNING attempts',
      row.id,
      MAX_ATTEMPTS,
    );

    // both checks always run, so timing does not reveal which factor failed
    const emailOk = this.codeMatches(row.id, body.emailCode, row.code_hash);
    const step = await this.totpStep(p.user.id, body.totpCode);
    if (!claimed || !emailOk || step === null) {
      if (step === null) {
        await this.guard.fail(key); // a wrong authenticator code counts against the same throttle as signing in
        await this.guard.fail(this.codeKey(p.user));
      }
      const attempts = claimed?.attempts ?? MAX_ATTEMPTS;
      if (attempts >= MAX_ATTEMPTS) {
        await db.run('DELETE FROM payout_account_requests WHERE id = ?', row.id);
        await this.ctx.audit.record('payout_account.request_locked', actor, auditSubject(row));
        throw new AppError('request_expired', 'Too many incorrect codes. Please start again.', 410);
      }
      await this.ctx.audit.record('payout_account.confirm_failed', actor, auditSubject(row));
      throw new AppError('code_invalid', 'One of the codes is not correct. Check both and try again.', 400);
    }

    await this.guard.reset(this.codeKey(p.user)); // a correct code
    const { address } = JSON.parse(decryptField(env.encryptionKey, row.details_enc, `payout-request:${row.id}`)) as { address: string };
    const created = await db.tx(async () => {
      if (!(await this.claimStep(p.user.id, step)))
        throw new AppError('code_invalid', 'One of the codes is not correct. Check both and try again.', 400); // replay
      const bank = await insertPayoutAccount(this.ctx, {
        accountId: p.account.id,
        body:
          row.kind === 'pix'
            ? { kind: 'pix', keyType: row.pix_key_type!, key: address, name: row.account_holder }
            : { network: row.network!, address, name: row.account_holder },
        status: 'in_review',
      });
      // Consume the request: of two parallel confirmations only one deletes it, the other rolls back (nothing is created twice).
      const consumed = await db.run('DELETE FROM payout_account_requests WHERE id = ?', row.id);
      if (consumed.changes !== 1) throw new AppError('code_invalid', 'One of the codes is not correct. Check both and try again.', 400);
      return bank;
    });
    await this.ctx.audit.record('payout_account.submitted', actor, { bankAccountId: created.id, ...auditSubject(created) });
    this.send(this.ctx.mailer.send(payoutAccountReceivedMail(p.user.email, p.user.first_name, this.origin, { label: created.label })));
    return {
      accountId: created.id,
      ...(created.kind === 'pix' ? { kind: 'pix' as const } : {}),
      network: created.network,
      label: created.label,
    };
  }

  /** Removes an account. In review / approved: needs the authenticator code too. A rejected one is only a dismissal. */
  async remove(p: Principal, bankId: string, body: PayoutAccountRemove | null, actor: Actor): Promise<PayoutAccountInfo> {
    this.assertAllowed(p);
    const { db } = this.ctx;
    const row = await db.one<{ status: string; label: string }>(
      'SELECT status, label FROM bank_accounts WHERE id = ? AND account_id = ? AND deleted_at IS NULL',
      bankId,
      p.account.id,
    );
    if (!row) throw Errors.notFound('Payout account not found.');
    const needsCode = row.status !== 'rejected';
    let step: number | null = null;
    if (needsCode) {
      const key = this.lockKey(p.user);
      await this.guard.assertNotLocked(key);
      await this.guard.assertNotLocked(this.codeKey(p.user));
      await this.throttle('remove', p.user.id, 20, 3_600_000);
      step = body ? await this.totpStep(p.user.id, body.totpCode) : null;
      if (step === null) {
        await this.guard.fail(key);
        await this.guard.fail(this.codeKey(p.user));
        throw new AppError('code_invalid', 'That code is not correct.', 400, { totpCode: 'That code is not correct' });
      }
      await this.guard.reset(this.codeKey(p.user));
    }
    const removed = await db.tx(async () => {
      if (step !== null && !(await this.claimStep(p.user.id, step)))
        throw new AppError('code_invalid', 'That code is not correct.', 400, { totpCode: 'That code is not correct' });
      return softDeletePayoutAccount(db, p.account.id, bankId);
    });
    await this.ctx.audit.record('payout_account.removed', actor, {
      bankAccountId: bankId,
      ...auditSubject(removed),
      was: removed.status,
    });
    if (needsCode)
      this.send(this.ctx.mailer.send(payoutAccountRemovedMail(p.user.email, p.user.first_name, this.origin, { label: removed.label })));
    return { label: removed.label };
  }
}
