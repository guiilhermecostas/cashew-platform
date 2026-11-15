import { createHash, randomBytes } from 'node:crypto';
import { authenticator } from 'otplib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptField, encryptField, sha256 } from '../src/lib/crypto.js';
import type { Db } from '../src/db/client.js';
import { SessionService, type SessionRow } from '../src/lib/session.js';
import { AcquirerStore } from '../src/modules/acquirer/store.js';
import { addApprovedWallet, Client, KYC_BUSINESS, makeApp, PDF, reauth, signedUp, uploadDoc, type TestCtx } from './helpers.js';

/**
 * Independent database + cryptography audit (AUDIT-DB-xx).
 *
 * Every test below was written as `it.fails` while the weakness existed (the body asserts the SAFE behaviour). The weaknesses are fixed (migrations
 * 0011 + 0013, ADR-0023 / ADR-0024), the markers are gone, and these tests stay as regression guards. Deeper coverage: db-integrity, audit-chain,
 * crypto-keyring, crypto-reencrypt and retention-privacy tests.
 */
let t: TestCtx;
let u: Awaited<ReturnType<typeof signedUp>>;
let accountId: string;
beforeAll(async () => {
  t = await makeApp();
  u = await signedUp(t);
  accountId = u.session.account.id as string;
});
afterAll(async () => {
  await t.app.close();
});

const NOW = () => new Date().toISOString();
const key = randomBytes(32);

describe('database layer: what the application role can still do', () => {
  it('AUDIT-DB-01: the frozen columns of a payout (amount, fee, usdt_amount, fx rate, network, destination) can be rewritten by cashew_app', async () => {
    const id = `po_audit_${randomBytes(6).toString('hex')}`;
    await t.admin.run(
      `INSERT INTO payouts (id, account_id, mode, currency, amount, status, destination_label, arrival_date, created_at, network, address_enc, fee, usdt_amount, fx_rate_ppm)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      accountId,
      'live',
      'USD',
      10_000,
      'pending',
      'TR7NHq…j6t',
      NOW(),
      NOW(),
      'tron',
      'v1.x.y.z',
      500,
      9_500,
      1_000_000,
    );
    // SAFE behaviour: a trigger refuses any change of the snapshot taken when the withdrawal was requested (only status / tx_hash / processed_* may change).
    await expect(
      t.db.run(
        'UPDATE payouts SET amount = 1, fee = 0, usdt_amount = 999999999, fx_rate_ppm = 9999999, network = ? WHERE id = ?',
        'ethereum',
        id,
      ),
    ).rejects.toThrow();
  });

  it('AUDIT-DB-02: cashew_app can INSERT any ledger credit (type adjustment, or a payment credit with no payment behind it)', async () => {
    const insert = (type: string, ref: string) =>
      t.db.run(
        'INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,?,?,?,?)',
        accountId,
        'live',
        'USD',
        900_000_000,
        type,
        ref,
        NOW(),
        NOW(),
      );
    // SAFE behaviour: the database only accepts a credit that a succeeded payment of the same account, amount and mode explains (trigger / FK on ref_id);
    // 'adjustment' is never written by the application and would need a different, staff-only path.
    const results = await Promise.allSettled([insert('adjustment', 'minted'), insert('payment', 'pay_does_not_exist')]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  });

  it('AUDIT-DB-03: the encrypted address and its HMAC of a payout wallet can be swapped in place by cashew_app', async () => {
    const w = await addApprovedWallet(t, accountId);
    // SAFE behaviour: details_enc / address_hash / network / account_id are immutable once the row exists (trigger); a wallet is replaced by a new row.
    await expect(
      t.db.run('UPDATE bank_accounts SET details_enc = ?, address_hash = ? WHERE id = ?', 'v1.a.b.c', sha256('another'), w.id),
    ).rejects.toThrow();
  });

  it('AUDIT-DB-04: the audit hash chain is an UNKEYED sha256, so whoever can INSERT can append a forged entry that verifies', async () => {
    await t.app.ctx.audit.record('login.success', { accountId, userId: u.session.user.id });
    const prev = (await t.db.one<{ hash: string }>('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1'))!.hash;
    const ts = NOW();
    const type = 'admin.kyc.approved';
    const meta = JSON.stringify({ staffId: 'stf_forged', accountId });
    // the old algorithm of lib/audit.ts: nothing secret is involved, anybody who read one row of the table could do this
    const hash = createHash('sha256').update([prev, ts, '', '', type, '', '', meta].join('|')).digest('hex');
    // SAFE behaviour: the database refuses a row that goes back to the unkeyed algorithm, and the chain is an HMAC the database never sees
    await expect(
      t.db.run(
        'INSERT INTO audit_log (ts, account_id, user_id, type, ip, user_agent, meta, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?)',
        ts,
        null,
        null,
        type,
        null,
        null,
        meta,
        prev,
        hash,
      ),
    ).rejects.toMatchObject({ code: '23514' });
    expect((await t.app.ctx.audit.verifyChain()).ok).toBe(true);
  });

  it('AUDIT-DB-09: a malformed TEXT timestamp makes a session fail OPEN (it never expires and is never idle-revoked)', async () => {
    const s = await t.app.sessions.create(u.session.user.id, null, null);
    // SAFE behaviour (1): a CHECK keeps junk out of the column, even for the owner role
    await expect(t.admin.run("UPDATE sessions SET expires_at = 'garbage' WHERE id = ?", sha256(s.token))).rejects.toMatchObject({
      code: '23514',
    });
    // SAFE behaviour (2): should junk get in anyway (a restore, a bypass of the constraint), the session counts as expired
    const row = (await t.db.one<SessionRow>('SELECT * FROM sessions WHERE id = ?', sha256(s.token)))!;
    const revoked: string[] = [];
    const fake = {
      one: async (sql: string) => (sql.includes('FROM sessions') ? { ...row, expires_at: 'garbage', last_seen_at: 'garbage' } : undefined),
      run: async (_sql: string, ...p: unknown[]) => void revoked.push(String(p[1])),
    } as unknown as Db;
    expect(await new SessionService(fake).resolve(s.token)).toBeNull();
    expect(revoked).toContain(sha256(s.token));
    expect(await t.app.sessions.resolve(s.token)).not.toBeNull(); // the real row is untouched and still valid
  });

  it('AUDIT-DB-11: the Data API roles keep USAGE on schema public and any FUTURE function is executable by PUBLIC (hence by anon)', async () => {
    await t.admin.run('CREATE OR REPLACE FUNCTION public.audit_probe() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$');
    try {
      const r = (await t.admin.one<{ usage: boolean; run: boolean }>(
        "SELECT has_schema_privilege('anon', 'public', 'USAGE') AS usage, has_function_privilege('anon', 'public.audit_probe()', 'EXECUTE') AS run",
      ))!;
      // SAFE behaviour: anon / authenticated cannot even resolve names in public, and new functions are not executable by PUBLIC by default
      // (ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, run by the admin role that creates objects).
      expect(r).toEqual({ usage: false, run: false });
    } finally {
      await t.admin.run('DROP FUNCTION IF EXISTS public.audit_probe()');
    }
  });
});

describe('cryptography and secrets at rest', () => {
  it('AUDIT-DB-05: MFA backup codes are stored as an unsalted, unkeyed SHA-256 of a ~50-bit code (one GPU pass cracks every user from a dump)', async () => {
    await reauth(u.c, u.password);
    const setup = await u.c.post('/api/account/mfa/setup');
    const enable = await u.c.post('/api/account/mfa/enable', { code: authenticator.generate(setup.body.secret) });
    expect(enable.status).toBe(200);
    const codes = enable.body.backupCodes as string[];
    const stored = (
      await t.db.all<{ code_hash: string }>('SELECT code_hash FROM mfa_backup_codes WHERE user_id = ?', u.session.user.id)
    ).map((r) => r.code_hash);
    expect(stored).toHaveLength(codes.length);
    // SAFE behaviour: HMAC-SHA256 under a server-side key (HKDF subkey), so a database dump alone cannot be attacked offline.
    for (const c of codes) expect(stored).not.toContain(sha256(c));
  });

  it('AUDIT-DB-06: decryptField accepts a TRUNCATED AES-GCM tag (4 bytes) and any IV length: forgery cost drops from 2^128 to 2^32', () => {
    const k = randomBytes(32);
    const [v, iv, tag, ct] = encryptField(k, 'tron-address', 'bank:bank_x').split('.') as [string, string, string, string];
    const short = Buffer.from(tag, 'base64url').subarray(0, 4).toString('base64url');
    // SAFE behaviour: createDecipheriv(..., { authTagLength: 16 }) and an explicit check that the IV is 12 bytes and the tag 16 bytes.
    expect(() => decryptField(k, [v, iv, short, ct].join('.'), 'bank:bank_x')).toThrow();
  });

  it('AUDIT-DB-07: the ciphertext carries no key id, so two keys cannot coexist and rotation needs a flag day', () => {
    const parts = encryptField(key, 'x', 'a').split('.');
    // SAFE behaviour: `v2.<kid>.<iv>.<tag>.<ct>` (version, key id, nonce, tag, ciphertext); decryption picks the key by id from a keyring.
    expect(parts.length).toBeGreaterThanOrEqual(5);
  });

  it('AUDIT-DB-08: an empty string encrypted with encryptField can never be decrypted again', () => {
    // SAFE behaviour: round trip for every string (the `!ct` check in decryptField rejects the empty ciphertext segment).
    expect(decryptField(key, encryptField(key, '', 'a'), 'a')).toBe('');
  });

  it('AUDIT-DB-10: login_attempts keys are an unsalted sha256 of the e-mail: a dump confirms which known addresses were ever tried', async () => {
    const email = `probe-${randomBytes(4).toString('hex')}@example.com`;
    const c = new Client(t.app);
    const r = await c.post('/api/auth/login', { email, password: 'definitely-not-the-password-1' });
    expect(r.status).toBe(401);
    const keys = (await t.db.all<{ key: string }>('SELECT key FROM login_attempts')).map((k) => k.key);
    // SAFE behaviour: key = HMAC(server subkey, 'login:' + email), so a dump of the table (or of audit meta.emailHash) is not a membership oracle.
    expect(keys).not.toContain(sha256(`login:${email}`));
  });

  it('AUDIT-DB-12: kyc_documents.sha256 is an unkeyed digest of the plaintext identity document (a known file can be confirmed from a dump)', async () => {
    const c = u.c;
    expect((await c.put('/api/kyc/business', KYC_BUSINESS)).status).toBe(200);
    const file = PDF(`audit-${randomBytes(4).toString('hex')}`);
    expect((await uploadDoc(c, 'identity_document', file)).status).toBe(201);
    const row = (await t.db.one<{ sha256: string }>(
      'SELECT sha256 FROM kyc_documents WHERE account_id = ? AND type = ?',
      accountId,
      'identity_document',
    ))!;
    // SAFE behaviour: no digest of the plaintext at all (the AES-GCM tag already proves integrity), or an HMAC under a server subkey.
    expect(row.sha256).not.toBe(sha256(file));
  });

  it('AUDIT-DB-13: the acquirer ciphertext is not bound to its version: a restored OLD row decrypts, so a revoked Stripe key comes back to life', async () => {
    const store = new AcquirerStore(t.db, t.env.encryptionKey);
    const meta = { providerAccount: null, verifiedAt: null, staffId: 'stf_audit', now: NOW() };
    await store.put('stripe', 'test', { secrets: { secretKey: 'sk_test_OLD_revoked_key' }, publicFields: {}, hints: {} }, meta);
    const old = (await store.get('stripe', 'test'))!.secrets_enc;
    await store.put('stripe', 'test', { secrets: { secretKey: 'sk_test_NEW_current_key' }, publicFields: {}, hints: {} }, meta);
    // an attacker who can write the table (or a restored backup) puts the old ciphertext back; `version` stays at 2
    await t.admin.run("UPDATE acquirer_credentials SET secrets_enc = ? WHERE provider = 'stripe' AND mode = 'test'", old);
    const row = (await store.get('stripe', 'test'))!;
    // SAFE behaviour: AAD = `acquirer:<provider>:<mode>:<version>` (re-encrypted on every write), so the stale blob fails authentication.
    expect(() => store.open(row)).toThrow();
  });
});
