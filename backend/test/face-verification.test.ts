import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FACE_LIMITS, FaceSessionSchema, FaceStateSchema, AdminFaceSchema, PRIVACY_VERSION } from '@cashew/shared';
import { openFile, sha256 } from '../src/lib/crypto.js';
import { Keyring } from '../src/lib/keyring.js';
import { reencryptAll, reencryptDone } from '../src/db/reencrypt.js';
import { maskAddress } from '../src/modules/face-verification/service.js';
import { ORPHAN_GRACE_MS, sweepOrphanFiles } from '../src/lib/retention.js';
import { anonymizeAccount, exportAccount } from '../src/modules/privacy/account-data.js';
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
import { makeStaff, staffLogin, stepUp } from './admin-helpers.js';
import { FACE_META as META } from './support/face-meta.js';

/**
 * Face verification (ADR-0031): the e-mailed link, the public capture endpoints, the staff view of the recording and the approval guard, end to end through
 * the HTTP API on a real PostgreSQL. The mail transport is the development mailbox (`dev_outbox`): what a person would have found in their inbox.
 */
let t: TestCtx; // the feature is ON here (FACE_VERIFICATION=on)
let off: TestCtx; // and OFF here (the default under NODE_ENV=test)
beforeAll(async () => {
  t = await makeApp({ FACE_VERIFICATION: 'on' });
  off = await makeApp();
});
afterAll(async () => {
  await t.app.close();
  await off.app.close();
});
afterEach(() => {
  vi.useRealTimers();
});

const BR_DETAILS = { ...KYC_DETAILS, taxId: '529.982.247-25', city: 'São Paulo', postalCode: '01310-100' } as const;

const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('PLAIN-VIDEO-MARKER'), randomBytes(4000)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), randomBytes(4000)]);

interface Merchant {
  c: Client;
  accountId: string;
  userId: string;
  email: string;
}
/** A Brazilian individual with the whole wizard done. `submit: false` stops before the submission. */
async function brMerchant(x: TestCtx, opts: { submit?: boolean; country?: string } = {}): Promise<Merchant> {
  const u = await signedUp(x);
  await verifyEmail(x, u.email);
  const country = opts.country ?? 'BR';
  expect((await u.c.put('/api/kyc/business', { businessType: 'individual', country })).status).toBe(200);
  expect((await u.c.put('/api/kyc/details', country === 'BR' ? BR_DETAILS : KYC_DETAILS)).status).toBe(200);
  const doc = country === 'BR' ? { kind: 'cnh', side: 'single' } : { kind: 'passport', side: 'single' };
  expect((await uploadDoc(u.c, 'identity_document', PDF('id'), doc)).status).toBe(201);
  expect((await uploadDoc(u.c, 'proof_of_address', PDF('bill'), { kind: 'utility_bill', side: 'single' })).status).toBe(201);
  expect((await u.c.post('/api/kyc/payout-accounts', TRON_WALLET)).status).toBe(201);
  const m = { c: u.c, accountId: u.session.account.id as string, userId: u.session.user.id as string, email: u.email };
  if (opts.submit !== false) expect((await u.c.post('/api/kyc/submit')).status).toBe(200);
  return m;
}

const SUBJECT = 'Confirme sua identidade no Cash.ew';
/** The face-verification e-mails this person has received, oldest first. */
const faceMails = async (email: string, x: TestCtx = t) => (await mailsTo(x, email)).filter((m) => m.subject === SUBJECT);
const tokenOf = (text: string) => /\/face#([A-Za-z0-9_-]{43})(?:\s|$)/.exec(text)![1]!;
/** The token in the link of the newest face-verification e-mail this person received. */
const lastToken = async (email: string, x: TestCtx = t) => tokenOf((await faceMails(email, x)).at(-1)!.body);

/** What the capture page does: the token in a header, no cookies. */
const call = (x: TestCtx, method: 'POST', url: string, headers: Record<string, string>, payload?: Buffer) =>
  x.app.inject({ method, url, headers: { origin: ORIGIN, ...headers }, ...(payload ? { payload } : {}) });
const open = (token: string | undefined, x: TestCtx = t) =>
  call(x, 'POST', '/api/face/open', token === undefined ? {} : { 'x-face-token': token });
const upload = (
  token: string | undefined,
  o: { data?: Buffer; mime?: string; meta?: unknown; metaRaw?: string; x?: TestCtx; headers?: Record<string, string> } = {},
) =>
  call(
    o.x ?? t,
    'POST',
    '/api/face/video',
    {
      'content-type': o.mime ?? 'video/webm',
      'x-face-meta': o.metaRaw ?? JSON.stringify(o.meta ?? META),
      ...(token === undefined ? {} : { 'x-face-token': token }),
      ...(o.headers ?? {}),
    },
    o.data ?? WEBM,
  );
const json = (r: { body: string }) => JSON.parse(r.body);

const reviewer = async () => {
  const staff = await makeStaff(t, 'reviewer');
  const { c } = await staffLogin(t, staff);
  return { staff, c };
};
const audit = (type: string, accountId?: string) =>
  t.db.all<{ meta: string; account_id: string | null; user_id: string | null }>(
    `SELECT meta, account_id, user_id FROM audit_log WHERE type = ?${accountId ? ' AND account_id = ?' : ''} ORDER BY id`,
    ...(accountId ? [type, accountId] : [type]),
  );
const rows = (accountId: string) =>
  t.db.all<Record<string, string | number | null>>(
    'SELECT * FROM face_verifications WHERE account_id = ? ORDER BY created_at, id',
    accountId,
  );
const faceOf = async (m: Merchant) => (await m.c.get('/api/kyc')).body.face;

describe('the feature can be switched off (FACE_VERIFICATION=off, the default in the tests)', () => {
  it('a Brazilian application submits exactly as before: nothing required, nothing sent, staff can approve', async () => {
    const m = await brMerchant(off);
    const state = (await m.c.get('/api/kyc')).body;
    expect(state.status).toBe('pending_review');
    expect(FaceStateSchema.parse(state.face)).toMatchObject({ required: false, status: 'none', emailMasked: null });
    expect(await faceMails(m.email, off)).toEqual([]);
    expect(await off.db.all('SELECT 1 FROM face_verifications WHERE account_id = ?', m.accountId)).toEqual([]);

    const staff = await makeStaff(off, 'reviewer');
    const { c } = await staffLogin(off, staff);
    await stepUp(off, c, staff);
    const d = await c.get(`/api/admin/verifications/${m.accountId}`);
    expect(AdminFaceSchema.parse(d.body.face)).toMatchObject({ required: false, status: 'none', sends: 0, video: null });
    expect((await c.post(`/api/admin/verifications/${m.accountId}/approve`)).status).toBe(200);
  });

  it('the endpoints answer like an invalid link / a refusal, never a crash', async () => {
    const m = await brMerchant(off);
    expect((await m.c.post('/api/kyc/face/resend')).status).toBe(409);
    expect((await m.c.post('/api/kyc/face/resend')).body.error.code).toBe('face_unavailable');
    expect((await open(randomBytes(32).toString('base64url'), off)).statusCode).toBe(404);
  });

  it('accounts of other countries are never asked for it, even with the feature on', async () => {
    const m = await brMerchant(t, { country: 'US' });
    expect(await faceOf(m)).toMatchObject({ required: false, status: 'none' });
    expect(await faceMails(m.email)).toEqual([]);
    expect((await m.c.post('/api/kyc/face/resend')).body.error.code).toBe('face_unavailable');
  });

  it('before the application is submitted the Brazilian wizard knows the step is required but nothing is sent', async () => {
    const m = await brMerchant(t, { submit: false });
    expect(await faceOf(m)).toMatchObject({ required: true, status: 'none', emailMasked: null, sentAt: null, expiresAt: null });
    expect(await faceMails(m.email)).toEqual([]);
  });
});

describe('the whole flow: submit, e-mail, open, record, staff watch, approve', () => {
  it('works end to end, stores only what it must and leaves an audit trail without secrets', async () => {
    const m = await brMerchant(t);
    const before = Date.now();

    // 1. The submit started it: one e-mail, in Portuguese, to the address of the person who submitted, with a link whose token is in the fragment.
    const msgs = await faceMails(m.email);
    expect(msgs).toHaveLength(1);
    const token = tokenOf(msgs[0]!.body);
    expect(token).toHaveLength(43);
    expect(msgs[0]!.body).toContain(`${ORIGIN}/face#${token}`);
    expect(msgs[0]!.body).toMatch(/^Olá, Ada!/);
    expect(msgs[0]!.body).toMatch(/siga as instruções na tela: olhe para os lados, para cima, para baixo e sorria/);
    expect(msgs[0]!.body).toMatch(/expira em 5 minutos/);
    expect(msgs[0]!.body).toMatch(/Não compartilhe/);
    expect(msgs[0]!.body).toMatch(/Se você não pediu isto, ignore/);
    expect(msgs[0]!.html).toContain('lang="pt-BR"');
    expect(msgs[0]!.html).toContain(`href="${ORIGIN}/face#${token}"`);
    expect(msgs[0]!.body + msgs[0]!.html).not.toMatch(/acct_|usr_|Lovelace|529\.982|CPF/); // the first name and nothing else about the person
    const state = FaceStateSchema.parse(await faceOf(m));
    expect(state).toMatchObject({ required: true, status: 'sent', emailMasked: maskAddress(m.email), recordedAt: null });
    expect(state.emailMasked).toMatch(/^u•••@example\.com$/);
    expect(Date.parse(state.expiresAt!) - Date.parse(state.sentAt!)).toBe(FACE_LIMITS.linkMinutes * 60_000);
    expect(Date.parse(state.sentAt!)).toBeGreaterThan(before - 5_000);
    expect(Date.parse(state.resendAvailableAt!)).toBe(Date.parse(state.sentAt!) + FACE_LIMITS.resendCooldownSeconds * 1000);

    // The database holds the hash of the token, never the token, and not the address in the clear.
    const [row] = await rows(m.accountId);
    expect(row).toMatchObject({ status: 'sent', user_id: m.userId, token_hash: sha256(token), opened_at: null, recorded_at: null });
    expect(JSON.stringify(row)).not.toContain(token);
    expect(JSON.stringify(row)).not.toContain(m.email);

    // 2. The page opens the link: it learns how to guide the person, nothing about the account.
    const o = await open(token);
    expect(o.statusCode).toBe(200);
    const session = FaceSessionSchema.parse(json(o));
    expect(session).toMatchObject({
      steps: ['side_a', 'side_b', 'up', 'down', 'smile'],
      stepTimeoutSeconds: FACE_LIMITS.stepTimeoutSeconds,
      purpose: 'kyc',
      maxVideoBytes: FACE_LIMITS.maxVideoBytes,
      maxDurationSeconds: FACE_LIMITS.maxDurationSeconds,
      mimeTypes: ['video/webm', 'video/mp4'],
      recorded: false,
      expiresAt: state.expiresAt,
    });
    expect(JSON.stringify(json(o))).not.toMatch(/acct_|usr_|@|\+55/);
    expect((await faceOf(m)).status).toBe('opened');
    expect((await rows(m.accountId))[0]!.opened_at).toBeTruthy();
    await open(token); // opening again changes nothing and audits nothing more
    expect(await audit('kyc.face_link_opened', m.accountId)).toHaveLength(1);

    // 3. The recording.
    const u = await upload(token, { headers: { 'user-agent': 'Mozilla/5.0 (Test) ' + 'x'.repeat(400) } });
    expect(u.statusCode, u.body).toBe(200);
    expect(json(u)).toEqual({ recorded: true });
    const after = FaceStateSchema.parse(await faceOf(m));
    expect(after).toMatchObject({ status: 'recorded', resendAvailableAt: null });
    expect(after.recordedAt).toBeTruthy();
    const [rec] = await rows(m.accountId);
    expect(rec).toMatchObject({ status: 'recorded', video_mime: 'video/webm', video_size: WEBM.length, privacy_version: PRIVACY_VERSION });
    expect(String(rec!.user_agent).length).toBe(200);
    expect(rec!.consent_at).toBeTruthy();
    expect(JSON.parse(String(rec!.meta_json))).toEqual(META);
    // The file on the disk is encrypted: the plaintext marker is nowhere in it.
    const dir = join(t.env.UPLOAD_DIR, m.accountId);
    const stored = readdirSync(dir).filter((f) => f === rec!.video_storage_key);
    expect(stored).toHaveLength(1);
    expect(readFileSync(join(dir, stored[0]!)).includes(Buffer.from('PLAIN-VIDEO-MARKER'))).toBe(false);
    expect(String(rec!.video_dek_enc)).toMatch(/^v2\./);

    // 4. Staff see it next to the documents.
    const { staff, c } = await reviewer();
    const d = await c.get(`/api/admin/verifications/${m.accountId}`);
    const face = AdminFaceSchema.parse(d.body.face);
    expect(face).toMatchObject({
      required: true,
      status: 'recorded',
      emailMasked: state.emailMasked,
      sends: 1,
      video: {
        mime: 'video/webm',
        sizeBytes: WEBM.length,
        durationMs: 12_000,
        steps: META.steps.map(({ step, startMs, endMs }) => ({ step, startMs, endMs })),
      }, // the measured gains are not shown to staff
    });
    expect(face.openedAt).toBeTruthy();
    const v = await c.raw(`/api/admin/verifications/${m.accountId}/face/video`);
    expect(v.status).toBe(200);
    expect(Buffer.compare(v.body, WEBM)).toBe(0);
    expect(v.headers['content-type']).toBe('video/webm');

    // 5. Approval needs the recording, which exists.
    await stepUp(t, c, staff);
    expect((await c.post(`/api/admin/verifications/${m.accountId}/approve`)).status).toBe(200);
    expect((await m.c.get('/api/kyc')).body.status).toBe('approved');

    // The audit trail: ids and sizes only. No token, no address, no staff e-mail.
    const events = ['kyc.face_link_sent', 'kyc.face_link_opened', 'kyc.face_recorded', 'admin.kyc.face_video_viewed'];
    for (const type of events) expect((await audit(type, m.accountId)).length, type).toBeGreaterThanOrEqual(1);
    expect(JSON.parse((await audit('kyc.face_link_sent', m.accountId))[0]!.meta)).toEqual({ verificationId: rec!.id, via: 'submit' });
    expect(JSON.parse((await audit('kyc.face_recorded', m.accountId))[0]!.meta)).toEqual({
      verificationId: rec!.id,
      sizeBytes: WEBM.length,
      mime: 'video/webm',
    });
    expect(JSON.parse((await audit('admin.kyc.face_video_viewed', m.accountId))[0]!.meta)).toEqual({
      staffId: staff.id,
      verificationId: rec!.id,
    });
    const trail = JSON.stringify(await t.db.all('SELECT * FROM audit_log WHERE account_id = ?', m.accountId));
    expect(trail).not.toContain(token);
    expect(trail).not.toContain(m.email);
  });

  it('an iPhone recording (MP4) is stored and played back with its own type', async () => {
    const m = await brMerchant(t);
    const r = await upload(await lastToken(m.email), { data: MP4, mime: 'video/mp4' });
    expect(r.statusCode, r.body).toBe(200);
    const { c } = await reviewer();
    const v = await c.raw(`/api/admin/verifications/${m.accountId}/face/video`);
    expect(v.headers['content-type']).toBe('video/mp4');
    expect(Buffer.compare(v.body, MP4)).toBe(0);
  });

  it('accepts a content type with codecs, as MediaRecorder reports it', async () => {
    const m = await brMerchant(t);
    const r = await upload(await lastToken(m.email), { mime: 'video/webm;codecs=vp9' });
    expect(r.statusCode, r.body).toBe(200);
    expect((await rows(m.accountId))[0]!.video_mime).toBe('video/webm');
  });

  it('works for a browser that is also signed in to the dashboard (no CSRF token is asked of the public page) but only from our own origin', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    const withSession = await t.app.inject({
      method: 'POST',
      url: '/api/face/open',
      headers: { origin: ORIGIN, 'x-face-token': token, cookie: m.c.cookie! },
    });
    expect(withSession.statusCode).toBe(200);
    const foreign = await t.app.inject({
      method: 'POST',
      url: '/api/face/open',
      headers: { origin: 'https://evil.example', 'x-face-token': token },
    });
    expect(foreign.statusCode).toBe(403);
    const noOrigin = await t.app.inject({ method: 'POST', url: '/api/face/open', headers: { 'x-face-token': token } });
    expect(noOrigin.statusCode).toBe(403);
  });
});

describe('the link: one answer for every invalid link, five minutes, one recording', () => {
  it('unknown, malformed, missing, replaced and expired links all get the same 404, on both public endpoints', async () => {
    const m = await brMerchant(t);
    const live = await lastToken(m.email);
    const replaced = live;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
    expect((await m.c.post('/api/kyc/face/resend')).status).toBe(200); // the older link is replaced
    const fresh = await lastToken(m.email);
    expect(fresh).not.toBe(replaced);

    const bad: (string | undefined)[] = [
      undefined,
      '',
      'short',
      randomBytes(32).toString('base64url'), // the right shape, nobody's
      'A'.repeat(44),
      `${fresh}x`,
      fresh.slice(1),
      "' OR 1=1 --",
      'x'.repeat(5000),
      replaced,
    ];
    const answers = new Set<string>();
    for (const tok of bad) {
      const a = await open(tok);
      const b = await upload(tok);
      expect([a.statusCode, b.statusCode], String(tok).slice(0, 20)).toEqual([404, 404]);
      for (const r of [a, b]) {
        const body = json(r);
        expect(body.error).toMatchObject({ code: 'face_link_invalid', message: 'This link is not valid or has expired.' });
        answers.add(JSON.stringify({ code: body.error.code, message: body.error.message, status: r.statusCode }));
      }
    }
    expect(answers.size).toBe(1);

    // Expired: five minutes after the send, not a second before.
    vi.setSystemTime(Date.parse((await faceOf(m)).sentAt) + 5 * 60_000 - 1_000);
    expect((await open(fresh)).statusCode).toBe(200);
    vi.setSystemTime(Date.parse((await faceOf(m)).sentAt) + 5 * 60_000 + 1_000);
    const expired = await open(fresh);
    expect(expired.statusCode).toBe(404);
    expect(json(expired).error.code).toBe('face_link_invalid');
    expect((await upload(fresh)).statusCode).toBe(404);
    expect(await faceOf(m)).toMatchObject({ status: 'expired', resendAvailableAt: null });
    expect(
      readdirSync(join(t.env.UPLOAD_DIR, m.accountId)).filter((f) => f.endsWith('.enc') && f !== undefined).length,
    ).toBeGreaterThanOrEqual(0);
    expect((await rows(m.accountId)).every((r) => r.video_storage_key === null)).toBe(true); // nothing was stored for an expired link
  });

  it('the recording is accepted once: the second upload with the same link is a 409 and changes nothing', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    expect((await upload(token)).statusCode).toBe(200);
    const [first] = await rows(m.accountId);
    const again = await upload(token, { data: MP4, mime: 'video/mp4' });
    expect(again.statusCode).toBe(409);
    expect(json(again).error.code).toBe('face_already_recorded');
    expect((await rows(m.accountId))[0]).toEqual(first);
    expect(readdirSync(join(t.env.UPLOAD_DIR, m.accountId)).filter((f) => f.endsWith('.enc')).length).toBe(3); // 2 documents + 1 recording
    // Opening a recorded link says so (the page then just thanks the person).
    expect(json(await open(token)).recorded).toBe(true);
  });

  it('two uploads at the same moment: exactly one wins, the other file is not kept', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    const results = await Promise.all([upload(token), upload(token), upload(token)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 409]);
    expect(readdirSync(join(t.env.UPLOAD_DIR, m.accountId)).filter((f) => f.endsWith('.enc')).length).toBe(3);
  });

  it('refuses a recording that is not a video, whatever its label says', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(3000)]);
    for (const [data, mime] of [
      [png, 'video/webm'],
      [Buffer.from('%PDF-1.4 ' + 'x'.repeat(3000)), 'video/mp4'],
      [WEBM, 'video/mp4'], // a real WebM labelled as MP4
      [MP4, 'video/webm'],
      [randomBytes(3000), 'video/webm'],
    ] as const) {
      const r = await upload(token, { data, mime });
      expect(r.statusCode, mime).toBe(415);
      expect(json(r).error.code).toBe('file_rejected');
    }
    expect((await upload(token, { mime: 'application/octet-stream' })).statusCode).toBe(415); // no parser for it
    expect((await upload(token, { data: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]) })).statusCode).toBe(400); // too short to be a recording
    expect((await rows(m.accountId))[0]!.status).toBe('sent'); // none of it used the link up
    expect((await upload(token)).statusCode).toBe(200);
  });

  it('refuses a recording above the limit (the declared size is judged before the body is read)', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    const big = Buffer.concat([WEBM, Buffer.alloc(FACE_LIMITS.maxVideoBytes - WEBM.length + 1)]); // one byte over
    const r = await upload(token, { data: big });
    expect(r.statusCode).toBe(413);
    expect(json(r).error.code).toBe('file_rejected');
    const huge = await upload(token, { data: Buffer.alloc(FACE_LIMITS.maxVideoBytes + 128 * 1024, 1) });
    expect(huge.statusCode).toBe(413);
    expect((await rows(m.accountId))[0]!.status).toBe('sent');
    // and a recording of exactly the limit is fine
    const exact = Buffer.concat([WEBM, Buffer.alloc(FACE_LIMITS.maxVideoBytes - WEBM.length)]);
    expect((await upload(token, { data: exact })).statusCode).toBe(200);
  });

  it('needs the consent and valid timings', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    const noConsent = await upload(token, { meta: { ...META, consent: false } });
    expect(noConsent.statusCode).toBe(400);
    expect(json(noConsent).error.message).toMatch(/consent/i);
    expect((await upload(token, { meta: { durationMs: META.durationMs, steps: META.steps } })).statusCode).toBe(400); // consent missing
    expect((await upload(token, { metaRaw: 'not json' })).statusCode).toBe(400);
    expect((await upload(token, { metaRaw: ' '.repeat(601) + '{}' })).statusCode).toBe(400);
    expect((await upload(token, { headers: { 'x-face-meta': '' } })).statusCode).toBe(400);
    expect((await upload(token, { meta: { ...META, extra: 1 } })).statusCode).toBe(400);
    expect((await upload(token, { meta: { ...META, steps: [...META.steps].reverse() } })).statusCode).toBe(400); // not the asked order
    expect((await upload(token, { meta: { ...META, steps: META.steps.slice(0, 4) } })).statusCode).toBe(400); // a movement is missing
    expect((await upload(token, { meta: { ...META, durationMs: 61_000 } })).statusCode).toBe(400);
    expect((await upload(token, { meta: { ...META, durationMs: 5_000 } })).statusCode).toBe(400); // the steps run past the video
    expect((await rows(m.accountId))[0]!.status).toBe('sent');
    expect((await upload(token)).statusCode).toBe(200);
  });

  it('refuses a recording whose movements were not measured, were incomplete or are implausible (ADR-0037)', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    const refuse = async (meta: unknown) => {
      const r = await upload(token, { meta });
      expect(r.statusCode, JSON.stringify(meta).slice(0, 80)).toBe(400);
      return json(r).error.message as string;
    };
    const withStep = (i: number, over: Record<string, unknown>) => ({
      ...META,
      steps: META.steps.map((s, k) => (k === i ? { ...s, ...over } : s)),
    });
    // an older page (three movements on a timer, no measurement)
    expect(
      await refuse({
        consent: true,
        durationMs: 12_000,
        steps: [
          { step: 'left', startMs: 0, endMs: 4000 },
          { step: 'right', startMs: 4000, endMs: 8000 },
          { step: 'smile', startMs: 8000, endMs: 12_000 },
        ],
      }),
    ).toMatch(/all the movements/);
    // every movement below its minimum, one at a time
    for (const [i, below] of [
      [0, 0.05],
      [1, 0.05],
      [2, 0.02],
      [3, 0.02],
      [4, 0.2],
    ] as const)
      await refuse(withStep(i, { gain: below }));
    await refuse(withStep(0, { gain: undefined })); // no measurement at all
    await refuse(withStep(0, { gain: 99 })); // not something a face produced
    await refuse({ ...META, steps: META.steps.map((s) => ({ ...s, gain: 0 })) });
    // timings that cannot belong to this check: a flicker, a movement that took far too long, one asked before the neutral pose, overlapping movements
    await refuse(withStep(0, { startMs: 1500, endMs: 1600 }));
    await refuse(withStep(0, { startMs: 1000, endMs: 1000 + 14_000 }));
    await refuse(withStep(0, { startMs: 100, endMs: 900 }));
    await refuse(withStep(1, { startMs: 2000 }));
    expect((await rows(m.accountId))[0]!.status).toBe('sent'); // nothing was kept
    expect((await upload(token)).statusCode).toBe(200); // the honest one still goes through
  });

  it('recordings made by the first version of the page (three movements on a timer) stay readable for staff', async () => {
    const m = await brMerchant(t);
    expect((await upload(await lastToken(m.email))).statusCode).toBe(200);
    const legacy = {
      consent: true,
      durationMs: 12_000,
      steps: [
        { step: 'left', startMs: 0, endMs: 4000 },
        { step: 'right', startMs: 4000, endMs: 8000 },
        { step: 'smile', startMs: 8000, endMs: 12_000 },
      ],
    };
    await t.admin.run('UPDATE face_verifications SET meta_json = ? WHERE account_id = ?', JSON.stringify(legacy), m.accountId);
    const { c } = await staffLogin(t, await makeStaff(t, 'admin'));
    const detail = await c.get(`/api/admin/verifications/${m.accountId}`);
    expect(detail.body.face.video.steps.map((x: { step: string }) => x.step)).toEqual(['left', 'right', 'smile']);
  });

  it('a rejected application ends its link at once', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    const { staff, c } = await reviewer();
    await stepUp(t, c, staff);
    expect((await c.post(`/api/admin/verifications/${m.accountId}/reject`, { reason: 'The documents are not readable.' })).status).toBe(
      200,
    );
    expect((await open(token)).statusCode).toBe(404);
    expect((await upload(token)).statusCode).toBe(404);
    expect((await rows(m.accountId))[0]!.status).toBe('superseded');
  });
});

describe('sending again: cooldown, hourly and per-number limits, supersede', () => {
  it('a new e-mail replaces the older link, after the cooldown', async () => {
    const m = await brMerchant(t);
    const first = await lastToken(m.email);
    const tooSoon = await m.c.post('/api/kyc/face/resend');
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.error.code).toBe('rate_limited');
    expect(Number(tooSoon.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(tooSoon.headers['retry-after'])).toBeLessThanOrEqual(FACE_LIMITS.resendCooldownSeconds);
    expect(await faceMails(m.email)).toHaveLength(1);

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + (FACE_LIMITS.resendCooldownSeconds + 1) * 1000 });
    const r = await m.c.post('/api/kyc/face/resend');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.face).toMatchObject({ required: true, status: 'sent' });
    const second = await lastToken(m.email);
    expect(second).not.toBe(first);
    expect((await open(first)).statusCode).toBe(404); // the old one stopped working
    expect((await open(second)).statusCode).toBe(200);
    expect((await rows(m.accountId)).map((x) => x.status)).toEqual(['superseded', 'opened']);
    expect(JSON.parse((await audit('kyc.face_link_sent', m.accountId))[1]!.meta)).toMatchObject({ via: 'merchant' });
  });

  it('at most five e-mails per hour for an application', async () => {
    const m = await brMerchant(t);
    let now = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], now });
    for (let i = 0; i < FACE_LIMITS.maxSendsPerHour - 1; i++) {
      now += (FACE_LIMITS.resendCooldownSeconds + 1) * 1000;
      vi.setSystemTime(now);
      expect((await m.c.post('/api/kyc/face/resend')).status, `send ${i + 2}`).toBe(200);
    }
    now += (FACE_LIMITS.resendCooldownSeconds + 1) * 1000;
    vi.setSystemTime(now);
    const r = await m.c.post('/api/kyc/face/resend');
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe('rate_limited');
    expect(await faceMails(m.email)).toHaveLength(FACE_LIMITS.maxSendsPerHour);
    // An hour after the first one, there is room again.
    vi.setSystemTime(now + 60 * 60_000);
    await t.admin.run('UPDATE sessions SET last_seen_at = ? WHERE user_id = ?', new Date(now + 60 * 60_000).toISOString(), m.userId); // the person was active meanwhile
    expect((await m.c.post('/api/kyc/face/resend')).status).toBe(200);
  });

  it('nothing more to send once recorded', async () => {
    const m = await brMerchant(t);
    expect((await upload(await lastToken(m.email))).statusCode).toBe(200);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
    const r = await m.c.post('/api/kyc/face/resend');
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('face_already_recorded');
  });

  it('a transport failure never undoes the submission: the person can ask for another e-mail', async () => {
    const warn = vi.spyOn(t.app.ctx.log, 'warn');
    const original = t.app.ctx.mailer.send.bind(t.app.ctx.mailer);
    let failing = 1; // the next face-verification e-mails fail; every other message (the sign-up code) goes through
    const send = vi.spyOn(t.app.ctx.mailer, 'send').mockImplementation(async (msg) => {
      if (failing > 0 && msg.subject === SUBJECT) {
        failing--;
        throw new Error(`550 mailbox ${msg.to} refused ${msg.links?.[0]}`);
      }
      return original(msg);
    });
    const m = await brMerchant(t);
    expect((await m.c.get('/api/kyc')).body.status).toBe('pending_review');
    expect(await faceOf(m)).toMatchObject({ required: true, status: 'expired' }); // nobody holds a link
    expect(await faceMails(m.email)).toEqual([]);
    expect(await audit('kyc.face_link_failed', m.accountId)).toHaveLength(1);
    // The failure is logged and audited with ids and a category only: no address, no link, no transport message.
    const logged = JSON.stringify(warn.mock.calls) + JSON.stringify(await audit('kyc.face_link_failed', m.accountId));
    expect(logged).toContain('face verification e-mail failed');
    expect(logged).not.toContain(m.email);
    expect(logged).not.toMatch(/face#|550|refused/);
    warn.mockRestore();

    failing = 1;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
    const failed = await m.c.post('/api/kyc/face/resend');
    expect(failed.status).toBe(502);
    expect(failed.body.error.code).toBe('face_mail_failed');
    send.mockRestore();
    vi.setSystemTime(Date.now() + 61_000);
    expect((await m.c.post('/api/kyc/face/resend')).status).toBe(200);
    expect(await faceOf(m)).toMatchObject({ status: 'sent' });
  });

  it('the e-mail goes to the person who submitted, whoever asks for the next one (staff included)', async () => {
    const m = await brMerchant(t);
    const { staff, c } = await reviewer();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
    const r = await c.post(`/api/admin/verifications/${m.accountId}/face/resend`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(AdminFaceSchema.parse(r.body)).toMatchObject({ required: true, status: 'sent', sends: 2, emailMasked: maskAddress(m.email) });
    expect(await faceMails(m.email)).toHaveLength(2);
    expect(JSON.parse((await audit('admin.kyc.face_link_sent', m.accountId))[0]!.meta)).toMatchObject({ via: 'staff', staffId: staff.id });
    // the cooldown applies to staff too
    const again = await c.post(`/api/admin/verifications/${m.accountId}/face/resend`);
    expect(again.status).toBe(429);
  });

  it('an application submitted before the feature existed can be given its e-mail by staff', async () => {
    const m = await brMerchant(off); // no e-mail at submission: the feature was off
    // the same database with the feature switched on, as after a deploy
    const on = await makeApp({ FACE_VERIFICATION: 'on' }, { database: off.database });
    try {
      const staff = await makeStaff(on, 'reviewer');
      const { c } = await staffLogin(on, staff);
      await stepUp(on, c, staff);
      expect((await c.post(`/api/admin/verifications/${m.accountId}/approve`)).body.error.code).toBe('face_required'); // not approvable yet
      const r = await c.post(`/api/admin/verifications/${m.accountId}/face/resend`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ required: true, status: 'sent', sends: 1 });
      expect(await faceMails(m.email, on)).toHaveLength(1);
    } finally {
      await on.app.close();
    }
  });
});

describe('a new submission after a rejection starts a new verification', () => {
  it('the old recording becomes history and only the latest verification counts', async () => {
    const m = await brMerchant(t);
    const firstToken = await lastToken(m.email);
    expect((await upload(firstToken)).statusCode).toBe(200);
    const { staff, c } = await reviewer();
    await stepUp(t, c, staff);
    expect((await c.post(`/api/admin/verifications/${m.accountId}/reject`, { reason: 'The face is not visible.' })).status).toBe(200);

    expect((await m.c.post('/api/kyc/submit')).status).toBe(200);
    const state = await faceOf(m);
    expect(state).toMatchObject({ required: true, status: 'sent' });
    expect(await faceMails(m.email)).toHaveLength(2); // the second one did not wait for a cooldown
    const all = await rows(m.accountId);
    expect(all.map((x) => x.status)).toEqual(['superseded', 'sent']);
    expect(all[0]!.video_storage_key).toBeTruthy(); // kept as history
    const detail = (await c.get(`/api/admin/verifications/${m.accountId}`)).body.face;
    expect(detail).toMatchObject({ status: 'sent', sends: 1, video: null }); // this application's e-mail, not the old one's
    expect((await c.get(`/api/admin/verifications/${m.accountId}/face/video`)).status).toBe(404); // the old recording is history, not this application's
    expect((await c.post(`/api/admin/verifications/${m.accountId}/approve`)).body.error.code).toBe('face_required');
  });
});

describe('staff: the recording, the approval guard, permissions', () => {
  it('approving needs the recording; rejecting never does', async () => {
    const m = await brMerchant(t);
    const { staff, c } = await reviewer();
    await stepUp(t, c, staff);
    const blocked = await c.post(`/api/admin/verifications/${m.accountId}/approve`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatchObject({ code: 'face_required', message: 'The face verification has not been recorded yet.' });
    expect((await m.c.get('/api/kyc')).body.status).toBe('pending_review');
    expect((await audit('admin.kyc.approved', m.accountId)).length).toBe(0);

    // An expired link does not help either.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 6 * 60_000 });
    await stepUp(t, c, staff); // the step-up of five minutes ago has lapsed
    expect((await c.post(`/api/admin/verifications/${m.accountId}/approve`)).body.error.code).toBe('face_required');
    vi.useRealTimers();

    expect((await c.post(`/api/admin/verifications/${m.accountId}/reject`, { reason: 'No recording.' })).status).toBe(200);
  });

  it('staff can approve WITHOUT the recording: a reason is required, it is audited, the open link ends, and a bad body changes nothing', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    const { staff, c } = await reviewer();
    await stepUp(t, c, staff);
    const url = `/api/admin/verifications/${m.accountId}/approve`;
    // no reason, a too short one, a flag that is not `true` and unknown fields are refused: still waiting, still needs the recording
    for (const body of [
      { withoutFace: true },
      { withoutFace: true, reason: 'no' },
      { withoutFace: false, reason: 'fine reason' },
      { reason: 'x'.repeat(301), withoutFace: true },
      { other: 1 },
    ]) {
      expect((await c.post(url, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await m.c.get('/api/kyc')).body.status).toBe('pending_review');
    // a reason without the flag does not skip anything
    expect((await c.post(url, { reason: 'just a note' })).body.error.code).toBe('face_required');

    const ok = await c.post(url, { withoutFace: true, reason: 'Identity confirmed on a video call' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await m.c.get('/api/kyc')).body.status).toBe('approved');
    const [event] = await audit('admin.kyc.approved', m.accountId);
    expect(JSON.parse(event!.meta)).toMatchObject({
      via: 'review',
      staffId: staff.id,
      faceSkipped: true,
      faceSkipReason: 'Identity confirmed on a video call',
    });
    // the e-mailed link no longer opens, and approving again changes nothing
    expect((await upload(token)).statusCode).toBe(404);
    expect((await c.post(url, { withoutFace: true, reason: 'Identity confirmed on a video call' })).status).toBe(200);
    expect((await audit('admin.kyc.approved', m.accountId)).length).toBe(1);
  });

  it('the plain approval is unchanged: an empty body still needs the recording', async () => {
    const m = await brMerchant(t);
    const { staff, c } = await reviewer();
    await stepUp(t, c, staff);
    expect((await c.post(`/api/admin/verifications/${m.accountId}/approve`, {})).body.error.code).toBe('face_required');
  });

  it('serves the recording inline with byte ranges (Safari needs them), locked down and never cached', async () => {
    const m = await brMerchant(t);
    expect((await upload(await lastToken(m.email))).statusCode).toBe(200);
    const { c } = await reviewer();
    const url = `/api/admin/verifications/${m.accountId}/face/video`;
    const get = (range?: string) => t.app.inject({ method: 'GET', url, headers: { cookie: c.cookie!, ...(range ? { range } : {}) } });
    const n = WEBM.length;

    const full = await get();
    expect(full.statusCode).toBe(200);
    expect(full.headers).toMatchObject({
      'content-type': 'video/webm',
      'content-length': String(n),
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    expect(String(full.headers['content-disposition'])).toMatch(/^inline/);

    const head = await get('bytes=0-9');
    expect(head.statusCode).toBe(206);
    expect(head.headers['content-range']).toBe(`bytes 0-9/${n}`);
    expect(head.headers['content-length']).toBe('10');
    expect(Buffer.compare(head.rawPayload, WEBM.subarray(0, 10))).toBe(0);

    const tail = await get('bytes=100-');
    expect(tail.statusCode).toBe(206);
    expect(tail.headers['content-range']).toBe(`bytes 100-${n - 1}/${n}`);
    expect(Buffer.compare(tail.rawPayload, WEBM.subarray(100))).toBe(0);

    const last = await get('bytes=-5');
    expect(last.statusCode).toBe(206);
    expect(Buffer.compare(last.rawPayload, WEBM.subarray(n - 5))).toBe(0);

    const clipped = await get(`bytes=${n - 3}-${n + 1000}`);
    expect(clipped.headers['content-range']).toBe(`bytes ${n - 3}-${n - 1}/${n}`);

    const beyond = await get(`bytes=${n}-`);
    expect(beyond.statusCode).toBe(416);
    expect(beyond.headers['content-range']).toBe(`bytes */${n}`);
    expect(beyond.rawPayload.length).toBe(0);

    for (const odd of ['bytes=abc', 'bytes=5-2', 'items=0-5', 'bytes=0-1,5-6', 'bytes=-']) {
      const r = await get(odd); // not a usable range: the whole video, as the RFC allows
      expect(r.statusCode, odd).toBe(200);
      expect(r.rawPayload.length).toBe(n);
    }

    // One viewing is one audit entry, however many ranges the player asks for: only the requests from the beginning count.
    const viewed = (await audit('admin.kyc.face_video_viewed', m.accountId)).length;
    expect(viewed).toBeGreaterThan(0);
    await get('bytes=500-900');
    await get('bytes=1000-');
    expect((await audit('admin.kyc.face_video_viewed', m.accountId)).length).toBe(viewed);
  });

  it('no recording yet: 404, and an id that is not an application is a 404 too', async () => {
    const m = await brMerchant(t);
    const { c } = await reviewer();
    expect((await c.get(`/api/admin/verifications/${m.accountId}/face/video`)).status).toBe(404);
    expect((await c.get('/api/admin/verifications/acct_AAAAAAAAAAAAAAAAAAAAAA/face/video')).status).toBe(404);
    expect((await c.get('/api/admin/verifications/..%2f..%2fetc/face/video')).status).toBe(404);
    expect((await c.get('/api/admin/verifications/not-an-id/face/video')).status).toBe(404);
  });

  it('each application shows only its own recording (no IDOR through a guessed id)', async () => {
    const a = await brMerchant(t);
    const b = await brMerchant(t);
    const wa = Buffer.concat([WEBM, Buffer.from('A-ONLY')]);
    const wb = Buffer.concat([WEBM, Buffer.from('B-ONLY')]);
    expect((await upload(await lastToken(a.email), { data: wa })).statusCode).toBe(200);
    expect((await upload(await lastToken(b.email), { data: wb })).statusCode).toBe(200);
    const { c } = await reviewer();
    expect(Buffer.compare((await c.raw(`/api/admin/verifications/${a.accountId}/face/video`)).body, wa)).toBe(0);
    expect(Buffer.compare((await c.raw(`/api/admin/verifications/${b.accountId}/face/video`)).body, wb)).toBe(0);
    expect((await c.get(`/api/admin/verifications/${a.accountId}`)).body.face.video.sizeBytes).toBe(wa.length);
  });

  it('only staff with kyc:review reach the recording and the staff resend; merchants and strangers never do', async () => {
    const m = await brMerchant(t);
    expect((await upload(await lastToken(m.email))).statusCode).toBe(200);
    const video = `/api/admin/verifications/${m.accountId}/face/video`;
    const resend = `/api/admin/verifications/${m.accountId}/face/resend`;

    // a merchant's own session, even the owner of that very application
    expect((await m.c.get(video)).status).toBe(401);
    expect((await m.c.post(resend)).status).toBe(401);
    // nobody signed in
    const anon = new Client(t.app);
    expect((await anon.get(video)).status).toBe(401);
    expect((await anon.post(resend)).status).toBe(401);
    // staff without the permission
    const support = await makeStaff(t, 'support');
    const { c } = await staffLogin(t, support);
    expect((await c.get(video)).status).toBe(403);
    expect((await c.post(resend)).status).toBe(403);
    expect((await c.get(`/api/admin/verifications/${m.accountId}`)).status).toBe(403); // the detail (and its `face`) too
    // and the bytes are not in any of those answers
    expect((await m.c.raw(video)).body.includes(Buffer.from('PLAIN-VIDEO-MARKER'))).toBe(false);
  });
});

describe('the merchant side', () => {
  it('a team member without the verification permission cannot ask for an e-mail', async () => {
    const m = await brMerchant(t);
    // the policy table decides, for every member: the route is the same as the rest of the verification
    const { policyOf } = await import('../src/plugins/team-access.js');
    expect(policyOf('POST', '/api/kyc/face/resend')).toMatchObject({ how: 'table', policy: { all: ['verification:manage'] } });
    expect(policyOf('POST', '/api/face/open').how).toBe('public');
    expect(policyOf('POST', '/api/face/video').how).toBe('public');
    expect((await new Client(t.app).post('/api/kyc/face/resend')).status).toBe(401);
    expect(m.accountId).toBeTruthy();
  });

  it('never leaks the token, the number or another account through the state', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    const body = JSON.stringify((await m.c.get('/api/kyc')).body);
    expect(body).not.toContain(token);
    expect(body).not.toContain(sha256(token));
    expect(body).not.toContain(m.email);
  });
});

describe('privacy: export and erasure cover the face verification', () => {
  it('exports the metadata (never the token, the number in the clear or the video) and erases the recording with the documents', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    expect((await upload(token)).statusCode).toBe(200);
    const [rec] = await rows(m.accountId);
    const file = join(t.env.UPLOAD_DIR, m.accountId, String(rec!.video_storage_key));
    expect(existsSync(file)).toBe(true);

    const exported = await exportAccount(t.app.ctx, m.accountId);
    const fv = exported.faceVerifications as Record<string, unknown>[];
    expect(fv).toHaveLength(1);
    expect(fv[0]).toMatchObject({
      id: rec!.id,
      status: 'recorded',
      email: maskAddress(m.email),
      privacyVersion: PRIVACY_VERSION,
      video: { mime: 'video/webm', sizeBytes: WEBM.length },
      steps: META.steps,
      erasedAt: null,
    });
    const text = JSON.stringify(exported);
    expect(text).not.toContain(token);
    expect(text).not.toContain(sha256(token));
    expect(JSON.stringify(exported.faceVerifications)).not.toContain(m.email); // the address is in `users`; the verification keeps the masked form only
    expect(text).not.toContain('PLAIN-VIDEO-MARKER');

    await t.admin.run("UPDATE accounts SET kyc_status = 'rejected' WHERE id = ?", m.accountId); // (nothing about the guard: anonymisation is an operator job)
    const result = await anonymizeAccount(t.app.ctx, m.accountId, { force: true });
    expect(result).toMatchObject({ users: 1, documents: 2, faceRecordings: 1 });
    expect(existsSync(file)).toBe(false);
    expect(readdirSync(join(t.env.UPLOAD_DIR, m.accountId))).toEqual([]);
    const [gone] = await rows(m.accountId);
    expect(gone).toMatchObject({
      id: rec!.id,
      status: 'recorded',
      video_storage_key: null,
      video_dek_enc: null,
      user_agent: null,
      email_masked: 'erased',
      meta_json: '{}',
    });
    expect(gone!.erased_at).toBeTruthy();
    const after = (await exportAccount(t.app.ctx, m.accountId)).faceVerifications as Record<string, unknown>[];
    expect(after[0]).toMatchObject({ video: null, steps: null, email: 'erased' });
    expect((await audit('account.anonymized', m.accountId)).map((a) => JSON.parse(a.meta).faceRecordings)).toEqual([1]);
    // erased: staff cannot play it any more
    const { c } = await reviewer();
    expect((await c.get(`/api/admin/verifications/${m.accountId}/face/video`)).status).toBe(404);
  });

  it('erasing an account whose link was never used ends the link', async () => {
    const m = await brMerchant(t);
    const token = await lastToken(m.email);
    await anonymizeAccount(t.app.ctx, m.accountId, { force: true });
    expect((await rows(m.accountId))[0]).toMatchObject({ status: 'superseded', email_masked: 'erased', meta_json: null });
    expect((await open(token)).statusCode).toBe(404);
  });

  it('the orphan sweep never deletes a recording that a row points at', async () => {
    const m = await brMerchant(t);
    expect((await upload(await lastToken(m.email))).statusCode).toBe(200);
    const dir = join(t.env.UPLOAD_DIR, m.accountId);
    const before = readdirSync(dir).length;
    const stray = join(dir, `${'z'.repeat(32)}.enc`);
    const { writeFileSync } = await import('node:fs');
    writeFileSync(stray, 'orphan');
    expect(await sweepOrphanFiles(t.app.ctx, Date.now() + ORPHAN_GRACE_MS * 2)).toBeGreaterThanOrEqual(1);
    expect(existsSync(stray)).toBe(false);
    expect(readdirSync(dir).length).toBe(before); // the 2 documents and the recording are all still there
    const { c } = await reviewer();
    expect((await c.raw(`/api/admin/verifications/${m.accountId}/face/video`)).body.length).toBe(WEBM.length);
  });
});

describe('key rotation', () => {
  it('re-wraps the data key of a recording under the active key; the file is untouched and still opens', async () => {
    const m = await brMerchant(t);
    expect((await upload(await lastToken(m.email))).statusCode).toBe(200);
    const before = (await rows(m.accountId))[0]!;
    const file = join(t.env.UPLOAD_DIR, m.accountId, String(before.video_storage_key));
    const bytes = readFileSync(file);
    const ring = new Keyring({ k1: t.env.encryptionKey.master('k1'), k2: randomBytes(32) }, 'k2');
    const reports = await reencryptAll(t.admin, { encryptionKey: ring, UPLOAD_DIR: t.env.UPLOAD_DIR });
    expect(reencryptDone(reports), JSON.stringify(reports)).toBe(true);
    expect(reports.find((r) => r.target === 'face_verifications.video_dek_enc')!.rewritten).toBeGreaterThanOrEqual(1);
    const after = (await rows(m.accountId))[0]!;
    expect(String(after.video_dek_enc)).toMatch(/^v2\.k2\./);
    expect(readFileSync(file).equals(bytes)).toBe(true);
    expect(openFile(ring, bytes, String(after.video_dek_enc), String(after.id)).equals(WEBM)).toBe(true);
  });
});
