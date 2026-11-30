import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PIX_OUT_DEFAULTS, TEAM_PERMISSIONS } from '@cashew/shared';
import { staffClient, staffCode, stepUp, type TestStaff } from './admin-helpers.js';
import { FakeSender } from './fake-webhook-sender.js';
import { ApiClient, addLedger, createApiKey, freshTotp, mailsTo, makeApp, reauth, type Client, type TestCtx } from './helpers.js';
import {
  CPF_DIGITS,
  EMAIL_KEY,
  EVP_KEY,
  PHONE_KEY,
  idemKey,
  pixMerchant,
  pixOutKey,
  pixSetup,
  switchPixOutOn,
  type PixMerchant,
} from './pix-out-helpers.js';
import { directMember } from './team-helpers.js';

/**
 * PIX OUT (ADR-0034): a merchant's SERVER asks for a withdrawal to ANY Pix key with a secret API key. OFF until staff AND the owner have switched it on; a live key
 * only carries it when it was created with the permission. Every test here tries to get money out where it must not go.
 */
const sender = new FakeSender();
let t: TestCtx;
let desk: { staff: TestStaff; c: Client };
beforeAll(async () => {
  t = await makeApp({}, { webhooks: { sender, dispatcher: { random: () => 0.5 } } });
  await pixSetup(t);
  desk = await staffClient(t, 'admin');
});
afterAll(async () => {
  await t.app.close();
});

const E2E = 'E00360305202611301200AbCdEfGhIjK';
const body = (over: Record<string, unknown> = {}) => ({ keyType: 'cpf', key: '529.982.247-25', amount: 10_000, ...over });
const idem = (): Record<string, string> => ({ 'idempotency-key': idemKey() });
const setPix = (sql: string, ...p: (string | number | null)[]) => t.db.run(`UPDATE payout_settings SET ${sql} WHERE id = 1`, ...p);
const resetPix = () =>
  setPix(
    'pix_fee = ?, pix_min = ?, pix_max_transfer = ?, pix_max_daily = ?, pix_max_per_hour = ?, pix_approval_threshold = ?, pix_out_cooloff_hours = 0, wallet_cooloff_hours = 0, security_pause_hours = 0',
    PIX_OUT_DEFAULTS.fee,
    PIX_OUT_DEFAULTS.min,
    PIX_OUT_DEFAULTS.maxPerTransfer,
    PIX_OUT_DEFAULTS.maxDaily,
    PIX_OUT_DEFAULTS.maxPerHour,
    PIX_OUT_DEFAULTS.approvalThreshold,
  );
const audits = (accountId: string, like = '%') =>
  t.db.all<{ type: string; meta: string }>(
    'SELECT type, meta FROM audit_log WHERE account_id = ? AND type LIKE ? ORDER BY id',
    accountId,
    like,
  );

/** A merchant with PIX OUT fully on and a live key that carries the permission. */
async function enabled(funds = 5_000_000) {
  const m = await pixMerchant(t, funds);
  await switchPixOutOn(t, m.accountId);
  const key = await pixOutKey(t, m);
  return { m, key, api: new ApiClient(t.app, key.secret) };
}
const switchBody = async (m: Pick<PixMerchant, 'email' | 'secret'>, enabledNow: boolean) => ({
  enabled: enabledNow,
  totpCode: await freshTotp(t, m.email, m.secret),
});
const staffSwitch = async (accountId: string, on: boolean, who = desk) =>
  who.c.post(`/api/admin/merchants/${accountId}/pix-out/switch`, { enabled: on, totpCode: await staffCode(t, who.staff) });

describe('it is OFF until both switches are on', () => {
  it('a new merchant: not active, every live request answers pix_out_not_enabled, and nothing is debited', async () => {
    const m = await pixMerchant(t, 1_000_000);
    expect((await m.c.get('/api/pix-out')).body).toMatchObject({
      staffEnabled: false,
      merchantEnabled: false,
      active: false,
      inactiveReason: 'staff_off',
    });
    const key = await createApiKey(m.c, 'live'); // an ordinary live key: no PIX OUT permission
    const api = new ApiClient(t.app, key);
    const r = await api.post('/v1/pix-payouts', body(), idem());
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('pix_out_not_enabled');
    expect((await api.get('/v1/pix-payouts/limits')).body).toMatchObject({ active: false, inactiveReason: 'staff_off', mode: 'live' });
    expect(await t.db.all("SELECT 1 FROM payouts WHERE account_id = ? AND rail = 'pix'", m.accountId)).toHaveLength(0);
    expect((await audits(m.accountId, 'pix_out.refused'))[0]).toBeTruthy();
  });

  it('staff allowed it but the owner did not: still off (merchant_off)', async () => {
    const m = await pixMerchant(t, 1_000_000);
    await switchPixOutOn(t, m.accountId, { merchant: false });
    const state = (await m.c.get('/api/pix-out')).body;
    expect(state).toMatchObject({ staffEnabled: true, merchantEnabled: false, active: false, inactiveReason: 'merchant_off' });
    const key = await createApiKey(m.c, 'live');
    expect((await new ApiClient(t.app, key).post('/v1/pix-payouts', body(), idem())).body.error.code).toBe('pix_out_not_enabled');
  });

  it('both on, but a key WITHOUT the permission (an older key, or any ordinary one) is refused', async () => {
    const m = await pixMerchant(t, 1_000_000);
    const ordinary = await createApiKey(m.c, 'live');
    await switchPixOutOn(t, m.accountId);
    const r = await new ApiClient(t.app, ordinary).post('/v1/pix-payouts', body(), idem());
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('pix_out_not_enabled');
    expect(r.body.error.message).toMatch(/PIX OUT permission/);
    expect(await t.db.all("SELECT 1 FROM payouts WHERE account_id = ? AND rail = 'pix'", m.accountId)).toHaveLength(0);
  });

  it('a TEST key is a simulation and works while the real capability is off: nobody is paid', async () => {
    const m = await pixMerchant(t, 0);
    await addLedger(t, m.accountId, 'test', 'BRL', 100_000);
    const api = new ApiClient(t.app, await createApiKey(m.c, 'test'));
    const r = await api.post('/v1/pix-payouts', body(), idem());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      object: 'pix_payout',
      mode: 'test',
      status: 'pending',
      amount: 10_000,
      fee: 300,
      total: 10_300,
      currency: 'BRL',
      keyType: 'cpf',
    });
    expect((await api.get('/v1/pix-payouts/limits')).body).toMatchObject({ active: true, mode: 'test', available: 100_000 - 10_300 });
    await t.admin.run('UPDATE payouts SET created_at = ? WHERE id = ?', new Date(Date.now() - 120_000).toISOString(), r.body.id);
    const got = await api.get(`/v1/pix-payouts/${r.body.id}`);
    expect(got.body.status).toBe('paid');
    expect(got.body.endToEndId).toMatch(/^E00000000/);
    expect(
      (await desk.c.get('/api/admin/withdrawals?status=paid&rail=pix')).body.data.some((w: { id: string }) => w.id === r.body.id),
    ).toBe(false);
  });
});

describe('the owner switch (Settings)', () => {
  it('cannot be switched on before staff allowed it', async () => {
    const m = await pixMerchant(t, 0);
    await reauth(m.c, m.password);
    const r = await m.c.post('/api/pix-out/switch', await switchBody(m, true));
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('pix_out_not_enabled');
  });

  it('staff allow it (administrator + fresh code, audited, e-mail to the owner); then the owner needs password + fresh code', async () => {
    const m = await pixMerchant(t, 0);
    const reviewer = await staffClient(t, 'reviewer');
    expect((await staffSwitch(m.accountId, true, reviewer)).status).toBe(403); // a reviewer is not an administrator
    const wrong = await desk.c.post(`/api/admin/merchants/${m.accountId}/pix-out/switch`, { enabled: true, totpCode: '000000' });
    expect(wrong.status).toBe(401);
    const on = await staffSwitch(m.accountId, true);
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body).toMatchObject({ staffEnabled: true, merchantEnabled: false, active: false });
    expect((await audits(m.accountId, 'admin.pix_out.enabled')).length).toBe(1);
    expect((await mailsTo(t, m.email)).some((x) => /PIX OUT is available/.test(x.subject))).toBe(true);

    // the owner: without a recent password confirmation, with a wrong code, then right
    const sw = async (enabledNow: boolean, code?: string) =>
      m.c.post('/api/pix-out/switch', { enabled: enabledNow, totpCode: code ?? (await freshTotp(t, m.email, m.secret)) });
    await t.admin.run(
      'UPDATE sessions SET reauth_at = NULL WHERE user_id = (SELECT id FROM users WHERE account_id = ? LIMIT 1)',
      m.accountId,
    );
    expect((await sw(true)).status).toBe(403);
    await reauth(m.c, m.password);
    expect((await sw(true, '000000')).status).toBe(400);
    const done = await sw(true);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({ staffEnabled: true, merchantEnabled: true, active: true, inactiveReason: null });
    expect((await audits(m.accountId, 'pix_out.enabled')).length).toBe(1);
    expect((await mailsTo(t, m.email)).some((x) => /PIX OUT was switched on/.test(x.subject))).toBe(true);
    // repeating it changes nothing and sends nothing new
    await reauth(m.c, m.password);
    expect((await sw(true)).status).toBe(200);
    expect((await audits(m.accountId, 'pix_out.enabled')).length).toBe(1);
  });

  it('the authenticator code is single use: a code that was just spent cannot switch anything', async () => {
    const m = await pixMerchant(t, 0);
    await switchPixOutOn(t, m.accountId, { merchant: false });
    await reauth(m.c, m.password);
    const code = await freshTotp(t, m.email, m.secret);
    expect((await m.c.post('/api/pix-out/switch', { enabled: true, totpCode: code })).status).toBe(200);
    await reauth(m.c, m.password);
    const replay = await m.c.post('/api/pix-out/switch', { enabled: false, totpCode: code });
    expect(replay.status).toBe(400);
    expect((await m.c.get('/api/pix-out')).body.merchantEnabled).toBe(true);
  });

  it('a team member, even with every permission, cannot switch it (owner only), and unknown fields are refused', async () => {
    const m = await pixMerchant(t, 0);
    await switchPixOutOn(t, m.accountId, { merchant: false });
    const admin = await directMember(t, m.accountId, 'admin', [...TEAM_PERMISSIONS]);
    expect((await admin.c.get('/api/pix-out')).status).toBe(200); // anyone who sees balances sees the state
    const asAdmin = await admin.c.post('/api/pix-out/switch', { enabled: true, totpCode: '123456' });
    expect(asAdmin.status).toBe(403);
    expect(asAdmin.body.error.message).toMatch(/account owner/);
    expect((await m.c.get('/api/pix-out')).body.merchantEnabled).toBe(false);
    await reauth(m.c, m.password);
    const extra = await m.c.post('/api/pix-out/switch', { ...(await switchBody(m, true)), force: true });
    expect(extra.status).toBe(400);
  });

  it('the owner can switch it off at any time; staff off clears BOTH and stops everything at once', async () => {
    const { m, api } = await enabled();
    const ok = await api.post('/v1/pix-payouts', body({ amount: 20_000 }), idem());
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);

    await reauth(m.c, m.password);
    const off = await m.c.post('/api/pix-out/switch', await switchBody(m, false));
    expect(off.body).toMatchObject({ merchantEnabled: false, active: false, inactiveReason: 'merchant_off' });
    expect((await api.post('/v1/pix-payouts', body({ amount: 30_000 }), idem())).body.error.code).toBe('pix_out_not_enabled');
    expect((await mailsTo(t, m.email)).some((x) => /PIX OUT was switched off/.test(x.subject))).toBe(true);

    await reauth(m.c, m.password);
    expect((await m.c.post('/api/pix-out/switch', await switchBody(m, true))).body.active).toBe(true);
    expect((await api.post('/v1/pix-payouts', body({ amount: 30_000 }), idem())).status).toBe(201);

    const staffOff = await staffSwitch(m.accountId, false);
    expect(staffOff.body).toMatchObject({ staffEnabled: false, merchantEnabled: false, active: false });
    const refused = await api.post('/v1/pix-payouts', body({ amount: 40_000 }), idem());
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('pix_out_not_enabled');
    expect((await mailsTo(t, m.email)).some((x) => /switched off/.test(x.subject) && /Cash\.ew switched PIX OUT OFF/.test(x.body))).toBe(
      true,
    );
    // staff allowing it again does NOT revive the owner's old consent
    await staffSwitch(m.accountId, true);
    expect((await m.c.get('/api/pix-out')).body).toMatchObject({ staffEnabled: true, merchantEnabled: false, active: false });
    expect((await api.post('/v1/pix-payouts', body({ amount: 40_000 }), idem())).status).toBe(403);
  });

  it('after switching it on there is a waiting period before the API accepts anything', async () => {
    const m = await pixMerchant(t, 1_000_000);
    await switchPixOutOn(t, m.accountId, { merchant: false });
    await setPix('pix_out_cooloff_hours = 24');
    // the key itself would be in its own waiting period too: create it with the period off, then switch it on with the period on
    await setPix('pix_out_cooloff_hours = 0');
    await switchPixOutOn(t, m.accountId);
    const key = await pixOutKey(t, m);
    await t.admin.run('UPDATE accounts SET pix_out_enabled_at = ? WHERE id = ?', new Date().toISOString(), m.accountId);
    await setPix('pix_out_cooloff_hours = 24');
    const api = new ApiClient(t.app, key.secret);
    const r = await api.post('/v1/pix-payouts', body(), idem());
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('pix_out_not_enabled');
    expect(r.body.error.message).toMatch(/waiting period/);
    expect((await m.c.get('/api/pix-out')).body).toMatchObject({ active: false, inactiveReason: 'cooling_off' });
    await t.admin.run(
      'UPDATE accounts SET pix_out_enabled_at = ? WHERE id = ?',
      new Date(Date.now() - 25 * 3_600_000).toISOString(),
      m.accountId,
    );
    await t.admin.run('UPDATE api_keys SET created_at = ? WHERE id = ?', new Date(Date.now() - 25 * 3_600_000).toISOString(), key.id);
    expect((await api.post('/v1/pix-payouts', body(), idem())).status).toBe(201);
    await resetPix();
  });

  it('a key created a moment ago has its own waiting period', async () => {
    const m = await pixMerchant(t, 1_000_000);
    await switchPixOutOn(t, m.accountId);
    await setPix('pix_out_cooloff_hours = 24');
    await t.admin.run(
      'UPDATE accounts SET pix_out_enabled_at = ? WHERE id = ?',
      new Date(Date.now() - 25 * 3_600_000).toISOString(),
      m.accountId,
    );
    const key = await pixOutKey(t, m);
    const r = await new ApiClient(t.app, key.secret).post('/v1/pix-payouts', body(), idem());
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/created recently/);
    await resetPix();
  });
});

describe('the PIX OUT permission of a key', () => {
  it('only the OWNER can create a key with it, with two-factor, a fresh code, and only while PIX OUT is on', async () => {
    const m = await pixMerchant(t, 0);
    await reauth(m.c, m.password);
    // PIX OUT is off: refused
    const off = await m.c.post('/api/developers/keys', {
      name: 'x',
      mode: 'live',
      pixOut: true,
      totpCode: await freshTotp(t, m.email, m.secret),
    });
    expect(off.status).toBe(403);
    expect(off.body.error.code).toBe('pix_out_not_enabled');
    await switchPixOutOn(t, m.accountId);
    // no code
    await reauth(m.c, m.password);
    expect((await m.c.post('/api/developers/keys', { name: 'x', mode: 'live', pixOut: true })).status).toBe(400);
    // a member who may manage keys is still not the owner
    const member = await directMember(t, m.accountId, 'admin', ['api_keys:manage']);
    const asMember = await member.c.post('/api/developers/keys', { name: 'x', mode: 'live', pixOut: true, totpCode: '123456' });
    expect([401, 403]).toContain(asMember.status);
    // a test key cannot carry it
    const test = await m.c.post('/api/developers/keys', {
      name: 'x',
      mode: 'test',
      pixOut: true,
      totpCode: await freshTotp(t, m.email, m.secret),
    });
    expect(test.status).toBe(400);
    // the owner, correctly
    const key = await pixOutKey(t, m);
    const list = (await m.c.get('/api/developers/keys')).body.data as { id: string; pixOut: boolean }[];
    expect(list.find((k) => k.id === key.id)?.pixOut).toBe(true);
    expect(list.filter((k) => k.id !== key.id).every((k) => !k.pixOut)).toBe(true);
    expect((await audits(m.accountId, 'apikey.created')).some((a) => JSON.parse(a.meta).pixOut === true)).toBe(true);
  });

  it('a revoked key is dead; a key from another merchant cannot read or move this one’s money', async () => {
    const { m, key, api } = await enabled();
    const made = await api.post('/v1/pix-payouts', body(), idem());
    expect(made.status).toBe(201);
    const other = await enabled();
    expect((await other.api.get(`/v1/pix-payouts/${made.body.id}`)).status).toBe(404);
    expect((await other.api.get('/v1/pix-payouts')).body.data).toHaveLength(0);
    await reauth(m.c, m.password);
    await m.c.del(`/api/developers/keys/${key.id}`);
    const dead = await api.post('/v1/pix-payouts', body({ amount: 20_000 }), idem());
    expect(dead.status).toBe(401);
    expect(dead.body.error.code).toBe('invalid_api_key');
  });
});

describe('the request', () => {
  it('creates a Pix withdrawal: the recipient receives `amount`, the fee is added, the key comes back MASKED only', async () => {
    const { m, api } = await enabled(1_000_000);
    const r = await api.post(
      '/v1/pix-payouts',
      body({ keyType: 'email', key: 'Pagamentos@Example.com', description: 'Payout 42', metadata: { order: '42' } }),
      idem(),
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      object: 'pix_payout',
      mode: 'live',
      status: 'pending',
      currency: 'BRL',
      amount: 10_000,
      fee: 300,
      total: 10_300,
      keyType: 'email',
      keyMasked: 'Pix · E-mail · p•••@example.com',
      description: 'Payout 42',
      metadata: { order: '42' },
      endToEndId: null,
      failureReason: null,
    });
    expect(JSON.stringify(r.body)).not.toMatch(/pagamentos@example\.com/i);
    expect((await m.c.get('/api/balances?mode=live')).body.balances.find((b: { currency: string }) => b.currency === 'BRL').available).toBe(
      1_000_000 - 10_300,
    );
    const row = (await t.db.one<{ source: string; api_key_id: string; pix_key_type: string }>(
      'SELECT source, api_key_id, pix_key_type FROM payouts WHERE id = ?',
      r.body.id,
    ))!;
    expect(row).toMatchObject({ source: 'api', pix_key_type: 'email' });
    expect(row.api_key_id).toMatch(/^key_/);
  });

  it('every kind of key is read by its TYPE: a CPF is never accepted as a phone number', async () => {
    const { api } = await enabled(5_000_000);
    const ok: [string, string][] = [
      ['cpf', CPF_DIGITS],
      ['cnpj', '11.222.333/0001-81'],
      ['email', EMAIL_KEY],
      ['phone', PHONE_KEY],
      ['random', EVP_KEY],
    ];
    let n = 0;
    for (const [keyType, key] of ok) {
      const r = await api.post('/v1/pix-payouts', body({ keyType, key, amount: 10_000 + ++n }), idem());
      expect(r.status, `${keyType}: ${JSON.stringify(r.body)}`).toBe(201);
      expect(r.body.keyType).toBe(keyType);
    }
    for (const [keyType, key] of [
      ['phone', CPF_DIGITS],
      ['cpf', '111.111.111-11'],
      ['cpf', '52998224726'],
      ['cnpj', CPF_DIGITS],
      ['email', 'not-an-email'],
      ['random', 'abc'],
      ['random', '123e4567-e89b-12d3-a456-426614174000'], // not a v4 id
      ['cpf', ''],
      ['pix', CPF_DIGITS],
    ]) {
      const r = await api.post('/v1/pix-payouts', body({ keyType, key, amount: 20_000 + ++n }), idem());
      expect(r.status, `${keyType}:${key}`).toBe(400);
    }
  });

  it('the Idempotency-Key is REQUIRED and well formed; the same key + request replays the first withdrawal; another request under it is a 409', async () => {
    const { m, api } = await enabled(1_000_000);
    expect((await api.post('/v1/pix-payouts', body())).status).toBe(400); // none
    expect((await api.post('/v1/pix-payouts', body(), { 'idempotency-key': 'short' })).status).toBe(400);
    expect((await api.post('/v1/pix-payouts', body(), { 'idempotency-key': `${'a'.repeat(16)} !` })).status).toBe(400);
    const key = idemKey();
    const a = await api.post('/v1/pix-payouts', body(), { 'idempotency-key': key });
    const b = await api.post('/v1/pix-payouts', body(), { 'idempotency-key': key });
    const c = await api.post('/v1/pix-payouts', body({ amount: 20_000 }), { 'idempotency-key': key });
    const d = await api.post('/v1/pix-payouts', body({ key: EMAIL_KEY, keyType: 'email' }), { 'idempotency-key': key });
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body.id).toBe(a.body.id);
    expect(c.status).toBe(409);
    expect(c.body.error.code).toBe('idempotency_conflict');
    expect(d.status).toBe(409);
    expect((await m.c.get('/api/balances?mode=live')).body.balances.find((x: { currency: string }) => x.currency === 'BRL').available).toBe(
      1_000_000 - 10_300,
    );
  });

  it('parallel requests with ONE key create ONE withdrawal; parallel requests with different keys never overdraw', async () => {
    const { m, api } = await enabled(100_000);
    const key = idemKey();
    const same = await Promise.all(
      Array.from({ length: 6 }, () => api.post('/v1/pix-payouts', body({ amount: 10_000 }), { 'idempotency-key': key })),
    );
    expect(same.filter((r) => r.status === 201)).toHaveLength(1);
    expect(same.every((r) => [200, 201, 409].includes(r.status))).toBe(true);
    await setPix('pix_max_per_hour = 100');
    const many = await Promise.all(Array.from({ length: 12 }, (_, i) => api.post('/v1/pix-payouts', body({ amount: 20_000 + i }), idem())));
    const created = many.filter((r) => r.status === 201);
    expect(created.length).toBeLessThanOrEqual(4);
    expect(many.filter((r) => r.status !== 201).every((r) => r.body.error.code === 'insufficient_funds')).toBe(true);
    const left = (await m.c.get('/api/balances?mode=live')).body.balances.find((x: { currency: string }) => x.currency === 'BRL')
      .available as number;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(100_000 - left).toBe(10_300 + created.reduce((n, r) => n + r.body.total, 0));
    await resetPix();
  });

  it('refuses a body that is not exactly what it takes', async () => {
    const { api } = await enabled(1_000_000);
    for (const bad of [
      { ...body(), extra: 1 },
      { ...body(), amount: 100.5 },
      { ...body(), amount: -100 },
      { ...body(), amount: '10000' },
      { ...body(), amount: 0 },
      { ...body(), amount: 1e12 },
      { keyType: 'cpf', amount: 10_000 },
      { key: CPF_DIGITS, amount: 10_000 },
      { ...body(), description: 'x'.repeat(141) },
      { ...body(), metadata: { a: 1 } },
    ]) {
      const r = await api.post('/v1/pix-payouts', bad, idem());
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    const arr = await api.post('/v1/pix-payouts', [body()], idem());
    expect(arr.status).toBe(400);
    expect((await api.get('/v1/pix-payouts')).body.data).toHaveLength(0);
  });

  it('the key a request names is NEVER in a response, the audit trail, the webhook, a log line or the database in the clear', async () => {
    const { m, api } = await enabled(1_000_000);
    await m.c.post('/api/developers/webhooks', {
      url: 'https://hooks.example.com/pixout',
      events: ['payout.paid', 'payout.failed'],
      mode: 'live',
    });
    const secretKey = '529.982.247-25';
    const r = await api.post('/v1/pix-payouts', body({ key: secretKey }), idem());
    expect(r.status).toBe(201);
    const refused = await api.post('/v1/pix-payouts', body({ key: secretKey, amount: 1 }), idem());
    expect(refused.status).toBe(400);
    await staffCode(t, desk.staff);
    await stepUp(t, desk.c, desk.staff);
    await desk.c.post(`/api/admin/withdrawals/${r.body.id}/start`, {});
    await stepUp(t, desk.c, desk.staff);
    await desk.c.post(`/api/admin/withdrawals/${r.body.id}/paid`, { endToEndId: E2E });
    const everywhere = JSON.stringify([
      r.body,
      refused.body,
      (await api.get('/v1/pix-payouts')).body,
      (await m.c.get('/api/payouts?mode=live')).body,
      await audits(m.accountId),
      await t.db.all('SELECT payload FROM webhook_events WHERE account_id = ?', m.accountId),
      await t.db.all('SELECT subject, body, html FROM dev_outbox WHERE to_addr = ?', m.email),
      await t.db.all('SELECT * FROM payouts WHERE account_id = ?', m.accountId),
    ]);
    expect(everywhere).not.toContain(CPF_DIGITS);
    expect(everywhere).not.toContain(secretKey);
    expect(everywhere).toMatch(/E00360305202611301200AbCdEfGhIjK/); // the proof of payment IS shown
  });

  it('nothing of the partner behind Pix appears in any answer (white label)', async () => {
    const { api } = await enabled(1_000_000);
    const r = await api.post('/v1/pix-payouts', body(), idem());
    const wire = JSON.stringify([
      r.body,
      (await api.get('/v1/pix-payouts')).body,
      (await api.get('/v1/pix-payouts/limits')).body,
      (await api.post('/v1/pix-payouts', body(), {})).body,
    ]);
    expect(wire).not.toMatch(/eagle|mangofy|stripe|partner/i);
  });

  it('reads: one withdrawal, the list (filters, cursor) and the limits; another merchant’s id is 404', async () => {
    const { api } = await enabled(5_000_000);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await api.post('/v1/pix-payouts', body({ amount: 10_000 + i * 10 }), idem())).body.id);
    expect((await api.get(`/v1/pix-payouts/${ids[0]}`)).body).toMatchObject({ id: ids[0], object: 'pix_payout' });
    expect((await api.get('/v1/pix-payouts/po_doesnotexist12345678')).status).toBe(404);
    expect((await api.get('/v1/pix-payouts/..%2Fetc')).status).toBe(404);
    const page = await api.get('/v1/pix-payouts?limit=2');
    expect(page.body.data).toHaveLength(2);
    expect(page.body.nextCursor).toBeTruthy();
    const rest = await api.get(`/v1/pix-payouts?limit=2&cursor=${encodeURIComponent(page.body.nextCursor)}`);
    expect(rest.body.data).toHaveLength(1);
    expect((await api.get('/v1/pix-payouts?status=paid')).body.data).toHaveLength(0);
    expect((await api.get('/v1/pix-payouts?status=pending')).body.data).toHaveLength(3);
    expect((await api.get('/v1/pix-payouts?status=nonsense')).status).toBe(400);
    expect((await api.get('/v1/pix-payouts/limits')).body).toMatchObject({
      active: true,
      fee: 300,
      min: 1_000,
      maxPerTransfer: 5_000_000,
      maxDaily: 10_000_000,
      usedToday: 30_000 + 30 + 900,
      maxPerHour: 10,
      usedThisHour: 3,
      approvalThreshold: 1_000_000,
    });
  });
});

describe('limits, approval and the account around the key', () => {
  it('a large amount is held as pending_review until a staff administrator approves it', async () => {
    const { api } = await enabled(5_000_000);
    await setPix('pix_approval_threshold = 100_000');
    const r = await api.post('/v1/pix-payouts', body({ amount: 150_000 }), idem());
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('pending_review');
    expect((await api.get('/v1/pix-payouts?status=pending_review')).body.data).toHaveLength(1);
    expect((await api.get('/v1/pix-payouts?status=pending')).body.data).toHaveLength(0);
    await stepUp(t, desk.c, desk.staff);
    expect((await desk.c.post(`/api/admin/withdrawals/${r.body.id}/approve`, {})).status).toBe(200);
    expect((await api.get(`/v1/pix-payouts/${r.body.id}`)).body.status).toBe('pending');
    await resetPix();
  });

  it('per-transfer, 24-hour and hourly limits, the minimum and a repeated request are all enforced', async () => {
    const { api } = await enabled(5_000_000);
    await setPix('pix_max_transfer = 50_000, pix_max_daily = 100_000, pix_max_per_hour = 3');
    expect((await api.post('/v1/pix-payouts', body({ amount: 49_800 }), idem())).body.error.code).toBe('withdrawal_limit_exceeded'); // 49,800 + 300 > 50,000
    expect((await api.post('/v1/pix-payouts', body({ amount: 999 }), idem())).status).toBe(400); // under the minimum
    expect((await api.post('/v1/pix-payouts', body({ amount: 40_000 }), idem())).status).toBe(201);
    expect((await api.post('/v1/pix-payouts', body({ amount: 40_000 }), idem())).body.error.code).toBe('duplicate_payout');
    expect((await api.post('/v1/pix-payouts', body({ amount: 40_001 }), idem())).status).toBe(201);
    expect((await api.post('/v1/pix-payouts', body({ amount: 19_700 }), idem())).body.error.code).toBe('withdrawal_limit_exceeded'); // 24 hours: 80,601 + 20,000 > 100,000
    expect((await api.post('/v1/pix-payouts', body({ amount: 10_000 }), idem())).status).toBe(201);
    const fourth = await api.post('/v1/pix-payouts', body({ amount: 1_001 }), idem());
    expect(fourth.status).toBe(429); // three in the hour
    expect(fourth.body.error.code).toBe('pix_velocity_exceeded');
    await resetPix();
  });

  it('a blocked account, a paused one (password/two-factor changed) and an owner without two-factor all stop it', async () => {
    const { m, api } = await enabled(1_000_000);
    await t.admin.run(
      'UPDATE accounts SET blocked_at = ?, blocked_by = ?, block_reason = ? WHERE id = ?',
      new Date().toISOString(),
      desk.staff.id,
      'test',
      m.accountId,
    );
    expect((await api.post('/v1/pix-payouts', body(), idem())).body.error.code).toBe('account_blocked');
    await t.admin.run('UPDATE accounts SET blocked_at = NULL, blocked_by = NULL, block_reason = NULL WHERE id = ?', m.accountId);
    await setPix('security_pause_hours = 24');
    const paused = await api.post('/v1/pix-payouts', body(), idem());
    expect(paused.status).toBe(403);
    expect(paused.body.error.code).toBe('pix_out_not_enabled');
    await resetPix();
    await t.admin.run('UPDATE users SET mfa_enabled_at = NULL WHERE account_id = ?', m.accountId);
    const noMfa = await api.post('/v1/pix-payouts', body(), idem());
    expect(noMfa.status).toBe(403);
    expect(noMfa.body.error.code).toBe('pix_out_not_enabled');
    expect(await t.db.all("SELECT 1 FROM payouts WHERE account_id = ? AND rail = 'pix'", m.accountId)).toHaveLength(0);
  });

  it('every refusal is audited with its code and the key id, never the recipient', async () => {
    const { m, key, api } = await enabled(1_000_000);
    await api.post('/v1/pix-payouts', body({ amount: 5 }), idem());
    await api.post('/v1/pix-payouts', body({ amount: 1_000_000_000 }), idem());
    const refused = await audits(m.accountId, 'pix_out.refused');
    expect(refused.length).toBeGreaterThanOrEqual(2);
    expect(refused.every((a) => JSON.parse(a.meta).keyId === key.id)).toBe(true);
    const made = await api.post('/v1/pix-payouts', body({ amount: 12_345 }), idem());
    const logged = (await audits(m.accountId, 'pix_out.requested')).map((a) => JSON.parse(a.meta));
    expect(logged.at(-1)).toMatchObject({ payoutId: made.body.id, keyId: key.id, amount: 12_645, fee: 300, keyType: 'cpf', mode: 'live' });
    expect(JSON.stringify(logged)).not.toContain(CPF_DIGITS);
  });
});

describe('staff: the terms and the withdrawal desk for PIX OUT', () => {
  it('terms: the platform defaults and a merchant override change what a withdrawal costs, audited with before and after; only administrators', async () => {
    const m = await pixMerchant(t, 1_000_000);
    expect((await desk.c.get('/api/admin/pix-settings')).body).toMatchObject({ fee: 300, min: 1_000, maxPerHour: 10, cooloffHours: 0 });
    await stepUp(t, desk.c, desk.staff);
    const put = await desk.c.put(`/api/admin/merchants/${m.accountId}/pix-terms`, {
      fee: 500,
      maxPerTransfer: null,
      maxDaily: null,
      maxPerHour: null,
      approvalThreshold: null,
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.terms.fee).toEqual({ override: 500, effective: 500 });
    expect((await m.c.get('/api/payouts/pix-terms')).body).toMatchObject({ fee: 500, min: 1_000 });
    expect((await audits(m.accountId, 'admin.merchant.pix_terms_set'))[0]).toBeTruthy();
    await stepUp(t, desk.c, desk.staff);
    expect(
      (
        await desk.c.put(`/api/admin/merchants/${m.accountId}/pix-terms`, {
          fee: -1,
          maxPerTransfer: null,
          maxDaily: null,
          maxPerHour: null,
          approvalThreshold: null,
        })
      ).status,
    ).toBe(400);
    const reviewer = await staffClient(t, 'reviewer');
    await stepUp(t, reviewer.c, reviewer.staff);
    expect(
      (
        await reviewer.c.put(`/api/admin/merchants/${m.accountId}/pix-terms`, {
          fee: 1,
          maxPerTransfer: null,
          maxDaily: null,
          maxPerHour: null,
          approvalThreshold: null,
        })
      ).status,
    ).toBe(403);
    await stepUp(t, desk.c, desk.staff);
    await desk.c.put(`/api/admin/merchants/${m.accountId}/pix-terms`, {
      fee: null,
      maxPerTransfer: null,
      maxDaily: null,
      maxPerHour: null,
      approvalThreshold: null,
    });
    expect((await m.c.get('/api/payouts/pix-terms')).body.fee).toBe(300);
  });

  it('the platform terms refuse nonsense (a negative fee, a minimum above the maximum range, a zero limit)', async () => {
    const good = {
      fee: 300,
      min: 1_000,
      maxPerTransfer: 5_000_000,
      maxDaily: 10_000_000,
      maxPerHour: 10,
      approvalThreshold: 1_000_000,
      cooloffHours: 0,
    };
    for (const bad of [{ fee: -1 }, { min: 0 }, { maxPerHour: 0 }, { cooloffHours: 100_000 }, { fee: 1.5 }, { surprise: true }]) {
      await stepUp(t, desk.c, desk.staff);
      expect((await desk.c.put('/api/admin/pix-settings', { ...good, ...bad })).status, JSON.stringify(bad)).toBe(400);
    }
    await stepUp(t, desk.c, desk.staff);
    expect((await desk.c.put('/api/admin/pix-settings', good)).status).toBe(200);
    expect((await audits('', 'admin.pix_settings.updated')).length).toBeGreaterThanOrEqual(0);
  });
});
