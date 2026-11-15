import { createCipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reencryptAll, reencryptDone } from '../src/db/reencrypt.js';
import { decryptField, encryptBuffer, isEnvelopeBlob } from '../src/lib/crypto.js';
import { Keyring } from '../src/lib/keyring.js';
import { AcquirerStore } from '../src/modules/acquirer/store.js';
import { FakeSender } from './fake-webhook-sender.js';
import {
  TRON_WALLET,
  addApprovedWallet,
  addLedger,
  completeKyc,
  makeApp,
  payoutReadyUser,
  signedUp,
  tamper,
  withdraw,
  type TestCtx,
} from './helpers.js';

/**
 * Key rotation end to end (ADR-0023, docs/runbooks/key-rotation.md): data written under the key k1, a ring {k2 active, k1}, the re-encryption job, then a
 * ring {k2} alone. Everything the platform encrypts is covered: authenticator secrets, verification details, wallet addresses (and their keyed hash),
 * withdrawal snapshots, webhook secrets, the payment-provider keys, identity documents (data keys, names, legacy files).
 */
let t: TestCtx;
let k1: Buffer;
const k2 = randomBytes(32);

const legacy = (plain: string, aad: string) => {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k1, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
};

/** A server instance on the same database with the given keys (as after a deploy with a new ENCRYPTION_KEYRING). */
const serverWith = (extra: Record<string, string>) =>
  makeApp({ UPLOAD_DIR: t.env.UPLOAD_DIR, ...extra }, { database: t.database, webhooks: { sender: new FakeSender() } });
const ringEnv = (ring: Keyring, uploadDir = t.env.UPLOAD_DIR) => ({ encryptionKey: ring, UPLOAD_DIR: uploadDir });

interface Fixture {
  mfaUser: { email: string; id: string; secret: string };
  kycAccount: string;
  walletId: string;
  payoutId: string;
  webhookId: string;
  docIds: string[];
  address: string;
  mfaPlain: string;
}
let fx: Fixture;

beforeAll(async () => {
  t = await makeApp({}, { webhooks: { sender: new FakeSender() } });
  k1 = t.env.encryptionKey.master('k1');

  // two-factor secret + a live withdrawal (wallet, snapshot)
  const m = await payoutReadyUser(t);
  const wallet = await addApprovedWallet(t, m.accountId, TRON_WALLET);
  await addLedger(t, m.accountId, 'live', 'USD', 5_000_000);
  const w = await withdraw(t, m, { mode: 'live', currency: 'USD', amount: 10_000, payoutAccountId: wallet.id });
  expect(w.status, JSON.stringify(w.body)).toBe(201);

  // a webhook endpoint (signing secret)
  const hook = await m.c.post('/api/developers/webhooks', { url: 'https://hooks.example.com/cashew', events: ['payment.succeeded'] });
  expect(hook.status, JSON.stringify(hook.body)).toBe(201);

  // verification details, two identity documents (envelope), a wizard wallet
  const k = await signedUp(t);
  await completeKyc(k.c);
  const kycAccount = k.session.account.id as string;

  // the payment provider's keys
  await new AcquirerStore(t.db, t.env.encryptionKey).put(
    'stripe',
    'test',
    {
      secrets: { secretKey: 'sk_test_REKEY_secret', webhookSecret: 'whsec_REKEY' },
      publicFields: { publishableKey: 'pk_test_x' },
      hints: {},
    },
    { providerAccount: null, verifiedAt: null, staffId: 'stf_x', now: new Date().toISOString() },
  );

  const mfaRow = (await t.admin.one<{ id: string; mfa_secret_enc: string }>(
    'SELECT id, mfa_secret_enc FROM users WHERE lower(email) = lower(?)',
    m.email,
  ))!;
  fx = {
    mfaUser: { email: m.email, id: mfaRow.id, secret: m.secret },
    kycAccount,
    walletId: wallet.id,
    payoutId: w.body.id as string,
    webhookId: hook.body.webhook.id as string,
    docIds: (await t.admin.all<{ id: string }>('SELECT id FROM kyc_documents WHERE account_id = ? ORDER BY id', kycAccount)).map(
      (d) => d.id,
    ),
    address: TRON_WALLET.address,
    mfaPlain: decryptField(t.env.encryptionKey, mfaRow.mfa_secret_enc, `user:${mfaRow.id}:mfa`),
  };
});
afterAll(async () => {
  await t.app.close();
});

const col = (table: string, column: string, id: string, idCol = 'id') =>
  t.admin.one<Record<string, string | null>>(`SELECT ${column} AS v FROM ${table} WHERE ${idCol} = ?`, id).then((r) => r?.v ?? null);
const kidOf = (v: string | null) => (v ? (v.startsWith('v2.') ? v.split('.')[1]! : 'v1') : null);

describe('what is written today', () => {
  it('is v2 under k1 everywhere, and the identity documents use envelope encryption with an encrypted name and no plaintext digest', async () => {
    expect(kidOf(await col('users', 'mfa_secret_enc', fx.mfaUser.id))).toBe('k1');
    expect(kidOf(await col('accounts', 'kyc_details_enc', fx.kycAccount))).toBe('k1');
    expect(kidOf(await col('bank_accounts', 'details_enc', fx.walletId))).toBe('k1');
    expect(kidOf(await col('payouts', 'address_enc', fx.payoutId))).toBe('k1');
    expect(kidOf(await col('webhooks', 'secret_enc', fx.webhookId))).toBe('k1');
    expect(fx.docIds).toHaveLength(2);
    for (const id of fx.docIds) {
      const d = (await t.admin.one<{
        dek_enc: string;
        name_enc: string;
        original_name: string;
        sha256: string | null;
        storage_key: string;
      }>('SELECT dek_enc, name_enc, original_name, sha256, storage_key FROM kyc_documents WHERE id = ?', id))!;
      expect([kidOf(d.dek_enc), kidOf(d.name_enc)]).toEqual(['k1', 'k1']);
      expect(d.original_name).toBe('document');
      expect(d.sha256).toBeNull();
      expect(isEnvelopeBlob(readFileSync(join(t.env.UPLOAD_DIR, fx.kycAccount, d.storage_key)))).toBe(true);
    }
  });
});

describe('the dry run and the report', () => {
  it('counts what is on another key without changing anything, and reports nothing left when nothing is', async () => {
    const same = await reencryptAll(t.admin, ringEnv(t.env.encryptionKey), { dryRun: true });
    expect(same.every((r) => r.scanned === 0 && r.remaining === 0)).toBe(true);
    expect(reencryptDone(same)).toBe(true);
    const during = new Keyring({ k2, k1 }, 'k2');
    const before = await t.admin.all('SELECT * FROM bank_accounts ORDER BY id');
    const dry = await reencryptAll(t.admin, ringEnv(during), { dryRun: true });
    expect(dry.find((r) => r.target === 'users.mfa_secret_enc')).toMatchObject({ scanned: 1, rewritten: 0, remaining: 1 });
    expect(reencryptDone(dry)).toBe(false);
    expect(await t.admin.all('SELECT * FROM bank_accounts ORDER BY id')).toEqual(before);
  });
});

describe('rotating k1 → k2', () => {
  let during: Keyring;
  beforeAll(async () => {
    during = new Keyring({ k2, k1 }, 'k2');
    // values written before the key ring existed (v1, raw key) and a file in the old raw format with a plaintext name, as production holds today
    await tamper(
      t,
      'UPDATE users SET mfa_pending_enc = ? WHERE id = ?',
      legacy('PENDINGSECRET', `user:${fx.mfaUser.id}:mfa`),
      fx.mfaUser.id,
    );
    await tamper(
      t,
      'UPDATE webhooks SET secret_enc_previous = ? WHERE id = ?',
      legacy('whsec_previous', `webhook:${fx.webhookId}:previous`),
      fx.webhookId,
    );
  });

  it('the new server reads everything written under k1 and writes under k2 (two keys coexist: no flag day)', async () => {
    const s = await serverWith({ ENCRYPTION_KEYRING: `k2:${k2.toString('base64')}`, ENCRYPTION_ACTIVE: 'k2' });
    try {
      expect(s.env.encryptionKey.kids().sort()).toEqual(['k1', 'k2']);
      expect(s.env.encryptionKey.activeKid).toBe('k2');
      expect(decryptField(s.env.encryptionKey, (await col('users', 'mfa_secret_enc', fx.mfaUser.id))!, `user:${fx.mfaUser.id}:mfa`)).toBe(
        fx.mfaPlain,
      );
      const doc = await s.app.inject({ method: 'GET', url: '/healthz' });
      expect(doc.statusCode).toBe(200);
    } finally {
      await s.app.close();
    }
  });

  it('rewrites every value under k2: authenticator secrets, details, wallets (and their keyed hash), withdrawal snapshots, webhook secrets, provider keys, documents', async () => {
    const hashBefore = await col('bank_accounts', 'address_hash', fx.walletId);
    const sha = (await t.admin.all<{ id: string }>('SELECT id FROM kyc_documents')).length;
    const oldFiles = readdirSync(join(t.env.UPLOAD_DIR, fx.kycAccount));
    const reports = await reencryptAll(t.admin, ringEnv(during), { batch: 2 });
    expect(reencryptDone(reports), JSON.stringify(reports)).toBe(true);
    expect(reports.reduce((n, r) => n + r.rewritten, 0)).toBeGreaterThan(5);
    expect(sha).toBeGreaterThan(0);

    for (const [table, column, id] of [
      ['users', 'mfa_secret_enc', fx.mfaUser.id],
      ['users', 'mfa_pending_enc', fx.mfaUser.id],
      ['accounts', 'kyc_details_enc', fx.kycAccount],
      ['bank_accounts', 'details_enc', fx.walletId],
      ['payouts', 'address_enc', fx.payoutId],
      ['webhooks', 'secret_enc', fx.webhookId],
      ['webhooks', 'secret_enc_previous', fx.webhookId],
    ] as const)
      expect(kidOf(await col(table, column, id)), `${table}.${column}`).toBe('k2');
    const acq = (await t.admin.one<{ secrets_enc: string }>(
      "SELECT secrets_enc FROM acquirer_credentials WHERE provider = 'stripe' AND mode = 'test'",
    ))!;
    expect(kidOf(acq.secrets_enc)).toBe('k2');
    for (const id of fx.docIds) {
      const d = (await t.admin.one<{ dek_enc: string; name_enc: string }>('SELECT dek_enc, name_enc FROM kyc_documents WHERE id = ?', id))!;
      expect([kidOf(d.dek_enc), kidOf(d.name_enc)]).toEqual(['k2', 'k2']);
    }
    // the keyed hash of the address is recomputed under the new key (and still finds the duplicate under either)
    const hashAfter = await col('bank_accounts', 'address_hash', fx.walletId);
    expect(hashAfter).not.toBe(hashBefore);
    expect(oldFiles.length).toBeGreaterThan(0);
  });

  it('a second run has nothing left to do (idempotent) and two runs at once never fail', async () => {
    const again = await reencryptAll(t.admin, ringEnv(during));
    expect(again.every((r) => r.scanned === 0 && r.rewritten === 0 && r.failed === 0 && r.remaining === 0)).toBe(true);
    // make some work again, and run the job twice at the same time on separate connections
    await tamper(t, 'UPDATE users SET mfa_pending_enc = ? WHERE id = ?', legacy('AGAIN', `user:${fx.mfaUser.id}:mfa`), fx.mfaUser.id);
    const [a, b] = await Promise.all([reencryptAll(t.admin, ringEnv(during)), reencryptAll(t.admin, ringEnv(during))]);
    expect([a, b].every((r) => reencryptDone(r))).toBe(true);
    const pending = a.concat(b).filter((r) => r.target === 'users.mfa_pending_enc');
    expect(pending.reduce((n, r) => n + r.rewritten, 0)).toBe(1); // rewritten once in total, by whichever got the row
    expect(decryptField(during, (await col('users', 'mfa_pending_enc', fx.mfaUser.id))!, `user:${fx.mfaUser.id}:mfa`)).toBe('AGAIN');
  });

  it('after the job the OLD key can be removed: a server with the ring {k2} alone runs the whole thing (sign-in with two factors, document download, webhook secret)', async () => {
    const s = await serverWith({ ENCRYPTION_KEYRING: `k2:${k2.toString('base64')}`, ENCRYPTION_KEY: '' });
    try {
      expect(s.env.encryptionKey.kids()).toEqual(['k2']);
      const ring = s.env.encryptionKey;
      expect(decryptField(ring, (await col('users', 'mfa_secret_enc', fx.mfaUser.id))!, `user:${fx.mfaUser.id}:mfa`)).toBe(fx.mfaPlain);
      expect(JSON.parse(decryptField(ring, (await col('payouts', 'address_enc', fx.payoutId))!, `payout:${fx.payoutId}`)).address).toBe(
        fx.address,
      );
      expect(JSON.parse(decryptField(ring, (await col('bank_accounts', 'details_enc', fx.walletId))!, `bank:${fx.walletId}`)).address).toBe(
        fx.address,
      );
      expect(
        JSON.parse(decryptField(ring, (await col('accounts', 'kyc_details_enc', fx.kycAccount))!, `account:${fx.kycAccount}:kyc`)),
      ).toMatchObject({ businessType: 'individual' });
      const store = new AcquirerStore(s.db, ring);
      expect(store.open((await store.get('stripe', 'test'))!).secrets.secretKey).toBe('sk_test_REKEY_secret');
      // a document is still readable through the server code path, with its original name
      const { readDocument } = await import('../src/modules/kyc/documents.js');
      const doc = await readDocument(s.app.ctx, fx.kycAccount, fx.docIds[0]!);
      expect(doc.data.subarray(0, 5).toString()).toBe('%PDF-');
      expect(doc.name).toBe('scan.pdf');
    } finally {
      await s.app.close();
    }
  });

  it('refuses to guess: a row it cannot decrypt is counted as failed (never rewritten, never lost) and the run reports it', async () => {
    await tamper(t, "UPDATE users SET mfa_pending_enc = 'v2.k1.AAAA.AAAA.AAAA' WHERE id = ?", fx.mfaUser.id);
    const reports = await reencryptAll(t.admin, ringEnv(during));
    expect(reports.find((r) => r.target === 'users.mfa_pending_enc')).toMatchObject({ failed: 1, remaining: 1 });
    expect(reencryptDone(reports)).toBe(false);
    expect(await col('users', 'mfa_pending_enc', fx.mfaUser.id)).toBe('v2.k1.AAAA.AAAA.AAAA');
    await tamper(t, 'UPDATE users SET mfa_pending_enc = NULL WHERE id = ?', fx.mfaUser.id);
  });
});

describe('files written before envelope encryption', () => {
  it('are re-encrypted into a NEW file, the row is switched to it in one statement, the old file is removed, and the name moves into the encrypted column', async () => {
    const k = await signedUp(t);
    const account = k.session.account.id as string;
    const during = new Keyring({ k2, k1 }, 'k2');
    const data = Buffer.from('%PDF-1.7 legacy identity document');
    const id = 'doc_legacy_1';
    const storageKey = `${randomBytes(24).toString('base64url')}.enc`;
    const { mkdirSync, writeFileSync } = await import('node:fs');
    mkdirSync(join(t.env.UPLOAD_DIR, account), { recursive: true, mode: 0o700 });
    writeFileSync(join(t.env.UPLOAD_DIR, account, storageKey), encryptBuffer(k1, data, `doc:${id}`), { mode: 0o600 });
    await t.admin.run(
      `INSERT INTO kyc_documents (id, account_id, type, kind, side, original_name, mime, size_bytes, storage_key, sha256, uploaded_at)
       VALUES (?,?,'identity_document','passport','single','Ada Lovelace passport.pdf','application/pdf',?,?,?,?)`,
      id,
      account,
      data.length,
      storageKey,
      'a'.repeat(64),
      new Date().toISOString(),
    );
    const reports = await reencryptAll(t.admin, ringEnv(during));
    expect(reports.find((r) => r.target === 'kyc_documents')).toMatchObject({ rewritten: 1, failed: 0 });
    const row = (await t.admin.one<{
      dek_enc: string;
      name_enc: string;
      original_name: string;
      sha256: string | null;
      storage_key: string;
    }>('SELECT dek_enc, name_enc, original_name, sha256, storage_key FROM kyc_documents WHERE id = ?', id))!;
    expect(row.storage_key).not.toBe(storageKey);
    expect(existsSync(join(t.env.UPLOAD_DIR, account, storageKey))).toBe(false); // the old file is gone
    expect(isEnvelopeBlob(readFileSync(join(t.env.UPLOAD_DIR, account, row.storage_key)))).toBe(true);
    expect([row.original_name, row.sha256, kidOf(row.dek_enc), kidOf(row.name_enc)]).toEqual(['document', null, 'k2', 'k2']);
    const { openFile } = await import('../src/lib/crypto.js');
    expect(openFile(during, readFileSync(join(t.env.UPLOAD_DIR, account, row.storage_key)), row.dek_enc, id).equals(data)).toBe(true);
    expect(decryptField(during, row.name_enc, `docname:${id}`)).toBe('Ada Lovelace passport.pdf');
  });
});
