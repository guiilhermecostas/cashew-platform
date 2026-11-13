import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prodEnv } from './helpers.js';
import { randomBytes } from 'node:crypto';
import { loadEnv } from '../src/config/env.js';
import { HttpWebhookSender } from '../src/modules/webhooks/sender.js';
import { STRICT_POLICY, TargetError, isLoopbackHost, policyFor, resolveTarget, webhookUrlProblem } from '../src/modules/webhooks/ssrf.js';

/** The REAL sender against real local servers (loopback only, allowed by the development policy) and an injected resolver. No outside network. */
const DEV = { allowLoopback: true };
const REQ = { headers: { 'Content-Type': 'application/json', 'Cash.ew-Event-Id': 'evt_x' }, body: '{"a":1}' };

let server: http.Server;
let other: http.Server;
let base: string;
let otherHits = 0;
let handler: http.RequestListener = (_q, s) => s.end('ok');
const seen: { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string }[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, res);
    });
  });
  other = http.createServer((_q, s) => {
    otherHits++;
    s.end('you should never be here');
  });
  await Promise.all([server, other].map((s) => new Promise<void>((r) => s.listen(0, '127.0.0.1', r))));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await Promise.all([server, other].map((s) => new Promise((r) => s.close(r))));
});
afterEach(() => {
  seen.length = 0;
  otherHits = 0;
  handler = (_q, s) => s.end('ok');
  vi.restoreAllMocks();
});
const sender = (over: Partial<ConstructorParameters<typeof HttpWebhookSender>[0]> = {}) =>
  new HttpWebhookSender({ policy: DEV, timeoutMs: 2_000, ...over });

describe('HttpWebhookSender (real sockets)', () => {
  it('POSTs the exact body and headers, with the original Host', async () => {
    const r = await sender().send({ url: `${base}/hooks/cashew?x=1`, ...REQ });
    expect(r).toMatchObject({ status: 200 });
    expect(r.error).toBeUndefined();
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/hooks/cashew?x=1', body: '{"a":1}' });
    expect(seen[0]!.headers).toMatchObject({ 'content-type': 'application/json', 'cash.ew-event-id': 'evt_x', 'content-length': '7' });
    expect(seen[0]!.headers.host).toBe(new URL(base).host);
  });

  it('reports any status as-is and NEVER follows redirects', async () => {
    handler = (_q, s) => {
      s.writeHead(302, { location: `http://127.0.0.1:${(other.address() as AddressInfo).port}/steal` });
      s.end();
    };
    expect(await sender().send({ url: `${base}/h`, ...REQ })).toMatchObject({ status: 302 });
    await new Promise((r) => setTimeout(r, 50));
    expect(otherHits).toBe(0);
    expect(seen).toHaveLength(1);
    handler = (_q, s) => {
      s.statusCode = 503;
      s.end();
    };
    expect(await sender().send({ url: `${base}/h`, ...REQ })).toMatchObject({ status: 503 });
  });

  it('reads at most a few KB of the response and drops the connection', async () => {
    let closed = false;
    handler = (_q, res) => {
      res.on('close', () => (closed = true));
      res.writeHead(200);
      const chunk = Buffer.alloc(1024, 65);
      const timer = setInterval(() => res.write(chunk), 2); // an endless stream
      res.on('close', () => clearInterval(timer));
    };
    const t0 = Date.now();
    const r = await sender({ maxResponseBytes: 4096 }).send({ url: `${base}/h`, ...REQ });
    expect(r.status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(1_500); // did not wait for the stream to end
    await new Promise((r) => setTimeout(r, 100));
    expect(closed).toBe(true);
  });

  it('times out on a server that never answers', async () => {
    handler = () => undefined;
    const r = await sender({ timeoutMs: 150 }).send({ url: `${base}/h`, ...REQ });
    expect(r).toMatchObject({ status: null, error: 'timeout' });
    expect(r.durationMs).toBeLessThan(1_000);
  });

  it('classifies refused connections and TLS failures', async () => {
    const dead = http.createServer();
    await new Promise<void>((r) => dead.listen(0, '127.0.0.1', r));
    const port = (dead.address() as AddressInfo).port;
    await new Promise((r) => dead.close(r));
    expect(await sender().send({ url: `http://127.0.0.1:${port}/h`, ...REQ })).toMatchObject({ status: null, error: 'connection_failed' });
    // https to a plain-http server: the TLS handshake cannot succeed
    expect(await sender().send({ url: `https://127.0.0.1:${(server.address() as AddressInfo).port}/h`, ...REQ })).toMatchObject({
      status: null,
      error: 'tls_error',
    });
  });
});

describe('egress policy at send time', () => {
  it('production policy refuses loopback, http, credentials and odd ports before any connection is made', async () => {
    const strict = sender({ policy: STRICT_POLICY });
    for (const url of [
      `${base}/h`,
      'http://localhost/h',
      'https://localhost/h',
      'https://127.0.0.1/h',
      'https://[::1]/h',
      'https://u:p@hooks.example.com/h',
      'https://hooks.example.com:22/h',
    ])
      expect(await strict.send({ url, ...REQ }), url).toMatchObject({ status: null, error: 'invalid_url' });
    expect(seen).toHaveLength(0);
  });

  it('a hostname that RESOLVES to a private address is blocked (DNS rebinding simulation)', async () => {
    const answers: Record<string, string[]> = {
      'rebind-private.example.com': ['10.0.0.5'],
      'rebind-loopback.example.com': ['127.0.0.1'],
      'rebind-metadata.example.com': ['169.254.169.254'],
      'rebind-cgnat.example.com': ['100.64.0.9'],
      'rebind-mapped.example.com': ['::ffff:127.0.0.1'],
      'rebind-ula.example.com': ['fd00:ec2::254'],
      'rebind-linklocal.example.com': ['fe80::1'],
      'rebind-multicast.example.com': ['224.0.0.1'],
      'rebind-mixed.example.com': ['93.184.216.34', '192.168.1.10'], // one private answer poisons the whole name
    };
    const resolver = vi.fn(async (h: string) => answers[h] ?? []);
    const s = sender({ policy: STRICT_POLICY, resolver });
    for (const host of Object.keys(answers))
      expect(await s.send({ url: `https://${host}/h`, ...REQ }), host).toMatchObject({ status: null, error: 'blocked_address' });
    // the same holds with the development flag on: it only ever allows loopback LITERALS / localhost, never a name that resolves there
    expect(await sender({ policy: DEV, resolver }).send({ url: 'https://rebind-loopback.example.com/h', ...REQ })).toMatchObject({
      error: 'blocked_address',
    });
    expect(seen).toHaveLength(0);
  });

  it('DNS failures are failures', async () => {
    const s = sender({ policy: STRICT_POLICY, resolver: async () => Promise.reject(new Error('ENOTFOUND')) });
    expect(await s.send({ url: 'https://nope.example.com/h', ...REQ })).toMatchObject({ error: 'dns_failed' });
    expect(
      await sender({ policy: STRICT_POLICY, resolver: async () => [] }).send({ url: 'https://nope.example.com/h', ...REQ }),
    ).toMatchObject({ error: 'dns_failed' });
  });

  it('connects to the validated IP and never asks DNS again; TLS still uses the original hostname', async () => {
    const calls: Record<string, unknown>[] = [];
    vi.spyOn(https, 'request').mockImplementation(((opts: Record<string, unknown>) => {
      calls.push(opts);
      const req = Object.assign(new EventEmitter(), {
        end: () => queueMicrotask(() => req.emit('error', Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }))),
        destroy: () => undefined,
      });
      return req;
    }) as never);
    let lookups = 0;
    const resolver = async () => {
      lookups++;
      return lookups === 1 ? ['93.184.216.34'] : ['10.0.0.5']; // the second answer (a rebind) must never be asked for
    };
    const r = await sender({ policy: STRICT_POLICY, resolver }).send({ url: 'https://pinned.example.com/hooks?x=1', ...REQ });
    expect(r.error).toBe('connection_failed');
    expect(lookups).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      host: '93.184.216.34', // the validated IP, not the name
      port: 443,
      servername: 'pinned.example.com', // SNI + certificate check use the original hostname
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      agent: false,
      path: '/hooks?x=1',
    });
    expect((calls[0]!.headers as Record<string, string>).Host).toBe('pinned.example.com');
  });

  it('resolveTarget returns the pinned address and prefers IPv4', async () => {
    const t = await resolveTarget('https://hooks.example.com:8443/a', STRICT_POLICY, async () => ['2606:4700:4700::1111', '93.184.216.34']);
    expect(t).toMatchObject({ address: '93.184.216.34', hostname: 'hooks.example.com', port: 8443, secure: true });
    await expect(
      resolveTarget('https://hooks.example.com/a', STRICT_POLICY, async () => ['2606:4700:4700::1111', '::1']),
    ).rejects.toBeInstanceOf(TargetError);
  });
});

describe('development flag (WEBHOOK_ALLOW_PRIVATE_TARGETS)', () => {
  it('allows http + any port for loopback hosts only, and nothing else', () => {
    for (const url of [
      'http://localhost:3000/hook',
      'http://127.0.0.1:8080/x',
      'http://[::1]:9000/x',
      'https://localhost:3443/x',
      'http://127.1:3000/x',
    ])
      expect(webhookUrlProblem(url, DEV), url).toBeNull();
    for (const url of [
      'http://10.0.0.1:3000/x',
      'http://192.168.1.5/x',
      'http://169.254.169.254/latest',
      'http://100.64.0.1/x',
      'http://localhost.evil.com/x',
      'http://127.0.0.1.nip.io/x',
      'http://printer.local/x',
      'http://hooks.example.com/x',
      'http://user:pw@localhost:3000/x',
      'ftp://localhost/x',
    ])
      expect(webhookUrlProblem(url, DEV), url).not.toBeNull();
    // without the flag, none of the loopback forms work
    for (const url of ['http://localhost:3000/hook', 'http://127.0.0.1:8080/x', 'https://localhost/x'])
      expect(webhookUrlProblem(url, STRICT_POLICY), url).not.toBeNull();
  });

  it('isLoopbackHost is exact', () => {
    expect(['localhost', 'LOCALHOST.', '127.0.0.1', '127.9.9.9', '[::1]', '[::ffff:127.0.0.1]'].map(isLoopbackHost)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(['a.localhost', 'localhost.example.com', '10.0.0.1', '[fe80::1]', 'example.com', '0.0.0.0'].map(isLoopbackHost)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  const base_ = {
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    PASSWORD_PEPPER: randomBytes(32).toString('base64url'),
    DATABASE_URL: 'postgres://cashew_app:password-for-tests-only@127.0.0.1:5432/cashew',
  };
  it('is off by default, and the boot FAILS if it is on in production', () => {
    expect(loadEnv({ ...base_, NODE_ENV: 'development' } as NodeJS.ProcessEnv).WEBHOOK_ALLOW_PRIVATE_TARGETS).toBe(false);
    expect(
      loadEnv({ ...base_, NODE_ENV: 'development', WEBHOOK_ALLOW_PRIVATE_TARGETS: 'true' } as NodeJS.ProcessEnv)
        .WEBHOOK_ALLOW_PRIVATE_TARGETS,
    ).toBe(true);
    const prod = { ...base_, ...prodEnv(), DATABASE_URL: prodEnv().DATABASE_URL, APP_ORIGIN: 'https://app.example.com' };
    expect(loadEnv({ ...prod, WEBHOOK_ALLOW_PRIVATE_TARGETS: 'false' } as NodeJS.ProcessEnv).WEBHOOK_ALLOW_PRIVATE_TARGETS).toBe(false);
    expect(() => loadEnv({ ...prod, WEBHOOK_ALLOW_PRIVATE_TARGETS: 'true' } as NodeJS.ProcessEnv)).toThrow(
      /WEBHOOK_ALLOW_PRIVATE_TARGETS: must not be enabled in production/,
    );
  });

  it('the policy ignores the flag in production even if validation were bypassed (second lock)', () => {
    expect(policyFor({ WEBHOOK_ALLOW_PRIVATE_TARGETS: true, isProd: true })).toEqual({ allowLoopback: false });
    expect(policyFor({ WEBHOOK_ALLOW_PRIVATE_TARGETS: true, isProd: false })).toEqual({ allowLoopback: true });
    expect(policyFor({ WEBHOOK_ALLOW_PRIVATE_TARGETS: false, isProd: false })).toEqual({ allowLoopback: false });
  });
});
