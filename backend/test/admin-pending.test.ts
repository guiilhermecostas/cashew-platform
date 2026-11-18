import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AdminMerchantDetailSchema, AdminMerchantPageSchema, FACE_LIMITS } from '@cashew/shared';
import {
  Client,
  enableMfa,
  KYC_DETAILS,
  makeApp,
  mailsTo,
  ORIGIN,
  PDF,
  signedUp,
  TRON_WALLET,
  uploadDoc,
  verifyEmail,
  type TestCtx,
} from './helpers.js';
import { makeStaff, staffClient, staffLogin, stepUp } from './admin-helpers.js';

/**
 * The staff list of Brazilian accounts that still owe the face verification and/or the authenticator (ADR-0031, docs/admin.md): the `pending` filter and the
 * `pending` field of every row, on a real PostgreSQL, through the HTTP API. Face verification is ON in `t` and OFF in `off`.
 */
let t: TestCtx;
let off: TestCtx;
let admin: Awaited<ReturnType<typeof staffClient>>;
beforeAll(async () => {
  t = await makeApp({ FACE_VERIFICATION: 'on' });
  off = await makeApp();
  admin = await staffClient(t, 'admin');
});
afterAll(async () => {
  await t.app.close();
  await off.app.close();
});
afterEach(() => vi.useRealTimers());

const BR_DETAILS = { ...KYC_DETAILS, taxId: '529.982.247-25', city: 'São Paulo', postalCode: '01310-100' } as const;
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), randomBytes(2000)]);
const META = {
  consent: true,
  durationMs: 12_000,
  steps: [
    { step: 'left', startMs: 0, endMs: 4000 },
    { step: 'right', startMs: 4000, endMs: 8000 },
    { step: 'smile', startMs: 8000, endMs: 12_000 },
  ],
};

interface M {
  c: Client;
  accountId: string;
  email: string;
  password: string;
}
/** A merchant with the whole wizard done in `country` (the e-mail is verified). `submit: false` stops before the submission. */
async function applicant(x: TestCtx, opts: { country?: string; submit?: boolean; mfa?: boolean } = {}): Promise<M> {
  const country = opts.country ?? 'BR';
  const u = await signedUp(x);
  await verifyEmail(x, u.email);
  expect((await u.c.put('/api/kyc/business', { businessType: 'individual', country })).status).toBe(200);
  expect((await u.c.put('/api/kyc/details', country === 'BR' ? BR_DETAILS : KYC_DETAILS)).status).toBe(200);
  const doc = country === 'BR' ? { kind: 'cnh', side: 'single' } : { kind: 'passport', side: 'single' };
  expect((await uploadDoc(u.c, 'identity_document', PDF('id'), doc)).status).toBe(201);
  expect((await uploadDoc(u.c, 'proof_of_address', PDF('bill'), { kind: 'utility_bill', side: 'single' })).status).toBe(201);
  expect((await u.c.post('/api/kyc/payout-accounts', TRON_WALLET)).status).toBe(201);
  if (opts.mfa) await enableMfa(u.c, u.password);
  if (opts.submit !== false) expect((await u.c.post('/api/kyc/submit')).status).toBe(200);
  return { c: u.c, accountId: u.session.account.id as string, email: u.email, password: u.password };
}

const SUBJECT = 'Confirme sua identidade no Cash.ew';
const tokenOf = async (x: TestCtx, email: string) => {
  const m = (await mailsTo(x, email)).filter((r) => r.subject === SUBJECT).at(-1)!;
  return /\/face#([A-Za-z0-9_-]{43})(?:\s|$)/.exec(m.body)![1]!;
};
const faceCall = (path: string, token: string, extra: Record<string, string> = {}, payload?: Buffer) =>
  t.app.inject({
    method: 'POST',
    url: `/api/face/${path}`,
    headers: { origin: ORIGIN, 'x-face-token': token, ...extra },
    ...(payload ? { payload } : {}),
  });
const openLink = async (m: M) => expect((await faceCall('open', await tokenOf(t, m.email))).statusCode).toBe(200);
const record = async (m: M) => {
  const r = await faceCall('video', await tokenOf(t, m.email), { 'content-type': 'video/webm', 'x-face-meta': JSON.stringify(META) }, WEBM);
  expect(r.statusCode, r.body).toBe(200);
};

type Row = { accountId: string; kycStatus: string; country: string | null; pending: { face: string | null; mfa: boolean } };
const list = async (qs = '', c: Client = admin.c) => {
  const r = await c.get(`/api/admin/merchants${qs ? `?${qs}` : ''}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return AdminMerchantPageSchema.parse(r.body) as { data: Row[]; nextCursor: string | null };
};
const ids = async (qs = '') => (await list(qs)).data.map((r) => r.accountId).sort();
const sorted = (...ms: M[]) => ms.map((m) => m.accountId).sort();
const pendingOf = async (m: M) => (await list(`q=${m.accountId}`)).data.find((r) => r.accountId === m.accountId)!.pending;

// The cast, in the face-ON app. Names say what is owed: face state / authenticator.
let sent: M; //       BR, submitted, e-mail sent, not opened      -> face sent,    mfa owed
let opened: M; //     BR, link opened, not recorded               -> face opened,  authenticator on
let recorded: M; //   BR, recorded                                -> no face,      mfa owed
let expired: M; //    BR, link expired                            -> face expired (after the clock moves), authenticator on
let notSent: M; //    BR, under review, but no e-mail was ever sent (it was submitted before the feature) -> face not_sent
let draft: M; //      BR, wizard not submitted                    -> nothing sent: only mfa owed
let legacy: M; //     BR, approved before the feature existed     -> no face, mfa owed
let rejected: M; //   BR, rejected after the e-mail               -> the link was ended: no face, mfa owed
let foreign: M; //    US, submitted, no authenticator             -> never pending
let done: M; //       BR, recorded and authenticator on           -> nothing pending
let blockedBr: M; //  BR, face sent, blocked                      -> to test the filters together

describe('the merchants list: who still owes the face verification and the authenticator', () => {
  beforeAll(async () => {
    sent = await applicant(t);
    opened = await applicant(t, { mfa: true });
    await openLink(opened);
    recorded = await applicant(t);
    await record(recorded);
    expired = await applicant(t, { mfa: true });
    notSent = await applicant(t, { submit: false });
    await t.db.run(
      "UPDATE accounts SET kyc_status = 'pending_review', kyc_submitted_at = ? WHERE id = ?",
      new Date().toISOString(),
      notSent.accountId,
    );
    draft = await applicant(t, { submit: false });
    legacy = await applicant(t, { submit: false });
    await t.db.run(
      "UPDATE accounts SET kyc_status = 'approved', kyc_submitted_at = ?, kyc_reviewed_at = ? WHERE id = ?",
      new Date().toISOString(),
      new Date().toISOString(),
      legacy.accountId,
    );
    rejected = await applicant(t);
    const staff = await makeStaff(t, 'reviewer');
    const rv = await staffLogin(t, staff);
    await stepUp(t, rv.c, staff);
    expect((await rv.c.post(`/api/admin/verifications/${rejected.accountId}/reject`, { reason: 'Blurry document' })).status).toBe(200);
    foreign = await applicant(t, { country: 'US' });
    done = await applicant(t, { mfa: true });
    await record(done);
    blockedBr = await applicant(t);
    await stepUp(t, admin.c, admin.staff);
    expect((await admin.c.post(`/api/admin/merchants/${blockedBr.accountId}/block`, { reason: 'Test' })).status).toBe(200);
  });

  it('every row says what is pending; non-Brazilian, undecided and finished accounts show nothing', async () => {
    expect(await pendingOf(sent)).toEqual({ face: 'sent', mfa: true });
    expect(await pendingOf(opened)).toEqual({ face: 'opened', mfa: false });
    expect(await pendingOf(recorded)).toEqual({ face: null, mfa: true });
    expect(await pendingOf(notSent)).toEqual({ face: 'not_sent', mfa: true });
    expect(await pendingOf(draft)).toEqual({ face: null, mfa: true }); // nothing is sent before the submission
    expect(await pendingOf(legacy)).toEqual({ face: null, mfa: true }); // approved before the feature: not face-pending
    expect(await pendingOf(rejected)).toEqual({ face: null, mfa: true }); // a rejection ends the link; a new submission starts over
    expect(await pendingOf(foreign)).toEqual({ face: null, mfa: false });
    expect(await pendingOf(done)).toEqual({ face: null, mfa: false });
    // the contract: exactly these two keys, nothing else about the verification
    for (const r of (await list('limit=100')).data) expect(Object.keys(r.pending).sort()).toEqual(['face', 'mfa']);
  });

  it('a link that ran out of time reads "expired", and a new e-mail makes it "sent" again', async () => {
    expect(await pendingOf(expired)).toEqual({ face: 'sent', mfa: false });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + (FACE_LIMITS.linkMinutes * 60 + 5) * 1000 });
    expect(await pendingOf(expired)).toEqual({ face: 'expired', mfa: false });
    expect(await pendingOf(sent)).toEqual({ face: 'expired', mfa: true }); // the same for every link that was not used
    expect(await pendingOf(opened)).toEqual({ face: 'expired', mfa: false }); // opened, but never recorded
    expect(await pendingOf(recorded)).toEqual({ face: null, mfa: true }); // a recording never expires
    expect(await ids('pending=face')).toEqual(sorted(sent, opened, expired, notSent, blockedBr));
    const again = await expired.c.post('/api/kyc/face/resend');
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(await pendingOf(expired)).toEqual({ face: 'sent', mfa: false });
    vi.useRealTimers();
    // the clock is back: the others are valid again as far as the database knows ('sent' rows with a future expiry)
    expect(await pendingOf(sent)).toEqual({ face: 'sent', mfa: true });
  });

  it('pending=face lists only Brazilian applications under review without a recording', async () => {
    const rows = (await list('pending=face&limit=100')).data;
    expect(rows.map((r) => r.accountId).sort()).toEqual(sorted(sent, opened, expired, notSent, blockedBr));
    expect(rows.every((r) => r.country === 'BR' && r.kycStatus === 'pending_review' && r.pending.face !== null)).toBe(true);
  });

  it('pending=mfa lists Brazilian accounts without an authenticator, whatever their verification status', async () => {
    const rows = (await list('pending=mfa&limit=100')).data;
    expect(rows.map((r) => r.accountId).sort()).toEqual(sorted(sent, recorded, notSent, draft, legacy, rejected, blockedBr));
    expect(rows.every((r) => r.country === 'BR' && r.pending.mfa)).toBe(true);
    expect(new Set(rows.map((r) => r.kycStatus))).toEqual(new Set(['pending_review', 'in_progress', 'approved', 'rejected']));
  });

  it('pending=any is the union, and non-Brazilian accounts are in none of them', async () => {
    const any = await ids('pending=any&limit=100');
    expect(any).toEqual(sorted(sent, opened, recorded, expired, notSent, draft, legacy, rejected, blockedBr));
    expect(any).not.toContain(foreign.accountId);
    expect(any).not.toContain(done.accountId);
    expect([...(await ids('pending=face')), ...(await ids('pending=mfa'))].sort().filter((v, i, a) => a.indexOf(v) === i)).toEqual(any);
  });

  it('works with the other filters and the search', async () => {
    expect(await ids('pending=any&kycStatus=pending_review')).toEqual(sorted(sent, opened, recorded, expired, notSent, blockedBr));
    expect(await ids('pending=face&blocked=true')).toEqual(sorted(blockedBr));
    expect(await ids('pending=face&blocked=false')).toEqual(sorted(sent, opened, expired, notSent));
    expect(await ids('pending=mfa&kycStatus=approved')).toEqual(sorted(legacy));
    expect(await ids(`pending=face&q=${encodeURIComponent(sent.email.toUpperCase())}`)).toEqual(sorted(sent));
    expect(await ids(`pending=face&q=${recorded.accountId}`)).toEqual([]); // found by the search, but nothing is pending on the face side
    expect(await ids(`pending=mfa&q=${recorded.accountId}`)).toEqual(sorted(recorded));
    expect(await ids(`pending=any&q=${foreign.accountId}`)).toEqual([]);
  });

  it('paginates with the filter: every match exactly once, newest first, whatever the page size', async () => {
    for (const filter of ['face', 'mfa', 'any']) {
      const expected = await ids(`pending=${filter}&limit=100`);
      for (const size of [1, 2, 3]) {
        const got: Row[] = [];
        let cursor: string | null = null;
        for (let i = 0; i < 50; i++) {
          const p = await list(`pending=${filter}&limit=${size}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
          expect(p.data.length).toBeLessThanOrEqual(size);
          got.push(...p.data);
          cursor = p.nextCursor;
          if (!cursor) break;
        }
        expect(cursor, `${filter} ${size}`).toBeNull();
        expect(got.map((r) => r.accountId).sort(), `${filter} ${size}`).toEqual(expected);
        expect(new Set(got.map((r) => r.accountId)).size).toBe(got.length);
        const times = (await list(`pending=${filter}&limit=100`)).data.map((r) => r.accountId);
        expect(got.map((r) => r.accountId)).toEqual(times);
      }
    }
  });

  it('the merchant page carries the same two facts', async () => {
    for (const [m, pending] of [
      [sent, { face: 'sent', mfa: true }],
      [opened, { face: 'opened', mfa: false }],
      [notSent, { face: 'not_sent', mfa: true }],
      [foreign, { face: null, mfa: false }],
    ] as const) {
      const d = await admin.c.get(`/api/admin/merchants/${m.accountId}`);
      expect(d.status).toBe(200);
      expect(AdminMerchantDetailSchema.parse(d.body).pending).toEqual(pending);
    }
  });

  it('turning the authenticator on removes the account from the list', async () => {
    const m = await applicant(t, { submit: false });
    expect(await ids('pending=mfa&limit=100')).toContain(m.accountId);
    await enableMfa(m.c, m.password);
    expect(await ids('pending=mfa&limit=100')).not.toContain(m.accountId);
    expect(await pendingOf(m)).toEqual({ face: null, mfa: false });
  });

  it('refuses an unknown value, a repeated one and any other parameter', async () => {
    for (const qs of [
      'pending=all',
      'pending=FACE',
      'pending=',
      'pending=face&pending=mfa',
      "pending=face'%20OR%20'1'='1",
      'pending[]=face',
      'facePending=true',
    ]) {
      const r = await admin.c.get(`/api/admin/merchants?${qs}`);
      expect(r.status, qs).toBe(400);
    }
  });

  it('the list answers in one round of queries whatever the number of accounts (no query per row)', async () => {
    const seen: string[] = [];
    const orig = t.db.all.bind(t.db);
    const spy = vi
      .spyOn(t.app.ctx.db, 'all')
      .mockImplementation(((sql: string, ...p: never[]) => (seen.push(sql), orig(sql, ...p))) as never);
    try {
      await list('pending=any&limit=100');
    } finally {
      spy.mockRestore();
    }
    expect(seen.filter((s) => /FROM accounts a/.test(s))).toHaveLength(1);
    expect(seen.filter((s) => /face_verifications/.test(s))).toHaveLength(1); // the lateral join of that same query: not a query per row
  });

  it('needs the merchants permission, like the list itself', async () => {
    const noMerchants = await makeStaff(t, 'support', { permissions: ['payments:read'] });
    const nm = await staffLogin(t, noMerchants);
    expect((await nm.c.get('/api/admin/merchants?pending=face')).status).toBe(403);
    expect((await nm.c.get('/api/admin/merchants')).status).toBe(403);
    const reader = await makeStaff(t, 'support', { permissions: ['merchants:read'] });
    const rd = await staffLogin(t, reader);
    expect((await rd.c.get('/api/admin/merchants?pending=any')).status).toBe(200);
    // no session, and a merchant's session, get nothing
    expect((await new Client(t.app).get('/api/admin/merchants?pending=face')).status).toBe(401);
    expect((await sent.c.get('/api/admin/merchants?pending=face')).status).toBeGreaterThanOrEqual(401);
  });

  it('shows nothing but statuses: no token, link, video, phone or masked address in the rows', async () => {
    const text = JSON.stringify((await list('pending=face&limit=100')).data);
    expect(text).not.toMatch(/token|face#|video|•|storage|expires/i);
    for (const r of (await list('pending=face&limit=100')).data)
      expect(Object.keys(r).sort()).toEqual([
        'accountId',
        'blockedAt',
        'businessType',
        'country',
        'createdAt',
        'kycStatus',
        'owner',
        'pending',
      ]);
  });
});

describe('with the feature OFF nothing is ever face-pending (the 2FA side still works)', () => {
  it('a Brazilian application under review has no face state, the face filter is empty and the other one still lists the account', async () => {
    const a = await applicant(off);
    const b = await applicant(off, { mfa: true });
    const s = await staffClient(off, 'admin');
    const get = async (qs: string) => AdminMerchantPageSchema.parse((await s.c.get(`/api/admin/merchants?${qs}&limit=100`)).body).data;
    expect((await get('')).find((r) => r.accountId === a.accountId)).toMatchObject({
      kycStatus: 'pending_review',
      pending: { face: null, mfa: true },
    });
    expect((await get('')).find((r) => r.accountId === b.accountId)).toMatchObject({ pending: { face: null, mfa: false } });
    expect(await get('pending=face')).toEqual([]);
    expect((await get('pending=mfa')).map((r) => r.accountId)).toEqual([a.accountId]);
    expect((await get('pending=any')).map((r) => r.accountId)).toEqual([a.accountId]);
    const d = await s.c.get(`/api/admin/merchants/${a.accountId}`);
    expect(AdminMerchantDetailSchema.parse(d.body).pending).toEqual({ face: null, mfa: true });
  });
});
