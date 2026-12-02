import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { permissionsPolicy } from '../src/plugins/security-headers.js';

/** Apple Pay and Google Pay on the hosted checkout (ADR-0016 follows Stripe's Payment Element): what the site must allow, and the domain file. */
const FILE = '.well-known/apple-developer-merchantid-domain-association';
const PUBLIC_FILE = join(__dirname, '..', '..', 'frontend', 'public', FILE);

describe('Permissions-Policy and the payment request API (Apple Pay, Google Pay)', () => {
  it("allows `payment` on the hosted checkout only, for our page and Stripe's frame, and nowhere else", () => {
    for (const p of ['/pay/pay_1', '/pay/pay_1/complete', '/pay/cs_x'])
      expect(permissionsPolicy(p), p).toContain('payment=(self "https://js.stripe.com")');
    for (const p of ['/', '/login', '/face', '/payments', '/payroll', '/dashboard/pay/x', '/api/checkout/pay_1', '/admin/payments'])
      expect(permissionsPolicy(p), p).toContain('payment=()');
  });

  it('keeps everything else denied on the checkout (camera, microphone, location, usb)', () => {
    expect(permissionsPolicy('/pay/pay_1')).toBe(
      'camera=(), microphone=(), display-capture=(), geolocation=(), payment=(self "https://js.stripe.com"), usb=()',
    );
  });
});

describe('the Apple Pay domain file', () => {
  it('is in the repository, is the public file Stripe publishes (one JSON document written in hex) and has a reasonable size', () => {
    const body = readFileSync(PUBLIC_FILE, 'utf8').trim();
    expect(body.length).toBeGreaterThan(1_000);
    expect(body.length).toBeLessThan(20_000);
    expect(body).toMatch(/^[0-9A-Fa-f]+$/);
    expect(JSON.parse(Buffer.from(body, 'hex').toString('utf8'))).toHaveProperty('pspId');
  });

  it('is served at /.well-known/…, as plain text, with the security headers, and nothing else under /.well-known is', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cashew-wallet-web-'));
    mkdirSync(join(dist, '.well-known'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Cash.ew</title>');
    writeFileSync(join(dist, FILE), 'ABCDEF0123456789');
    writeFileSync(join(dist, '.well-known', 'secret.txt'), 'must not be served');
    const t = await makeApp({ WEB_DIST: dist });
    try {
      const r = await t.app.inject({ method: 'GET', url: `/${FILE}` });
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toMatch(/^text\/plain/);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.body).toBe('ABCDEF0123456789');
      for (const url of ['/.well-known/secret.txt', '/.well-known/'])
        expect([400, 404], url).toContain((await t.app.inject({ method: 'GET', url })).statusCode);
      expect((await t.app.inject({ method: 'POST', url: `/${FILE}` })).statusCode).not.toBe(200);
    } finally {
      await t.app.close();
    }
  });

  it('is simply absent (404) when the build does not contain it', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cashew-wallet-web-'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Cash.ew</title>');
    const t = await makeApp({ WEB_DIST: dist });
    try {
      expect((await t.app.inject({ method: 'GET', url: `/${FILE}` })).statusCode).toBe(404);
    } finally {
      await t.app.close();
    }
  });
});
