import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authenticator } from 'otplib';
import { PayoutAccountConfirmSchema, PayoutAccountRequestResponseSchema } from '@cashew/shared';
import { isUniqueViolation } from '../src/db/client.js';
import { decryptField } from '../src/lib/crypto.js';
import { approvePayoutAccount, rejectPayoutAccount } from '../src/modules/payout-accounts/review.js';
import {
  EUR_BANK,
  USD_BANK,
  addApprovedBank,
  addLedger,
  addPayoutAccount,
  freshTotp,
  mailsTo,
  makeApp,
  payoutCode,
  payoutReadyUser,
  reauth,
  requestRowFor,
  signedUp,
  verifyEmail,
  type TestCtx,
  prodEnv,
} from './helpers.js';

/** Payout accounts added after identity approval: two factors (authenticator + e-mail code), manual review, one per currency. */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

type User = Awaited<ReturnType<typeof payoutReadyUser>>;
const START = '/api/payout-accounts/requests';
const start = (u: User, body: Record<string, unknown> = USD_BANK) => u.c.post(START, body);
const confirm = (u: User, id: string, body: Record<string, unknown>) => u.c.post(`${START}/${id}/confirm`, body);
const goodConfirm = async (u: User) => ({ emailCode: await payoutCode(t, u.email), totpCode: await freshTotp(t, u.email, u.secret) });
const staleReauth = () => t.db.run('UPDATE sessions SET reauth_at = ?', new Date(Date.now() - 11 * 60_000).toISOString());
const settle = () => new Promise((r) => setTimeout(r, 30));
const banks = (accountId: string) =>
  t.db.all<{ id: string; status: string; currency: string }>(
    'SELECT id, status, currency FROM bank_accounts WHERE account_id = ? AND deleted_at IS NULL',
    accountId,
  );
const auditMetas = (accountId: string, like: string) =>
  t.db.all<{ type: string; meta: string | null }>(
    'SELECT type, meta FROM audit_log WHERE account_id = ? AND type LIKE ? ORDER BY id',
    accountId,
    like,
  );

describe('adding a payout account: who may start', () => {
  it('needs approved identity, then two-factor authentication, then a recent password confirmation, then valid input: in that order', async () => {
    const plain = await signedUp(t);
    const plainUser = { ...plain, accountId: plain.session.account.id, secret: '' } as User;
    const noKyc = await start(plainUser);
    expect([noKyc.status, noKyc.body.error.code]).toEqual([403, 'kyc_required']);

    const noMfa = await payoutReadyUser(t, { mfa: false });
    const r2 = await start(noMfa);
    expect([r2.status, r2.body.error.code]).toEqual([403, 'mfa_required']);
    expect(r2.body.error.message).toMatch(/two-factor/i);

    const u = await payoutReadyUser(t);
    await staleReauth();
    const r3 = await start(u);
    expect([r3.status, r3.body.error.code]).toEqual([403, 'recent_auth_required']);
    await reauth(u.c, u.password);
    const bad = await start(u, { ...USD_BANK, routingNumber: '123456789' });
    expect(bad.status).toBe(400);
    expect(
      await t.db.all('SELECT 1 FROM payout_account_requests WHERE user_id = (SELECT id FROM users WHERE email = ?)', u.email),
    ).toHaveLength(0);
  });

  it('is account-scoped, no-store, and needs a session on every route', async () => {
    const anon = await signedUp(t).then((x) => x.c);
    anon.cookie = null;
    for (const [m, url] of [
      ['GET', '/api/payout-accounts'],
      ['POST', START],
      ['POST', `${START}/abcdefghijklmnopqrstuvwxyz/confirm`],
      ['POST', `${START}/abcdefghijklmnopqrstuvwxyz/resend`],
      ['POST', '/api/payout-accounts/bank_x/remove'],
    ] as const) {
      expect((await anon.req(m, url, m === 'POST' ? {} : undefined)).status, `${m} ${url}`).toBe(401);
    }
    const u = await payoutReadyUser(t);
    const r = await u.c.get('/api/payout-accounts');
    expect(r.headers['cache-control']).toMatch(/no-store/);
  });
});

describe('the two-step confirmation', () => {
  it('step A stores the details encrypted, e-mails a branded code, and answers with an opaque request id', async () => {
    const u = await payoutReadyUser(t);
    const r = await start(u);
    expect(r.status).toBe(201);
    const body = PayoutAccountRequestResponseSchema.parse(r.body);
    expect(body).toMatchObject({
      currency: 'USD',
      label: 'Account •••• 6789',
      codeLength: 6,
      emailMasked: expect.stringMatching(/^[a-z]\*\*\*@example\.com$/),
    });
    expect(body.requestId).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(Date.parse(body.expiresAt) - Date.now()).toBeGreaterThan(9 * 60_000);
    expect(Date.parse(body.expiresAt) - Date.now()).toBeLessThanOrEqual(10 * 60_000);
    expect(Date.parse(body.resendAvailableAt) - Date.now()).toBeGreaterThan(25_000);
    // never in the response: numbers or the holder
    expect(JSON.stringify(r.body)).not.toMatch(/000123456789|021000021|Ada Lovelace/);

    // at rest: the request id is hashed, the details are ciphertext bound to the row, the code is an HMAC
    const code = await payoutCode(t, u.email);
    const row = (await requestRowFor(t, body.requestId))!;
    expect(row.id).not.toBe(body.requestId);
    expect(row.details_enc).toMatch(/^v1\./);
    expect(row.details_enc).not.toContain('000123456789');
    expect(row.code_hash).not.toContain(code);
    expect(JSON.parse(decryptField(t.env.encryptionKey, row.details_enc, `payout-request:${row.id}`))).toEqual({
      routingNumber: USD_BANK.routingNumber,
      accountNumber: USD_BANK.accountNumber,
    });
    expect(() => decryptField(t.env.encryptionKey, row.details_enc, 'payout-request:other')).toThrow();
    expect(await banks(u.accountId)).toHaveLength(0); // nothing exists yet

    // the e-mail: branded like the sign-up code, what is being added (currency + last 4), the code, the warning, never a full number
    await settle();
    const mail = (await mailsTo(t, u.email)).find((m) => /payout account code/.test(m.subject))!;
    expect(mail.subject).toBe(`${code} is your Cash.ew payout account code`);
    expect(mail.html).toContain('/email-logo.png');
    expect(mail.html).toMatch(/Cash<span[^>]*>\.<\/span>ew/);
    for (const text of [mail.html!, mail.body]) {
      expect(text).toContain(code);
      expect(text).toContain('USD');
      expect(text).toContain('Account •••• 6789');
      expect(text).toMatch(/UTC/);
      expect(text).toMatch(/not you/i);
      expect(text).toMatch(/change your password/i);
      expect(text).not.toContain('000123456789');
      expect(text).not.toContain('021000021');
    }
  });

  it('step B needs BOTH codes in one call and then creates the account IN REVIEW', async () => {
    const u = await payoutReadyUser(t);
    const { body: started } = await start(u);
    const ok = await confirm(u, started.requestId, await goodConfirm(u));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, currency: 'USD', label: 'Account •••• 6789', accountId: expect.stringMatching(/^bank_/) });
    expect(await banks(u.accountId)).toEqual([{ id: ok.body.accountId, status: 'in_review', currency: 'USD' }]);
    expect(await requestRowFor(t, started.requestId)).toBeUndefined(); // single use
    expect((await confirm(u, started.requestId, await goodConfirm(u))).status).toBe(404);

    // stored encrypted under its own row id, and only the masked label is ever returned
    const row = (await t.db.one<{ details_enc: string; label: string; reviewed_at: string | null }>(
      'SELECT details_enc, label, reviewed_at FROM bank_accounts WHERE id = ?',
      ok.body.accountId,
    ))!;
    expect(JSON.parse(decryptField(t.env.encryptionKey, row.details_enc, `bank:${ok.body.accountId}`))).toEqual({
      routingNumber: USD_BANK.routingNumber,
      accountNumber: USD_BANK.accountNumber,
    });
    expect(row.reviewed_at).toBeNull();
    const list = await u.c.get('/api/payout-accounts');
    expect(list.body.data).toEqual([
      {
        id: ok.body.accountId,
        currency: 'USD',
        accountHolder: 'Ada Lovelace',
        label: 'Account •••• 6789',
        status: 'in_review',
        rejectionReason: null,
        createdAt: expect.any(String),
      },
    ]);
    expect(JSON.stringify(list.body)).not.toMatch(/000123456789|021000021/);

    // the owner is told it is in review (branded), and the audit trail has ids and currency only
    await settle();
    const received = (await mailsTo(t, u.email)).find((m) => /We received your USD payout account/.test(m.subject))!;
    expect(received.html).toContain('/email-logo.png');
    expect(received.html).toMatch(/in review/i);
    const meta = await auditMetas(u.accountId, 'payout_account.%');
    expect(meta.map((m) => m.type)).toEqual(['payout_account.code_sent', 'payout_account.submitted']);
    for (const m of meta) expect(m.meta ?? '').not.toMatch(/0001234|021000021|Lovelace|DE89/);
    expect(JSON.parse(meta[1]!.meta!)).toEqual({ bankAccountId: ok.body.accountId, currency: 'USD' });
  });

  it('both factors are required, the schema is strict, and a failure never says which factor was wrong', async () => {
    const u = await payoutReadyUser(t);
    const { body: s } = await start(u);
    const good = await goodConfirm(u);
    for (const bad of [
      { emailCode: good.emailCode },
      { totpCode: good.totpCode },
      {},
      { ...good, extra: 1 },
      { emailCode: '12345', totpCode: good.totpCode },
      { emailCode: 'abcdef', totpCode: good.totpCode },
      { emailCode: good.emailCode, totpCode: 'backup-code' },
    ]) {
      expect((await confirm(u, s.requestId, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(PayoutAccountConfirmSchema.safeParse({ emailCode: '123456', totpCode: '654321' }).success).toBe(true);
    expect(PayoutAccountConfirmSchema.safeParse({ emailCode: '123456', totpCode: '654321', x: 1 }).success).toBe(false);

    const wrongEmail = await confirm(u, s.requestId, {
      emailCode: good.emailCode === '000000' ? '000001' : '000000',
      totpCode: await freshTotp(t, u.email, u.secret),
    });
    const wrongTotp = await confirm(u, s.requestId, {
      emailCode: await payoutCode(t, u.email),
      totpCode: authenticator.generate('JBSWY3DPEHPK3PXP'),
    });
    const both = await confirm(u, s.requestId, { emailCode: '999999', totpCode: '000000' });
    for (const r of [wrongEmail, wrongTotp, both]) {
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('code_invalid');
      expect(r.body.error.fields).toBeUndefined(); // no hint which one
    }
    expect(wrongEmail.body.error.message).toBe(wrongTotp.body.error.message);
    expect(await banks(u.accountId)).toHaveLength(0);
    // the request survives a typo, so the right codes still work
    expect((await confirm(u, s.requestId, await goodConfirm(u))).status).toBe(200);
  });

  it('an authenticator code cannot be replayed, and a wrong e-mail code does not burn a good authenticator code', async () => {
    const u = await payoutReadyUser(t);
    const { body: s } = await start(u);
    const totp = await freshTotp(t, u.email, u.secret);
    const wrongMail = await confirm(u, s.requestId, {
      emailCode: '000000' === (await payoutCode(t, u.email)) ? '000001' : '000000',
      totpCode: totp,
    });
    expect(wrongMail.status).toBe(400);
    expect((await confirm(u, s.requestId, { emailCode: await payoutCode(t, u.email), totpCode: totp })).status).toBe(200); // same TOTP, now with the right mail code

    // a step already used (by anything) is refused
    const u2 = await payoutReadyUser(t);
    const { body: s2 } = await start(u2);
    const code = authenticator.generate(u2.secret);
    await t.db.run('UPDATE users SET mfa_last_step = ? WHERE email = ?', Math.floor(Date.now() / 30_000) + 1, u2.email);
    const replay = await confirm(u2, s2.requestId, { emailCode: await payoutCode(t, u2.email), totpCode: code });
    expect([replay.status, replay.body.error.code]).toEqual([400, 'code_invalid']);
    expect(await banks(u2.accountId)).toHaveLength(0);
  });

  it('5 wrong attempts destroy the request; an expired one answers 410; the e-mail code is single-use per send', async () => {
    const u = await payoutReadyUser(t);
    const { body: s } = await start(u);
    for (let i = 0; i < 4; i++) expect((await confirm(u, s.requestId, { emailCode: '000000', totpCode: '000000' })).status).toBe(400);
    const fifth = await confirm(u, s.requestId, { emailCode: '000000', totpCode: '000000' });
    expect([fifth.status, fifth.body.error.code]).toEqual([410, 'request_expired']);
    expect(await requestRowFor(t, s.requestId)).toBeUndefined();
    expect((await confirm(u, s.requestId, await goodConfirm(u))).status).toBe(404);

    const u2 = await payoutReadyUser(t);
    const { body: s2 } = await start(u2);
    await t.db.run('UPDATE payout_account_requests SET expires_at = ?', new Date(Date.now() - 1000).toISOString());
    const expired = await confirm(u2, s2.requestId, await goodConfirm(u2));
    expect([expired.status, expired.body.error.code]).toEqual([410, 'request_expired']);
    expect(await banks(u2.accountId)).toHaveLength(0);
  });

  it('wrong authenticator codes count against the same lockout as signing in', async () => {
    const u = await payoutReadyUser(t);
    for (let round = 0; round < 1; round++) {
      const { body: s } = await start(u);
      for (let i = 0; i < 5; i++) await confirm(u, s.requestId, { emailCode: await payoutCode(t, u.email), totpCode: '000000' });
    }
    // 5 failures: the user is locked out for 15 minutes, for payout confirmations and for signing in
    const { body: s } = await start(u);
    const locked = await confirm(u, s.requestId, await goodConfirm(u));
    expect([locked.status, locked.body.error.code]).toEqual([429, 'account_locked']);
    expect(locked.headers['retry-after']).toBeTruthy();
    expect(await banks(u.accountId)).toHaveLength(0);
  });

  it('resend: 30 s cool-down, a new code replaces the old one, at most 5 sends', async () => {
    const u = await payoutReadyUser(t);
    const { body: s } = await start(u);
    const first = await payoutCode(t, u.email);
    const tooSoon = await u.c.post(`${START}/${s.requestId}/resend`);
    expect([tooSoon.status, tooSoon.body.error.code]).toEqual([429, 'rate_limited']);
    expect(Number(tooSoon.headers['retry-after'])).toBeGreaterThan(0);

    const back = () => t.db.run('UPDATE payout_account_requests SET last_sent_at = ?', new Date(Date.now() - 31_000).toISOString());
    await back();
    const again = await u.c.post(`${START}/${s.requestId}/resend`);
    expect(again.status).toBe(200);
    expect(again.body.requestId).toBe(s.requestId);
    let second = await payoutCode(t, u.email);
    if (second === first) {
      await back();
      await u.c.post(`${START}/${s.requestId}/resend`); // astronomically unlikely collision: send once more
      second = await payoutCode(t, u.email);
    }
    const old = await confirm(u, s.requestId, { emailCode: first, totpCode: await freshTotp(t, u.email, u.secret) });
    expect(old.status).toBe(400); // the first code no longer works
    expect((await confirm(u, s.requestId, { emailCode: second, totpCode: await freshTotp(t, u.email, u.secret) })).status).toBe(200);

    const u2 = await payoutReadyUser(t);
    const { body: s2 } = await start(u2);
    for (let i = 0; i < 4; i++) {
      await back();
      expect((await u2.c.post(`${START}/${s2.requestId}/resend`)).status).toBe(200);
    }
    await back();
    const capped = await u2.c.post(`${START}/${s2.requestId}/resend`);
    expect([capped.status, capped.body.error.code]).toEqual([410, 'request_expired']);
    expect(await requestRowFor(t, s2.requestId)).toBeUndefined();
  });

  it("another user's request id is a 404 on confirm and resend; a malformed one too", async () => {
    const a = await payoutReadyUser(t);
    const b = await payoutReadyUser(t);
    const { body: s } = await start(a);
    for (const r of [
      await confirm(b, s.requestId, { emailCode: await payoutCode(t, a.email), totpCode: await freshTotp(t, b.email, b.secret) }),
      await b.c.post(`${START}/${s.requestId}/resend`),
      await confirm(b, 'short', { emailCode: '123456', totpCode: '123456' }),
    ]) {
      expect(r.status).toBe(404);
    }
    expect(await requestRowFor(t, s.requestId)).toBeDefined(); // untouched
    expect((await confirm(a, s.requestId, await goodConfirm(a))).status).toBe(200);
  });

  it('a new request for the same currency replaces the previous one', async () => {
    const u = await payoutReadyUser(t);
    const first = (await start(u)).body;
    const second = (await start(u, { ...USD_BANK, accountNumber: '000999888777' })).body;
    expect(second.label).toBe('Account •••• 8777');
    expect(await requestRowFor(t, first.requestId)).toBeUndefined();
    expect(await requestRowFor(t, second.requestId)).toBeDefined();
    expect((await confirm(u, first.requestId, await goodConfirm(u))).status).toBe(404);
    expect((await confirm(u, second.requestId, await goodConfirm(u))).status).toBe(200);
    expect(await u.c.get('/api/payout-accounts').then((r) => r.body.data[0].label)).toBe('Account •••• 8777');
  });
});

describe('one payout account per currency', () => {
  it('blocks a second one in the same currency while one is in review or approved; another currency is free', async () => {
    const u = await payoutReadyUser(t);
    const id = await addPayoutAccount(t, u);
    const dup = await start(u, { ...USD_BANK, accountNumber: '000111222333' });
    expect([dup.status, dup.body.error.code]).toEqual([409, 'payout_account_exists']);
    expect(dup.body.error.message).toBe('You already have a USD payout account (in review). Remove it first to add another.');
    expect(await approvePayoutAccount(t.app.ctx, id, 'tester')).toBe(true);
    expect((await start(u, USD_BANK)).body.error.message).toMatch(/\(approved\)/);
    expect((await start(u, EUR_BANK)).status).toBe(201);
  });

  it('a rejected or a removed account frees the currency', async () => {
    const u = await payoutReadyUser(t);
    const id = await addPayoutAccount(t, u);
    expect(await rejectPayoutAccount(t.app.ctx, id, 'Name does not match', 'tester')).toBe(true);
    expect((await start(u)).status).toBe(201); // rejected does not block

    const v = await payoutReadyUser(t);
    const id2 = await addPayoutAccount(t, v);
    await reauth(v.c, v.password);
    expect((await v.c.post(`/api/payout-accounts/${id2}/remove`, { totpCode: await freshTotp(t, v.email, v.secret) })).status).toBe(200);
    expect((await start(v)).status).toBe(201);
  });

  it('the database refuses a second active account even if the application checks are bypassed (race safety)', async () => {
    const u = await payoutReadyUser(t);
    await addPayoutAccount(t, u);
    const row = (status: string, deleted: string | null) =>
      t.db.run(
        "INSERT INTO bank_accounts (id, account_id, currency, account_holder, details_enc, label, created_at, status, deleted_at) VALUES (?,?,'USD','X','v1.x','Account •••• 0000',?,?,?)",
        `bank_${Math.random().toString(36).slice(2)}`,
        u.accountId,
        new Date().toISOString(),
        status,
        deleted,
      );
    await expect(row('in_review', null)).rejects.toSatisfy(isUniqueViolation);
    await expect(row('approved', null)).rejects.toSatisfy(isUniqueViolation);
    await expect(row('rejected', null)).resolves.toBeDefined(); // rejected and removed ones do not count
    await expect(row('approved', new Date().toISOString())).resolves.toBeDefined();
  });

  it('two simultaneous confirmations of the same request create exactly one account', async () => {
    const u = await payoutReadyUser(t);
    const { body: s } = await start(u);
    const codes = await goodConfirm(u);
    const results = await Promise.all([confirm(u, s.requestId, codes), confirm(u, s.requestId, codes)]);
    expect(results.map((r) => r.status).filter((x) => x !== 200)).toHaveLength(1); // the loser is refused (request gone or code replayed)
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await banks(u.accountId)).toHaveLength(1);
  });

  it('the verification wizard obeys the same rule', async () => {
    const u = await signedUp(t);
    expect((await u.c.post('/api/kyc/bank-accounts', USD_BANK)).status).toBe(201);
    const dup = await u.c.post('/api/kyc/bank-accounts', { ...USD_BANK, accountNumber: '000111222333' });
    expect([dup.status, dup.body.error.code]).toEqual([409, 'payout_account_exists']);
  });
});

describe('removing a payout account', () => {
  it('needs the password, two-factor authentication and a valid authenticator code; then notifies the owner and frees the currency', async () => {
    const u = await payoutReadyUser(t);
    const id = await addPayoutAccount(t, u);
    await staleReauth();
    const noReauth = await u.c.post(`/api/payout-accounts/${id}/remove`, { totpCode: await freshTotp(t, u.email, u.secret) });
    expect([noReauth.status, noReauth.body.error.code]).toEqual([403, 'recent_auth_required']);
    await reauth(u.c, u.password);

    for (const bad of [{}, { totpCode: '123' }, { totpCode: await freshTotp(t, u.email, u.secret), x: 1 }]) {
      expect((await u.c.post(`/api/payout-accounts/${id}/remove`, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    const wrong = await u.c.post(`/api/payout-accounts/${id}/remove`, { totpCode: '000000' });
    expect([wrong.status, wrong.body.error.code]).toEqual([400, 'code_invalid']);
    expect(await banks(u.accountId)).toHaveLength(1);

    const code = await freshTotp(t, u.email, u.secret);
    const ok = await u.c.post(`/api/payout-accounts/${id}/remove`, { totpCode: code });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual([]);
    expect((await t.db.one<{ deleted_at: string }>('SELECT deleted_at FROM bank_accounts WHERE id = ?', id))!.deleted_at).toBeTruthy();
    // the same authenticator code cannot be used again
    const id2 = await addPayoutAccount(t, u);
    void id2;
    await t.db.run('UPDATE users SET mfa_last_step = ? WHERE email = ?', Math.floor(Date.now() / 30_000) + 1, u.email);
    const replay = await u.c.post(`/api/payout-accounts/${id2}/remove`, { totpCode: code });
    expect(replay.status).toBe(400);

    await settle();
    const removed = (await mailsTo(t, u.email)).find((m) => /payout account was removed/.test(m.subject))!;
    expect(removed.subject).toBe('Your USD payout account was removed');
    expect(removed.html).toContain('/email-logo.png');
    expect(removed.html).toContain('Account •••• 6789');
    expect(JSON.stringify(await auditMetas(u.accountId, 'payout_account.removed'))).toContain(id);
  });

  it('without two-factor authentication nothing can be removed here (403 mfa_required)', async () => {
    const u = await payoutReadyUser(t);
    const id = await addPayoutAccount(t, u);
    await t.db.run('UPDATE users SET mfa_enabled_at = NULL, mfa_secret_enc = NULL WHERE email = ?', u.email);
    await reauth(u.c, u.password);
    const r = await u.c.post(`/api/payout-accounts/${id}/remove`, { totpCode: '123456' });
    expect([r.status, r.body.error.code]).toEqual([403, 'mfa_required']);
  });

  it("another account's id is a 404 (also with valid codes), and a rejected account is only dismissed (password, no code, no notice)", async () => {
    const owner = await payoutReadyUser(t);
    const id = await addPayoutAccount(t, owner);
    const other = await payoutReadyUser(t);
    await reauth(other.c, other.password);
    const r = await other.c.post(`/api/payout-accounts/${id}/remove`, { totpCode: await freshTotp(t, other.email, other.secret) });
    expect(r.status).toBe(404);
    expect(await banks(owner.accountId)).toHaveLength(1);

    await rejectPayoutAccount(t.app.ctx, id, 'Name does not match', 'tester');
    await reauth(owner.c, owner.password);
    const before = (await mailsTo(t, owner.email)).length;
    expect((await owner.c.post(`/api/payout-accounts/${id}/remove`, {})).status).toBe(200);
    await settle();
    expect((await mailsTo(t, owner.email)).filter((m) => /was removed/.test(m.subject))).toHaveLength(0);
    expect((await mailsTo(t, owner.email)).length).toBeGreaterThanOrEqual(before);
  });
});

describe('review: approve / reject (staff tool and dev routes)', () => {
  it('only an account in review can be decided; repeating a decision is a no-op; decisions are audited and e-mailed (branded)', async () => {
    const u = await payoutReadyUser(t);
    const id = await addPayoutAccount(t, u);
    expect(await approvePayoutAccount(t.app.ctx, id, 'staff_1')).toBe(true);
    expect(await approvePayoutAccount(t.app.ctx, id, 'staff_2')).toBe(false); // idempotent
    await expect(rejectPayoutAccount(t.app.ctx, id, 'x', 'staff_2')).rejects.toThrow(/in review/);
    const row = (await t.db.one<{ status: string; reviewed_by: string; reviewed_at: string }>(
      'SELECT status, reviewed_by, reviewed_at FROM bank_accounts WHERE id = ?',
      id,
    ))!;
    expect(row).toMatchObject({ status: 'approved', reviewed_by: 'staff_1', reviewed_at: expect.any(String) });
    await settle();
    const mail = (await mailsTo(t, u.email)).find((m) => /payout account is approved/.test(m.subject))!;
    expect(mail.html).toContain('/email-logo.png');
    expect(await auditMetas(u.accountId, 'payout_account.approved')).toHaveLength(1);

    const v = await payoutReadyUser(t);
    const id2 = await addPayoutAccount(t, v);
    expect(await rejectPayoutAccount(t.app.ctx, id2, 'The holder name does not match the business', 'staff_1')).toBe(true);
    expect(await rejectPayoutAccount(t.app.ctx, id2, 'again', 'staff_1')).toBe(false);
    await expect(approvePayoutAccount(t.app.ctx, id2, 'staff_1')).rejects.toThrow(/in review/);
    await expect(approvePayoutAccount(t.app.ctx, 'bank_missing', 'staff_1')).rejects.toThrow(/not found/i);
    await settle();
    const rej = (await mailsTo(t, v.email)).find((m) => /was not approved/.test(m.subject))!;
    expect(rej.html).toContain('The holder name does not match the business');
    expect(rej.body).toContain('The holder name does not match the business');
    const list = await v.c.get('/api/payout-accounts');
    expect(list.body.data[0]).toMatchObject({ status: 'rejected', rejectionReason: 'The holder name does not match the business' });
  });

  it("dev routes drive the same flow for the caller's own accounts only", async () => {
    const u = await payoutReadyUser(t);
    const id = await addPayoutAccount(t, u);
    const other = await payoutReadyUser(t);
    expect((await other.c.post(`/api/dev/payout-accounts/${id}/approve`)).status).toBe(404);
    expect((await other.c.post(`/api/dev/payout-accounts/${id}/reject`, { reason: 'x' })).status).toBe(404);
    expect((await banks(u.accountId))[0]!.status).toBe('in_review');
    const ok = await u.c.post(`/api/dev/payout-accounts/${id}/approve`);
    expect(ok.status).toBe(200);
    expect(ok.body.data[0].status).toBe('approved');
    expect((await t.db.one<{ reviewed_by: string }>('SELECT reviewed_by FROM bank_accounts WHERE id = ?', id))!.reviewed_by).toBe('dev');
    expect((await u.c.post(`/api/dev/payout-accounts/${id}/reject`, {})).status).toBe(409);
    expect((await u.c.post(`/api/dev/payout-accounts/${id}/reject`, { reason: 1 })).status).toBe(400);
  });

  it('the dev routes are not registered in production', async () => {
    const prod = await makeApp(prodEnv({ APP_ORIGIN: 'https://app.example.com' }), { mailer: { send: async () => undefined } });
    try {
      const r = await prod.app.inject({
        method: 'POST',
        url: '/api/dev/payout-accounts/bank_x/approve',
        headers: { origin: 'https://app.example.com' },
      });
      expect(r.statusCode).toBe(404);
    } finally {
      await prod.app.close();
    }
  });
});

describe('live payouts only go to an approved account', () => {
  async function liveUser() {
    const u = await payoutReadyUser(t);
    await addLedger(t, u.accountId, 'live', 'USD', 500_000);
    return u;
  }
  const live = { mode: 'live', currency: 'USD', amount: 10_000 };

  it('none / in review / rejected are refused with the right code; approved works and uses that account; test mode is unaffected', async () => {
    const u = await liveUser();
    await reauth(u.c, u.password);
    const none = await u.c.post('/api/payouts', live);
    expect([none.status, none.body.error.code]).toEqual([409, 'conflict']);
    expect(none.body.error.message).toMatch(/Add a USD payout account/);

    const id = await addPayoutAccount(t, u);
    await reauth(u.c, u.password);
    const review = await u.c.post('/api/payouts', live);
    expect([review.status, review.body.error.code]).toEqual([409, 'payout_account_not_approved']);
    expect(review.body.error.message).toMatch(/still in review/);
    const rd = await u.c.get('/api/payouts/readiness?mode=live&currency=USD');
    expect(rd.body.canPayout).toBe(false);
    expect(rd.body.requirements.find((r: { id: string }) => r.id === 'bank_account')).toMatchObject({ met: false });
    expect(rd.body.bankAccount).toMatchObject({ id, status: 'in_review', rejectionReason: null });

    await rejectPayoutAccount(t.app.ctx, id, 'IBAN belongs to someone else', 'staff');
    const rej = await u.c.post('/api/payouts', live);
    expect([rej.status, rej.body.error.code]).toEqual([409, 'payout_account_not_approved']);
    expect(rej.body.error.message).toMatch(/IBAN belongs to someone else/);
    expect((await u.c.get('/api/payouts/readiness?mode=live&currency=USD')).body.bankAccount).toMatchObject({
      status: 'rejected',
      rejectionReason: 'IBAN belongs to someone else',
    });

    // a new account, approved: green and the payout goes to it
    const id2 = await addPayoutAccount(t, u, { ...USD_BANK, accountNumber: '000555666777' });
    await approvePayoutAccount(t.app.ctx, id2, 'staff');
    const rd2 = await u.c.get('/api/payouts/readiness?mode=live&currency=USD');
    expect(rd2.body).toMatchObject({ canPayout: true, bankAccount: { id: id2, status: 'approved' } });
    await reauth(u.c, u.password);
    const ok = await u.c.post('/api/payouts', live);
    expect(ok.status).toBe(201);
    expect(ok.body.destination).toBe('Account •••• 6777');

    // test mode never cares
    await addLedger(t, u.accountId, 'test', 'USD', 100_000);
    expect((await u.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 5_000 })).status).toBe(201);
  });

  it('a removed account can not receive new live payouts', async () => {
    const u = await liveUser();
    const id = await addPayoutAccount(t, u);
    await approvePayoutAccount(t.app.ctx, id, 'staff');
    await reauth(u.c, u.password);
    expect((await u.c.post('/api/payouts', live)).status).toBe(201);
    expect((await u.c.post(`/api/payout-accounts/${id}/remove`, { totpCode: await freshTotp(t, u.email, u.secret) })).status).toBe(200);
    const after = await u.c.post('/api/payouts', live);
    expect([after.status, after.body.error.code]).toEqual([409, 'conflict']);
    // the payout that was already requested is untouched (its funds left the ledger when it was created)
    expect(await t.db.all('SELECT 1 FROM payouts WHERE account_id = ?', u.accountId)).toHaveLength(1);
  });
});

describe('KYC approval and the wizard path', () => {
  it('approving the business approves the accounts added in the wizard, in the same transaction; a rejected one stays rejected', async () => {
    const u = await signedUp(t);
    const accountId = u.session.account.id as string;
    await u.c.post('/api/kyc/bank-accounts', USD_BANK);
    await u.c.post('/api/kyc/bank-accounts', EUR_BANK);
    expect((await banks(accountId)).map((b) => b.status)).toEqual(['in_review', 'in_review']);
    const eur = (await banks(accountId)).find((b) => b.currency === 'EUR')!.id;
    await rejectPayoutAccount(t.app.ctx, eur, 'Not accepted', 'staff');
    await verifyEmail(t, u.email);
    const { approveKyc } = await import('../src/modules/kyc/service.js');
    expect(await approveKyc(t.app.ctx, accountId, 'review')).toBe(true);
    expect((await banks(accountId)).map((b) => [b.currency, b.status]).sort()).toEqual([
      ['EUR', 'rejected'],
      ['USD', 'approved'],
    ]);
    expect(
      (await t.db.one<{ reviewed_by: string }>(
        "SELECT reviewed_by FROM bank_accounts WHERE account_id = ? AND currency = 'USD'",
        accountId,
      ))!.reviewed_by,
    ).toBe('kyc');
    expect(await approveKyc(t.app.ctx, accountId, 'review')).toBe(false);
    const state = await u.c.get('/api/kyc');
    expect(state.body.bankAccounts.map((b: { status: string }) => b.status).sort()).toEqual(['approved', 'rejected']);
    expect(state.body.steps.payout).toBe(true);
  });

  it('nothing else can create or change a bank account: the wizard is closed after approval and every other route is absent', async () => {
    const u = await payoutReadyUser(t);
    for (const [m, url] of [
      ['POST', '/api/kyc/bank-accounts'],
      ['POST', '/api/payout-accounts'],
      ['PUT', '/api/payout-accounts/bank_x'],
      ['PATCH', '/api/payout-accounts/bank_x'],
      ['POST', '/api/bank-accounts'],
    ] as const) {
      const r = await u.c.req(m, url, USD_BANK);
      expect([404, 405, 409], `${m} ${url}`).toContain(r.status);
    }
    expect(await banks(u.accountId)).toHaveLength(0);
    void addApprovedBank;
  });
});

describe('rate limits', () => {
  it('start 10/h, confirm 15 per 15 min, resend 10/h, remove 10/h (per IP, standard envelope)', async () => {
    const dev = await makeApp({ NODE_ENV: 'development', LOG_LEVEL: 'silent' });
    try {
      const u = await payoutReadyUser(dev);
      const post = (url: string) => u.c.post(url, {});
      for (let i = 0; i < 10; i++) expect((await post(START)).status).toBeLessThan(500);
      const s = await post(START);
      expect([s.status, s.body.error.code]).toEqual([429, 'rate_limited']);
      for (let i = 0; i < 15; i++) expect((await post(`${START}/abcdefghijklmnopqrstuvwxyz/confirm`)).status).toBe(400);
      expect((await post(`${START}/abcdefghijklmnopqrstuvwxyz/confirm`)).status).toBe(429);
      for (let i = 0; i < 10; i++) expect((await post(`${START}/abcdefghijklmnopqrstuvwxyz/resend`)).status).toBe(404);
      expect((await post(`${START}/abcdefghijklmnopqrstuvwxyz/resend`)).status).toBe(429);
      for (let i = 0; i < 10; i++) expect((await post('/api/payout-accounts/bank_unknown/remove')).status).toBeLessThan(500);
      expect((await post('/api/payout-accounts/bank_unknown/remove')).status).toBe(429);
    } finally {
      await dev.app.close();
    }
  });
});
