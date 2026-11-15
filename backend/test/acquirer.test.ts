import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { ACQUIRER_LIVE_CONFIRMATION, maskSecret } from '@cashew/shared';
import { AcquirerStore, credentialAad } from '../src/modules/acquirer/store.js';
import { decryptField } from '../src/lib/crypto.js';
import { staffClient, staffCode, staffLogin, makeStaff } from './admin-helpers.js';
import { PATH, acquirerApp, codeAt, keysFor, removeKeys, resetAcquirer, saveKeys, type Keys } from './acquirer-helpers.js';
import { Client, mailsTo } from './helpers.js';

let ctx: Awaited<ReturnType<typeof acquirerApp>>;
const t = () => ctx.t;
beforeAll(async () => {
  ctx = await acquirerApp();
});
afterAll(async () => {
  await ctx.t.app.close();
});
beforeEach(async () => {
  await resetAcquirer(ctx.t, ctx, ctx.staff.id);
});

const everything = async () =>
  JSON.stringify({
    rows: await t().db.all('SELECT * FROM acquirer_credentials'),
    audit: await t().db.all('SELECT * FROM audit_log'),
    mail: await t().db.all('SELECT * FROM dev_outbox'),
  });
/** The newest audit entry id now: entries are append-only, so a test looks only at what happened after it. */
const auditMark = async () => Number((await t().db.one<{ id: number | null }>('SELECT MAX(id) AS id FROM audit_log'))?.id ?? 0);
const leaks = (blob: string, k: Keys) => [k.secretKey, k.webhookSecret].filter((s) => blob.includes(s));

describe('the keys at rest: encrypted, bound to their row, never readable from the database', () => {
  it('stores the secret key and the webhook secret only inside one encrypted blob; the publishable key and the hints are readable', async () => {
    const k = keysFor('test');
    const r = await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const row = (await t().db.all<Record<string, string>>('SELECT * FROM acquirer_credentials'))[0]!;
    for (const [col, value] of Object.entries(row)) {
      expect(String(value), col).not.toContain(k.secretKey);
      expect(String(value), col).not.toContain(k.webhookSecret);
    }
    const enc = row.secrets_enc as string;
    expect(enc).toMatch(/^v2\.k1\./); // AES-256-GCM, versioned, with the key id
    expect(JSON.parse(row.public_fields as string)).toEqual({ publishableKey: k.publishableKey });
    expect(JSON.parse(row.secret_hints as string)).toEqual({
      secretKey: maskSecret(k.secretKey),
      webhookSecret: maskSecret(k.webhookSecret),
    });
    // the blob decrypts only with the key AND the row's own AAD
    const dec = JSON.parse(
      decryptField(t().env.encryptionKey, enc, credentialAad('stripe', 'test', Number(row.version), row.public_fields as string)),
    );
    expect(dec).toEqual({ secretKey: k.secretKey, webhookSecret: k.webhookSecret });
  });

  it('the ciphertext of one mode does not open as another (AAD binding): a copied row fails closed', async () => {
    const k = keysFor('test');
    await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    const store = new AcquirerStore(t().db, t().env.encryptionKey);
    const row = (await store.get('stripe', 'test'))!;
    expect(() => store.open(row)).not.toThrow();
    expect(() => store.open({ ...row, mode: 'live' })).toThrow();
    expect(() => store.open({ ...row, provider: 'other' })).toThrow();
    // the same copy made in the database: the live mode refuses payments instead of using test keys, and never falls back to the sandbox
    await t().admin.run(
      "INSERT INTO acquirer_credentials (provider, mode, secrets_enc, public_fields, secret_hints, created_at, updated_at, updated_by) SELECT provider, 'live', secrets_enc, public_fields, secret_hints, created_at, updated_at, updated_by FROM acquirer_credentials WHERE mode = 'test'",
    );
    await t().app.ctx.gateways.reload();
    const g = t().app.ctx.gateways;
    expect(g.isUnreadable('live')).toBe(true);
    expect(() => g.forMode('live')).toThrowError(/not enabled|not available/);
    expect(g.sources().live).toBe('admin');
    const status = (await ctx.c.get('/api/admin/acquirer')).body.providers[0].modes.find((m: { mode: string }) => m.mode === 'live');
    expect(status).toMatchObject({ state: 'unreadable', configured: false, source: 'admin' });
  });

  it('a different encryption key cannot read the stored credentials (the mode is refused, the sandbox is NOT used)', async () => {
    await saveKeys(t(), ctx.c, ctx.staff, 'test', keysFor('test'));
    const { GatewayRegistry } = await import('../src/modules/gateway/registry.js');
    const reg = new GatewayRegistry({ test: null, live: null }, undefined, ctx.factory);
    const warnings: object[] = [];
    reg.attach(new AcquirerStore(t().db, randomBytes(32)), { warn: (o) => void warnings.push(o) });
    await reg.reload();
    expect(reg.isUnreadable('test')).toBe(true);
    expect(() => reg.forMode('test')).toThrowError(/not available/);
    expect(JSON.stringify(warnings)).not.toMatch(/sk_test_|whsec_/);
  });
});

describe('what the console can see: masked hints, never a secret', () => {
  it('lists test and live with their state, hints, public key, account, author and the webhook address to register', async () => {
    expect((await ctx.c.get('/api/admin/acquirer')).body).toEqual({
      providers: [
        {
          provider: 'stripe',
          label: 'Stripe',
          modes: [
            expect.objectContaining({ mode: 'test', source: 'none', configured: false, state: 'ok', secretKeyHint: null }),
            expect.objectContaining({ mode: 'live', source: 'none', configured: false, state: 'ok', secretKeyHint: null }),
          ],
        },
      ],
    });
    const k = keysFor('test');
    const saved = await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    expect(saved.body).toMatchObject({ saved: true, verification: { mode: 'test', livemode: false, providerAccount: 'acct_fake0001' } });
    const m = (await ctx.c.get('/api/admin/acquirer')).body.providers[0].modes[0];
    expect(m).toMatchObject({
      mode: 'test',
      source: 'admin',
      configured: true,
      state: 'ok',
      secretKeyHint: maskSecret(k.secretKey),
      publishableKey: k.publishableKey,
      webhookSecretHint: maskSecret(k.webhookSecret),
      providerAccount: 'acct_fake0001',
      updatedBy: ctx.staff.id ? 'Test admin' : null,
      webhookUrl: `${t().env.origins[0]}/webhooks/stripe/test`,
    });
    expect(m.secretKeyHint).toMatch(/^sk_test_…[A-Za-z0-9]{4}$/);
    expect(m.verifiedAt).toMatch(/^\d{4}-/);
  });

  it('never carries a secret in any answer, audit entry or e-mail, including the error answers', async () => {
    const k = keysFor('live');
    const answers = [
      await saveKeys(t(), ctx.c, ctx.staff, 'live', k),
      await ctx.c.get('/api/admin/acquirer'),
      await saveKeys(t(), ctx.c, ctx.staff, 'live', { ...k, secretKey: k.secretKey.replace('sk_live_', 'sk_test_') }), // refused: wrong mode
      await saveKeys(t(), ctx.c, ctx.staff, 'live', k, { totpCode: '000000' }), // refused: wrong code
      await removeKeys(t(), ctx.c, ctx.staff, 'live'),
    ];
    expect(answers.map((a) => a.status)).toEqual([200, 200, 400, 401, 200]);
    // the 400 names the field, not the value
    expect(JSON.stringify(answers[2]!.body)).not.toContain(k.secretKey.slice(8));
    for (const a of answers) expect(leaks(JSON.stringify(a.body), k)).toEqual([]);
    await new Promise((r) => setTimeout(r, 50)); // the e-mails are fire and forget
    expect(leaks(await everything(), k)).toEqual([]);
  });
});

describe('permissions: administrators only, and a change needs a fresh authenticator code', () => {
  it('support and reviewer are refused everything, even reading the status', async () => {
    for (const role of ['support', 'reviewer'] as const) {
      const { c, staff } = await staffClient(t(), role);
      expect((await c.get('/api/admin/acquirer')).status, role).toBe(403);
      expect((await saveKeys(t(), c, staff, 'test', keysFor('test'))).status, role).toBe(403);
      expect((await removeKeys(t(), c, staff, 'test')).status, role).toBe(403);
    }
    expect(await t().db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
  });

  it('signed out: 401', async () => {
    const c = new Client(t().app);
    expect((await c.get('/api/admin/acquirer')).status).toBe(401);
    expect((await c.put(PATH('test'), keysFor('test'))).status).toBe(401);
  });

  it('needs no separate step-up: the fresh code in the request IS the step-up (so there is never a second code to wait for)', async () => {
    await t().db.run(
      'UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?',
      new Date(Date.now() - 10 * 60_000).toISOString(),
      ctx.staff.id,
    );
    const noCode = await ctx.c.put(PATH('test'), keysFor('test'));
    expect(noCode.status).toBe(400); // refused for the missing code, not for the old step-up
    const r = await saveKeys(t(), ctx.c, ctx.staff, 'test', keysFor('test'));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  });

  it('checks Origin and the CSRF token like every state-changing call of the console', async () => {
    const k = keysFor('test');
    const body = { ...k, totpCode: await staffCode(t(), ctx.staff) };
    const evil = new Client(t().app, { origin: 'https://evil.example' });
    evil.cookie = ctx.c.cookie;
    evil.csrf = ctx.c.csrf;
    expect((await evil.put(PATH('test'), body)).body.error.code).toBe('origin_invalid');
    const noCsrf = new Client(t().app);
    noCsrf.cookie = ctx.c.cookie;
    expect((await noCsrf.put(PATH('test'), body)).body.error.code).toBe('csrf_invalid');
    expect(await t().db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
  });

  it('a merchant session is not a staff session', async () => {
    const { signedUp } = await import('./helpers.js');
    const u = await signedUp(t());
    expect((await u.c.get('/api/admin/acquirer')).status).toBe(401);
    expect((await u.c.put(PATH('test'), keysFor('test'))).status).toBe(401);
  });

  it('unknown providers and modes are plain 404s', async () => {
    const body = { ...keysFor('test'), totpCode: await staffCode(t(), ctx.staff) };
    expect((await ctx.c.put('/api/admin/acquirer/paypal/test', body)).status).toBe(404);
    expect((await ctx.c.put('/api/admin/acquirer/stripe/prod', body)).status).toBe(404);
    expect((await ctx.c.put('/api/admin/acquirer/stripe/../test', body)).status).toBe(404);
  });
});

describe('the authenticator code: required, checked before anything else, single use, counted by the lockout', () => {
  it('a missing, malformed or wrong code saves nothing and never reaches Stripe', async () => {
    const k = keysFor('test');
    for (const totpCode of [undefined, '', '12345', 'abcdef', '1234567', '000000']) {
      const r = await ctx.c.put(PATH('test'), { ...k, ...(totpCode === undefined ? {} : { totpCode }) });
      expect([400, 401], String(totpCode)).toContain(r.status);
    }
    expect(await t().db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
    expect(ctx.byKey.get(k.secretKey)).toBeUndefined(); // Stripe was never asked about the key
    const failed = await t().db.all("SELECT 1 FROM audit_log WHERE type = 'admin.acquirer.totp_failed'");
    expect(failed.length).toBeGreaterThan(0);
  });

  it('a code from a past time step is refused, and so is one that was already spent (replay)', async () => {
    const k = keysFor('test');
    const old = codeAt(ctx.staff.secret, -3);
    await t().db.run('UPDATE staff_users SET mfa_last_step = ? WHERE id = ?', Math.floor(Date.now() / 30_000) - 10, ctx.staff.id);
    expect((await ctx.c.put(PATH('test'), { ...k, totpCode: old })).status).toBe(401);
    const code = await staffCode(t(), ctx.staff);
    expect((await ctx.c.put(PATH('test'), { ...k, totpCode: code })).status).toBe(200);
    expect((await ctx.c.put(PATH('test'), { ...keysFor('test'), totpCode: code })).status).toBe(401); // the same code again
    expect((await t().db.all<{ version: number }>('SELECT version FROM acquirer_credentials'))[0]!.version).toBe(1);
  });

  it('of parallel requests carrying ONE code only one is accepted', async () => {
    const code = await staffCode(t(), ctx.staff);
    const results = await Promise.all(Array.from({ length: 6 }, () => ctx.c.put(PATH('test'), { ...keysFor('test'), totpCode: code })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status !== 200).every((r) => r.status === 401)).toBe(true);
    expect(await t().db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(1);
  });

  it('wrong codes count against the sign-in lockout: after five the account is locked and even the right code is refused', async () => {
    const k = keysFor('test');
    for (let i = 0; i < 5; i++) expect((await ctx.c.put(PATH('test'), { ...k, totpCode: '000000' })).status).toBe(401);
    const locked = await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('account_locked');
    expect(await t().db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
  });

  it('a typo in the keys does not spend the code: the same code works on the corrected request', async () => {
    const k = keysFor('test');
    const code = await staffCode(t(), ctx.staff);
    expect((await ctx.c.put(PATH('test'), { ...k, secretKey: 'sk_test_short', totpCode: code })).status).toBe(400);
    expect((await ctx.c.put(PATH('test'), { ...k, totpCode: code })).status).toBe(200);
  });
});

describe('what a key must look like (and what is never accepted)', () => {
  const bad =
    (field: string, value: string, mode: 'test' | 'live' = 'test') =>
    async () => {
      const k = keysFor(mode);
      const r = await saveKeys(t(), ctx.c, ctx.staff, mode, { ...k, [field]: value });
      expect(r.status, `${field}=${value.slice(0, 14)}`).toBe(400);
      expect(r.body.error.fields, JSON.stringify(r.body)).toHaveProperty(field);
      expect(JSON.stringify(r.body)).not.toContain(value.length > 12 ? value.slice(10) : '\u0000nope');
      expect(await t().db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
    };

  it('a test key never fits live and a live key never fits test (secret and publishable alike)', async () => {
    await bad('secretKey', `sk_live_${'A1b2C3d4E5f6G7h8I9j0'}`)();
    await bad('publishableKey', `pk_live_${'A1b2C3d4E5f6G7h8I9j0'}`)();
    await bad('secretKey', `sk_test_${'A1b2C3d4E5f6G7h8I9j0'}`, 'live')();
    await bad('publishableKey', `pk_test_${'A1b2C3d4E5f6G7h8I9j0'}`, 'live')();
    // a publishable key is not a secret key, and the other way round
    await bad('secretKey', `pk_test_${'A1b2C3d4E5f6G7h8I9j0'}`)();
    await bad('publishableKey', `sk_test_${'A1b2C3d4E5f6G7h8I9j0'}`)();
  });
  it('refuses placeholders, too-short keys, other characters and keys with spaces or line breaks inside', async () => {
    await bad('secretKey', 'sk_test_your_secret_key_goes_here_1234')();
    await bad('secretKey', 'sk_test_xxxxxxxxxxxxxxxxxxxxxxxx')();
    await bad('secretKey', 'sk_test_aaaaaaaaaaaaaaaaaaaaaaaa')();
    await bad('secretKey', 'sk_test_short')();
    await bad('secretKey', `sk_test_${'A1b2C3d4E5f6G7h8'} ${'I9j0K1l2'}`)();
    await bad('secretKey', `sk_test_${'A1b2C3d4E5f6G7h8I9j0K1'}\nsk_live_${'A1b2C3d4E5f6G7h8'}`)();
    await bad('secretKey', `sk_test_${'A1b2C3d4E5f6G7h8I9j0'}';DROP TABLE x;--`)();
    await bad('secretKey', `sk_test_${'A'.repeat(400)}`)();
    await bad('publishableKey', 'pk_test_')();
    await bad('webhookSecret', 'whsec_short')();
    await bad('webhookSecret', `sk_test_${'A1b2C3d4E5f6G7h8I9j0'}`)();
    await bad('webhookSecret', 'whsec_ example example example')();
  });
  it('accepts a restricted key (rk_) and trims the spaces around a pasted key', async () => {
    const k = keysFor('test');
    const rk = `rk_test_${'B7n3M5k1Q9w2E4r6T8y0'}`;
    const r = await saveKeys(t(), ctx.c, ctx.staff, 'test', { ...k, secretKey: `  ${rk}\n` });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.status.secretKeyHint).toBe(maskSecret(rk));
  });
  it('the first configuration needs all three keys; the body is strict (unknown fields are refused)', async () => {
    const k = keysFor('test');
    const { webhookSecret: _w, ...noHook } = k;
    void _w;
    const r = await saveKeys(t(), ctx.c, ctx.staff, 'test', noHook);
    expect(r.status).toBe(400);
    expect(r.body.error.fields).toHaveProperty('webhookSecret');
    expect((await saveKeys(t(), ctx.c, ctx.staff, 'test', k, { mode: 'live', provider: 'x', __proto__: { a: 1 } })).status).toBe(400);
    expect((await saveKeys(t(), ctx.c, ctx.staff, 'test', { ...k, secretKey: 123 as unknown as string })).status).toBe(400);
    expect(await t().db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
  });
  it('live keys also need the typed confirmation word', async () => {
    const k = keysFor('live');
    for (const confirm of [undefined, '', 'live ', 'YES', 'TEST']) {
      const code = await staffCode(t(), ctx.staff);
      const r = await ctx.c.put(PATH('live'), { ...k, totpCode: code, ...(confirm === undefined ? {} : { confirm }) });
      expect(r.status, String(confirm)).toBe(400);
      expect(r.body.error.fields).toHaveProperty('confirm');
    }
    expect((await saveKeys(t(), ctx.c, ctx.staff, 'live', k, { confirm: ACQUIRER_LIVE_CONFIRMATION })).status).toBe(200);
  });
});

describe('the provider checks the key before it is saved', () => {
  it('a key Stripe refuses is not saved, the code is not spent, and the failure is audited without the key', async () => {
    const k = keysFor('test');
    const code = await staffCode(t(), ctx.staff);
    // the factory creates the client on first use: prime it to refuse
    ctx.factory(k.secretKey).failBalance = 'auth';
    const r = await ctx.c.put(PATH('test'), { ...k, totpCode: code });
    expect(r.status).toBe(400);
    expect(r.body.error.fields).toHaveProperty('secretKey');
    expect(JSON.stringify(r.body)).not.toMatch(/LEAK|sk_test_/); // Stripe's own text never travels
    expect(await t().db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
    expect(await t().db.all("SELECT meta FROM audit_log WHERE type = 'admin.acquirer.verify_failed'")).toHaveLength(1);
    // nothing was spent: the corrected request goes through with the same code
    ctx.factory(k.secretKey).failBalance = null;
    expect((await ctx.c.put(PATH('test'), { ...k, totpCode: code })).status).toBe(200);
  });

  it('a key that Stripe says belongs to the other mode is refused', async () => {
    const k = keysFor('test');
    ctx.factory(k.secretKey).livemode = true; // a `sk_test_`-looking key that Stripe says is live
    const r = await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/live mode/);
    expect(await t().db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
    const k2 = keysFor('live');
    ctx.factory(k2.secretKey).livemode = false;
    expect((await saveKeys(t(), ctx.c, ctx.staff, 'live', k2)).status).toBe(400);
  });

  it('Stripe being unreachable is a 503 that saves nothing (and says so)', async () => {
    const k = keysFor('test');
    ctx.factory(k.secretKey).failBalance = 'network';
    const r = await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('processor_unavailable');
    expect(await t().db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
  });

  it('a restricted key that may not read the account is saved with an unknown account id; one that may not read the balance is refused', async () => {
    const k = keysFor('test');
    ctx.factory(k.secretKey).failAccount = true;
    const r = await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    expect(r.status).toBe(200);
    expect(r.body.verification.providerAccount).toBeNull();
    const k2 = keysFor('test');
    ctx.factory(k2.secretKey).failBalance = 'permission';
    expect((await saveKeys(t(), ctx.c, ctx.staff, 'test', k2)).status).toBe(400);
  });

  it('"verify" checks the keys without saving them, and spends the code (one code is not unlimited checks)', async () => {
    const k = keysFor('test');
    const code = await staffCode(t(), ctx.staff);
    const r = await ctx.c.post(PATH('test', '/verify'), { ...k, totpCode: code });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ saved: false, verification: { mode: 'test', livemode: false, providerAccount: 'acct_fake0001' } });
    expect(await t().db.all('SELECT 1 FROM acquirer_credentials')).toHaveLength(0);
    expect((await ctx.c.post(PATH('test', '/verify'), { ...k, totpCode: code })).status).toBe(401); // spent
    expect(await t().db.all("SELECT 1 FROM audit_log WHERE type = 'admin.acquirer.verified'")).toHaveLength(1);
  });
});

describe('replacing and removing', () => {
  it('replacing keys of the SAME Stripe account may leave the webhook secret out (the stored one is kept)', async () => {
    const k = keysFor('test');
    await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    const next = keysFor('test');
    const { webhookSecret: _w, ...partial } = next;
    void _w;
    const r = await saveKeys(t(), ctx.c, ctx.staff, 'test', partial);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const store = new AcquirerStore(t().db, t().env.encryptionKey);
    const row = (await store.get('stripe', 'test'))!;
    expect(row.version).toBe(2);
    expect(store.open(row).secrets).toEqual({ secretKey: next.secretKey, webhookSecret: k.webhookSecret });
  });

  it("keys of ANOTHER Stripe account must come with that account's webhook secret", async () => {
    await saveKeys(t(), ctx.c, ctx.staff, 'test', keysFor('test'));
    const other = keysFor('test');
    ctx.factory(other.secretKey).accountId = 'acct_other00002';
    const { webhookSecret: _w, ...partial } = other;
    void _w;
    const r = await saveKeys(t(), ctx.c, ctx.staff, 'test', partial);
    expect(r.status).toBe(400);
    expect(r.body.error.fields.webhookSecret).toMatch(/another Stripe account/);
    expect((await saveKeys(t(), ctx.c, ctx.staff, 'test', other)).status).toBe(200);
  });

  it('removing needs the code (and the live word), is audited with the hints, and 404s when nothing is saved', async () => {
    expect((await removeKeys(t(), ctx.c, ctx.staff, 'test')).status).toBe(404);
    const k = keysFor('live');
    await saveKeys(t(), ctx.c, ctx.staff, 'live', k);
    expect((await ctx.c.req('DELETE', PATH('live'), { totpCode: await staffCode(t(), ctx.staff) })).status).toBe(400); // no live word
    expect((await ctx.c.req('DELETE', PATH('live'), { totpCode: '000000', confirm: 'LIVE' })).status).toBe(401);
    const code = await staffCode(t(), ctx.staff);
    const ok = await ctx.c.req('DELETE', PATH('live'), { totpCode: code, confirm: 'LIVE' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ mode: 'live', source: 'none', configured: false });
    expect((await ctx.c.req('DELETE', PATH('live'), { totpCode: code, confirm: 'LIVE' })).status).toBe(404);
    const audit = await t().db.all<{ meta: string }>("SELECT meta FROM audit_log WHERE type = 'admin.acquirer.removed'");
    expect(JSON.parse(audit[0]!.meta)).toMatchObject({
      provider: 'stripe',
      mode: 'live',
      staffId: ctx.staff.id,
      hints: { secretKey: maskSecret(k.secretKey) },
    });
    expect(leaks(await everything(), k)).toEqual([]);
  });

  it('two administrators saving the same mode at once leave one consistent set of keys and a version that counts both', async () => {
    const other = await makeStaff(t(), 'admin');
    const o = await staffLogin(t(), other);
    const a = keysFor('test');
    const b = keysFor('test');
    const [ra, rb] = await Promise.all([saveKeys(t(), ctx.c, ctx.staff, 'test', a), saveKeys(t(), o.c, other, 'test', b)]);
    expect([ra.status, rb.status]).toEqual([200, 200]);
    const store = new AcquirerStore(t().db, t().env.encryptionKey);
    const row = (await store.get('stripe', 'test'))!;
    expect(row.version).toBe(2);
    expect([a.secretKey, b.secretKey]).toContain(store.open(row).secrets.secretKey);
    // the stored key, the hint and the public key come from the SAME request
    const hint = JSON.parse(row.secret_hints).secretKey;
    const pub = JSON.parse(row.public_fields).publishableKey;
    expect([maskSecret(a.secretKey), maskSecret(b.secretKey)]).toContain(hint);
    expect(pub).toBe(hint === maskSecret(a.secretKey) ? a.publishableKey : b.publishableKey);
  });
});

describe('audit trail and the notice to every active administrator', () => {
  it('audits who, what and the masked hints (never a key), and the hash chain still verifies', async () => {
    const mark = await auditMark();
    const k = keysFor('test');
    await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    await saveKeys(t(), ctx.c, ctx.staff, 'test', keysFor('test'));
    const rows = await t().db.all<{ meta: string; ip: string | null; type: string }>(
      "SELECT type, meta, ip FROM audit_log WHERE type = 'admin.acquirer.updated' AND id > ? ORDER BY id",
      mark,
    );
    expect(rows).toHaveLength(2);
    const first = JSON.parse(rows[0]!.meta);
    expect(first).toMatchObject({
      provider: 'stripe',
      mode: 'test',
      staffId: ctx.staff.id,
      replaced: false,
      version: 1,
      fields: ['secretKey', 'publishableKey', 'webhookSecret'],
      providerAccount: 'acct_fake0001',
    });
    expect(first.hints.secretKey).toBe(maskSecret(k.secretKey));
    expect(JSON.parse(rows[1]!.meta)).toMatchObject({ replaced: true, version: 2 });
    expect(JSON.stringify(first)).not.toContain(k.secretKey);
    expect(await t().app.ctx.audit.verifyChain()).toEqual({ ok: true });
  });

  it('e-mails every ACTIVE administrator (not reviewers, not disabled admins) without any key, on a save and on a removal', async () => {
    const second = await makeStaff(t(), 'admin', { email: `second-${randomBytes(3).toString('hex')}@example.com` });
    const gone = await makeStaff(t(), 'admin', { email: `gone-${randomBytes(3).toString('hex')}@example.com` });
    const rev = await makeStaff(t(), 'reviewer', { email: `rev-${randomBytes(3).toString('hex')}@example.com` });
    await t().db.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', new Date().toISOString(), gone.id);
    const k = keysFor('live');
    const before = (await mailsTo(t(), ctx.staff.email)).length; // mail of the earlier tests stays in the mailbox
    await saveKeys(t(), ctx.c, ctx.staff, 'live', k);
    await removeKeys(t(), ctx.c, ctx.staff, 'live');
    await new Promise((r) => setTimeout(r, 100));
    const mine = (await mailsTo(t(), ctx.staff.email)).slice(before);
    const theirs = await mailsTo(t(), second.email);
    expect(mine.filter((m) => /Stripe live keys/.test(m.subject))).toHaveLength(2);
    expect(theirs.filter((m) => /Stripe live keys/.test(m.subject))).toHaveLength(2);
    expect(await mailsTo(t(), gone.email)).toHaveLength(0);
    expect(await mailsTo(t(), rev.email)).toHaveLength(0);
    expect(theirs[0]!.subject).toMatch(/were added or replaced/);
    expect(theirs[1]!.subject).toMatch(/were removed/);
    expect(theirs[0]!.body).toContain('Test admin');
    for (const m of [...mine, ...theirs]) expect(leaks(JSON.stringify(m), k)).toEqual([]);
  });
});

describe('the table itself', () => {
  it('has Row Level Security, a policy and privileges for the application role only (nothing for the Data API roles)', async () => {
    const rls = await t().admin.one<{ relrowsecurity: boolean }>(
      "SELECT relrowsecurity FROM pg_class WHERE relname = 'acquirer_credentials'",
    );
    expect(rls?.relrowsecurity).toBe(true);
    const grants = await t().admin.all<{ grantee: string; privilege_type: string }>(
      "SELECT grantee, privilege_type FROM information_schema.role_table_grants WHERE table_name = 'acquirer_credentials' AND grantee IN ('cashew_app','anon','authenticated','service_role')",
    );
    expect(grants.filter((g) => g.grantee !== 'cashew_app')).toEqual([]);
    expect(
      grants
        .filter((g) => g.grantee === 'cashew_app')
        .map((g) => g.privilege_type)
        .sort(),
    ).toEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE']);
    const policies = await t().admin.all<{ policyname: string }>(
      "SELECT policyname FROM pg_policies WHERE tablename = 'acquirer_credentials'",
    );
    expect(policies.map((p) => p.policyname)).toEqual(['cashew_app_access']);
  });
  it('refuses unknown providers, modes and version 0 at the database', async () => {
    const insert = (provider: string, mode: string, version = 1) =>
      t().admin.run(
        `INSERT INTO acquirer_credentials (provider, mode, secrets_enc, created_at, updated_at, updated_by, version) VALUES ('${provider}','${mode}','x','a','a','s',${version})`,
      );
    await expect(insert('paypal', 'test')).rejects.toThrow();
    await expect(insert('stripe', 'prod')).rejects.toThrow();
    await expect(insert('stripe', 'test', 0)).rejects.toThrow();
  });
});
