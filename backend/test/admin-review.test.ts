import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDF, TRON_WALLET, addPayoutAccount, makeApp, mailsTo, payoutReadyUser, signedUp, type TestCtx } from './helpers.js';
import { insertPayoutAccount } from '../src/modules/payout-accounts/accounts.js';
import { makeStaff, pendingMerchant, staffLogin, stepUp, type TestStaff } from './admin-helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const audit = (type: string, accountId?: string) =>
  t.db.all<{ meta: string; account_id: string | null }>(
    `SELECT meta, account_id FROM audit_log WHERE type = ?${accountId ? ' AND account_id = ?' : ''} ORDER BY id`,
    ...(accountId ? [type, accountId] : [type]),
  );
const reviewer = async (stepped = true) => {
  const staff = await makeStaff(t, 'reviewer', { name: 'Rita Reviewer' });
  const { c } = await staffLogin(t, staff);
  if (stepped) await stepUp(t, c, staff);
  return { staff, c };
};
const reasons = { reason: 'The document is not readable.' };

describe('identity verification: reading the application', () => {
  it('lists the queue, shows the decrypted application and the documents, and audits the sensitive reads', async () => {
    const m = await pendingMerchant(t);
    const { staff, c } = await reviewer(false);

    const queue = await c.get('/api/admin/verifications');
    expect(queue.status).toBe(200);
    const item = queue.body.data.find((x: { accountId: string }) => x.accountId === m.accountId);
    expect(item).toMatchObject({ status: 'pending_review', businessType: 'individual', country: 'US', owner: { email: m.email } });
    expect(item.submittedAt).toBeTruthy();

    const d = await c.get(`/api/admin/verifications/${m.accountId}`);
    expect(d.status).toBe(200);
    expect(d.body.details).toMatchObject({ legalFirstName: 'Ada', legalLastName: 'Lovelace', dateOfBirth: '1990-05-17', city: 'London' });
    expect(d.body.documents.map((x: { type: string }) => x.type).sort()).toEqual(['identity_document', 'proof_of_address']);
    expect(d.body.documents[0]).toMatchObject({ mime: 'application/pdf', originalName: 'scan.pdf' });
    expect(d.body.payoutAccounts).toHaveLength(1);
    expect(d.body.ownerDetail.email).toBe(m.email);

    const viewed = await audit('admin.kyc.details_viewed', m.accountId);
    expect(viewed).toHaveLength(1);
    expect(JSON.parse(viewed[0]!.meta)).toEqual({ staffId: staff.id });
  });

  it('downloads a document decrypted, as an attachment with locked-down headers, and audits it', async () => {
    const m = await pendingMerchant(t);
    const { staff, c } = await reviewer(false);
    const d = (await c.get(`/api/admin/verifications/${m.accountId}`)).body;
    const doc = d.documents.find((x: { type: string }) => x.type === 'identity_document');
    const r = await c.raw(`/api/admin/verifications/${m.accountId}/documents/${doc.id}/download`);
    expect(r.status).toBe(200);
    expect(Buffer.compare(r.body, PDF('identity_document'))).toBe(0);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['content-disposition']).toMatch(/^attachment; filename="scan\.pdf"/);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(r.headers['cache-control']).toBe('no-store');
    const rows = await audit('admin.kyc.document_viewed', m.accountId);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.meta)).toEqual({ staffId: staff.id, documentId: doc.id });

    // a document id of ANOTHER account is a plain 404 (no cross-account reads), a signed-out request a 401
    const other = await pendingMerchant(t);
    expect((await c.get(`/api/admin/verifications/${other.accountId}/documents/${doc.id}/download`)).status).toBe(404);
    expect((await c.get(`/api/admin/verifications/${m.accountId}/documents/doc_AAAAAAAAAAAAAAAAAAAAAA/download`)).status).toBe(404);
    const anon = await t.app.inject({ method: 'GET', url: `/api/admin/verifications/${m.accountId}/documents/${doc.id}/download` });
    expect(anon.statusCode).toBe(401);
  });

  it('the application of an unknown account is a 404', async () => {
    const { c } = await reviewer(false);
    expect((await c.get('/api/admin/verifications/acct_AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404);
  });
});

describe('identity verification: deciding', () => {
  it('approval needs a fresh code; then it verifies the business, its wizard payout account, records the reviewer, notifies, audits', async () => {
    const m = await pendingMerchant(t);
    const { staff, c } = await reviewer(false);
    await t.db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 10 * 60_000).toISOString(),
      staff.id,
    );
    const refused = await c.post(`/api/admin/verifications/${m.accountId}/approve`);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('recent_auth_required');
    expect((await m.c.get('/api/kyc')).body.status).toBe('pending_review'); // nothing happened

    await stepUp(t, c, staff);
    const ok = await c.post(`/api/admin/verifications/${m.accountId}/approve`);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ accountId: m.accountId, status: 'approved' });

    const acct = (await t.db.one<{ kyc_status: string; kyc_reviewed_by: string; kyc_reviewed_at: string }>(
      'SELECT kyc_status, kyc_reviewed_by, kyc_reviewed_at FROM accounts WHERE id = ?',
      m.accountId,
    ))!;
    expect(acct).toMatchObject({ kyc_status: 'approved', kyc_reviewed_by: staff.id });
    expect((await m.c.get('/api/auth/session')).body.account.liveEnabled).toBe(true);
    expect(await t.db.one("SELECT 1 FROM bank_accounts WHERE account_id = ? AND status = 'approved'", m.accountId)).toBeTruthy();
    const rows = await audit('admin.kyc.approved', m.accountId);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.meta)).toEqual({ via: 'review', staffId: staff.id });
    expect((await mailsTo(t, m.email)).filter((x) => /verified/.test(x.subject))).toHaveLength(1);
    // the queue no longer holds it, the history does
    expect((await c.get('/api/admin/verifications')).body.data.some((x: { accountId: string }) => x.accountId === m.accountId)).toBe(false);
    expect(
      (await c.get('/api/admin/verifications?status=approved')).body.data.some((x: { accountId: string }) => x.accountId === m.accountId),
    ).toBe(true);
  });

  it('approving twice is harmless: no second e-mail, no second audit entry', async () => {
    const m = await pendingMerchant(t);
    const { c } = await reviewer();
    expect((await c.post(`/api/admin/verifications/${m.accountId}/approve`)).status).toBe(200);
    const again = await c.post(`/api/admin/verifications/${m.accountId}/approve`);
    expect(again.status).toBe(200);
    expect(again.body.status).toBe('approved');
    expect(await audit('admin.kyc.approved', m.accountId)).toHaveLength(1);
    expect((await mailsTo(t, m.email)).filter((x) => /verified/.test(x.subject))).toHaveLength(1);
  });

  it('rejection needs a reason; the merchant reads it; it can be fixed and resubmitted', async () => {
    const m = await pendingMerchant(t);
    const { staff, c } = await reviewer();
    for (const bad of [{}, { reason: '' }, { reason: '   ' }, { reason: 'x'.repeat(301) }, { reason: 'ok', extra: 1 }]) {
      const r = await c.post(`/api/admin/verifications/${m.accountId}/reject`, bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect((await m.c.get('/api/kyc')).body.status).toBe('pending_review');

    const ok = await c.post(`/api/admin/verifications/${m.accountId}/reject`, reasons);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.status).toBe('rejected');
    const kyc = (await m.c.get('/api/kyc')).body;
    expect(kyc).toMatchObject({ status: 'rejected', rejectionReason: reasons.reason });
    const rows = await audit('admin.kyc.rejected', m.accountId);
    expect(JSON.parse(rows[0]!.meta)).toEqual({ via: 'review', staffId: staff.id });
    expect(JSON.stringify(rows)).not.toContain(reasons.reason); // the reason is not copied into the trail
    expect((await mailsTo(t, m.email)).filter((x) => /could not verify/.test(x.subject))).toHaveLength(1);
    expect(
      (await t.db.one<{ kyc_reviewed_by: string }>('SELECT kyc_reviewed_by FROM accounts WHERE id = ?', m.accountId))!.kyc_reviewed_by,
    ).toBe(staff.id);
    // the merchant can correct and submit again
    expect((await m.c.post('/api/kyc/submit')).status).toBe(200);
    expect((await c.get('/api/admin/verifications')).body.data.some((x: { accountId: string }) => x.accountId === m.accountId)).toBe(true);
  });

  it('only an application that is under review can be decided', async () => {
    const { c } = await reviewer();
    const draft = await signedUp(t); // never submitted
    const id = draft.session.account.id as string;
    expect((await c.post(`/api/admin/verifications/${id}/approve`)).status).toBe(409);
    expect((await c.post(`/api/admin/verifications/${id}/reject`, reasons)).status).toBe(409);
    expect((await draft.c.get('/api/kyc')).body.status).toBe('not_started');

    const m = await pendingMerchant(t);
    expect((await c.post(`/api/admin/verifications/${m.accountId}/reject`, reasons)).status).toBe(200);
    expect((await c.post(`/api/admin/verifications/${m.accountId}/reject`, reasons)).status).toBe(409); // twice
    const late = await c.post(`/api/admin/verifications/${m.accountId}/approve`); // approving a rejected one needs a new submission first
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('kyc_invalid_state');

    const n = await pendingMerchant(t);
    expect((await c.post(`/api/admin/verifications/${n.accountId}/approve`)).status).toBe(200);
    expect((await c.post(`/api/admin/verifications/${n.accountId}/reject`, reasons)).status).toBe(409); // an approved business is not rejected
    expect((await n.c.get('/api/kyc')).body.status).toBe('approved');
  });

  it('two reviewers deciding the same application at once: exactly one decision stands, and it is consistent', async () => {
    for (let i = 0; i < 3; i++) {
      const m = await pendingMerchant(t);
      const a = await reviewer();
      const b = await reviewer();
      const [x, y] = await Promise.all([
        a.c.post(`/api/admin/verifications/${m.accountId}/approve`),
        b.c.post(`/api/admin/verifications/${m.accountId}/reject`, reasons),
      ]);
      const statuses = [x.status, y.status].sort();
      expect(statuses, JSON.stringify([x.body, y.body])).toEqual([200, 409]);
      const final = (await t.db.one<{ kyc_status: string; kyc_reviewed_by: string; kyc_rejection_reason: string | null }>(
        'SELECT kyc_status, kyc_reviewed_by, kyc_rejection_reason FROM accounts WHERE id = ?',
        m.accountId,
      ))!;
      const winner = x.status === 200 ? a.staff : b.staff;
      expect(final.kyc_reviewed_by).toBe(winner.id);
      expect(final.kyc_status).toBe(x.status === 200 ? 'approved' : 'rejected');
      expect(final.kyc_rejection_reason === null).toBe(x.status === 200);
      const bank = (await t.db.one<{ status: string }>('SELECT status FROM bank_accounts WHERE account_id = ?', m.accountId))!;
      expect(bank.status).toBe(x.status === 200 ? 'approved' : 'in_review'); // a rejection never leaves an approved payout account behind
    }
  });

  it('many parallel approvals: one e-mail, one audit entry', async () => {
    const m = await pendingMerchant(t);
    const { c } = await reviewer();
    const rs = await Promise.all(Array.from({ length: 6 }, () => c.post(`/api/admin/verifications/${m.accountId}/approve`)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(await audit('admin.kyc.approved', m.accountId)).toHaveLength(1);
    expect((await mailsTo(t, m.email)).filter((x) => /verified/.test(x.subject))).toHaveLength(1);
  });

  it('the audit trail stays a valid hash chain after all of this', async () => {
    expect(await t.app.ctx.audit.verifyChain()).toEqual({ ok: true });
  });
});

describe('payout accounts: reviewing', () => {
  const inReview = async (): Promise<{
    id: string;
    accountId: string;
    email: string;
    c: Awaited<ReturnType<typeof payoutReadyUser>>['c'];
  }> => {
    const u = await payoutReadyUser(t);
    const id = await addPayoutAccount(t, u, TRON_WALLET);
    return { id, accountId: u.accountId, email: u.email, c: u.c };
  };

  it('the queue shows name, network, masked label, owner and the business status, and never the address', async () => {
    const p = await inReview();
    const { c } = await reviewer(false);
    const r = await c.get('/api/admin/payout-accounts');
    expect(r.status).toBe(200);
    const row = r.body.data.find((x: { id: string }) => x.id === p.id);
    expect(row).toMatchObject({
      accountId: p.accountId,
      network: 'tron',
      name: 'Main wallet',
      label: 'Tron (TRC20) · TR7NHq…Lj6t',
      status: 'in_review',
      reviewedBy: null,
      rejectionReason: null,
      kycStatus: 'approved',
      owner: { email: p.email },
    });
    expect(JSON.stringify(r.body)).not.toMatch(/TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t|details/);
  });

  it('approval: a fresh code, the reviewer is named, the merchant is told and can use it, audited, idempotent', async () => {
    const p = await inReview();
    const { staff, c } = await reviewer(false);
    await t.db.run('UPDATE staff_sessions SET step_up_at = NULL WHERE staff_id = ?', staff.id);
    expect((await c.post(`/api/admin/payout-accounts/${p.id}/approve`)).body.error.code).toBe('recent_auth_required');
    await stepUp(t, c, staff);

    const ok = await c.post(`/api/admin/payout-accounts/${p.id}/approve`);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ id: p.id, status: 'approved', reviewedBy: 'Rita Reviewer' });
    expect((await p.c.get('/api/payout-accounts')).body.data[0].status).toBe('approved');
    const rows = await audit('admin.payout_account.approved', p.accountId);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.meta)).toMatchObject({ bankAccountId: p.id, network: 'tron', reviewer: staff.id });
    expect((await mailsTo(t, p.email)).filter((x) => /payout wallet is approved/.test(x.subject))).toHaveLength(1);

    const again = await c.post(`/api/admin/payout-accounts/${p.id}/approve`);
    expect(again.status).toBe(200);
    expect(await audit('admin.payout_account.approved', p.accountId)).toHaveLength(1);
    expect((await mailsTo(t, p.email)).filter((x) => /payout wallet is approved/.test(x.subject))).toHaveLength(1);
    // it moved from the queue to the history
    expect((await c.get('/api/admin/payout-accounts')).body.data.some((x: { id: string }) => x.id === p.id)).toBe(false);
    const hist = await c.get('/api/admin/payout-accounts?status=approved&network=tron');
    expect(hist.body.data.find((x: { id: string }) => x.id === p.id).reviewedBy).toBe('Rita Reviewer');
  });

  it('rejection: a reason is required and shown to the merchant, which can then add another account', async () => {
    const p = await inReview();
    const { c } = await reviewer();
    expect((await c.post(`/api/admin/payout-accounts/${p.id}/reject`, {})).status).toBe(400);
    expect((await c.post(`/api/admin/payout-accounts/${p.id}/reject`, { reason: '  ' })).status).toBe(400);
    const r = await c.post(`/api/admin/payout-accounts/${p.id}/reject`, { reason: 'The holder name does not match.' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'rejected', rejectionReason: 'The holder name does not match.' });
    const mine = (await p.c.get('/api/payout-accounts')).body.data[0];
    expect(mine).toMatchObject({ status: 'rejected', rejectionReason: 'The holder name does not match.' });
    expect((await mailsTo(t, p.email)).filter((x) => /was not approved/.test(x.subject))).toHaveLength(1);
    expect((await c.post(`/api/admin/payout-accounts/${p.id}/reject`, reasons)).status).toBe(409); // twice
    expect((await c.post(`/api/admin/payout-accounts/${p.id}/approve`)).status).toBe(409); // a rejected account stays rejected
  });

  it('cannot be approved while the business itself is not verified', async () => {
    const draft = await signedUp(t);
    const accountId = draft.session.account.id as string;
    const bank = await insertPayoutAccount(t.app.ctx, { accountId, body: TRON_WALLET, status: 'in_review' });
    const { c } = await reviewer();
    const r = await c.post(`/api/admin/payout-accounts/${bank.id}/approve`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('kyc_invalid_state');
    expect((await t.db.one<{ status: string }>('SELECT status FROM bank_accounts WHERE id = ?', bank.id))!.status).toBe('in_review');
    // the list says why
    const row = (await c.get('/api/admin/payout-accounts')).body.data.find((x: { id: string }) => x.id === bank.id);
    expect(row.kycStatus).toBe('not_started');
    // rejecting one is still possible
    expect((await c.post(`/api/admin/payout-accounts/${bank.id}/reject`, reasons)).status).toBe(200);
  });

  it('who reviewed it: a staff name, "Identity review" for the wizard, "System" for anything else', async () => {
    const m = await pendingMerchant(t);
    const { c } = await reviewer();
    await c.post(`/api/admin/verifications/${m.accountId}/approve`);
    const wizard = (await c.get(`/api/admin/merchants/${m.accountId}`)).body.payoutAccounts[0];
    expect(wizard.reviewedBy).toBe('Identity review');
    const u = await payoutReadyUser(t);
    const bank = await insertPayoutAccount(t.app.ctx, { accountId: u.accountId, body: TRON_WALLET, status: 'approved', reviewedBy: 'dev' });
    expect(
      (await c.get(`/api/admin/merchants/${u.accountId}`)).body.payoutAccounts.find((x: { id: string }) => x.id === bank.id).reviewedBy,
    ).toBe('System');
  });

  it('two reviewers at once: one decision stands', async () => {
    const p = await inReview();
    const a = await reviewer();
    const b = await reviewer();
    const [x, y] = await Promise.all([
      a.c.post(`/api/admin/payout-accounts/${p.id}/approve`),
      b.c.post(`/api/admin/payout-accounts/${p.id}/reject`, reasons),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    const st = (await t.db.one<{ status: string }>('SELECT status FROM bank_accounts WHERE id = ?', p.id))!.status;
    expect(st).toBe(x.status === 200 ? 'approved' : 'rejected');
    expect((await mailsTo(t, p.email)).filter((m) => /payout wallet (is approved|was not approved)/.test(m.subject))).toHaveLength(1);
  });

  it('an unknown or malformed payout account id is a 404', async () => {
    const { c } = await reviewer();
    expect((await c.post('/api/admin/payout-accounts/bank_AAAAAAAAAAAAAAAAAAAAAA/approve')).status).toBe(404);
    expect((await c.post('/api/admin/payout-accounts/nope/approve')).status).toBe(404);
  });

  it('support can read the queue but never decide', async () => {
    const p = await inReview();
    const s = await makeStaff(t, 'support');
    const { c } = await staffLogin(t, s);
    await stepUp(t, c, s);
    expect((await c.get('/api/admin/payout-accounts')).status).toBe(200);
    expect((await c.post(`/api/admin/payout-accounts/${p.id}/approve`)).status).toBe(403);
    expect((await t.db.one<{ status: string }>('SELECT status FROM bank_accounts WHERE id = ?', p.id))!.status).toBe('in_review');
  });
});

describe('existing callers keep working', () => {
  it('the dev/script approval path is unchanged (unconditional, no reviewer, the old audit type)', async () => {
    const { approveKyc } = await import('../src/modules/kyc/service.js');
    const u = await signedUp(t);
    const id = u.session.account.id as string;
    expect(await approveKyc(t.app.ctx, id, 'script')).toBe(true);
    expect(await approveKyc(t.app.ctx, id, 'script')).toBe(false);
    const acct = (await t.db.one<{ kyc_reviewed_by: string | null }>('SELECT kyc_reviewed_by FROM accounts WHERE id = ?', id))!;
    expect(acct.kyc_reviewed_by).toBeNull();
    expect(await audit('kyc.approved', id)).toHaveLength(1);
  });
});

export type { TestStaff };
