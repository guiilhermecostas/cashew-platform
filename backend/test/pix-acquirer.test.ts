import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PIX_ACQUIRER_LABEL, PIX_ACQUIRER_PROVIDER, pixKeyProblems } from '@cashew/shared';
import { AcquirerStore } from '../src/modules/acquirer/store.js';
import { GatewayRegistry } from '../src/modules/gateway/registry.js';
import { staffClient, staffCode } from './admin-helpers.js';
import { rnd, resetAcquirer } from './acquirer-helpers.js';
import { makeApp, type TestCtx } from './helpers.js';
import { startFakePixPartner, type FakePixPartner } from './fake-pix-partner.js';

/** The partner's name, built from pieces so that no source file of the platform contains it. */
const PARTNER = ['man', 'go', 'fy'].join('');
const PATH = '/api/admin/acquirer/pix';
const creds = () => ({ authorization: `auth_${rnd(28)}`, storeCode: `store_${rnd(20)}` });

let t: TestCtx;
let fake: FakePixPartner;
let c: Awaited<ReturnType<typeof staffClient>>['c'];
let staff: Awaited<ReturnType<typeof staffClient>>['staff'];
beforeAll(async () => {
  fake = await startFakePixPartner();
  t = await makeApp();
  t.app.ctx.gateways.pixOptions = { baseUrl: fake.url };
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

/** The fake partner accepts exactly the credentials of the test (as the real one would only accept the real ones). */
const body = async (k = creds(), over: Record<string, unknown> = {}) => {
  fake.accepts = k;
  return { ...k, totpCode: await staffCode(t, staff), confirm: 'LIVE', ...over };
};
const everything = async () =>
  JSON.stringify({
    rows: await t.db.all('SELECT * FROM acquirer_credentials'),
    audit: await t.db.all('SELECT * FROM audit_log'),
    mail: await t.db.all('SELECT * FROM dev_outbox'),
  });
const stored = async () => t.db.all('SELECT 1 FROM acquirer_credentials');

describe('Pix credentials in the staff console', () => {
  it('starts empty, with nothing to register at the partner', async () => {
    const r = await c.get(PATH);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      source: 'none',
      configured: false,
      state: 'ok',
      authorizationHint: null,
      storeCodeHint: null,
      verifiedAt: null,
      updatedAt: null,
      updatedBy: null,
    });
    expect(PIX_ACQUIRER_PROVIDER).toBe('pix');
    expect(PIX_ACQUIRER_LABEL).toBe('Pix · Brazil');
  });

  it('saves after the partner accepts: encrypted at rest, masked in the answer, live Pix becomes available, no secret anywhere, nothing created at the partner', async () => {
    const k = creds();
    const r = await c.put(PATH, await body(k));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.saved).toBe(true);
    expect(r.body.status).toMatchObject({ source: 'admin', configured: true, state: 'ok' });
    expect(r.body.status.authorizationHint).toBe(`${k.authorization.slice(0, 3)}…${k.authorization.slice(-4)}`);
    expect(r.body.status.storeCodeHint).toBe(`${k.storeCode.slice(0, 3)}…${k.storeCode.slice(-4)}`);
    expect(fake.calls.every((x) => x.method === 'GET' && x.path.startsWith('/api/v1/payment/check-'))).toBe(true);
    expect(fake.calls.length).toBeGreaterThan(0);
    expect(t.app.ctx.gateways.pix('live').name).toBe('pix');
    expect(t.app.ctx.gateways.pixPartner()).not.toBeNull();
    const blob = await everything();
    expect(blob).not.toContain(k.authorization);
    expect(blob).not.toContain(k.storeCode);
    expect(JSON.stringify(r.body)).not.toContain(k.authorization);
    expect(JSON.stringify((await c.get(PATH)).body)).not.toContain(k.storeCode);
    const row = await t.db.one<{ provider: string; mode: string }>('SELECT provider, mode FROM acquirer_credentials');
    expect(row).toMatchObject({ provider: 'pix', mode: 'live' });
    const audit = await t.db.all<{ type: string }>("SELECT type FROM audit_log WHERE type = 'admin.acquirer.updated'");
    expect(audit.length).toBeGreaterThan(0);
  });

  it('works after a replace, and the card provider list is not touched', async () => {
    await c.put(PATH, await body());
    const second = creds();
    expect((await c.put(PATH, await body(second))).status).toBe(200);
    expect((await t.db.all('SELECT 1 FROM acquirer_credentials')).length).toBe(1);
    const cards = await c.get('/api/admin/acquirer');
    expect(cards.status).toBe(200);
    expect(cards.body.providers.map((p: { provider: string }) => p.provider)).toEqual(['stripe']);
  });

  it('saves nothing when the partner refuses the credentials, tells nothing about it, and does not spend the code', async () => {
    const k = creds();
    fake.accepts = { authorization: 'something-else-entirely', storeCode: 'another-store-code' };
    const code = await staffCode(t, staff);
    const r = await c.put(PATH, { ...k, totpCode: code, confirm: 'LIVE' });
    expect(r.status).toBe(400);
    expect(await stored()).toHaveLength(0);
    expect(JSON.stringify(r.body)).not.toMatch(/LEAK|Unauthenticated/i);
    expect(JSON.stringify(r.body).toLowerCase()).not.toContain(PARTNER);
    expect(JSON.stringify(r.body)).not.toContain(k.authorization);
    // the code was not spent: the same code still works once the partner accepts
    fake.accepts = k;
    expect((await c.put(PATH, { ...k, totpCode: code, confirm: 'LIVE' })).status).toBe(200);
  });

  it('says so, and saves nothing, when the partner cannot be reached', async () => {
    fake.mode.check = '500';
    const r = await c.put(PATH, await body());
    expect(r.status).toBe(503);
    expect(r.body.error?.code ?? r.body.code).toBe('processor_unavailable');
    expect(await stored()).toHaveLength(0);
  });

  it('needs the word LIVE, a well-formed set, two different values and a good authenticator code', async () => {
    expect((await c.put(PATH, await body(creds(), { confirm: undefined }))).status).toBe(400);
    expect((await c.put(PATH, await body({ authorization: 'x', storeCode: 'short' }))).status).toBe(400);
    const same = creds();
    expect((await c.put(PATH, await body({ authorization: same.authorization, storeCode: same.authorization }))).status).toBe(400);
    expect((await c.put(PATH, await body({ authorization: 'line\nbreak-value', storeCode: same.storeCode }))).status).toBe(400);
    const bad = await c.put(PATH, await body(creds(), { totpCode: '000000' }));
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(await stored()).toHaveLength(0);
    expect(pixKeyProblems({ authorization: 'change-me-please', storeCode: 'aaaaaaaa' })).toMatchObject({
      authorization: expect.stringMatching(/placeholder/),
      storeCode: expect.stringMatching(/placeholder/),
    });
    expect(pixKeyProblems({ authorization: 'Bearer abcdef123456', storeCode: 'abcdef-123456' })).toEqual({});
  });

  it('an authenticator code works once (a replay is refused)', async () => {
    const k = creds();
    fake.accepts = k;
    const code = await staffCode(t, staff);
    expect((await c.put(PATH, { ...k, totpCode: code, confirm: 'LIVE' })).status).toBe(200);
    expect((await c.put(PATH, { ...creds(), totpCode: code, confirm: 'LIVE' })).status).toBeGreaterThanOrEqual(400);
  });

  it('verify only checks with the partner and saves nothing', async () => {
    const r = await c.post(`${PATH}/verify`, await body());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.saved).toBe(false);
    expect(await stored()).toHaveLength(0);
  });

  it('removes the credentials; live Pix is then unavailable and never the simulator', async () => {
    await c.put(PATH, await body());
    const r = await c.req('DELETE', PATH, { totpCode: await staffCode(t, staff), confirm: 'LIVE' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ source: 'none', configured: false });
    expect(() => t.app.ctx.gateways.pix('live')).toThrowError(/not enabled for live mode/);
    expect(t.app.ctx.gateways.pix('test').name).toBe('sandbox');
    expect(t.app.ctx.gateways.pixPartner()).toBeNull();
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

describe('the gateway registry and Pix', () => {
  it('test mode is the simulator; live without credentials is refused (503), never the simulator', async () => {
    const r = new GatewayRegistry({ test: null, live: null });
    expect(r.pix('test').name).toBe('sandbox');
    expect(() => r.pix('live')).toThrowError(/not enabled for live mode/);
    expect(r.pixPartner()).toBeNull();
    expect(r.isPixUnreadable()).toBe(false);
    try {
      r.pix('live');
    } catch (e) {
      expect(e).toMatchObject({ code: 'payments_unavailable', status: 503 });
    }
  });

  it('an existing charge keeps the gateway it was started with, in its own mode only', () => {
    const r = new GatewayRegistry({ test: null, live: null });
    expect(r.pixByName('sandbox', 'test').name).toBe('sandbox');
    expect(() => r.pixByName('sandbox', 'live')).toThrowError();
    expect(() => r.pixByName('pix', 'test')).toThrowError();
    expect(() => r.pixByName('pix', 'live')).toThrowError(); // no credentials
  });

  it('credentials that cannot be read refuse live Pix and are reported, keeping nothing else off', async () => {
    await resetAcquirer(t, undefined, staff.id);
    await c.put(PATH, await body());
    expect(t.app.ctx.gateways.pixPartner()).not.toBeNull();
    // damage the stored ciphertext: the next load cannot open it (and the version changes so the registry looks again)
    await t.db.run("UPDATE acquirer_credentials SET secrets_enc = 'v9:broken', version = version + 1 WHERE provider = 'pix'");
    await t.app.ctx.gateways.reload();
    // a gateway that was working is kept (never silently dropped); a fresh start with the damaged row refuses live Pix
    const fresh = new GatewayRegistry({ test: null, live: null });
    fresh.pixOptions = { baseUrl: fake.url };
    fresh.attach(new AcquirerStore(t.db, t.app.ctx.env.encryptionKey), { warn: () => undefined });
    await fresh.reload();
    expect(fresh.isPixUnreadable()).toBe(true);
    expect(() => fresh.pix('live')).toThrowError(/not enabled for live mode/);
    expect(fresh.pixPartner()).toBeNull();
    await resetAcquirer(t, undefined, staff.id);
  });
});
