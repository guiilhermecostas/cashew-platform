import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FACE_HOLD_MESSAGE } from '@cashew/shared';
import { createPayout } from '../src/modules/payments/payouts.js';
import {
  Client,
  KYC_DETAILS,
  ORIGIN,
  PDF,
  TRON_WALLET,
  makeApp,
  mailsTo,
  signedUp,
  uploadDoc,
  verifyEmail,
  type TestCtx,
} from './helpers.js';
import { staffClient, makeStaff, staffLogin } from './admin-helpers.js';
import { FACE_META as META } from './support/face-meta.js';

/**
 * Face verification of an account that is ALREADY approved (ADR-0036): staff ask for a new recording, money cannot leave until it is made (or staff cancel),
 * and nothing else about the account changes. End to end through the HTTP API on a real PostgreSQL, like face-verification.test.ts.
 */
let t: TestCtx;
let off: TestCtx;
beforeAll(async () => {
  t = await makeApp({ FACE_VERIFICATION: 'on' });
  off = await makeApp();
});
afterAll(async () => {
  await t.app.close();
  await off.app.close();
});

const BR_DETAILS = { ...KYC_DETAILS, taxId: '529.982.247-25', city: 'São Paulo', postalCode: '01310-100' } as const;
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('PLAIN-VIDEO-MARKER'), randomBytes(4000)]);
const FIRST_SUBJECT = 'Confirme sua identidade no Cash.ew';
const RECHECK_SUBJECT = 'Confirme sua identidade para liberar os saques';

interface Merchant {
  c: Client;
  accountId: string;
  userId: string;
  email: string;
}
const tokenOf = (text: string) => /\/face#([A-Za-z0-9_-]{43})(?:\s|$)/.exec(text)![1]!;
const mailsWith = async (email: string, subject: string, x: TestCtx = t) => (await mailsTo(x, email)).filter((m) => m.subject === subject);
const lastToken = async (email: string, subject: string, x: TestCtx = t) => tokenOf((await mailsWith(email, subject, x)).at(-1)!.body);
const post = (x: TestCtx, url: string, headers: Record<string, string>, payload?: Buffer) =>
  x.app.inject({ method: 'POST', url, headers: { origin: ORIGIN, ...headers }, ...(payload ? { payload } : {}) });
const openLink = (token: string) => post(t, '/api/face/open', { 'x-face-token': token });
const record = (token: string) =>
  post(t, '/api/face/video', { 'content-type': 'video/webm', 'x-face-meta': JSON.stringify(META), 'x-face-token': token }, WEBM);

/** A Brazilian individual, submitted, recorded, approved by staff: an ordinary approved account. */
async function approvedMerchant(x: TestCtx = t, country = 'BR'): Promise<Merchant> {
  const u = await signedUp(x);
  await verifyEmail(x, u.email);
  expect((await u.c.put('/api/kyc/business', { businessType: 'individual', country })).status).toBe(200);
  expect((await u.c.put('/api/kyc/details', country === 'BR' ? BR_DETAILS : KYC_DETAILS)).status).toBe(200);
  const doc = country === 'BR' ? { kind: 'cnh', side: 'single' } : { kind: 'passport', side: 'single' };
  expect((await uploadDoc(u.c, 'identity_document', PDF('id'), doc)).status).toBe(201);
  expect((await uploadDoc(u.c, 'proof_of_address', PDF('bill'), { kind: 'utility_bill', side: 'single' })).status).toBe(201);
  expect((await u.c.post('/api/kyc/payout-accounts', TRON_WALLET)).status).toBe(201);
  expect((await u.c.post('/api/kyc/submit')).status).toBe(200);
  const m = { c: u.c, accountId: u.session.account.id as string, userId: u.session.user.id as string, email: u.email };
  if (x.env.faceVerification && country === 'BR') {
    expect((await record(await lastToken(m.email, FIRST_SUBJECT, x))).statusCode).toBe(200);
  }
  const { c } = await staffClient(x, 'admin');
  expect((await c.post(`/api/admin/verifications/${m.accountId}/approve`)).status).toBe(200);
  await age(m.accountId);
  return m;
}
const recheck = (c: Client, accountId: string) => c.post(`/api/admin/merchants/${accountId}/face-recheck`, {});
const resendStaff = (c: Client, accountId: string) => c.post(`/api/admin/merchants/${accountId}/face-recheck/resend`, {});
const cancel = (c: Client, accountId: string) => c.post(`/api/admin/merchants/${accountId}/face-recheck/cancel`, {});
const holdOf = (accountId: string, x: TestCtx = t) =>
  x.db.one<{ face_hold_at: string | null; face_hold_by: string | null }>(
    'SELECT face_hold_at, face_hold_by FROM accounts WHERE id = ?',
    accountId,
  );
const audits = (type: string, accountId: string) =>
  t.db.all<{ meta: string | null }>('SELECT meta FROM audit_log WHERE type = ? AND account_id = ? ORDER BY id', type, accountId);
const ISO_OUT = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;
const shift = (col: string, interval: string) =>
  `${col} = to_char((${col}::timestamptz - interval '${interval}') AT TIME ZONE 'UTC', ${ISO_OUT})`;
/** The e-mails of this account were sent (and the application submitted) a day ago: an ordinary approved account, long after its application. */
const age = async (accountId: string) => {
  await t.admin.run(`UPDATE accounts SET ${shift('kyc_submitted_at', '1 day')} WHERE id = ?`, accountId);
  await t.admin.run(
    `UPDATE face_verifications SET ${shift('created_at', '1 day')}, ${shift('expires_at', '1 day')}, ${shift('opened_at', '1 day')}, ${shift('recorded_at', '1 day')}, ${shift('consent_at', '1 day')} WHERE account_id = ?`,
    accountId,
  );
};
/** The live link was sent 10 minutes ago: it has expired. */
const backdate = (accountId: string) =>
  t.admin.run(
    `UPDATE face_verifications SET ${shift('created_at', '10 minutes')}, ${shift('expires_at', '10 minutes')} WHERE account_id = ? AND status IN ('sent','opened')`,
    accountId,
  );
const cooldownPassed = (accountId: string) =>
  t.admin.run(
    "UPDATE face_verifications SET created_at = to_char((created_at::timestamptz - interval '2 minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') WHERE account_id = ?",
    accountId,
  );

describe('who may ask, and for whom', () => {
  it('reviewers and administrators may (kyc:review + a recent authenticator code); support may not; signed out is 401', async () => {
    const m = await approvedMerchant();
    const support = await staffClient(t, 'support');
    expect((await recheck(support.c, m.accountId)).status).toBe(403);
    expect((await recheck(new Client(t.app), m.accountId)).status).toBe(401);
    expect((await recheck(m.c, m.accountId)).status).toBe(401); // a merchant session is no staff session
    expect((await holdOf(m.accountId))!.face_hold_at).toBeNull();
    const reviewer = await staffClient(t, 'reviewer');
    expect((await recheck(reviewer.c, m.accountId)).status).toBe(200);
  });

  it('needs a recent authenticator code: refused after the five minutes, for the request and the cancel alike', async () => {
    const m = await approvedMerchant();
    const staff = await makeStaff(t, 'admin');
    const { c } = await staffLogin(t, staff);
    await t.db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 10 * 60_000).toISOString(),
      staff.id,
    );
    for (const r of [await recheck(c, m.accountId), await cancel(c, m.accountId)]) {
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('recent_auth_required');
    }
    expect((await holdOf(m.accountId))!.face_hold_at).toBeNull();
  });

  it('only an APPROVED, Brazilian account, with the feature on, that is not already waiting; a bad id is a plain 404', async () => {
    const { c } = await staffClient(t, 'admin');
    // under review: that is the application's own verification
    const u = await signedUp(t);
    await verifyEmail(t, u.email);
    expect((await recheck(c, u.session.account.id)).status).toBe(409);
    // approved but of another country
    const foreign = await approvedMerchant(t, 'PT');
    const fr = await recheck(c, foreign.accountId);
    expect(fr.status).toBe(409);
    expect(fr.body.error.code).toBe('face_unavailable');
    // already waiting
    const m = await approvedMerchant();
    expect((await recheck(c, m.accountId)).status).toBe(200);
    const again = await recheck(c, m.accountId);
    expect(again.status).toBe(409);
    expect(await mailsWith(m.email, RECHECK_SUBJECT)).toHaveLength(1);
    // unknown and malformed ids
    expect((await recheck(c, 'acct_doesnotexistdoesnotexist')).status).toBe(404);
    expect((await recheck(c, 'nope')).status).toBe(404);
    // feature off
    const { c: offC } = await staffClient(off, 'admin');
    const offM = await approvedMerchant(off);
    const o = await recheck(offC, offM.accountId);
    expect(o.status).toBe(409);
    expect(o.body.error.code).toBe('face_unavailable');
    expect((await holdOf(offM.accountId, off))!.face_hold_at).toBeNull();
  });
});

describe('asking', () => {
  it('puts the hold on, e-mails the address on file (in Portuguese, saying withdrawals are paused) and audits it without address or token', async () => {
    const m = await approvedMerchant();
    const staff = await makeStaff(t, 'admin');
    const { c } = await staffLogin(t, staff);
    const r = await recheck(c, m.accountId);
    expect(r.status).toBe(200);
    const name = (await t.db.one<{ name: string }>('SELECT name FROM staff_users WHERE id = ?', staff.id))!.name;
    expect(r.body.hold).toEqual({ since: expect.any(String), by: name });
    expect(r.body.face).toMatchObject({ required: true, status: 'sent', recordedAt: null });
    expect(r.body.face.emailMasked).toMatch(/^.•••@/);
    expect(JSON.stringify(r.body)).not.toContain(m.email);

    const mails = await mailsWith(m.email, RECHECK_SUBJECT);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.body).toContain('saques ficam pausados');
    expect(mails[0]!.body).toContain('/face#');
    const row = await holdOf(m.accountId);
    expect(row).toEqual({ face_hold_at: expect.any(String), face_hold_by: staff.id });

    const rows = await audits('admin.kyc.face_recheck_requested', m.accountId);
    expect(rows).toHaveLength(1);
    const meta = JSON.parse(rows[0]!.meta!);
    expect(meta).toEqual({ staffId: staff.id, verificationId: expect.stringMatching(/^fv_/) });
    expect(rows[0]!.meta).not.toContain(m.email);
    expect(rows[0]!.meta).not.toContain(await lastToken(m.email, RECHECK_SUBJECT));
  });

  it('the merchant sees it on the session and in the KYC state, and the staff see it on the merchant page and in the "owes" filter', async () => {
    const m = await approvedMerchant();
    const { c } = await staffClient(t, 'admin');
    expect((await m.c.get('/api/auth/session')).body.account.faceCheckPending).toBe(false);
    await recheck(c, m.accountId);
    const s = await m.c.get('/api/auth/session');
    expect(s.body.account).toMatchObject({ kycStatus: 'approved', faceCheckPending: true });
    expect(s.body.account.liveEnabled).toBe(true); // everything else about the account is as it was
    expect((await m.c.get('/api/kyc')).body.face).toMatchObject({ required: true, status: 'sent' });

    const detail = await c.get(`/api/admin/merchants/${m.accountId}`);
    expect(detail.body.faceHold).toEqual({ since: expect.any(String), by: expect.any(String) });
    expect(detail.body.face.status).toBe('sent');
    const owing = await c.get('/api/admin/merchants?pending=face&limit=100');
    expect(owing.body.data.map((x: { accountId: string }) => x.accountId)).toContain(m.accountId);
  });

  it('two requests at the same moment: one wins, the other is told it is already waiting, ONE e-mail goes out', async () => {
    const m = await approvedMerchant();
    const a = await staffClient(t, 'admin');
    const b = await staffClient(t, 'admin');
    const [x, y] = await Promise.all([recheck(a.c, m.accountId), recheck(b.c, m.accountId)]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    expect(await mailsWith(m.email, RECHECK_SUBJECT)).toHaveLength(1);
    expect(await audits('admin.kyc.face_recheck_requested', m.accountId)).toHaveLength(1);
  });

  it('when the e-mail cannot be queued, the hold is NOT left on and nothing is claimed as sent', async () => {
    const m = await approvedMerchant();
    const { c } = await staffClient(t, 'admin');
    const spy = vi.spyOn(t.app.ctx.mailer, 'send').mockRejectedValueOnce(new Error('queue full'));
    const r = await recheck(c, m.accountId);
    spy.mockRestore();
    expect(r.status).toBe(502);
    expect(r.body.error.code).toBe('face_mail_failed');
    expect((await holdOf(m.accountId))!.face_hold_at).toBeNull();
    expect((await m.c.get('/api/auth/session')).body.account.faceCheckPending).toBe(false);
    expect(await audits('admin.kyc.face_recheck_requested', m.accountId)).toHaveLength(0);
    expect((await recheck(c, m.accountId)).status).toBe(200); // and it works again afterwards
  });
});

describe('what stops while the verification is owed, and what does not', () => {
  it('no withdrawal, no change of payout accounts: 403 face_verification_pending with the same words everywhere', async () => {
    const m = await approvedMerchant();
    const { c } = await staffClient(t, 'admin');
    await recheck(c, m.accountId);
    const payout = await m.c.post('/api/payouts', { mode: 'live', currency: 'USD', amount: 1000 });
    expect(payout.status).toBe(403);
    expect(payout.body.error).toMatchObject({ code: 'face_verification_pending', message: FACE_HOLD_MESSAGE });
    const wallet = await m.c.post('/api/payout-accounts/requests', {});
    expect(wallet.status).toBe(403);
    expect(wallet.body.error.code).toBe('face_verification_pending');
    // the service itself refuses too (a path that skipped the route would still stop here)
    await expect(
      createPayout(t.app.ctx, { accountId: m.accountId, mode: 'live', currency: 'USD', amount: 1000, walletId: null }),
    ).rejects.toMatchObject({
      code: 'face_verification_pending',
    });
  });

  it('the database refuses a new withdrawal row for the account too (second line of defence)', async () => {
    const m = await approvedMerchant();
    const { c } = await staffClient(t, 'admin');
    await recheck(c, m.accountId);
    const insert = () =>
      t.db.run(
        `INSERT INTO payouts (id, account_id, mode, currency, amount, status, destination_label, arrival_date, created_at, network, address_enc, fee, usdt_amount, fx_rate_ppm, idempotency_key, request_hash)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        `po_${randomBytes(6).toString('hex')}`,
        m.accountId,
        'live',
        'USD',
        10_000,
        'pending',
        'Tron · TR7N…j6t',
        new Date().toISOString(),
        new Date().toISOString(),
        'tron',
        'v2.k1.a.b.c',
        500,
        9_500,
        1_000_000,
        `key_${randomBytes(6).toString('hex')}`,
        'h'.repeat(64),
      );
    await expect(insert()).rejects.toMatchObject({ code: '42501' });
  });

  it('receiving payments, signing in and reading everything keep working; PIX OUT says why it is off', async () => {
    const m = await approvedMerchant();
    const { c } = await staffClient(t, 'admin');
    await recheck(c, m.accountId);
    expect((await m.c.get('/api/auth/session')).status).toBe(200);
    expect((await m.c.get('/api/balances')).status).toBe(200);
    expect((await m.c.post('/api/payments/test', { amount: 2500, currency: 'USD', description: 'still receiving' })).status).toBeLessThan(
      300,
    );
    const pix = await m.c.get('/api/pix-out');
    expect(pix.body.active).toBe(false);
    expect(pix.body.inactiveReason).toBe('face_check');
  });

  it('the staff desk does not start or pay a withdrawal of an account that owes the verification', async () => {
    const m = await approvedMerchant();
    const { c } = await staffClient(t, 'admin');
    // a withdrawal that was asked for BEFORE the hold
    const pid = `po_${randomBytes(10).toString('hex')}`;
    await t.admin.run(
      `INSERT INTO payouts (id, account_id, mode, currency, amount, status, destination_label, arrival_date, created_at, network, address_enc, fee, usdt_amount, fx_rate_ppm, idempotency_key, request_hash)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      pid,
      m.accountId,
      'live',
      'USD',
      10_000,
      'pending',
      'Tron · TR7N…j6t',
      new Date().toISOString(),
      new Date().toISOString(),
      'tron',
      'v2.k1.a.b.c',
      500,
      9_500,
      1_000_000,
      `key_${pid}`,
      'h'.repeat(64),
    );
    await recheck(c, m.accountId);
    const start = await c.post(`/api/admin/withdrawals/${pid}/start`, {});
    expect(start.status).toBe(409);
    expect(start.body.error.code).toBe('face_verification_pending');
  });
});

describe('ending it', () => {
  it('recording the video lifts the hold in the same step: the money moves again, the application’s own recording stays as history', async () => {
    const m = await approvedMerchant();
    const { c } = await staffClient(t, 'admin');
    await recheck(c, m.accountId);
    const token = await lastToken(m.email, RECHECK_SUBJECT);
    expect((await openLink(token)).statusCode).toBe(200);
    expect((await holdOf(m.accountId))!.face_hold_at).not.toBeNull(); // opening is not enough
    expect((await record(token)).statusCode).toBe(200);
    expect(await holdOf(m.accountId)).toEqual({ face_hold_at: null, face_hold_by: null });

    const s = await m.c.get('/api/auth/session');
    expect(s.body.account.faceCheckPending).toBe(false);
    const payout = await m.c.post('/api/payouts', { mode: 'live', currency: 'USD', amount: 1000 });
    expect(payout.body.error?.code).not.toBe('face_verification_pending'); // refused for another reason (no balance), not for the hold
    const rows = await t.db.all<{ purpose: string; status: string }>(
      'SELECT purpose, status FROM face_verifications WHERE account_id = ? ORDER BY created_at',
      m.accountId,
    );
    expect(rows).toEqual([
      { purpose: 'kyc', status: 'recorded' },
      { purpose: 'recheck', status: 'recorded' },
    ]);
    expect(await audits('kyc.face_recheck_completed', m.accountId)).toHaveLength(1);
    expect((await c.get(`/api/admin/merchants/${m.accountId}`)).body.faceHold).toBeNull();
    const owing = await c.get('/api/admin/merchants?pending=face&limit=100');
    expect(owing.body.data.map((x: { accountId: string }) => x.accountId)).not.toContain(m.accountId);
  });

  it('a link that expired does not lift anything; a new e-mail (the merchant’s own button or staff’s) replaces it and the old one is dead', async () => {
    const m = await approvedMerchant();
    const { c } = await staffClient(t, 'admin');
    await recheck(c, m.accountId);
    const old = await lastToken(m.email, RECHECK_SUBJECT);
    await backdate(m.accountId);
    const late = await record(old);
    expect(late.statusCode).toBe(404);
    expect((await holdOf(m.accountId))!.face_hold_at).not.toBeNull();

    const resent = await m.c.post('/api/kyc/face/resend', {}); // the merchant asks for another one from the dashboard
    expect(resent.status).toBe(200);
    expect(resent.body.face.status).toBe('sent');
    expect(await mailsWith(m.email, RECHECK_SUBJECT)).toHaveLength(2);
    const fresh = await lastToken(m.email, RECHECK_SUBJECT);
    expect(fresh).not.toBe(old);

    await cooldownPassed(m.accountId);
    expect((await resendStaff(c, m.accountId)).status).toBe(200); // staff can too
    expect((await record(fresh)).statusCode).toBe(404); // the previous link was replaced
    expect((await record(await lastToken(m.email, RECHECK_SUBJECT))).statusCode).toBe(200);
    expect((await holdOf(m.accountId))!.face_hold_at).toBeNull();
  });

  it('a second request after the first one was completed starts a new one: the earlier recording stays as history', async () => {
    const m = await approvedMerchant();
    const { c } = await staffClient(t, 'admin');
    expect((await recheck(c, m.accountId)).status).toBe(200);
    expect((await record(await lastToken(m.email, RECHECK_SUBJECT))).statusCode).toBe(200);
    expect((await holdOf(m.accountId))!.face_hold_at).toBeNull();
    await cooldownPassed(m.accountId);
    expect((await recheck(c, m.accountId)).status).toBe(200); // the account is asked again, months later or minutes later
    expect((await holdOf(m.accountId))!.face_hold_at).not.toBeNull();
    expect((await record(await lastToken(m.email, RECHECK_SUBJECT))).statusCode).toBe(200);
    const rows = await t.db.all<{ purpose: string; status: string }>(
      'SELECT purpose, status FROM face_verifications WHERE account_id = ? ORDER BY created_at',
      m.accountId,
    );
    expect(rows).toEqual([
      { purpose: 'kyc', status: 'recorded' },
      { purpose: 'recheck', status: 'superseded' },
      { purpose: 'recheck', status: 'recorded' },
    ]);
  });

  it('staff can cancel: the hold is lifted, the live link stops working, it is audited once and cancelling again changes nothing', async () => {
    const m = await approvedMerchant();
    const staff = await makeStaff(t, 'admin');
    const { c } = await staffLogin(t, staff);
    await recheck(c, m.accountId);
    const token = await lastToken(m.email, RECHECK_SUBJECT);
    const r = await cancel(c, m.accountId);
    expect(r.status).toBe(200);
    expect(r.body.hold).toBeNull();
    expect(await holdOf(m.accountId)).toEqual({ face_hold_at: null, face_hold_by: null });
    expect((await record(token)).statusCode).toBe(404);
    const rows = await audits('admin.kyc.face_recheck_canceled', m.accountId);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.meta!)).toEqual({ staffId: staff.id });
    expect((await cancel(c, m.accountId)).status).toBe(200);
    expect(await audits('admin.kyc.face_recheck_canceled', m.accountId)).toHaveLength(1);
    // and it can be asked for again afterwards
    await cooldownPassed(m.accountId);
    expect((await recheck(c, m.accountId)).status).toBe(200);
  });

  it('a staff resend with nothing owed is a 409; sending to an account that is not under re-verification never creates a row', async () => {
    const m = await approvedMerchant();
    const { c } = await staffClient(t, 'admin');
    const r = await resendStaff(c, m.accountId);
    expect(r.status).toBe(409);
    expect((await m.c.post('/api/kyc/face/resend', {})).status).toBe(409);
    const n = await t.db.one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM face_verifications WHERE account_id = ? AND purpose = 'recheck'",
      m.accountId,
    );
    expect(Number(n!.n)).toBe(0);
  });
});

describe('what the database itself refuses', () => {
  it('a re-verification row needs an approved account whose hold is on, and a hold needs an approved Brazilian account', async () => {
    const m = await approvedMerchant();
    const row = () =>
      t.db.run(
        `INSERT INTO face_verifications (id, account_id, user_id, purpose, email_masked, token_hash, status, created_at, expires_at) VALUES (?,?,?,?,?,?,'sent',?,?)`,
        `fv_${randomBytes(8).toString('hex')}`,
        m.accountId,
        m.userId,
        'recheck',
        'a•••@example.com',
        randomBytes(32).toString('hex'),
        new Date().toISOString(),
        new Date(Date.now() + 300_000).toISOString(),
      );
    await expect(row()).rejects.toMatchObject({ code: '42501' }); // no hold on
    const u = await signedUp(t); // not approved, not Brazilian
    await expect(
      t.db.run("UPDATE accounts SET face_hold_at = ?, face_hold_by = 'stf_x' WHERE id = ?", new Date().toISOString(), u.session.account.id),
    ).rejects.toMatchObject({ code: '42501' });
    // the two columns always change together
    await expect(t.db.run('UPDATE accounts SET face_hold_at = ? WHERE id = ?', new Date().toISOString(), m.accountId)).rejects.toThrow(
      /accounts_face_hold_consistent/,
    );
  });
});
