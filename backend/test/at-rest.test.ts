import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AcquirerStore } from '../src/modules/acquirer/store.js';
import { FakeSender } from './fake-webhook-sender.js';
import { addApprovedWallet, completeKyc, createApiKey, enableMfa, makeApp, PDF, signedUp, TRON_WALLET, type TestCtx } from './helpers.js';

/**
 * "No plaintext at rest" scan (ADR-0023): after a user has done everything that stores sensitive data, a dump of EVERY table and every file in the upload
 * folder is searched for the values a thief would want. A new column that holds such a value in clear text fails here.
 */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp({}, { webhooks: { sender: new FakeSender() } });
});
afterAll(async () => {
  await t.app.close();
});

describe('what a dump of the database and of the upload folder reveals', () => {
  it('contains none of the secrets, wallet addresses, identity data or document contents that were stored', async () => {
    const u = await signedUp(t);
    const account = u.session.account.id as string;
    await completeKyc(u.c); // identity details, two documents, a wallet request
    await addApprovedWallet(t, account, { network: 'ethereum', name: 'Treasury', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7' });
    const totp = await enableMfa(u.c);
    const apiKey = await createApiKey(u.c, 'test');
    const hook = await u.c.post('/api/developers/webhooks', { url: 'https://hooks.example.com/at-rest', events: ['payment.succeeded'] });
    expect(hook.status).toBe(201);
    const hookSecret = hook.body.secret as string | undefined;
    const store = new AcquirerStore(t.db, t.env.encryptionKey);
    await store.put(
      'stripe',
      'test',
      { secrets: { secretKey: 'sk_test_AT_REST_PROBE_1234567890' }, publicFields: {}, hints: {} },
      { providerAccount: null, verifiedAt: null, staffId: 'stf_probe', now: new Date().toISOString() },
    );

    const secrets = [
      TRON_WALLET.address,
      '0xdAC17F958D2ee523a2206206994597C13D831ec7',
      'sk_test_AT_REST_PROBE_1234567890',
      totp,
      apiKey,
      '12 Analytical Way',
      '1990-05-17',
      'N1 9GU',
      '%PDF', // the plaintext of an uploaded document
      'identity_document-marker-never-stored',
      ...(hookSecret ? [hookSecret] : []),
    ].filter((s) => s.length > 3);
    expect(PDF('identity_document').toString('latin1')).toContain('%PDF');

    const tables = (
      await t.admin.all<{ table_name: string }>(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
      )
    ).map((r) => r.table_name);
    expect(tables.length).toBeGreaterThan(20);
    const leaks: string[] = [];
    for (const table of tables) {
      for (const r of await t.admin.all<{ j: string }>(`SELECT row_to_json(x)::text AS j FROM "${table}" x`)) {
        for (const s of secrets) if (r.j.includes(s)) leaks.push(`${table}: ${s.slice(0, 12)}…`);
      }
    }
    // the upload folder: every account directory, every file
    for (const dir of readdirSync(t.env.UPLOAD_DIR)) {
      for (const f of readdirSync(join(t.env.UPLOAD_DIR, dir))) {
        const body = readFileSync(join(t.env.UPLOAD_DIR, dir, f)).toString('latin1');
        for (const s of secrets) if (body.includes(s)) leaks.push(`file ${dir}/${f}: ${s.slice(0, 12)}…`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it('keeps every ciphertext column in the versioned v2 format (or the documented legacy one) and the password hashes in Argon2id', async () => {
    const cols: [string, string][] = [
      ['users', 'mfa_secret_enc'],
      ['accounts', 'kyc_details_enc'],
      ['bank_accounts', 'details_enc'],
      ['payout_account_requests', 'details_enc'],
      ['kyc_documents', 'name_enc'],
    ];
    for (const [table, col] of cols) {
      const bad = await t.admin.all<{ v: string }>(`SELECT ${col} AS v FROM ${table} WHERE ${col} IS NOT NULL AND ${col} NOT LIKE 'v2.%'`);
      expect(bad, `${table}.${col}`).toEqual([]);
    }
    const hashes = await t.admin.all<{ password_hash: string }>(
      "SELECT password_hash FROM users WHERE password_hash NOT LIKE '$argon2id$%' AND password_hash NOT LIKE 'pw:%' AND password_hash <> '!'",
    );
    expect(hashes).toEqual([]);
  });
});
