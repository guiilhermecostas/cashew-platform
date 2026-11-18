import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256 } from '../src/lib/crypto.js';
import { newId } from '../src/lib/ids.js';
import { KYC_DETAILS, PDF, TRON_WALLET, makeApp, signedUp, uploadDoc, verifyEmail, type Client, type TestCtx } from './helpers.js';
import { pendingMerchant } from './admin-helpers.js';

/**
 * Migration 0019: what the DATABASE refuses about a face verification, whatever the application does (the application role only; the operator role
 * keeps the ability to migrate and re-encrypt). Plus the privileges of the table.
 */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp({ FACE_VERIFICATION: 'on' });
});
afterAll(async () => {
  await t.app.close();
});

const iso = (ms = Date.now()) => new Date(ms).toISOString();
const hex = () => sha256(randomBytes(16));
async function brPending() {
  const u = await signedUp(t);
  await verifyEmail(t, u.email);
  await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'BR' });
  await u.c.put('/api/kyc/details', { ...KYC_DETAILS, taxId: '529.982.247-25', city: 'São Paulo', postalCode: '01310-100' });
  await uploadDoc(u.c, 'identity_document', PDF('id'), { kind: 'cnh', side: 'single' });
  await uploadDoc(u.c, 'proof_of_address', PDF('bill'), { kind: 'utility_bill', side: 'single' });
  await u.c.post('/api/kyc/payout-accounts', TRON_WALLET);
  expect((await u.c.post('/api/kyc/submit')).status).toBe(200);
  return { c: u.c as Client, accountId: u.session.account.id as string, userId: u.session.user.id as string };
}
const insert = (accountId: string, userId: string, over: Record<string, string | null> = {}) => {
  const r: Record<string, string | null> = {
    id: newId('fv'),
    account_id: accountId,
    user_id: userId,
    email_masked: 'u•••@example.com',
    token_hash: hex(),
    status: 'sent',
    created_at: iso(),
    expires_at: iso(Date.now() + 300_000),
    ...over,
  };
  const cols = Object.keys(r);
  return t.db.run(
    `INSERT INTO face_verifications (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
    ...cols.map((k) => r[k]!),
  );
};
const denied = (p: Promise<unknown>, re: RegExp) => expect(p).rejects.toThrow(re);
const row = (accountId: string) =>
  t.db.one<Record<string, string | number | null>>('SELECT * FROM face_verifications WHERE account_id = ?', accountId);
const live = async () => {
  const m = await brPending();
  const r = (await row(m.accountId))!;
  return { ...m, id: r.id as string };
};
const record = (id: string, over: Record<string, string | number | null> = {}) =>
  t.db.run(
    `UPDATE face_verifications SET status = 'recorded', recorded_at = ?, consent_at = ?, privacy_version = 'v', video_mime = 'video/webm', video_size = 100,
            video_storage_key = ?, video_dek_enc = 'v2.k1.x', meta_json = '{}' WHERE id = ?`,
    String(over.recorded_at ?? iso()),
    iso(),
    `${'k'.repeat(30)}.enc`,
    id,
  );

describe('face_verifications: the database refuses', () => {
  it('a verification for an account that is not Brazilian, not under review, or for a user of another account', async () => {
    const us = await pendingMerchant(t);
    await denied(
      insert(
        us.accountId,
        us.session?.user?.id ?? (await t.db.one<{ id: string }>('SELECT id FROM users WHERE account_id = ?', us.accountId))!.id,
      ),
      /only for Brazilian/,
    );
    const br = await brPending();
    const other = await signedUp(t);
    await denied(insert(br.accountId, other.session.user.id), /must belong to the account|23505|unique/);
    await t.admin.run("UPDATE accounts SET kyc_status = 'approved' WHERE id = ?", br.accountId);
    await t.admin.run("UPDATE face_verifications SET status = 'superseded' WHERE account_id = ?", br.accountId);
    await denied(insert(br.accountId, br.userId), /under review/);
  });

  it('a start that is not "sent, with nothing recorded"', async () => {
    const m = await brPending();
    await t.db.run("UPDATE face_verifications SET status = 'superseded' WHERE account_id = ?", m.accountId);
    await denied(insert(m.accountId, m.userId, { status: 'opened', opened_at: iso() }), /starts as sent|violates check/);
    await denied(insert(m.accountId, m.userId, { status: 'recorded', recorded_at: iso() }), /starts as sent|violates check/);
    await denied(insert(m.accountId, m.userId, { expires_at: iso(Date.now() - 1000) }), /face_expiry_after_send/);
    await denied(insert(m.accountId, m.userId, { token_hash: 'abc' }), /token_hash/);
    await denied(insert(m.accountId, m.userId, { created_at: 'yesterday' }), /created_at|face_expiry_after_send/);
  });

  it('two live links, or two recordings, for one account', async () => {
    const m = await brPending();
    await denied(insert(m.accountId, m.userId), /uq_face_live/);
    const r = (await row(m.accountId))!;
    await t.db.run("UPDATE face_verifications SET status = 'opened', opened_at = ? WHERE id = ?", iso(), r.id as string);
    await record(r.id as string);
    await t.db.run("UPDATE face_verifications SET status = 'superseded' WHERE id = ?", r.id as string); // history
    await insert(m.accountId, m.userId); // a new verification is possible once the old one is superseded
    await denied(insert(m.accountId, m.userId, { token_hash: String(r.token_hash) }), /uq_face_token|duplicate/);
  });

  it('a change to what never changes: the account, the user, the token, the creation and the expiry', async () => {
    const m = await live();
    for (const [col, value] of [
      ['token_hash', hex()],
      ['expires_at', iso(Date.now() + 3_600_000)],
      ['created_at', iso(Date.now() - 1000)],
      ['user_id', m.userId],
      ['account_id', 'acct_AAAAAAAAAAAAAAAAAAAAAA'],
    ] as const) {
      if (col === 'user_id') continue; // same value: not a change
      await denied(t.db.run(`UPDATE face_verifications SET ${col} = ? WHERE id = ?`, value, m.id), /frozen|foreign key|violates/);
    }
  });

  it('a status that goes backwards or sideways', async () => {
    const m = await live();
    await t.db.run("UPDATE face_verifications SET status = 'opened', opened_at = ? WHERE id = ?", iso(), m.id);
    await denied(
      t.db.run("UPDATE face_verifications SET status = 'sent', opened_at = NULL WHERE id = ?", m.id),
      /status cannot go|opened_at/,
    );
    await denied(t.db.run('UPDATE face_verifications SET opened_at = ? WHERE id = ?', iso(Date.now() + 5), m.id), /opened_at is set once/);
    await t.db.run("UPDATE face_verifications SET status = 'superseded' WHERE id = ?", m.id);
    for (const to of ['sent', 'opened', 'recorded'])
      await denied(t.db.run('UPDATE face_verifications SET status = ? WHERE id = ?', to, m.id), /status cannot go|violates/);
  });

  it('a recording that is half there, arrives after the link expired, or comes from a link that is no longer live', async () => {
    const m = await live();
    await denied(
      t.db.run("UPDATE face_verifications SET status = 'recorded', recorded_at = ? WHERE id = ?", iso(), m.id),
      /face_recording_together|violates/,
    );
    await denied(record(m.id, { recorded_at: iso(Date.now() + 3_600_000) }), /had expired/);
    await t.db.run("UPDATE face_verifications SET status = 'superseded' WHERE id = ?", m.id);
    await denied(record(m.id), /status cannot go|live link/);
    // a file without its key, a key without its file
    const n = await live();
    await denied(
      t.db.run(
        `UPDATE face_verifications SET status = 'recorded', recorded_at = ?, consent_at = ?, privacy_version = 'v', video_mime = 'video/webm', video_size = 100, meta_json = '{}' WHERE id = ?`,
        iso(),
        iso(),
        n.id,
      ),
      /face_file_together/,
    );
    await denied(
      t.db.run("UPDATE face_verifications SET video_mime = 'video/ogg' WHERE id = ?", n.id),
      /video_mime|face_recording_together/,
    );
    await denied(t.db.run('UPDATE face_verifications SET video_size = 20971521 WHERE id = ?', n.id), /video_size|face_recording_together/);
  });

  it('a recording that is changed after it exists: only an erasure may take it away, once', async () => {
    const m = await live();
    await record(m.id);
    for (const sql of [
      'UPDATE face_verifications SET video_size = 5 WHERE id = ?',
      "UPDATE face_verifications SET video_mime = 'video/mp4' WHERE id = ?",
      "UPDATE face_verifications SET recorded_at = '2020-01-01T00:00:00.000Z' WHERE id = ?",
      "UPDATE face_verifications SET consent_at = '2020-01-01T00:00:00.000Z' WHERE id = ?",
      "UPDATE face_verifications SET privacy_version = 'x' WHERE id = ?",
      'UPDATE face_verifications SET video_storage_key = NULL, video_dek_enc = NULL WHERE id = ?', // without erased_at the shape is refused
      "UPDATE face_verifications SET video_dek_enc = 'v2.k1.other' WHERE id = ?",
      'UPDATE face_verifications SET meta_json = \'{"a":1}\' WHERE id = ?',
      "UPDATE face_verifications SET email_masked = 'x•••@example.com' WHERE id = ?",
      "UPDATE face_verifications SET status = 'opened' WHERE id = ?",
    ])
      await denied(t.db.run(sql, m.id), /frozen|only change by an erasure|status cannot go|face_file_together|violates/);
    // the erasure keeps nothing of the file
    await denied(
      t.db.run('UPDATE face_verifications SET erased_at = ? WHERE id = ?', iso(), m.id),
      /face_file_together|destroys the file key/,
    ); // key still there
    await t.db.run(
      "UPDATE face_verifications SET erased_at = ?, video_storage_key = NULL, video_dek_enc = NULL, email_masked = 'erased', meta_json = '{}', user_agent = NULL WHERE id = ?",
      iso(),
      m.id,
    );
    await denied(t.db.run('UPDATE face_verifications SET erased_at = ? WHERE id = ?', iso(Date.now() + 9), m.id), /erased_at is set once/);
    await denied(
      t.db.run(
        "UPDATE face_verifications SET video_storage_key = ?, video_dek_enc = 'v2.k1.x' WHERE id = ?",
        `${'z'.repeat(30)}.enc`,
        m.id,
      ),
      /face_file_together|only change/,
    );
  });

  it('shapes: a long user agent, an empty or oversized meta, a bad storage key, an unknown status', async () => {
    const m = await live();
    await denied(
      t.db.run('UPDATE face_verifications SET user_agent = ? WHERE id = ?', 'x'.repeat(201), m.id),
      /user_agent|can only change/,
    );
    await denied(t.db.run("UPDATE face_verifications SET status = 'done' WHERE id = ?", m.id), /status|violates/);
    await denied(
      t.db.run("UPDATE face_verifications SET video_storage_key = '../../etc/passwd' WHERE id = ?", m.id),
      /video_storage_key|violates|can only change/,
    );
  });
});

describe('face_verifications: privileges', () => {
  it('the application role can read, insert and update, but not delete; the Data API roles and PUBLIC have nothing', async () => {
    const m = await live();
    await denied(t.db.run('DELETE FROM face_verifications WHERE id = ?', m.id), /permission denied/);
    await denied(t.db.run('TRUNCATE face_verifications'), /permission denied/);
    const grants = await t.admin.all<{ grantee: string; privilege_type: string }>(
      "SELECT grantee, privilege_type FROM information_schema.role_table_grants WHERE table_name = 'face_verifications' ORDER BY grantee, privilege_type",
    );
    expect(grants.filter((g) => g.grantee === 'cashew_app').map((g) => g.privilege_type)).toEqual(['INSERT', 'SELECT', 'UPDATE']);
    expect(
      grants.filter((g) => !['cashew_app', 'postgres'].includes(g.grantee) && g.grantee !== (process.env.PGUSER ?? 'postgres')),
    ).toEqual([]);
    const rls = await t.admin.one<{ relrowsecurity: boolean }>("SELECT relrowsecurity FROM pg_class WHERE relname = 'face_verifications'");
    expect(rls?.relrowsecurity).toBe(true);
  });

  it('the operator role (migrations, re-encryption) is not held by the guards', async () => {
    const m = await live();
    await t.admin.run('UPDATE face_verifications SET token_hash = ? WHERE id = ?', hex(), m.id);
    expect((await row(m.accountId))!.status).toBe('sent');
  });
});
