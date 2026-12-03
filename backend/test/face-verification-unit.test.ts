import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { faceVerificationMail } from '../src/lib/face-verification-mails.js';
import { permissionsPolicy } from '../src/plugins/security-headers.js';
import { ROUTE_POLICY, isPublicApiPath } from '../src/plugins/team-access.js';
import { baseVideoType, parseRange, sniffVideo } from '../src/modules/face-verification/video.js';
import { maskAddress } from '../src/modules/face-verification/service.js';
import { makeApp, prodEnv } from './helpers.js';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/x',
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  PASSWORD_PEPPER: randomBytes(32).toString('base64url'),
};
const keys = { ENCRYPTION_KEY: base.ENCRYPTION_KEY, PASSWORD_PEPPER: base.PASSWORD_PEPPER };
const env = (over: Record<string, string> = {}) => loadEnv({ ...base, ...over } as NodeJS.ProcessEnv);

describe('FACE_VERIFICATION', () => {
  it('is on by default in development and production, off by default under test, and an explicit value wins', () => {
    expect(env({ NODE_ENV: 'development' }).faceVerification).toBe(true);
    expect(env({}).faceVerification).toBe(true);
    expect(env({ NODE_ENV: 'test' }).faceVerification).toBe(false);
    expect(env({ NODE_ENV: 'test', FACE_VERIFICATION: 'on' }).faceVerification).toBe(true);
    expect(env({ NODE_ENV: 'development', FACE_VERIFICATION: 'off' }).faceVerification).toBe(false);
    expect(env({ NODE_ENV: 'development', FACE_VERIFICATION: '' }).faceVerification).toBe(true); // an empty value is "not set"
    expect(loadEnv(prodEnv(keys) as NodeJS.ProcessEnv).faceVerification).toBe(true);
    expect(loadEnv(prodEnv({ ...keys, FACE_VERIFICATION: 'off' }) as NodeJS.ProcessEnv).faceVerification).toBe(false);
  });
  it('refuses any other value, without echoing it', () => {
    expect(() => env({ FACE_VERIFICATION: 'yes-please' })).toThrow(/FACE_VERIFICATION/);
    try {
      env({ FACE_VERIFICATION: 'yes-please' });
    } catch (e) {
      expect(String(e)).not.toContain('yes-please');
    }
  });
});

describe('the e-mail', () => {
  const url = `https://app.example.test/face#${'A'.repeat(43)}`;
  const m = faceVerificationMail('ada@example.com', 'Ada <b>', url, 5, 'https://app.example.test');
  it('is Brazilian Portuguese, short, with the link, the lifetime and the warnings', () => {
    expect(m).toMatchObject({
      kind: 'face_verification',
      to: 'ada@example.com',
      subject: 'Confirme sua identidade no Cash.ew',
      links: [url],
    });
    expect(m.text).toContain(url);
    expect(m.text).toMatch(/siga as instruções na tela: olhe para os lados, para cima, para baixo e sorria/);
    expect(m.text).toMatch(/expira em 5 minutos/);
    expect(m.text).toMatch(/Não compartilhe/);
    expect(m.text).toMatch(/Se você não pediu isto, ignore este e-mail/);
    expect(m.html).toContain('lang="pt-BR"');
    expect(m.html).toContain('Você recebeu esta mensagem');
    expect(m.html).not.toContain('You received this message');
  });
  it('calls it a face validation ("Fazer validação facial"), never "recording a video", in the first message and the re-verification', () => {
    for (const recheck of [false, true]) {
      const mail = faceVerificationMail('ada@example.com', 'Ada', url, 5, 'https://x.test', recheck);
      expect(mail.html).toContain('>Fazer validação facial<');
      expect(mail.text).toMatch(/faça a validação facial/i);
      expect(mail.text + mail.html).not.toMatch(/gravar|grave |vídeo/i);
    }
  });
  it('escapes everything it puts in the HTML and carries nothing about the account but the first name', () => {
    expect(m.html).toContain('Ada &lt;b&gt;');
    expect(m.html).not.toContain('Ada <b>');
    expect(m.html).toContain(`href="${url}"`);
    expect(m.text + m.html).not.toMatch(/acct_|usr_|ada@example\.com/);
    const hostile = faceVerificationMail('a@b.co', '"><script>x</script>', 'https://x.test/face#a"onmouseover="y', 5, 'https://x.test');
    expect(hostile.html).not.toContain('<script>');
    expect(hostile.html).not.toContain('"onmouseover');
  });
});

describe('small pieces', () => {
  it('masks the address', () => {
    expect(maskAddress('ana@gmail.com')).toBe('a•••@gmail.com');
    expect(maskAddress('nope')).toBe('••••');
  });
  it('reads the container from the first bytes, not the label', () => {
    expect(sniffVideo(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0]))).toBe('video/webm');
    expect(sniffVideo(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypisom'), Buffer.alloc(8)]))).toBe('video/mp4');
    expect(sniffVideo(Buffer.from('%PDF-1.4 and some more text'))).toBeNull();
    expect(sniffVideo(Buffer.alloc(0))).toBeNull();
    expect(baseVideoType('video/webm;codecs=vp9')).toBe('video/webm');
    expect(baseVideoType('VIDEO/MP4')).toBe('video/mp4');
    expect(baseVideoType('video/ogg')).toBeNull();
    expect(baseVideoType(undefined)).toBeNull();
  });
  it('parses one byte range', () => {
    expect(parseRange(undefined, 100)).toBeNull();
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-500', 100)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=50-5000', 100)).toEqual({ start: 50, end: 99 });
    expect(parseRange('bytes=100-', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=-0', 100)).toBe('unsatisfiable');
    for (const odd of ['bytes=a-b', 'bytes=9-2', 'bytes=0-1,5-6', 'items=0-5', 'bytes=', 'bytes=-'])
      expect(parseRange(odd, 100), odd).toBeNull();
  });
  it('the public prefix and the policy table cover the face routes', () => {
    expect(isPublicApiPath('/api/face/open')).toBe(true);
    expect(isPublicApiPath('/api/faces')).toBe(false);
    expect(ROUTE_POLICY['POST /api/kyc/face/resend']).toEqual({ all: ['verification:manage'] });
  });
});

describe('Permissions-Policy: the camera only for the face page, never the microphone', () => {
  it('decides by path', () => {
    for (const p of ['/face', '/face/', '/face/anything']) expect(permissionsPolicy(p), p).toContain('camera=(self)');
    for (const p of [
      '/',
      '/faces',
      '/facebook',
      '/face.html',
      '/api/face/open',
      '/dashboard/face',
      '/administrator',
      '/admin',
      '/admin/meet',
      '/api/admin/meet',
    ])
      expect(permissionsPolicy(p), p).toContain('camera=()');
    for (const p of ['/face', '/']) expect(permissionsPolicy(p)).toContain('microphone=()');
  });
  it('lets the meeting page (/meet) use the camera, the microphone and the screen, and nothing else, not even the console', () => {
    for (const p of ['/meet', '/meet/', '/meet/anything'])
      expect(permissionsPolicy(p), p).toBe('camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()');
    for (const p of [
      '/',
      '/welcome',
      '/login',
      '/admin',
      '/admin/meet',
      '/admin/login',
      '/meetings',
      '/meet.html',
      '/api/meet/invitations',
      '/api/admin/meet/rooms',
      '/pay/cs_1',
      '/face',
    ])
      expect(permissionsPolicy(p), p).toContain('display-capture=()');
    for (const p of ['/admin', '/admin/overview', '/meetings']) expect(permissionsPolicy(p), p).toContain('microphone=()');
  });
  it('is sent on the page and the app serves the SPA at /face (noindex), while the API keeps camera=()', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cashew-face-web-'));
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Cash.ew</title>');
    const t = await makeApp({ WEB_DIST: dist });
    try {
      const page = await t.app.inject({ method: 'GET', url: '/face' });
      expect(page.statusCode).toBe(200);
      expect(page.headers['content-type']).toMatch(/text\/html/);
      expect(page.headers['permissions-policy']).toBe(
        'camera=(self), microphone=(), display-capture=(), geolocation=(), payment=(), usb=()',
      ); // the camera page does not get the payment API
      expect(page.headers['x-robots-tag']).toBe('noindex, nofollow');
      expect(page.headers['referrer-policy']).toBe('no-referrer');
      const home = await t.app.inject({ method: 'GET', url: '/' });
      expect(home.headers['permissions-policy']).toContain('camera=()');
      expect(home.headers['x-robots-tag']).toBeUndefined();
      const api = await t.app.inject({ method: 'POST', url: '/api/face/open', headers: { origin: 'http://localhost:5173' } });
      expect(api.statusCode).toBe(404);
      expect(api.headers['permissions-policy']).toContain('camera=()');
      expect(api.headers['cache-control']).toBe('no-store');
    } finally {
      await t.app.close();
    }
  });
});
