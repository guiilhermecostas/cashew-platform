import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WEBHOOK_EVENTS } from '@cashew/shared';
import { assertSafeWebhookUrl, isBlockedIp, webhookUrlProblem } from '../src/modules/webhooks/ssrf.js';
import { sha256 } from '../src/lib/crypto.js';
import { Client, approvedUser, makeApp, reauth, signedUp, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

describe('API keys', () => {
  it('returns the secret exactly once and stores only its hash', async () => {
    const { c } = await signedUp(t);
    const r = await c.post('/api/developers/keys', { name: 'Backend', mode: 'test' });
    expect(r.status).toBe(201);
    const { key, secret } = r.body as { key: Record<string, unknown>; secret: string };
    expect(secret).toMatch(/^sk_test_[A-Za-z0-9_-]{43}$/);
    expect(key).toMatchObject({
      name: 'Backend',
      mode: 'test',
      prefix: 'sk_test_',
      last4: secret.slice(-4),
      lastUsedAt: null,
      revokedAt: null,
    });

    const row = (await t.db.one<Record<string, unknown>>('SELECT * FROM api_keys WHERE id = ?', key.id as string))!;
    expect(row.key_hash).toBe(sha256(secret));
    expect(JSON.stringify(row)).not.toContain(secret);
    expect(JSON.stringify(row)).not.toContain(secret.slice(8, 30)); // not even a fragment
    expect(JSON.stringify(await t.db.all('SELECT meta FROM audit_log WHERE type = ?', 'apikey.created'))).not.toContain(
      secret.slice(8, 30),
    );

    const list = await c.get('/api/developers/keys');
    expect(list.body.data).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(secret.slice(8, 30));
    expect(list.body.data[0]).not.toHaveProperty('secret');
    expect(list.body.data[0]).not.toHaveProperty('keyHash');
  });

  it('revokes keys (idempotent), 404 for foreign or unknown keys, and caps active keys at 10', async () => {
    const a = await signedUp(t),
      b = await signedUp(t);
    const id = (await a.c.post('/api/developers/keys', { name: 'k', mode: 'test' })).body.key.id as string;
    expect((await b.c.del(`/api/developers/keys/${id}`)).status).toBe(404);
    expect((await t.db.one<{ revoked_at: string | null }>('SELECT revoked_at FROM api_keys WHERE id = ?', id))!.revoked_at).toBeNull();
    expect((await a.c.del(`/api/developers/keys/${id}`)).status).toBe(200);
    expect((await t.db.one<{ revoked_at: string | null }>('SELECT revoked_at FROM api_keys WHERE id = ?', id))!.revoked_at).toBeTruthy();
    expect((await a.c.del(`/api/developers/keys/${id}`)).status).toBe(200);
    expect((await a.c.get('/api/developers/keys')).body.data[0].revokedAt).toBeTruthy();
    expect((await a.c.del('/api/developers/keys/key_unknown')).status).toBe(404);
    expect((await b.c.get('/api/developers/keys')).body.data).toEqual([]);

    for (let i = 0; i < 10; i++) expect((await a.c.post('/api/developers/keys', { name: `k${i}`, mode: 'test' })).status).toBe(201); // the revoked one does not count
    const over = await a.c.post('/api/developers/keys', { name: 'one too many', mode: 'test' });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('conflict');
  });

  it('live keys need approved KYC and a recent password confirmation', async () => {
    const pending = await signedUp(t);
    const blocked = await pending.c.post('/api/developers/keys', { name: 'live', mode: 'live' });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('kyc_required');

    const u = await approvedUser(t);
    await t.db.run('UPDATE sessions SET reauth_at = ?', new Date(Date.now() - 11 * 60_000).toISOString());
    expect((await u.c.post('/api/developers/keys', { name: 'live', mode: 'live' })).body.error.code).toBe('recent_auth_required');
    await reauth(u.c);
    const ok = await u.c.post('/api/developers/keys', { name: 'live', mode: 'live' });
    expect(ok.status).toBe(201);
    expect(ok.body.secret).toMatch(/^sk_live_/);
    expect(ok.body.key.prefix).toBe('sk_live_');
    expect((await u.c.post('/api/developers/keys', { name: 'test', mode: 'test' })).status).toBe(201); // test keys need neither
  });

  it('validates input and rejects unknown fields', async () => {
    const { c } = await signedUp(t);
    for (const body of [
      { name: 'x', mode: 'test', revokedAt: null },
      { name: '', mode: 'test' },
      { name: 'x'.repeat(61), mode: 'test' },
      { name: 'x', mode: 'prod' },
      { name: 'x', mode: 'test', accountId: 'a' },
      { mode: 'test' },
    ]) {
      expect((await c.post('/api/developers/keys', body)).status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe('webhooks', () => {
  const body = (over: Record<string, unknown> = {}) => ({
    url: 'https://hooks.example.com/cashew',
    events: ['payment.succeeded', 'payout.paid'],
    ...over,
  });

  it('creates an endpoint, returns the signing secret once, stores it encrypted', async () => {
    const { c } = await signedUp(t);
    const r = await c.post('/api/developers/webhooks', body({ events: ['payout.paid', 'payment.succeeded', 'payout.paid'] }));
    expect(r.status).toBe(201);
    const { webhook, signingSecret } = r.body as {
      webhook: { id: string; events: string[]; enabled: boolean; url: string };
      signingSecret: string;
    };
    expect(signingSecret).toMatch(/^cwhs_[A-Za-z0-9_-]{43}$/);
    expect(webhook).toMatchObject({ url: 'https://hooks.example.com/cashew', events: ['payment.succeeded', 'payout.paid'], enabled: true });
    const row = (await t.db.one<{ secret_enc: string }>('SELECT secret_enc FROM webhooks WHERE id = ?', webhook.id))!;
    expect(row.secret_enc.startsWith('v2.')).toBe(true);
    expect(row.secret_enc).not.toContain(signingSecret.slice(10, 30));
    const list = await c.get('/api/developers/webhooks');
    expect(list.body.data).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(signingSecret.slice(8, 30));
    expect(JSON.stringify(list.body)).not.toMatch(/whsec_|cwhs_|secret_enc/i);
    expect(list.body.data[0]).not.toHaveProperty('signingSecret');
  });

  it('patches and deletes; foreign ids are always 404', async () => {
    const a = await signedUp(t),
      b = await signedUp(t);
    const id = (await a.c.post('/api/developers/webhooks', body())).body.webhook.id as string;
    expect((await b.c.patch(`/api/developers/webhooks/${id}`, { enabled: false })).status).toBe(404);
    expect((await b.c.del(`/api/developers/webhooks/${id}`)).status).toBe(404);
    expect((await b.c.get('/api/developers/webhooks')).body.data).toEqual([]);
    const p = await a.c.patch(`/api/developers/webhooks/${id}`, { enabled: false });
    expect(p.status).toBe(200);
    expect(p.body.enabled).toBe(false);
    expect((await a.c.patch(`/api/developers/webhooks/${id}`, { enabled: 'no' })).status).toBe(400);
    expect((await a.c.patch(`/api/developers/webhooks/${id}`, { enabled: true, url: 'https://evil.com' })).status).toBe(400); // mass assignment
    expect((await a.c.patch(`/api/developers/webhooks/${id}`, {})).status).toBe(400);
    expect((await a.c.get('/api/developers/webhooks')).body.data[0]).toMatchObject({
      enabled: false,
      url: 'https://hooks.example.com/cashew',
    });
    expect((await a.c.del(`/api/developers/webhooks/${id}`)).status).toBe(200);
    expect((await a.c.del(`/api/developers/webhooks/${id}`)).status).toBe(404);
  });

  it('caps endpoints at 5 and validates the body', async () => {
    const { c } = await signedUp(t);
    for (let i = 0; i < 5; i++)
      expect((await c.post('/api/developers/webhooks', body({ url: `https://h${i}.example.com/x` }))).status).toBe(201);
    expect((await c.post('/api/developers/webhooks', body())).status).toBe(409);
    const d = await signedUp(t);
    for (const bad of [
      { url: 'https://a.example.com', events: [] },
      { url: 'https://a.example.com', events: ['nope'] },
      { url: 'https://a.example.com' },
      { ...body(), enabled: false },
      { ...body(), accountId: 'x' },
    ]) {
      expect((await d.c.post('/api/developers/webhooks', bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(WEBHOOK_EVENTS.length).toBeGreaterThan(0);
  });

  it('refuses SSRF targets with a field error on url', async () => {
    const { c } = await signedUp(t);
    for (const url of [
      'https://127.0.0.1/x',
      'https://localhost/x',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/x',
      'https://2130706433/x',
      'https://user:pw@hooks.example.com/x',
      'https://metadata.google.internal/',
    ]) {
      const r = await c.post('/api/developers/webhooks', body({ url }));
      expect(r.status, url).toBe(400);
      expect(r.body.error.fields.url, url).toBeTruthy();
    }
    expect((await c.get('/api/developers/webhooks')).body.data).toEqual([]);
  });
});

describe('SSRF blocklist (table-driven)', () => {
  const blocked: [string, string][] = [
    ['loopback v4', 'https://127.0.0.1/hook'],
    ['loopback v4 range', 'https://127.255.255.254/'],
    ['short form 127.1', 'https://127.1/'],
    ['decimal integer', 'https://2130706433/'],
    ['hex integer', 'https://0x7f000001/'],
    ['hex dotted', 'https://0x7f.0x0.0x0.0x1/'],
    ['octal dotted', 'https://0177.0.0.1/'],
    ['mixed octal/decimal', 'https://0177.0.0.01/'],
    ['zero network', 'https://0.0.0.0/'],
    ['0 shorthand', 'https://0/'],
    ['10/8', 'https://10.0.0.5/'],
    ['10/8 decimal', 'https://167772165/'],
    ['172.16/12 low', 'https://172.16.0.1/'],
    ['172.16/12 high', 'https://172.31.255.255/'],
    ['192.168/16', 'https://192.168.1.1/'],
    ['link-local', 'https://169.254.1.1/'],
    ['cloud metadata', 'https://169.254.169.254/latest/meta-data/'],
    ['metadata decimal', 'https://2852039166/'],
    ['CGNAT', 'https://100.64.0.1/'],
    ['CGNAT top', 'https://100.127.255.255/'],
    ['benchmark 198.18/15', 'https://198.18.0.1/'],
    ['TEST-NET-1', 'https://192.0.2.10/'],
    ['TEST-NET-2', 'https://198.51.100.7/'],
    ['TEST-NET-3', 'https://203.0.113.9/'],
    ['multicast', 'https://224.0.0.1/'],
    ['reserved 240/4', 'https://240.0.0.1/'],
    ['broadcast', 'https://255.255.255.255/'],
    ['IPv6 loopback', 'https://[::1]/'],
    ['IPv6 unspecified', 'https://[::]/'],
    ['IPv4-mapped loopback', 'https://[::ffff:127.0.0.1]/'],
    ['IPv4-mapped hex', 'https://[::ffff:7f00:1]/'],
    ['IPv4-mapped 10/8', 'https://[::ffff:10.0.0.1]/'],
    ['IPv4-mapped metadata', 'https://[::ffff:a9fe:a9fe]/'],
    ['IPv6 link-local', 'https://[fe80::1]/'],
    ['IPv6 ULA', 'https://[fc00::1]/'],
    ['IPv6 ULA fd', 'https://[fd12:3456::1]/'],
    ['AWS IPv6 metadata', 'https://[fd00:ec2::254]/'],
    ['IPv6 site-local', 'https://[fec0::1]/'],
    ['IPv6 multicast', 'https://[ff02::1]/'],
    ['NAT64 loopback', 'https://[64:ff9b::7f00:1]/'],
    ['6to4 loopback', 'https://[2002:7f00:1::]/'],
    ['6to4 10/8', 'https://[2002:a00:1::]/'],
    ['IPv4-compatible', 'https://[::7f00:1]/'],
    ['documentation prefix', 'https://[2001:db8::1]/'],
    ['expanded IPv6 loopback', 'https://[0:0:0:0:0:0:0:1]/'],
    ['localhost', 'https://localhost/'],
    ['LOCALHOST upper', 'https://LOCALHOST/'],
    ['trailing dot', 'https://localhost./'],
    ['sub.localhost', 'https://api.localhost/'],
    ['percent-encoded', 'https://%6c%6f%63%61%6c%68%6f%73%74/'],
    ['.local', 'https://printer.local/'],
    ['.internal', 'https://db.internal/'],
    ['gcp metadata', 'https://metadata.google.internal/computeMetadata/v1/'],
    ['.localdomain', 'https://host.localdomain/'],
    ['.home.arpa', 'https://nas.home.arpa/'],
    ['single label', 'https://intranet/'],
    ['.lan', 'https://router.lan/'],
    ['credentials', 'https://user:pass@hooks.example.com/'],
    ['username only', 'https://admin@hooks.example.com/'],
    ['port 22', 'https://hooks.example.com:22/'],
    ['port 6379', 'https://hooks.example.com:6379/'],
    ['port 80', 'https://hooks.example.com:80/'],
    ['http', 'http://hooks.example.com/'],
    ['ftp', 'ftp://hooks.example.com/'],
    ['file', 'file:///etc/passwd'],
    ['javascript', 'javascript:alert(1)'],
    ['not a url', 'hooks.example.com'],
    ['empty', ''],
  ];
  it.each(blocked)('blocks %s', (_name, url) => {
    expect(webhookUrlProblem(url), url).not.toBeNull();
    expect(() => assertSafeWebhookUrl(url)).toThrow();
  });

  const allowed = [
    'https://hooks.example.com/cashew',
    'https://api.shop.io:8443/webhooks?x=1',
    'https://sub.domain.co.uk/a/b',
    'https://8.8.8.8/x',
    'https://[2606:4700:4700::1111]/x',
    'https://172.32.0.1/x',
    'https://100.128.0.1/x',
    'https://xn--bcher-kva.example.org/',
  ];
  it.each(allowed)('allows %s', (url) => {
    expect(webhookUrlProblem(url)).toBeNull();
  });

  it('isBlockedIp refuses garbage', () => {
    expect(isBlockedIp('not-an-ip')).toBe(true);
    expect(isBlockedIp('8.8.8.8')).toBe(false);
    expect(isBlockedIp('2606:4700:4700::1111')).toBe(false);
  });
});

describe('unauthenticated access', () => {
  it('every developers route answers 401', async () => {
    const anon = new Client(t.app);
    const routes: [string, string, unknown?][] = [
      ['GET', '/api/developers/keys'],
      ['POST', '/api/developers/keys', { name: 'x', mode: 'test' }],
      ['DELETE', '/api/developers/keys/key_x'],
      ['GET', '/api/developers/webhooks'],
      ['POST', '/api/developers/webhooks', { url: 'https://a.example.com', events: ['payment.succeeded'] }],
      ['PATCH', '/api/developers/webhooks/whk_x', { enabled: true }],
      ['DELETE', '/api/developers/webhooks/whk_x'],
      ['GET', '/api/kyc'],
      ['PUT', '/api/kyc/business', { businessType: 'individual', country: 'US' }],
      ['PUT', '/api/kyc/details', {}],
      ['POST', '/api/kyc/documents', {}],
      ['GET', '/api/kyc/documents/doc_x/download'],
      ['DELETE', '/api/kyc/documents/doc_x'],
      ['POST', '/api/kyc/payout-accounts', {}],
      ['DELETE', '/api/kyc/payout-accounts/bank_x'],
      ['POST', '/api/kyc/submit', {}],
      ['POST', '/api/dev/kyc/approve', {}],
      ['POST', '/api/dev/kyc/reject', {}],
    ];
    for (const [m, url, body] of routes) {
      const r = await anon.req(m as 'GET', url, body);
      expect(r.status, `${m} ${url}`).toBe(401);
    }
  });
});
