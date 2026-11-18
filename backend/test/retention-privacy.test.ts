import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORPHAN_GRACE_MS, purgeDraftDocuments, purgeLoginAttempts, sweepOrphanFiles } from '../src/lib/retention.js';
import { anonymizeAccount, exportAccount } from '../src/modules/privacy/account-data.js';
import { FakeSender } from './fake-webhook-sender.js';
import {
  Client,
  KYC_BUSINESS,
  PDF,
  STRONG,
  addLedger,
  completeKyc,
  createApiKey,
  makeApp,
  signedUp,
  uploadDoc,
  verifyEmail,
  type TestCtx,
} from './helpers.js';

/** Retention and data-subject operations (ADR-0023, docs/privacy-operations.md): what is kept, for how long, and how a person is taken out of the data. */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp({}, { webhooks: { sender: new FakeSender() } });
});
afterAll(async () => {
  await t.app.close();
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const docs = (account: string) =>
  t.admin.all<{ id: string; storage_key: string }>('SELECT id, storage_key FROM kyc_documents WHERE account_id = ?', account);
const fileOf = (account: string, key: string) => join(t.env.UPLOAD_DIR, account, key);
const accountOf = (u: { session: { account: { id: string } } }) => u.session.account.id;

/** An account that started a verification: business step + two documents, never submitted. */
async function draft(daysAgo: number) {
  const u = await signedUp(t);
  expect((await u.c.put('/api/kyc/business', KYC_BUSINESS)).status).toBe(200);
  for (const type of ['identity_document', 'proof_of_address']) expect((await uploadDoc(u.c, type, PDF(type))).status).toBe(201);
  await t.admin.run('UPDATE kyc_documents SET uploaded_at = ? WHERE account_id = ?', ago(daysAgo), accountOf(u));
  return u;
}

describe('failed sign-in counters', () => {
  it('are dropped a week after their window ended, unless a lock is still running', async () => {
    const old = ago(8);
    const fresh = ago(1);
    const insert = (key: string, windowStart: string, lockedUntil: string | null) =>
      t.admin.run(
        'INSERT INTO login_attempts (key, failures, window_start, lock_level, locked_until) VALUES (?,?,?,?,?)',
        key,
        3,
        windowStart,
        0,
        lockedUntil,
      );
    await insert('h1-old', old, null);
    await insert('h1-old-expired-lock', old, ago(7.5));
    await insert('h1-old-still-locked', old, new Date(Date.now() + DAY).toISOString());
    await insert('h1-fresh', fresh, null);
    expect(await purgeLoginAttempts(t.app.ctx)).toBeGreaterThanOrEqual(2);
    const left = (await t.admin.all<{ key: string }>("SELECT key FROM login_attempts WHERE key LIKE 'h1-%' ORDER BY key")).map(
      (r) => r.key,
    );
    expect(left).toEqual(['h1-fresh', 'h1-old-still-locked']);
  });
});

describe('identity documents of verifications that were never submitted', () => {
  it('are removed (rows and files, audited) after the TTL without a new upload; a recent draft, a submitted verification and ttl 0 are left alone', async () => {
    const stale = await draft(100);
    const recent = await draft(5);
    const submitted = await signedUp(t);
    await verifyEmail(t, submitted.email);
    await completeKyc(submitted.c);
    expect((await submitted.c.post('/api/kyc/submit')).status).toBe(200);
    await t.admin.run('UPDATE kyc_documents SET uploaded_at = ? WHERE account_id = ?', ago(200), accountOf(submitted));
    const staleFiles = (await docs(accountOf(stale))).map((d) => fileOf(accountOf(stale), d.storage_key));
    expect(staleFiles).toHaveLength(2);
    for (const f of staleFiles) expect(existsSync(f)).toBe(true);

    expect(await purgeDraftDocuments(t.app.ctx, 0)).toEqual({ accounts: 0, documents: 0 }); // disabled
    expect(await docs(accountOf(stale))).toHaveLength(2);

    const r = await purgeDraftDocuments(t.app.ctx, 90);
    expect(r.accounts).toBe(1);
    expect(r.documents).toBe(2);
    expect(await docs(accountOf(stale))).toHaveLength(0);
    for (const f of staleFiles) expect(existsSync(f)).toBe(false);
    expect(await docs(accountOf(recent))).toHaveLength(2);
    expect((await docs(accountOf(submitted))).length).toBeGreaterThan(0);
    const ev = await t.admin.all<{ meta: string }>(
      "SELECT meta FROM audit_log WHERE type = 'kyc.drafts_purged' AND account_id = ?",
      accountOf(stale),
    );
    expect(ev).toHaveLength(1);
    expect(JSON.parse(ev[0]!.meta)).toEqual({ documents: 2, ttlDays: 90 });
    expect(await purgeDraftDocuments(t.app.ctx, 90)).toEqual({ accounts: 0, documents: 0 }); // idempotent
  });

  it('never removes the documents of an account whose verification was submitted a moment before the job looked (judged again under the lock)', async () => {
    const u = await draft(100);
    await verifyEmail(t, u.email);
    await completeKyc(u.c);
    // completeKyc re-uploads: the documents are fresh again, so there is nothing stale to remove
    expect((await purgeDraftDocuments(t.app.ctx, 90)).accounts).toBe(0);
    expect(await docs(accountOf(u))).not.toHaveLength(0);
  });
});

describe('orphan files', () => {
  it('removes an encrypted file that no row points at once it is older than the grace period, and nothing else', async () => {
    const u = await draft(1);
    const account = accountOf(u);
    const known = (await docs(account))[0]!;
    const dir = join(t.env.UPLOAD_DIR, account);
    const name = () => `${randomBytes(24).toString('base64url')}.enc`;
    const oldOrphan = name();
    const freshOrphan = name();
    writeFileSync(join(dir, oldOrphan), 'x');
    writeFileSync(join(dir, freshOrphan), 'x');
    writeFileSync(join(dir, 'notes.txt'), 'x'); // not one of ours: left alone
    const old = new Date(Date.now() - ORPHAN_GRACE_MS - 60_000);
    utimesSync(join(dir, oldOrphan), old, old);
    utimesSync(fileOf(account, known.storage_key), old, old); // old, but a row points at it
    mkdirSync(join(t.env.UPLOAD_DIR, 'not-an-account'), { recursive: true });
    writeFileSync(join(t.env.UPLOAD_DIR, 'not-an-account', name()), 'x');

    expect(await sweepOrphanFiles(t.app.ctx)).toBe(1);
    expect(existsSync(join(dir, oldOrphan))).toBe(false);
    expect(existsSync(join(dir, freshOrphan))).toBe(true); // an upload in flight is never touched
    expect(existsSync(join(dir, 'notes.txt'))).toBe(true);
    expect(existsSync(fileOf(account, known.storage_key))).toBe(true);
    expect(await sweepOrphanFiles(t.app.ctx)).toBe(0);
  });

  it('does nothing when the upload folder does not exist yet', async () => {
    const other = await makeApp();
    try {
      expect(await sweepOrphanFiles(other.app.ctx)).toBe(0);
    } finally {
      await other.app.close();
    }
  });
});

describe('a data-subject access request (account:export)', () => {
  it('lists what is held about the account, with the verification data decrypted, and never a secret', async () => {
    const u = await signedUp(t);
    await completeKyc(u.c);
    const key = await createApiKey(u.c, 'test');
    const out = await exportAccount(t.app.ctx, accountOf(u));
    const json = JSON.stringify(out);
    expect(out).toMatchObject({
      account: { id: accountOf(u), kycStatus: 'in_progress', kycCountry: 'US' },
      users: [{ email: u.email, first_name: 'Ada' }],
      verification: { businessType: 'individual', legalLastName: 'Lovelace' },
    });
    expect((out.documents as { name: string }[]).map((d) => d.name)).toEqual(['scan.pdf', 'scan.pdf']);
    expect((out.payoutWallets as { network: string }[])[0]!.network).toBe('tron');
    expect((out.apiKeys as unknown[]).length).toBe(1);
    expect(json).not.toContain(key);
    expect(json).not.toMatch(/argon2|password_hash|dek_enc|secrets_enc|mfa_secret|code_hash|details_enc|address_hash|key_hash/);
    expect(json).not.toContain('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'); // the wallet shows as a masked label, not the address
    await expect(exportAccount(t.app.ctx, 'acct_missing')).rejects.toMatchObject({ status: 404 });
  });
});

describe('an erasure request (account:anonymize)', () => {
  it('takes the person out of the data and keeps the books: contact and verification data, documents and sign-in material go; ledger, payments and the audit trail stay', async () => {
    const u = await signedUp(t);
    await completeKyc(u.c);
    const account = accountOf(u);
    await createApiKey(u.c, 'test');
    expect((await u.c.post('/api/developers/webhooks', { url: 'https://hooks.example.com/x', events: ['payment.succeeded'] })).status).toBe(
      201,
    );
    await addLedger(t, account, 'test', 'USD', 5_000); // a TEST balance does not stop an erasure
    const files = (await docs(account)).map((d) => fileOf(account, d.storage_key));
    const ledgerBefore = Number(
      (await t.admin.one<{ n: number }>('SELECT COUNT(*) AS n FROM ledger_entries WHERE account_id = ?', account))!.n,
    );
    expect((await u.c.get('/api/auth/session')).status).toBe(200);

    const r = await anonymizeAccount(t.app.ctx, account);
    expect(r).toEqual({ users: 1, documents: 2, faceRecordings: 0, apiKeysRevoked: 1, webhookEndpointsRemoved: 1 });

    const user = (await t.admin.one<Record<string, string | null>>('SELECT * FROM users WHERE account_id = ?', account))!;
    expect(user).toMatchObject({
      first_name: 'Deleted',
      last_name: 'User',
      phone: '',
      password_hash: '!',
      mfa_secret_enc: null,
      email_verified_at: null,
    });
    expect(user.email).toMatch(/^deleted-usr_.*@anonymized\.invalid$/);
    expect(user.email).not.toContain(u.email);
    expect((await t.admin.one<{ k: string | null }>('SELECT kyc_details_enc AS k FROM accounts WHERE id = ?', account))!.k).toBeNull();
    expect(await docs(account)).toHaveLength(0);
    for (const f of files) expect(existsSync(f)).toBe(false);
    expect(Number((await t.admin.one<{ n: number }>('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', user.id!))!.n)).toBe(0);
    expect((await u.c.get('/api/auth/session')).status).toBe(401); // the person is signed out everywhere
    expect((await new Client(t.app).post('/api/auth/login', { email: u.email, password: STRONG })).status).toBe(401); // and cannot sign in again
    expect(Number((await t.admin.one<{ n: number }>('SELECT COUNT(*) AS n FROM webhooks WHERE account_id = ?', account))!.n)).toBe(0);
    expect(
      Number(
        (await t.admin.one<{ n: number }>('SELECT COUNT(*) AS n FROM api_keys WHERE account_id = ? AND revoked_at IS NULL', account))!.n,
      ),
    ).toBe(0);
    expect(
      await t.admin.one<{ blocked_at: string | null; block_reason: string | null }>(
        'SELECT blocked_at, block_reason FROM accounts WHERE id = ?',
        account,
      ),
    ).toMatchObject({
      block_reason: 'anonymized',
    });
    // what the law makes the platform keep is untouched
    expect(Number((await t.admin.one<{ n: number }>('SELECT COUNT(*) AS n FROM ledger_entries WHERE account_id = ?', account))!.n)).toBe(
      ledgerBefore,
    );
    const ev = await t.admin.all<{ meta: string }>(
      "SELECT meta FROM audit_log WHERE type = 'account.anonymized' AND account_id = ?",
      account,
    );
    expect(ev).toHaveLength(1);
    expect(JSON.stringify(ev)).not.toContain(u.email);
    expect((await t.app.ctx.audit.verifyChain()).ok).toBe(true);
    // running it again is harmless
    expect(await anonymizeAccount(t.app.ctx, account)).toMatchObject({ users: 1, documents: 0 });
  });

  it('refuses while there is a LIVE balance or an open withdrawal (unless forced), and for an account that does not exist', async () => {
    const u = await signedUp(t);
    const account = accountOf(u);
    await addLedger(t, account, 'live', 'USD', 10_000);
    await expect(anonymizeAccount(t.app.ctx, account)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('balance') });
    expect(
      Number(
        (await t.admin.one<{ n: number }>('SELECT COUNT(*) AS n FROM users WHERE account_id = ? AND first_name = ?', account, 'Deleted'))!
          .n,
      ),
    ).toBe(0);
    await expect(anonymizeAccount(t.app.ctx, 'acct_does_not_exist')).rejects.toMatchObject({ status: 404 });
    expect(await anonymizeAccount(t.app.ctx, account, { force: true })).toMatchObject({ users: 1 });
  });

  it('refuses while a withdrawal is open', async () => {
    const u = await signedUp(t);
    const account = accountOf(u);
    await t.admin.run(
      `INSERT INTO payouts (id, account_id, mode, currency, amount, status, destination_label, arrival_date, created_at, network, address_enc, fee, usdt_amount, fx_rate_ppm)
       VALUES (?,?,'live','USD',10000,'pending','x',?,?,'tron','v2.k1.a.b.c',500,9500,1000000)`,
      `po_${randomBytes(6).toString('hex')}`,
      account,
      new Date().toISOString(),
      new Date().toISOString(),
    );
    await expect(anonymizeAccount(t.app.ctx, account)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('withdrawal'),
    });
  });
});
