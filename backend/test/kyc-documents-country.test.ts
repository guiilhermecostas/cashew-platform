import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrations } from '../src/db/migrations/index.js';
import { MAX_DOCUMENTS } from '../src/modules/kyc/documents.js';
import {
  KYC_DETAILS,
  PDF,
  TRON_WALLET,
  makeApp,
  multipart,
  signedUp,
  uploadDoc,
  verifyEmail,
  type Client,
  type TestCtx,
} from './helpers.js';
import { makeStaff, staffLogin } from './admin-helpers.js';

/** The "Upload your documents" step follows each country's rules (ADR-0018), end to end through the API. */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const BR_INDIVIDUAL = { businessType: 'individual', country: 'BR' } as const;
const BR_DETAILS = { ...KYC_DETAILS, taxId: '529.982.247-25', city: 'São Paulo', postalCode: '01310-100' } as const;
const dir = (accountId: string) => join(t.env.UPLOAD_DIR, accountId);
const files = (accountId: string) => (existsSync(dir(accountId)) ? readdirSync(dir(accountId)).length : 0);
const state = async (c: Client) => (await c.get('/api/kyc')).body;
const docRows = (accountId: string) =>
  t.db.all<{ type: string; kind: string | null; side: string | null }>(
    'SELECT type, kind, side FROM kyc_documents WHERE account_id = ? ORDER BY type, kind, side',
    accountId,
  );

/** A user whose verification is in Brazil (individual) with the details saved. */
async function brUser() {
  const u = await signedUp(t);
  expect((await u.c.put('/api/kyc/business', BR_INDIVIDUAL)).status).toBe(200);
  expect((await u.c.put('/api/kyc/details', BR_DETAILS)).status, 'BR details').toBe(200);
  return { ...u, accountId: u.session.account.id as string };
}
const rg = (c: Client, side: 'front' | 'back', marker: string = side) =>
  uploadDoc(c, 'identity_document', PDF(marker), { kind: 'rg', side });
const cnh = (c: Client, marker = 'cnh') => uploadDoc(c, 'identity_document', PDF(marker), { kind: 'cnh', side: 'single' });
const bill = (c: Client) => uploadDoc(c, 'proof_of_address', PDF('bill'), { kind: 'utility_bill', side: 'single' });

describe('the state of the verification carries the country rules', () => {
  it('Brazil: the requirement list names RG / CNH and the address proofs, with their sides', async () => {
    const u = await brUser();
    const s = await state(u.c);
    expect(s.requiredDocuments).toEqual(['identity_document', 'proof_of_address']);
    const id = s.documentRequirements[0];
    expect(id).toMatchObject({ slot: 'identity_document', required: true, satisfied: false, chosenKind: null, missingSides: [] });
    expect(id.accepted.map((k: { kind: string; sides: string[] }) => [k.kind, k.sides])).toEqual([
      ['rg', ['front', 'back']],
      ['cnh', ['single']],
    ]);
    expect(s.documentRequirements[1].accepted.map((k: { kind: string }) => k.kind)).toEqual([
      'utility_bill',
      'bank_statement',
      'lease_agreement',
    ]);
  });

  it('before the business step there are no rules and no document can be uploaded', async () => {
    const u = await signedUp(t);
    const s = await state(u.c);
    expect(s.documentRequirements).toEqual([]);
    expect(s.requiredDocuments).toEqual([]);
    const r = await uploadDoc(u.c, 'identity_document', PDF());
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('file_rejected');
    expect(r.body.error.message).toBe('Complete the business step first.');
  });
});

describe('uploading by kind and side', () => {
  it('an RG needs front AND back; each upload shows what is still missing', async () => {
    const u = await brUser();
    const a = (await rg(u.c, 'front')).body;
    expect(a.steps.documents).toBe(false);
    expect(a.documentRequirements[0]).toMatchObject({ satisfied: false, chosenKind: 'rg', missingSides: ['back'] });
    expect(a.documents[0]).toMatchObject({ type: 'identity_document', kind: 'rg', side: 'front', counts: true });
    const b = (await rg(u.c, 'back')).body;
    expect(b.documentRequirements[0]).toMatchObject({ satisfied: true, chosenKind: 'rg', missingSides: [] });
    expect(b.steps.documents).toBe(false); // the proof of address is still missing
    const c = (await bill(u.c)).body;
    expect(c.steps.documents).toBe(true);
    expect(c.documents).toHaveLength(3);
  });

  it('a CNH is one file and completes the identity slot on its own', async () => {
    const u = await brUser();
    const r = (await cnh(u.c)).body;
    expect(r.documentRequirements[0]).toMatchObject({ satisfied: true, chosenKind: 'cnh' });
    expect((await bill(u.c)).body.steps.documents).toBe(true);
  });

  it('choosing another kind for the slot replaces the files of the kind it is not (one choice per slot), on disk too', async () => {
    const u = await brUser();
    await rg(u.c, 'front');
    await rg(u.c, 'back');
    expect(files(u.accountId)).toBe(2);
    const s = (await cnh(u.c)).body;
    expect(s.documents.map((d: { kind: string; side: string }) => [d.kind, d.side])).toEqual([['cnh', 'single']]);
    expect(files(u.accountId)).toBe(1);
    // and back again
    await rg(u.c, 'front');
    expect((await docRows(u.accountId)).map((d) => `${d.kind}:${d.side}`)).toEqual(['rg:front']);
  });

  it('a newer file for the same kind and side replaces the older one; the other side is kept', async () => {
    const u = await brUser();
    await rg(u.c, 'front', 'v1');
    await rg(u.c, 'back');
    const s = (await rg(u.c, 'front', 'v2')).body;
    expect(s.documents).toHaveLength(2);
    expect(files(u.accountId)).toBe(2);
    const front = s.documents.find((d: { side: string }) => d.side === 'front');
    const dl = await u.c.raw(`/api/kyc/documents/${front.id}/download`);
    expect(dl.body.equals(PDF('v2'))).toBe(true);
  });

  it('refuses what the country does not accept, with a reason the person can act on', async () => {
    const u = await brUser();
    const cases: [string, Awaited<ReturnType<typeof uploadDoc>>, RegExp][] = [
      [
        'kind not accepted in Brazil',
        await uploadDoc(u.c, 'identity_document', PDF(), { kind: 'passport', side: 'single' }),
        /not accepted in Brazil/,
      ],
      [
        'RG as one file',
        await rg(u.c, 'front').then(() => uploadDoc(u.c, 'identity_document', PDF(), { kind: 'rg', side: 'single' })),
        /front and the back/,
      ],
      ['CNH front', await uploadDoc(u.c, 'identity_document', PDF(), { kind: 'cnh', side: 'front' }), /single file/],
      [
        'company slot for an individual',
        await uploadDoc(u.c, 'company_registration', PDF(), { kind: 'contrato_social', side: 'single' }),
        /not needed/,
      ],
      [
        'an identity kind in the address slot',
        await uploadDoc(u.c, 'proof_of_address', PDF(), { kind: 'rg', side: 'front' }),
        /not accepted/,
      ],
    ];
    for (const [name, r, msg] of cases) {
      expect(r.status, name).toBe(400);
      expect(r.body.error.code, name).toBe('file_rejected');
      expect(r.body.error.message, name).toMatch(msg);
    }
    // nothing but the RG front that was accepted on the way
    expect((await docRows(u.accountId)).map((d) => `${d.kind}:${d.side}`)).toEqual(['rg:front']);
    expect(files(u.accountId)).toBe(1);
  });

  it('malformed or missing fields are validation errors; unknown fields (a client-supplied country, for one) are refused', async () => {
    const u = await brUser();
    const bad = async (over: Parameters<typeof uploadDoc>[3]) => uploadDoc(u.c, 'identity_document', PDF(), over);
    for (const kind of ['RG', 'rg!', 'r g', '', '../rg', 'a'.repeat(41)])
      expect((await bad({ kind, side: 'front' })).body.error.code, kind).toBe('validation_error');
    expect((await bad({ kind: 'rg', side: 'left' })).body.error.code).toBe('validation_error');
    expect((await bad({ kind: null, side: 'front' })).body.error.code).toBe('validation_error');
    expect((await bad({ kind: 'rg', side: null })).body.error.code).toBe('validation_error');
    expect((await uploadDoc(u.c, 'passport', PDF(), {})).body.error.code).toBe('validation_error');
    for (const extra of [{ country: 'US' }, { businessType: 'company' }, { requirement: 'x' }] as Record<string, string>[]) {
      const r = await bad({ kind: 'rg', side: 'front', extra });
      expect(r.status, JSON.stringify(extra)).toBe(400);
      expect(r.body.error.code).toBe('file_rejected');
    }
    // a duplicate field is refused too
    const m = multipart({ type: 'identity_document', kind: 'rg', side: 'front' }, { name: 'a.pdf', type: 'application/pdf', data: PDF() });
    const dup = Buffer.concat([Buffer.from(m.payload.toString('latin1').replace('name="kind"', 'name="side"'), 'latin1')]);
    expect((await u.c.req('POST', '/api/kyc/documents', dup, m.headers)).status).toBe(400);
    expect(await docRows(u.accountId)).toEqual([]);
    expect(files(u.accountId)).toBe(0);
  });

  it('the rules come from the STORED country: a US account cannot upload an RG, whatever the client says', async () => {
    const u = await signedUp(t);
    await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'US' });
    const r = await uploadDoc(u.c, 'identity_document', PDF(), { kind: 'rg', side: 'front' });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/not accepted in United States/);
    expect((await uploadDoc(u.c, 'identity_document', PDF(), { kind: 'passport', side: 'single' })).status).toBe(201);
  });

  it('keeps the file checks: type sniffing, size and the audit trail without file names', async () => {
    const u = await brUser();
    expect((await uploadDoc(u.c, 'identity_document', PDF(), { kind: 'cnh', side: 'single', mime: 'image/png' })).status).toBe(415);
    const ok = await uploadDoc(u.c, 'identity_document', PDF('x'), { kind: 'cnh', side: 'single', name: 'my-private-name.pdf' });
    expect(ok.status).toBe(201);
    const rows = await t.db.all<{ meta: string }>(
      "SELECT meta FROM audit_log WHERE type = 'kyc.document_uploaded' AND account_id = ?",
      u.accountId,
    );
    expect(rows).toHaveLength(1);
    const meta = JSON.parse(rows[0]!.meta);
    expect(meta).toMatchObject({ type: 'identity_document', kind: 'cnh', side: 'single' });
    expect(JSON.stringify(meta)).not.toMatch(/my-private-name/);
  });
});

describe('two uploads at the same moment', () => {
  it('for the same slot, kind and side: exactly one file survives, in the database and on disk', async () => {
    const u = await brUser();
    const rs = await Promise.all([1, 2, 3, 4].map((i) => rg(u.c, 'front', `race-${i}`)));
    for (const r of rs) expect([201, 409, 500].includes(r.status) ? r.status : 0, JSON.stringify(r.body)).not.toBe(500);
    expect(rs.filter((r) => r.status === 201).length).toBeGreaterThanOrEqual(1);
    expect(await docRows(u.accountId)).toEqual([{ type: 'identity_document', kind: 'rg', side: 'front' }]);
    expect(files(u.accountId)).toBe(1);
  });

  it('for different kinds of one slot: only one kind is left (one choice per slot)', async () => {
    const u = await brUser();
    await Promise.all([rg(u.c, 'front', 'a'), cnh(u.c, 'b')]);
    const kinds = new Set((await docRows(u.accountId)).map((d) => d.kind));
    expect(kinds.size).toBe(1);
    expect(files(u.accountId)).toBe((await docRows(u.accountId)).length);
  });
});

describe('submitting follows the country', () => {
  async function ready(u: Awaited<ReturnType<typeof brUser>>) {
    expect((await u.c.post('/api/kyc/payout-accounts', TRON_WALLET)).status).toBe(201);
    await verifyEmail(t, u.email);
  }
  it('Brazil with one side of the RG is refused, with an RG back or a CNH it is submitted', async () => {
    const u = await brUser();
    await ready(u);
    await rg(u.c, 'front');
    await bill(u.c);
    const refused = await u.c.post('/api/kyc/submit', {});
    expect(refused.status).toBe(409);
    expect(refused.body.error.fields.documents).toBe('Incomplete');
    await rg(u.c, 'back');
    const ok = await u.c.post('/api/kyc/submit', {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.status).toBe('pending_review');
  });
  it('a CNH alone is enough for the identity slot', async () => {
    const u = await brUser();
    await ready(u);
    await cnh(u.c);
    await bill(u.c);
    expect((await u.c.post('/api/kyc/submit', {})).status).toBe(200);
  });
  it('United States: a passport (one file) is enough', async () => {
    const u = await signedUp(t);
    await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'US' });
    await u.c.put('/api/kyc/details', KYC_DETAILS);
    await u.c.post('/api/kyc/payout-accounts', TRON_WALLET);
    await verifyEmail(t, u.email);
    await uploadDoc(u.c, 'identity_document', PDF('p'));
    expect((await u.c.post('/api/kyc/submit', {})).status).toBe(409);
    await uploadDoc(u.c, 'proof_of_address', PDF('b'));
    expect((await u.c.post('/api/kyc/submit', {})).status).toBe(200);
  });
  it('a Brazilian company needs the registration, the CNPJ card and the representative’s identity', async () => {
    const u = await signedUp(t);
    await u.c.put('/api/kyc/business', { businessType: 'company', country: 'BR' });
    const s = await state(u.c);
    expect(s.requiredDocuments).toEqual(['company_registration', 'company_tax_registration', 'identity_document']);
    await uploadDoc(u.c, 'company_registration', PDF('c'), { kind: 'contrato_social', side: 'single' });
    await uploadDoc(u.c, 'identity_document', PDF('i'), { kind: 'cnh', side: 'single' });
    expect((await state(u.c)).steps.documents).toBe(false);
    const done = (await uploadDoc(u.c, 'company_tax_registration', PDF('t'), { kind: 'cartao_cnpj', side: 'single' })).body;
    expect(done.steps.documents).toBe(true);
  });
});

describe('changing the country after uploading', () => {
  it('the files are kept but stop counting; the person is told which slot to redo; submit refuses the old set', async () => {
    const u = await brUser();
    await rg(u.c, 'front');
    await rg(u.c, 'back');
    await bill(u.c);
    expect((await state(u.c)).steps.documents).toBe(true);

    const s = (await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'US' })).body;
    expect(s.documents).toHaveLength(3); // never silently deleted
    expect(files(u.accountId)).toBe(3);
    expect(s.documents.find((d: { kind: string }) => d.kind === 'rg').counts).toBe(false);
    expect(s.documents.find((d: { kind: string }) => d.kind === 'utility_bill').counts).toBe(true); // a utility bill fits in the US too
    expect(s.steps.documents).toBe(false);
    expect(s.documentRequirements[0]).toMatchObject({ slot: 'identity_document', satisfied: false, chosenKind: null });
    expect(s.documentRequirements[1]).toMatchObject({ slot: 'proof_of_address', satisfied: true });

    // redoing the identity slot (the person's own upload) replaces the files that no longer fit
    const fixed = (await uploadDoc(u.c, 'identity_document', PDF('p'), { kind: 'passport', side: 'single' })).body;
    expect(fixed.documents.map((d: { kind: string }) => d.kind).sort()).toEqual(['passport', 'utility_bill']);
    expect(fixed.steps.documents).toBe(true);
  });

  it('an old set never passes the submit under the new rules', async () => {
    const u = await brUser();
    await u.c.post('/api/kyc/payout-accounts', TRON_WALLET);
    await verifyEmail(t, u.email);
    await cnh(u.c);
    await bill(u.c);
    await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'US' });
    await u.c.put('/api/kyc/details', KYC_DETAILS);
    const r = await u.c.post('/api/kyc/submit', {});
    expect(r.status).toBe(409);
    expect(r.body.error.fields.documents).toBe('Incomplete');
  });
});

describe('files from before the country rules (no kind)', () => {
  it('still count for their slot, are shown as such, and cannot be created any more', async () => {
    const u = await signedUp(t);
    await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'US' });
    const accountId = u.session.account.id as string;
    await uploadDoc(u.c, 'identity_document', PDF('keep'));
    await t.admin.run('UPDATE kyc_documents SET kind = NULL, side = NULL WHERE account_id = ?', accountId); // as an old row looked
    const s = await state(u.c);
    expect(s.documents[0]).toMatchObject({ type: 'identity_document', kind: null, side: null, counts: true });
    expect(s.documentRequirements[0]).toMatchObject({ satisfied: true, chosenKind: null });
    // a new upload for the slot replaces the legacy file
    const r = (await uploadDoc(u.c, 'identity_document', PDF('new'), { kind: 'drivers_license', side: 'front' })).body;
    expect(r.documents).toHaveLength(1);
    expect(r.documents[0]).toMatchObject({ kind: 'drivers_license', side: 'front' });
    expect(r.documentRequirements[0]).toMatchObject({ satisfied: false, missingSides: ['back'] });
  });
});

describe('limits', () => {
  it(`at most ${MAX_DOCUMENTS} files per application (stale files count; replacements do not)`, async () => {
    const u = await signedUp(t);
    await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'US' });
    const accountId = u.session.account.id as string;
    for (let i = 0; i < MAX_DOCUMENTS; i++)
      await t.db.run(
        'INSERT INTO kyc_documents (id, account_id, type, kind, side, original_name, mime, size_bytes, storage_key, sha256, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        `doc_fill${i}`,
        accountId,
        'identity_document',
        `old_kind_${i}`,
        'single',
        'old.pdf',
        'application/pdf',
        10,
        `fill-${i}-${'x'.repeat(24)}.enc`,
        'x',
        new Date().toISOString(),
      );
    const over = await uploadDoc(u.c, 'proof_of_address', PDF(), { kind: 'utility_bill', side: 'single' });
    expect(over.status).toBe(409);
    // the identity upload replaces the stale kinds of ITS slot, so it fits
    expect((await uploadDoc(u.c, 'identity_document', PDF(), { kind: 'passport', side: 'single' })).status).toBe(201);
    expect((await docRows(accountId)).length).toBe(1);
  });
});

describe('the staff console sees the kind and the side', () => {
  it('shows each file’s kind (readable), side, whether it still counts, and the country checklist', async () => {
    const u = await brUser();
    await rg(u.c, 'front');
    await rg(u.c, 'back');
    await bill(u.c);
    const staff = await makeStaff(t, 'reviewer', { name: 'Rita Reviewer' });
    const { c } = await staffLogin(t, staff);
    const d = (await c.get(`/api/admin/verifications/${u.accountId}`)).body;
    const id = d.documents.filter((x: { type: string }) => x.type === 'identity_document');
    expect(
      id.map((x: { kind: string; side: string; kindLabel: string; counts: boolean }) => [x.kind, x.side, x.kindLabel, x.counts]),
    ).toEqual([
      ['rg', 'front', 'RG (Registro Geral)', true],
      ['rg', 'back', 'RG (Registro Geral)', true],
    ]);
    expect(d.documentChecklist.map((x: { slot: string; satisfied: boolean }) => [x.slot, x.satisfied])).toEqual([
      ['identity_document', true],
      ['proof_of_address', true],
    ]);
    // after a change of country the reviewer sees that the file was uploaded under other rules
    await u.c.put('/api/kyc/business', { businessType: 'individual', country: 'US' });
    const after = (await c.get(`/api/admin/verifications/${u.accountId}`)).body;
    expect(after.documents.find((x: { kind: string }) => x.kind === 'rg').counts).toBe(false);
    expect(after.documentChecklist[0]).toMatchObject({ slot: 'identity_document', satisfied: false });
  });
});

describe('migration 0006_kyc_document_kinds', () => {
  const sql = () => migrations.find((m) => m.id === '0006_kyc_document_kinds')!.sql;
  const insert = (accountId: string, v: { type?: string; kind: string | null; side: string | null; n?: number }) =>
    t.db.run(
      'INSERT INTO kyc_documents (id, account_id, type, kind, side, original_name, mime, size_bytes, storage_key, sha256, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      `doc_m${Math.random().toString(36).slice(2, 10)}`,
      accountId,
      v.type ?? 'identity_document',
      v.kind,
      v.side,
      'a.pdf',
      'application/pdf',
      1,
      `mig-${Math.random().toString(36).slice(2)}${'x'.repeat(20)}.enc`,
      'x',
      new Date().toISOString(),
    );

  it('is registered after the others, and its SQL can be run again without harm', async () => {
    const ids = migrations.map((m) => m.id);
    expect(ids.indexOf('0006_kyc_document_kinds')).toBeGreaterThan(ids.indexOf('0005_usdt_payouts'));
    await t.admin.script(sql());
    await t.admin.script(sql());
  });

  it('keeps kind and side together, well-formed, and one file per slot / kind / side', async () => {
    const u = await signedUp(t);
    const id = u.session.account.id as string;
    await insert(id, { kind: null, side: null }); // legacy
    await insert(id, { kind: 'rg', side: 'front' });
    await expect(insert(id, { kind: 'rg', side: 'front' })).rejects.toThrow(); // duplicate
    await insert(id, { kind: 'rg', side: 'back' });
    await expect(insert(id, { kind: 'cnh', side: null })).rejects.toThrow(); // kind without side
    await expect(insert(id, { kind: null, side: 'front' })).rejects.toThrow(); // side without kind
    await expect(insert(id, { kind: 'cnh', side: 'left' })).rejects.toThrow(); // unknown side
    await expect(insert(id, { kind: 'Bad Kind', side: 'single' })).rejects.toThrow(); // malformed kind
    await expect(insert(id, { type: 'selfie', kind: 'cnh', side: 'single' })).rejects.toThrow(); // unknown slot
    await insert(id, { type: 'company_tax_registration', kind: 'cartao_cnpj', side: 'single' }); // the new slot is allowed
  });
});
