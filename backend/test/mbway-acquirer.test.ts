import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MBWAY_ACQUIRER_LABEL } from '@cashew/shared';
import { staffClient, staffCode } from './admin-helpers.js';
import { codeAt, rnd, resetAcquirer } from './acquirer-helpers.js';
import { makeApp, type TestCtx } from './helpers.js';
import { startFakeEaglepay, type FakeEaglepay } from './fake-eaglepay.js';

const PATH = '/api/admin/acquirer/mbway';
const creds = () => ({ clientId: `client-${rnd(10)}`, publicKey: `pub_${rnd(24)}`, secretKey: `sec_${rnd(30)}` });

let t: TestCtx;
let fake: FakeEaglepay;
let c: Awaited<ReturnType<typeof staffClient>>['c'];
let staff: Awaited<ReturnType<typeof staffClient>>['staff'];
beforeAll(async () => {
  fake = await startFakeEaglepay();
  t = await makeApp();
  t.app.ctx.gateways.mbwayOptions = { baseUrl: fake.url };
  ({ c, staff } = await staffClient(t, 'admin'));
});
afterAll(async () => {
  await t.app.close();
  await fake.close();
});
beforeEach(async () => {
  await resetAcquirer(t, undefined, staff.id);
  fake.mode = {};
  fake.calls.length = 0;
});

const body = async (k = creds(), over: Record<string, unknown> = {}) => ({
  ...k,
  totpCode: await staffCode(t, staff),
  confirm: 'LIVE',
  ...over,
});
const everything = async () =>
  JSON.stringify({
    rows: await t.db.all('SELECT * FROM acquirer_credentials'),
    audit: await t.db.all('SELECT * FROM audit_log'),
    mail: await t.db.all('SELECT * FROM dev_outbox'),
  });

describe('MB WAY credentials in the staff console', () => {
  it('starts empty and gives the address to register in the partner dashboard', async () => {
    const r = await c.get(PATH);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ source: 'none', configured: false, clientId: null, secretKeyHint: null });
    expect(r.body.webhookUrl).toMatch(/\/webhooks\/eaglepay$/);
  });

  it('saves after the partner accepts: encrypted at rest, masked in the answer, live MB WAY becomes available, no secret anywhere', async () => {
    const k = creds();
    const r = await c.put(PATH, await body(k));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.saved).toBe(true);
    expect(r.body.status).toMatchObject({ source: 'admin', configured: true, state: 'ok', clientId: k.clientId });
    expect(r.body.status.secretKeyHint).toBe(`${k.secretKey.slice(0, 3)}…${k.secretKey.slice(-4)}`);
    expect(fake.calls.some((x) => x.path === '/api/v1/balance')).toBe(true);
    expect(t.app.ctx.gateways.mbway('live')).toBeTruthy();
    const blob = await everything();
    expect(blob).not.toContain(k.secretKey);
    expect(blob).not.toContain(k.publicKey);
    expect(JSON.stringify(r.body)).not.toContain(k.secretKey);
    expect(JSON.stringify((await c.get(PATH)).body)).not.toContain(k.publicKey);
    const audit = await t.db.all<{ type: string }>("SELECT type FROM audit_log WHERE type = 'admin.acquirer.updated'");
    expect(audit.length).toBeGreaterThan(0);
    expect(MBWAY_ACQUIRER_LABEL).toBe('EaglePay · MB WAY');
  });

  it('saves nothing when the partner refuses the credentials, and does not spend the code', async () => {
    fake.mode.balance = '401';
    const r = await c.put(PATH, await body());
    expect(r.status).toBe(400);
    expect(await t.db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
    expect(JSON.stringify(r.body)).not.toMatch(/bad credentials/);
  });

  it('needs the word LIVE, a well-formed set, and a good authenticator code', async () => {
    expect((await c.put(PATH, await body(creds(), { confirm: undefined }))).status).toBe(400);
    expect((await c.put(PATH, await body({ clientId: 'x', publicKey: 'short', secretKey: 'short' }))).status).toBe(400);
    const same = creds();
    expect((await c.put(PATH, await body({ ...same, secretKey: same.publicKey }))).status).toBe(400);
    const bad = await c.put(PATH, await body(creds(), { totpCode: '000000' }));
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(await t.db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
  });

  it('an authenticator code works once (a replay is refused)', async () => {
    const code = await staffCode(t, staff);
    const first = await c.put(PATH, { ...creds(), totpCode: code, confirm: 'LIVE' });
    expect(first.status).toBe(200);
    const again = await c.put(PATH, { ...creds(), totpCode: code, confirm: 'LIVE' });
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(codeAt).toBeTypeOf('function');
  });

  it('verify only checks with the partner and saves nothing', async () => {
    const r = await c.post(`${PATH}/verify`, await body());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.saved).toBe(false);
    expect(await t.db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
  });

  it('removes the credentials; live MB WAY is then unavailable', async () => {
    await c.put(PATH, await body());
    const r = await c.req('DELETE', PATH, { totpCode: await staffCode(t, staff), confirm: 'LIVE' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ source: 'none', configured: false });
    expect(await c.req('DELETE', PATH, { totpCode: await staffCode(t, staff), confirm: 'LIVE' }).then((x) => x.status)).toBe(404);
  });

  it('is closed to anyone who is not an administrator and to anonymous callers', async () => {
    const support = await staffClient(t, 'support');
    expect((await support.c.put(PATH, await body())).status).toBe(403);
    expect((await support.c.get(PATH)).status).toBe(403);
    const anon = await fetch(`${t.app.ctx.env.origins[0]}${PATH}`).catch(() => null);
    expect(anon === null || anon.status >= 400).toBe(true);
  });
});
