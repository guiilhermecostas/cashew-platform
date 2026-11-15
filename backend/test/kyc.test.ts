import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KYC_MAX_FILE_BYTES } from '@cashew/shared';
import { approveKyc as approveSvc, rejectKyc } from '../src/modules/kyc/service.js';
import { decryptField } from '../src/lib/crypto.js';
import { sanitizeFileName, sniffMime } from '../src/modules/kyc/documents.js';
import {
  Client,
  ETH_WALLET,
  KYC_BUSINESS,
  KYC_DETAILS,
  PDF,
  PNG,
  TRON_WALLET,
  completeKyc,
  makeApp,
  multipart,
  reauth,
  signedUp,
  uploadDoc,
  verifyEmail,
  type TestCtx,
} from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

/** A signed-up user. By default the business step is already saved (US, individual): uploads are judged by the account's country rules. */
const fresh = async (withBusiness = true) => {
  const u = await signedUp(t);
  if (withBusiness) expect((await u.c.put('/api/kyc/business', KYC_BUSINESS)).status).toBe(200);
  return { ...u, accountId: u.session.account.id as string };
};
const uploadDir = (accountId: string) => join(t.env.UPLOAD_DIR, accountId);

describe('KYC wizard', () => {
  it('starts empty, then walks the 4 steps and submit → approve', async () => {
    const u = await fresh(false);
    const s0 = (await u.c.get('/api/kyc')).body;
    expect(s0).toMatchObject({
      status: 'not_started',
      businessType: null,
      steps: { business: false, details: false, documents: false, payout: false },
      requiredDocuments: [],
      details: null,
    });

    const s1 = (await u.c.put('/api/kyc/business', KYC_BUSINESS)).body;
    expect(s1).toMatchObject({
      status: 'in_progress',
      businessType: 'individual',
      country: 'US',
      steps: { business: true },
      requiredDocuments: ['identity_document', 'proof_of_address'],
      documentRequirements: [
        { slot: 'identity_document', satisfied: false, chosenKind: null, missingSides: [] },
        { slot: 'proof_of_address', satisfied: false, chosenKind: null, missingSides: [] },
      ],
    });

    const s2 = (await u.c.put('/api/kyc/details', KYC_DETAILS)).body;
    expect(s2.steps.details).toBe(true);
    expect(s2.details).toMatchObject({ legalFirstName: 'Ada', city: 'London' });

    await uploadDoc(u.c, 'identity_document', PDF('id'));
    const s3 = (await uploadDoc(u.c, 'proof_of_address', PNG, { mime: 'image/png', name: 'bill.png' })).body;
    expect(s3.steps.documents).toBe(true);
    expect(s3.documents).toHaveLength(2);

    // not submittable until a payout wallet exists, and the email must be verified (sign-up already proves it: simulate an unverified address)
    await t.db.run('UPDATE users SET email_verified_at = NULL WHERE email = ?', u.email);
    expect((await u.c.post('/api/kyc/submit')).body.error.code).toBe('email_not_verified');
    await verifyEmail(t, u.email);
    const early = await u.c.post('/api/kyc/submit');
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('kyc_invalid_state');
    expect(early.body.error.fields).toEqual({ payout: 'Incomplete' });

    const s4 = (await u.c.post('/api/kyc/payout-accounts', TRON_WALLET)).body;
    expect(s4.steps.payout).toBe(true);
    expect(s4.payoutAccounts[0]).toMatchObject({ network: 'tron', name: 'Main wallet', label: 'Tron (TRC20) · TR7NHq…Lj6t' });

    const sub = await u.c.post('/api/kyc/submit');
    expect(sub.status).toBe(200);
    expect(sub.body.status).toBe('pending_review');
    expect(sub.body.submittedAt).toBeTruthy();
    expect((await u.c.post('/api/kyc/submit')).body.error.code).toBe('kyc_invalid_state'); // already under review

    expect(await approveSvc(t.app.ctx, u.accountId, 'dev')).toBe(true);
    expect(await approveSvc(t.app.ctx, u.accountId, 'dev')).toBe(false); // idempotent
    const done = (await u.c.get('/api/kyc')).body;
    expect(done.status).toBe('approved');
    expect(done.reviewedAt).toBeTruthy();
    expect((await u.c.get('/api/auth/session')).body.account.liveEnabled).toBe(true);
    expect(await t.db.one("SELECT 1 FROM audit_log WHERE type = 'kyc.submitted' AND account_id = ?", u.accountId)).toBeTruthy();
    expect(await t.db.one("SELECT 1 FROM audit_log WHERE type = 'kyc.approved' AND account_id = ?", u.accountId)).toBeTruthy();
    expect(await t.db.one("SELECT 1 FROM dev_outbox WHERE to_addr = ? AND subject LIKE '%verified%'", u.email)).toBeTruthy();
  });

  it('rejection can be fixed and resubmitted; the reason is shown', async () => {
    const u = await fresh();
    await verifyEmail(t, u.email);
    await completeKyc(u.c);
    await u.c.post('/api/kyc/submit');
    await rejectKyc(t.app.ctx, u.accountId, 'Document is blurry');
    const s = (await u.c.get('/api/kyc')).body;
    expect(s).toMatchObject({ status: 'rejected', rejectionReason: 'Document is blurry' });
    expect((await uploadDoc(u.c, 'identity_document', PDF('v2'))).status).toBe(201);
    expect((await u.c.get('/api/kyc')).body.status).toBe('in_progress');
    expect((await u.c.post('/api/kyc/submit')).body.status).toBe('pending_review');
  });

  it('is locked while under review and after approval (409 kyc_invalid_state)', async () => {
    const u = await fresh();
    await verifyEmail(t, u.email);
    await completeKyc(u.c);
    const doc = (await u.c.get('/api/kyc')).body.documents[0].id as string;
    await u.c.post('/api/kyc/submit');
    for (const r of [
      await u.c.put('/api/kyc/business', KYC_BUSINESS),
      await u.c.put('/api/kyc/details', KYC_DETAILS),
      await uploadDoc(u.c, 'identity_document', PDF()),
      await u.c.del(`/api/kyc/documents/${doc}`),
      await u.c.post('/api/kyc/payout-accounts', ETH_WALLET),
    ]) {
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('kyc_invalid_state');
    }
    await approveSvc(t.app.ctx, u.accountId);
    expect((await u.c.put('/api/kyc/business', KYC_BUSINESS)).body.error.code).toBe('kyc_invalid_state');
    expect((await u.c.post('/api/kyc/submit')).status).toBe(409);
  });

  it('step 2 must match step 1, and changing the business type clears saved details', async () => {
    const u = await fresh(false);
    expect((await u.c.put('/api/kyc/details', KYC_DETAILS)).status).toBe(409); // step 1 missing
    await u.c.put('/api/kyc/business', KYC_BUSINESS);
    const company = {
      businessType: 'company',
      legalName: 'Analytical Engines Ltd',
      registrationNumber: 'REG-998877',
      taxId: 'TAX-112233',
      addressLine1: '1 Way',
      city: 'London',
      postalCode: 'N1',
      representativeFirstName: 'Ada',
      representativeLastName: 'Lovelace',
      representativeTitle: 'CEO',
      representativeDateOfBirth: '1985-01-01',
    };
    const mismatch = await u.c.put('/api/kyc/details', company);
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error.fields.businessType).toBeTruthy();
    await u.c.put('/api/kyc/details', KYC_DETAILS);
    const s = (await u.c.put('/api/kyc/business', { businessType: 'company', country: 'DE' })).body;
    expect(s.steps.details).toBe(false);
    expect(s.details).toBeNull();
    expect(s.requiredDocuments).toEqual(['company_registration', 'identity_document']); // Germany: the registry extract and the representative's ID
    const after = (await u.c.put('/api/kyc/details', company)).body;
    // national / tax ids are never echoed
    expect(JSON.stringify(after)).not.toMatch(/REG-998877|TAX-112233/);
    expect(after.details.legalName).toBe('Analytical Engines Ltd');
  });

  it('encrypts details, wallet addresses and documents at rest', async () => {
    const u = await fresh();
    await u.c.put('/api/kyc/business', KYC_BUSINESS);
    await u.c.put('/api/kyc/details', KYC_DETAILS);
    await u.c.post('/api/kyc/payout-accounts', ETH_WALLET);
    await u.c.post('/api/kyc/payout-accounts', TRON_WALLET);
    const marker = 'TOP-SECRET-DOCUMENT-BYTES-0123456789';
    await uploadDoc(u.c, 'identity_document', PDF(marker), { name: 'my-passport.pdf' });

    const acct = (await t.db.one<{ kyc_details_enc: string }>('SELECT kyc_details_enc FROM accounts WHERE id = ?', u.accountId))!;
    expect(acct.kyc_details_enc.startsWith('v2.')).toBe(true);
    expect(acct.kyc_details_enc).not.toMatch(/Lovelace|1990-05-17|Analytical/);

    const banks = await t.db.all<{ details_enc: string; label: string }>(
      'SELECT details_enc, label FROM bank_accounts WHERE account_id = ?',
      u.accountId,
    );
    expect(banks).toHaveLength(2);
    for (const b of banks) {
      expect(b.details_enc.startsWith('v2.')).toBe(true);
      expect(b.details_enc).not.toContain(TRON_WALLET.address);
      expect(b.details_enc.toLowerCase()).not.toContain(ETH_WALLET.address.toLowerCase());
      expect(b.label).not.toContain(TRON_WALLET.address);
    }
    expect(banks.map((b) => b.label).sort()).toEqual(['Ethereum (ERC20) · 0xdac1…1ec7', 'Tron (TRC20) · TR7NHq…Lj6t']);
    expect(JSON.stringify((await u.c.get('/api/kyc')).body)).not.toContain(TRON_WALLET.address);

    const files = readdirSync(uploadDir(u.accountId));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[A-Za-z0-9_-]{32}\.enc$/); // random name, original name ignored
    const bytes = readFileSync(join(uploadDir(u.accountId), files[0]!));
    expect(bytes.includes(Buffer.from(marker))).toBe(false);
    expect(bytes.subarray(0, 5).toString()).not.toBe('%PDF-');
  });

  it('only ever shows masked wallet labels; the same wallet cannot be added twice; delete is soft and frees it', async () => {
    const u = await fresh();
    const first = await u.c.post('/api/kyc/payout-accounts', TRON_WALLET);
    expect(first.status).toBe(201);
    expect(first.body.payoutAccounts[0]).toMatchObject({ label: 'Tron (TRC20) · TR7NHq…Lj6t', status: 'in_review', rejectionReason: null });
    expect(JSON.stringify(first.body)).not.toContain(TRON_WALLET.address);
    const again = await u.c.post('/api/kyc/payout-accounts', { ...TRON_WALLET, name: 'Again' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('payout_account_exists');
    expect(again.body.error.message).toMatch(/already registered/);
    expect((await u.c.post('/api/kyc/payout-accounts', ETH_WALLET)).status).toBe(201); // another wallet is fine
    const id = (await u.c.get('/api/kyc')).body.payoutAccounts[0].id as string;
    expect((await u.c.del(`/api/kyc/payout-accounts/${id}`)).body.payoutAccounts).toHaveLength(1);
    expect((await t.db.one<{ deleted_at: string }>('SELECT deleted_at FROM bank_accounts WHERE id = ?', id))!.deleted_at).toBeTruthy();
    expect((await u.c.post('/api/kyc/payout-accounts', TRON_WALLET)).status).toBe(201); // the removed wallet can be registered again
    expect((await u.c.del(`/api/kyc/payout-accounts/${id}`)).status).toBe(404); // already gone
  });

  it('after approval the wizard routes refuse: payout accounts are then managed in Settings with two factors and a review', async () => {
    const u = await fresh();
    await u.c.post('/api/kyc/payout-accounts', TRON_WALLET);
    const id = (await u.c.get('/api/kyc')).body.payoutAccounts[0].id as string;
    await approveSvc(t.app.ctx, u.accountId);
    await reauth(u.c);
    for (const r of [await u.c.post('/api/kyc/payout-accounts', ETH_WALLET), await u.c.del(`/api/kyc/payout-accounts/${id}`)]) {
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('kyc_invalid_state');
      expect(r.body.error.message).toMatch(/Settings > Payouts/);
    }
    expect(await t.db.all('SELECT 1 FROM bank_accounts WHERE account_id = ? AND deleted_at IS NULL', u.accountId)).toHaveLength(1);
  });
});

describe('document upload hardening', () => {
  it('stores the file, replaces per type, serves it back as an attachment', async () => {
    const u = await fresh();
    const first = (await uploadDoc(u.c, 'identity_document', PDF('one'), { name: 'passport.pdf' })).body;
    const id1 = first.documents[0].id as string;
    expect(first.documents[0]).toMatchObject({ type: 'identity_document', originalName: 'passport.pdf' });
    const second = (await uploadDoc(u.c, 'identity_document', PDF('two'), { name: 'passport-v2.pdf' })).body;
    expect(second.documents).toHaveLength(1);
    expect(readdirSync(uploadDir(u.accountId))).toHaveLength(1); // the replaced file is gone from disk
    expect((await u.c.raw(`/api/kyc/documents/${id1}/download`)).status).toBe(404);

    const id2 = second.documents[0].id as string;
    const dl = await u.c.raw(`/api/kyc/documents/${id2}/download`);
    expect(dl.status).toBe(200);
    expect(dl.headers['content-type']).toBe('application/pdf');
    expect(dl.headers['content-disposition']).toMatch(/^attachment; filename="passport-v2\.pdf"/);
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    expect(dl.body.equals(PDF('two'))).toBe(true);

    expect((await u.c.del(`/api/kyc/documents/${id2}`)).body.documents).toHaveLength(0);
    expect(readdirSync(uploadDir(u.accountId))).toHaveLength(0);
  });

  it('rejects a wrong declared type, spoofed content, empty files and bad fields', async () => {
    const u = await fresh();
    const cases: [string, Awaited<ReturnType<typeof uploadDoc>>][] = [
      ['text/plain declared', await uploadDoc(u.c, 'identity_document', PDF(), { mime: 'text/plain' })],
      [
        'html declared',
        await uploadDoc(u.c, 'identity_document', Buffer.from('<script>alert(1)</script>'), { mime: 'text/html', name: 'x.pdf' }),
      ],
      [
        'exe content as png',
        await uploadDoc(u.c, 'identity_document', Buffer.from('MZ\x90\x00 not an image'), { mime: 'image/png', name: 'x.png' }),
      ],
      ['pdf content declared png', await uploadDoc(u.c, 'identity_document', PDF(), { mime: 'image/png', name: 'x.png' })],
      ['png content declared pdf', await uploadDoc(u.c, 'identity_document', PNG, { mime: 'application/pdf' })],
      ['html with pdf mime', await uploadDoc(u.c, 'identity_document', Buffer.from('<html>%PDF-</html>'), { mime: 'application/pdf' })],
      ['empty file', await uploadDoc(u.c, 'identity_document', Buffer.alloc(0))],
      ['wrong field name', await uploadDoc(u.c, 'identity_document', PDF(), { field: 'upload' })],
    ];
    for (const [name, r] of cases) {
      expect(r.status, name).toBeGreaterThanOrEqual(400);
      expect(r.status, name).toBeLessThan(500);
      expect(r.body.error.code, name).toBe('file_rejected');
    }
    expect((await uploadDoc(u.c, 'passport', PDF())).body.error.code).toBe('validation_error'); // unknown document type
    const m = multipart(
      { type: 'identity_document', kind: 'passport', side: 'single', role: 'admin' },
      { name: 'a.pdf', type: 'application/pdf', data: PDF() },
    );
    expect((await u.c.req('POST', '/api/kyc/documents', m.payload, m.headers)).status).toBe(400); // unexpected field
    const noFile = multipart({ type: 'identity_document', kind: 'passport', side: 'single' });
    expect((await u.c.req('POST', '/api/kyc/documents', noFile.payload, noFile.headers)).status).toBe(400);
    expect((await u.c.post('/api/kyc/documents', { type: 'identity_document' })).status).toBe(415); // not multipart
    expect(existsSync(uploadDir(u.accountId)) ? readdirSync(uploadDir(u.accountId)) : []).toHaveLength(0);
    expect((await u.c.get('/api/kyc')).body.documents).toHaveLength(0);
  });

  it('rejects oversize files (413) and two files in one request', async () => {
    const u = await fresh();
    const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(KYC_MAX_FILE_BYTES, 0x20)]);
    const r = await uploadDoc(u.c, 'identity_document', big);
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe('file_rejected');
    const ok = await uploadDoc(
      u.c,
      'identity_document',
      Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(KYC_MAX_FILE_BYTES - 100, 0x20)]),
    );
    expect(ok.status).toBe(201);

    const boundary = 'xyz';
    const two = Buffer.from(
      ['type', 'file', 'file']
        .map((n, i) =>
          i === 0
            ? `--${boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\nproof_of_address\r\n`
            : `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4 ${i}\r\n`,
        )
        .join('') + `--${boundary}--\r\n`,
    );
    const res = await u.c.req('POST', '/api/kyc/documents', two, { 'content-type': `multipart/form-data; boundary=${boundary}` });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect((await u.c.get('/api/kyc')).body.documents.map((d: { type: string }) => d.type)).toEqual(['identity_document']);
  });

  it('ignores client file names for storage (path traversal)', async () => {
    const u = await fresh();
    const evil = [
      '../../../../etc/passwd',
      '..\\..\\windows\\system32\\cmd.exe',
      '/etc/shadow',
      'a/../../b.pdf',
      '.hidden',
      '<img src=x onerror=alert(1)>.pdf',
      'x\r\nSet-Cookie: pwn=1.pdf',
    ];
    for (const name of evil) {
      const r = await uploadDoc(u.c, 'identity_document', PDF(), { name });
      expect(r.status, name).toBe(201);
      const stored = r.body.documents[0].originalName as string;
      expect(stored).not.toMatch(/[\\/<>\r\n]|^\./);
      const dl = await u.c.raw(`/api/kyc/documents/${r.body.documents[0].id}/download`);
      expect(String(dl.headers['content-disposition'])).not.toMatch(/[\r\n]/);
    }
    // everything lives under <UPLOAD_DIR>/<accountId>/<random>.enc and nowhere else
    expect(readdirSync(uploadDir(u.accountId)).every((f) => /^[A-Za-z0-9_-]+\.enc$/.test(f))).toBe(true);
    expect(readdirSync(t.env.UPLOAD_DIR).every((d) => d.startsWith('acct_'))).toBe(true);
  });

  it('sniffs magic bytes and sanitises names (unit)', () => {
    expect(sniffMime(Buffer.from('%PDF-1.7'))).toBe('application/pdf');
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('image/jpeg');
    expect(sniffMime(PNG)).toBe('image/png');
    expect(sniffMime(Buffer.from('GIF89a'))).toBeNull();
    expect(sniffMime(Buffer.from('%PD'))).toBeNull();
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName(undefined)).toBe('document');
    expect(sanitizeFileName('a'.repeat(300) + '.pdf').length).toBeLessThanOrEqual(100);
  });
});

describe('KYC isolation and hygiene', () => {
  it('other accounts cannot see, download or delete documents and bank accounts (always 404)', async () => {
    const a = await fresh(),
      b = await fresh();
    const doc = (await uploadDoc(a.c, 'identity_document', PDF('a-only'))).body.documents[0].id as string;
    const bank = (await a.c.post('/api/kyc/payout-accounts', TRON_WALLET)).body.payoutAccounts[0].id as string;
    expect((await b.c.raw(`/api/kyc/documents/${doc}/download`)).status).toBe(404);
    expect((await b.c.del(`/api/kyc/documents/${doc}`)).status).toBe(404);
    expect((await b.c.del(`/api/kyc/payout-accounts/${bank}`)).status).toBe(404);
    expect((await b.c.del('/api/kyc/documents/..%2F..%2Fetc')).status).toBe(404);
    expect((await b.c.get('/api/kyc')).body.documents).toEqual([]);
    expect((await a.c.get('/api/kyc')).body.documents).toHaveLength(1); // untouched
  });

  it('rejects unknown fields (mass assignment) on every KYC body', async () => {
    const u = await fresh(false);
    expect((await u.c.put('/api/kyc/business', { ...KYC_BUSINESS, kycStatus: 'approved' })).status).toBe(400);
    expect((await u.c.put('/api/kyc/details', { ...KYC_DETAILS, kycStatus: 'approved' })).status).toBe(400);
    expect((await u.c.post('/api/kyc/payout-accounts', { ...TRON_WALLET, accountId: 'acct_x' })).status).toBe(400);
    expect((await u.c.get('/api/kyc')).body.status).toBe('not_started');
  });

  it('never writes details or identifiers into the audit log', async () => {
    const u = await fresh();
    await u.c.put('/api/kyc/business', KYC_BUSINESS);
    await u.c.put('/api/kyc/details', KYC_DETAILS);
    await u.c.post('/api/kyc/payout-accounts', TRON_WALLET);
    const rows = JSON.stringify(await t.db.all('SELECT type, meta FROM audit_log WHERE account_id = ?', u.accountId));
    expect(rows).not.toMatch(/Lovelace|1990|021000021|000123456789|London/);
  });

  it('auto-approves ~3 s after submit when KYC_AUTO_APPROVE is on', async () => {
    const t2 = await makeApp({ KYC_AUTO_APPROVE: 'true' });
    try {
      const u = await signedUp(t2);
      await verifyEmail(t2, u.email);
      await completeKyc(u.c);
      expect((await u.c.post('/api/kyc/submit')).body.status).toBe('pending_review');
      await new Promise((r) => setTimeout(r, 3300));
      expect((await u.c.get('/api/kyc')).body.status).toBe('approved');
    } finally {
      await t2.app.close();
    }
  });

  it("dev routes approve/reject only the caller's own account", async () => {
    const a = await fresh(false),
      b = await fresh(false);
    expect((await new Client(t.app).post('/api/dev/kyc/approve')).status).toBe(401);
    expect((await a.c.post('/api/dev/kyc/reject', { reason: 'x' })).status).toBe(409); // nothing under review
    await verifyEmail(t, a.email);
    await completeKyc(a.c);
    await a.c.post('/api/kyc/submit');
    expect((await a.c.post('/api/dev/kyc/reject', { reason: 'Looks fake' })).body).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Looks fake',
    });
    expect((await a.c.post('/api/dev/kyc/reject', { reason: 'x', extra: 1 })).status).toBe(400);
    expect((await a.c.post('/api/dev/kyc/approve')).body.status).toBe('approved');
    expect((await b.c.get('/api/kyc')).body.status).toBe('not_started');
  });
});

describe('tax IDs by country: Brazil needs a valid CPF / CNPJ, everywhere else they are optional', () => {
  const CPF = '529.982.247-25';
  const CNPJ = '11.222.333/0001-81';
  const individual = { ...KYC_DETAILS };
  const company = {
    businessType: 'company',
    legalName: 'Máquinas Analíticas Ltda',
    registrationNumber: CNPJ,
    addressLine1: 'Av. Paulista 1000',
    city: 'São Paulo',
    state: 'SP',
    postalCode: '01310-100',
    representativeFirstName: 'Ada',
    representativeLastName: 'Lovelace',
    representativeTitle: 'CEO',
    representativeDateOfBirth: '1985-03-02',
  };

  it('an individual in Brazil must give a valid CPF; it is stored canonical and encrypted, and never echoed', async () => {
    const u = await fresh();
    expect((await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'BR' })).status).toBe(200);
    for (const taxId of [undefined, '', '529.982.247-26', '111.111.111-11', '1234', 'abcdefghijk']) {
      const r = await u.c.put('/api/kyc/details', { ...individual, ...(taxId === undefined ? {} : { taxId }) });
      expect(r.status, String(taxId)).toBe(400);
      expect(r.body.error.fields.taxId, String(taxId)).toMatch(/CPF/);
    }
    const ok = await u.c.put('/api/kyc/details', { ...individual, taxId: CPF });
    expect(ok.status).toBe(200);
    const enc = (await t.db.one<{ kyc_details_enc: string }>('SELECT kyc_details_enc FROM accounts WHERE id = ?', u.accountId))!
      .kyc_details_enc;
    expect(enc).not.toContain('52998224725');
    const stored = JSON.parse(decryptField(t.env.encryptionKey, enc, `account:${u.accountId}:kyc`));
    expect(stored.taxId).toBe('52998224725'); // no punctuation
    expect(JSON.stringify((await u.c.get('/api/kyc')).body)).not.toMatch(/52998224725|529\.982/); // never echoed
  });

  it('a company in Brazil must give a valid CNPJ as its registration number (letters allowed since the 2026 format)', async () => {
    const u = await fresh();
    await u.c.put('/api/kyc/business', { businessType: 'company', country: 'BR' });
    const bad = await u.c.put('/api/kyc/details', { ...company, registrationNumber: '11.222.333/0001-82' });
    expect([bad.status, bad.body.error.fields.registrationNumber]).toEqual([400, 'Enter a valid CNPJ']);
    expect((await u.c.put('/api/kyc/details', { ...company, registrationNumber: '12.ABC.345/01DE-35' })).status).toBe(200);
    expect((await u.c.put('/api/kyc/details', company)).status).toBe(200);
    const stored = JSON.parse(
      decryptField(
        t.env.encryptionKey,
        (await t.db.one<{ kyc_details_enc: string }>('SELECT kyc_details_enc FROM accounts WHERE id = ?', u.accountId))!.kyc_details_enc,
        `account:${u.accountId}:kyc`,
      ),
    );
    expect(stored.registrationNumber).toBe('11222333000181');
  });

  it('elsewhere a tax ID is optional free text; changing the country sends the user back to the details step', async () => {
    const u = await fresh();
    await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'US' });
    expect((await u.c.put('/api/kyc/details', individual)).status).toBe(200);
    expect((await u.c.put('/api/kyc/details', { ...individual, taxId: 'whatever 123' })).status).toBe(200);
    expect((await u.c.get('/api/kyc')).body.steps.details).toBe(true);
    // the rules depend on the country: a change invalidates the details that were typed for the other one
    await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'BR' });
    const after = (await u.c.get('/api/kyc')).body;
    expect(after.country).toBe('BR');
    expect(after.steps.details).toBe(false);
    // and Brazil is a country like any other for step 1
    expect((await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'KP' })).status).toBe(400);
  });
});
