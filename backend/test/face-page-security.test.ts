import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeApp, type TestCtx } from './helpers.js';

const csp = (r: { headers: Record<string, unknown> }) => String(r.headers['content-security-policy']);
const directive = (policy: string, name: string) =>
  policy
    .split(/;\s*/)
    .map((d) => d.trim().split(/\s+/))
    .find((d) => d[0] === name)
    ?.slice(1) ?? null;

/** The face page runs a face-landmark model in the browser (ADR-0037): WebAssembly there, and nowhere else, and nothing else relaxed. */
describe('CSP: WebAssembly for the face page only', () => {
  let t: TestCtx;
  beforeAll(async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cashew-web-'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>');
    mkdirSync(join(dist, 'face-assets', 'wasm'), { recursive: true });
    writeFileSync(join(dist, 'face-assets', 'vision_bundle.mjs'), 'export const x = 1;');
    writeFileSync(join(dist, 'face-assets', 'wasm', 'vision_wasm_internal.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
    writeFileSync(join(dist, 'face-assets', 'face_landmarker.task'), Buffer.from('model'));
    t = await makeApp({ WEB_DIST: dist });
  });
  afterAll(async () => {
    await t.app.close();
  });
  const get = (url: string) => t.app.inject({ method: 'GET', url });

  it('/face HTML may compile WebAssembly (and nothing else is relaxed)', async () => {
    for (const url of ['/face', '/face?x=1', '/face/', '/face/anything']) {
      const r = await get(url);
      expect(r.statusCode, url).toBe(200);
      expect(String(r.headers['content-type'])).toContain('text/html');
      const p = csp(r);
      expect(directive(p, 'script-src'), url).toEqual(["'self'", "'wasm-unsafe-eval'"]);
      // everything else is the strict policy, unchanged
      expect(directive(p, 'default-src')).toEqual(["'self'"]);
      expect(directive(p, 'connect-src')).toEqual(["'self'"]);
      expect(directive(p, 'img-src')).toEqual(["'self'", 'data:']);
      expect(directive(p, 'frame-ancestors')).toEqual(["'none'"]);
      expect(directive(p, 'object-src')).toEqual(["'none'"]);
      expect(directive(p, 'frame-src')).toBeNull();
      expect(p).not.toMatch(/unsafe-eval(?!')|'unsafe-eval'|script-src[^;]*unsafe-inline|https?:|\*/); // no eval, no inline script, no other host
    }
  });

  it('no other page gets it: not a word that merely starts with "face", not the app, not the checkout, not the API', async () => {
    for (const url of [
      '/',
      '/login',
      '/faces',
      '/facex',
      '/face-assets',
      '/pay/pay_abcdefghijklmnopqrstuv',
      '/api/health',
      '/v1/balance',
      '/nope',
    ]) {
      const r = await get(url);
      expect(csp(r), url).not.toContain('wasm-unsafe-eval');
      expect(directive(csp(r), 'script-src'), url).not.toContain("'wasm-unsafe-eval'");
    }
  });

  it('the model files are plain static files from this origin, with the right types, and the camera stays allowed on /face only', async () => {
    const wasm = await get('/face-assets/wasm/vision_wasm_internal.wasm');
    expect(wasm.statusCode).toBe(200);
    expect(String(wasm.headers['content-type'])).toContain('application/wasm');
    const mjs = await get('/face-assets/vision_bundle.mjs');
    expect(mjs.statusCode).toBe(200);
    expect(String(mjs.headers['content-type'])).toMatch(/javascript/);
    expect((await get('/face-assets/face_landmarker.task')).statusCode).toBe(200);
    expect((await get('/face')).headers['permissions-policy']).toContain('camera=(self)');
    expect((await get('/face-assets/vision_bundle.mjs')).headers['permissions-policy']).toContain('camera=()');
    expect((await get('/login')).headers['permissions-policy']).toContain('camera=()');
  });
});
