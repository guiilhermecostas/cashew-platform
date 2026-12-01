/// <reference lib="dom" />
/**
 * PRODUCTION-MODE SMOKE TEST (npm run smoke:prod, after npm run build).
 *
 * Runs the BUILT server (backend/dist/server.js) exactly as Render would: NODE_ENV=production, the real SMTP mailer, TLS to Postgres,
 * `__Host-` + Secure cookies, the built web app served by the API. Around it, local stand-ins for everything external:
 *
 *   Chrome (Playwright) --https--> TLS proxy (self-signed, sets X-Forwarded-*) --http--> built server --TLS--> Postgres (embedded, ssl=on)
 *                                                                                    `--STARTTLS+AUTH--> fake SMTP server (captures the mail)
 *
 * Then it drives a real browser through sign-up (the 6-digit code is read from the captured e-mail), sign-in, dashboard, developers (all
 * tabs), a sandbox payment, sign-out and the public pages, and asserts ZERO Content-Security-Policy violations and zero console errors.
 * Finally it sends SIGTERM and expects a clean exit. Nothing here touches the network beyond 127.0.0.1.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { Db } from '../../src/db/client.js';
import { SUPABASE_PRELUDE_SQL } from '../support/pg-info.js';
import { applySchemaFile, ensureAppRole } from '../../src/db/provision.js';
import { makeTestCert, startFakeSmtp, type FakeSmtp } from '../fake-smtp.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** Where the built app lives. Default: this repository. SMOKE_APP_DIR=<folder> runs an assembled runtime layout instead (what the Docker image contains). */
const appDir = process.env.SMOKE_APP_DIR ? resolve(process.env.SMOKE_APP_DIR) : repo;
const results: Array<{ check: string; ok: boolean; detail?: string }> = [];
const log = (s: string) => console.log(s);
function check(name: string, ok: boolean, detail?: string) {
  results.push({ check: name, ok, ...(detail ? { detail } : {}) });
  log(`${ok ? '  PASS' : '  FAIL'}  ${name}${!ok && detail ? `  -> ${detail}` : ''}`);
}
const secret = (n = 24) => randomBytes(n).toString('base64url');
const freePort = () =>
  new Promise<number>((res, rej) => {
    const s = createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => res(port));
    });
  });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!existsSync(join(appDir, 'backend/dist/server.js')) || !existsSync(join(appDir, 'frontend/dist/index.html')))
    throw new Error('Build first: npm run build (needs backend/dist/server.js and frontend/dist).');

  const work = mkdtempSync(join(tmpdir(), 'cashew-smoke-'));
  const cleanups: Array<() => Promise<void> | void> = [() => rmSync(work, { recursive: true, force: true })];
  let server: ChildProcess | undefined;
  const serverLog: string[] = [];
  let failed = false;
  try {
    // ── certificates: one self-signed cert for 127.0.0.1/localhost, trusted by the server through NODE_EXTRA_CA_CERTS ──
    const cert = makeTestCert();
    const certFile = join(work, 'cert.pem');
    const keyFile = join(work, 'key.pem');
    writeFileSync(certFile, cert.cert);
    writeFileSync(keyFile, cert.key, { mode: 0o600 });

    // ── Postgres with TLS ─────────────────────────────────────────────────────────────────────────────────────────
    const pgPort = await freePort();
    const pgAdminPw = secret();
    const pgAppPw = secret(24);
    const pgDir = join(work, 'pg');
    mkdirSync(pgDir, { recursive: true });
    const pg = new EmbeddedPostgres({
      databaseDir: pgDir,
      port: pgPort,
      user: 'postgres',
      password: pgAdminPw,
      authMethod: 'scram-sha-256',
      persistent: true,
      initdbFlags: ['--encoding=UTF8', '--locale=C', '--no-sync'],
      postgresFlags: [
        '-c',
        'listen_addresses=127.0.0.1',
        '-c',
        'unix_socket_directories=',
        '-c',
        'ssl=on',
        '-c',
        `ssl_cert_file=${certFile}`,
        '-c',
        `ssl_key_file=${keyFile}`,
        '-c',
        'fsync=off',
      ],
      onLog: () => undefined,
      onError: () => undefined,
    });
    await pg.initialise();
    await pg.start();
    cleanups.unshift(() => pg.stop());
    const admin = new Db({
      url: `postgres://postgres:${encodeURIComponent(pgAdminPw)}@127.0.0.1:${pgPort}/postgres`,
      statementTimeoutMs: 0,
      poolMax: 2,
    });
    try {
      await admin.script(SUPABASE_PRELUDE_SQL); // what a fresh Supabase project already has: anon / authenticated / service_role and their default privileges
      await ensureAppRole(admin, pgAppPw); // database/app-role.sql (with a generated password), step 1 of the owner's SQL Editor procedure
      await applySchemaFile(admin); // database/schema.sql, the exact file, step 2 (as the admin role)
    } finally {
      await admin.close();
    }

    // ── fake SMTP (STARTTLS + AUTH) ───────────────────────────────────────────────────────────────────────────────
    const smtpUser = 'smoke-user';
    const smtpPass = secret();
    const smtp: FakeSmtp = await startFakeSmtp({ cert, user: smtpUser, pass: smtpPass });
    cleanups.unshift(() => smtp.close());

    // ── the built server, configured like production ──────────────────────────────────────────────────────────────
    const frontPort = await freePort();
    const backPort = await freePort();
    const origin = `https://localhost:${frontPort}`;
    const ENCRYPTION_KEY = randomBytes(32).toString('base64');
    const PASSWORD_PEPPER = randomBytes(48).toString('base64url');
    const env: Record<string, string> = {
      PATH: process.env.PATH ?? '',
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(backPort),
      APP_ORIGIN: origin,
      TRUST_PROXY: '1',
      COOKIE_SECURE: 'true',
      LOG_LEVEL: 'info',
      ENCRYPTION_KEY,
      PASSWORD_PEPPER,
      DATABASE_URL: `postgres://cashew_app:${encodeURIComponent(pgAppPw)}@127.0.0.1:${pgPort}/postgres?sslmode=require`,
      DATABASE_CA_CERT: cert.cert,
      MAIL_DRIVER: 'smtp',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtp.port),
      SMTP_SECURE: 'false',
      SMTP_USER: smtpUser,
      SMTP_PASS: smtpPass,
      MAIL_FROM: 'Cash.ew <no-reply@pay.example.test>',
      UPLOAD_DIR: join(work, 'uploads'),
      KYC_AUTO_APPROVE: 'false',
      WEBHOOK_ALLOW_PRIVATE_TARGETS: 'false',
      NODE_EXTRA_CA_CERTS: certFile,
    };
    server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: appDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout!.on('data', (d: Buffer) => serverLog.push(d.toString()));
    server.stderr!.on('data', (d: Buffer) => serverLog.push(d.toString()));
    const exited = new Promise<number | null>((res) => server!.once('exit', (code) => res(code)));
    cleanups.unshift(() => void server?.kill('SIGKILL'));

    // ── TLS-terminating proxy: what Render's load balancer does (HTTPS in, HTTP out, X-Forwarded-*) ─────────────────
    const proxy = https.createServer({ key: cert.key, cert: cert.cert }, (req, res) => {
      const up = http.request(
        {
          host: '127.0.0.1',
          port: backPort,
          method: req.method,
          path: req.url,
          headers: {
            ...req.headers,
            'x-forwarded-proto': 'https',
            'x-forwarded-for': [req.headers['x-forwarded-for'], req.socket.remoteAddress ?? '127.0.0.1'].filter(Boolean).join(', '),
          },
        },
        (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        },
      );
      up.on('error', () => {
        res.writeHead(502).end();
      });
      req.pipe(up);
    });
    await new Promise<void>((r) => proxy.listen(frontPort, '127.0.0.1', r));
    cleanups.unshift(() => new Promise<void>((r) => proxy.close(() => r())));

    const get = (path: string, opts: { method?: string; headers?: Record<string, string>; direct?: boolean } = {}) =>
      new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((res, rej) => {
        const mod = opts.direct ? http : https;
        const r = mod.request(
          {
            host: '127.0.0.1',
            port: opts.direct ? backPort : frontPort,
            path: path,
            method: opts.method ?? 'GET',
            headers: opts.headers ?? {},
            ca: cert.cert,
            servername: 'localhost',
            ...(opts.direct ? {} : { checkServerIdentity: () => undefined }),
          },
          (resp) => {
            const chunks: Buffer[] = [];
            resp.on('data', (c: Buffer) => chunks.push(c));
            resp.on('end', () => res({ status: resp.statusCode ?? 0, headers: resp.headers, body: Buffer.concat(chunks) }));
          },
        );
        r.on('error', rej);
        r.end();
      });

    // ── wait for readiness (boot, schema check, SMTP verify) ──────────────────────────────────────────────────────
    log('\nBoot');
    let ready = false;
    for (let i = 0; i < 120 && !ready; i++) {
      if (server.exitCode !== null) throw new Error(`the server exited during boot:\n${serverLog.join('')}`);
      try {
        ready = (await get('/readyz')).status === 200;
      } catch {
        /* not listening yet */
      }
      if (!ready) await sleep(500);
    }
    check('server boots in production mode and /readyz turns 200', ready, serverLog.join('').slice(-1500));
    if (!ready) throw new Error('not ready');
    const readyz = JSON.parse((await get('/readyz')).body.toString());
    check(
      '/readyz reports database, mail and migrations ok',
      readyz.status === 'ok' && readyz.checks.database === 'ok' && readyz.checks.mail === 'ok' && readyz.checks.migrations === 'ok',
      JSON.stringify(readyz),
    );
    const hz = await get('/healthz');
    check(
      '/healthz is 200 {"status":"ok"} and no-store',
      hz.status === 200 && hz.headers['cache-control'] === 'no-store' && hz.body.toString() === '{"status":"ok"}',
    );
    check('SMTP transport was verified over STARTTLS with credentials', serverLog.join('').includes('mail transport verified'));

    // ── HTTP-level checks on the real build ───────────────────────────────────────────────────────────────────────
    log('\nStatic files and headers (real build)');
    const idx = await get('/');
    const html = idx.body.toString();
    const mainJs = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
    check(
      'GET / serves the app shell',
      idx.status === 200 && html.includes('<div id="root">') && String(idx.headers['content-type']).startsWith('text/html'),
    );
    check('index.html revalidates (no-cache)', idx.headers['cache-control'] === 'no-cache');
    const csp = String(idx.headers['content-security-policy'] ?? '');
    check(
      'CSP is strict on the app shell (self only, no unsafe-eval, upgrade-insecure-requests)',
      /default-src 'self'/.test(csp) &&
        /script-src 'self'(;|$)/.test(csp) &&
        !/unsafe-eval|stripe/.test(csp) &&
        /upgrade-insecure-requests/.test(csp),
      csp,
    );
    check(
      'HSTS is sent over HTTPS (via the trusted proxy)',
      idx.headers['strict-transport-security'] === 'max-age=31536000; includeSubDomains',
      String(idx.headers['strict-transport-security']),
    );
    const direct = await get('/', { direct: true });
    check('no HSTS on a plain-HTTP request that did not come through the proxy', direct.headers['strict-transport-security'] === undefined);
    check(
      'nosniff, frame denial, referrer and permissions policy',
      idx.headers['x-content-type-options'] === 'nosniff' &&
        idx.headers['x-frame-options'] === 'DENY' &&
        idx.headers['referrer-policy'] === 'no-referrer' &&
        !!idx.headers['permissions-policy'],
    );
    if (mainJs) {
      const js = await get(mainJs, { headers: { 'accept-encoding': 'br' } });
      check(
        'hashed bundle: immutable for a year, Brotli, javascript type',
        js.headers['cache-control'] === 'public, max-age=31536000, immutable' &&
          js.headers['content-encoding'] === 'br' &&
          /javascript/.test(String(js.headers['content-type'])),
        JSON.stringify({ cc: js.headers['cache-control'], ce: js.headers['content-encoding'] }),
      );
    } else check('found the main bundle in index.html', false);
    for (const f of ['/llms.txt', '/theme-init.js', '/favicon.png']) {
      const r = await get(f);
      check(`${f} is served and revalidated`, r.status === 200 && r.headers['cache-control'] === 'no-cache');
    }
    const logo = await get('/email-logo.png');
    check(
      '/email-logo.png is embeddable by mail clients (CORP cross-origin)',
      logo.status === 200 && logo.headers['cross-origin-resource-policy'] === 'cross-origin',
    );
    const geo = await get('/api/geo/locale');
    let geoBody: unknown = null;
    try {
      geoBody = JSON.parse(geo.body.toString());
    } catch {
      /* checked below */
    }
    check(
      '/api/geo/locale answers { locale: "pt-BR" | "en" | null } and nothing else, never cached, without a cookie',
      geo.status === 200 &&
        geo.headers['cache-control'] === 'no-store' &&
        geo.headers['set-cookie'] === undefined &&
        typeof geoBody === 'object' &&
        geoBody !== null &&
        Object.keys(geoBody).join() === 'locale' &&
        [null, 'en', 'pt-BR'].includes((geoBody as { locale: string | null }).locale),
      geo.body.toString().slice(0, 80),
    );
    const spa = await get('/developers/whatever');
    check('SPA fallback for client routes', spa.status === 200 && spa.body.toString() === html);
    const head = await get('/', { method: 'HEAD' });
    check('HEAD / works', head.status === 200 && head.body.length === 0);
    const api404 = await get('/api/nope');
    check(
      'unknown /api path is JSON 404, no-store',
      api404.status === 404 && /json/.test(String(api404.headers['content-type'])) && api404.headers['cache-control'] === 'no-store',
    );
    check(
      'unknown /v1 and /webhooks paths are JSON 404',
      (await get('/v1/nope')).status === 404 && (await get('/webhooks/nope')).status === 404,
    );
    check('missing asset is 404 (never HTML)', (await get('/assets/missing-abc.js')).status === 404);
    const trav = await Promise.all(
      ['/..%2f..%2fetc/passwd', '/assets/..%2f..%2fbackend/dist/server.js', '/.env', '/%2e%2e/package.json'].map((p) => get(p)),
    );
    check(
      'path traversal and dotfiles never leak a file',
      trav.every((r) => !/root:|NODE_ENV|createServer|"name"/.test(r.body.toString())),
    );
    const dirList = await get('/assets/');
    check('no directory listing', !/<a href/i.test(dirList.body.toString()) || dirList.body.toString() === html);

    // the client IP the server sees: the address the proxy appended, never a value the visitor sent (TRUST_PROXY=1)
    await get('/api/health', { headers: { 'x-forwarded-for': '9.9.9.9' } });
    await sleep(300);
    const probeLine = serverLog
      .join('')
      .split('\n')
      .find((l) => l.includes('"url":"/api/health"') && l.includes('remoteAddress'));
    check(
      'client IP comes from the trusted proxy hop, a forged X-Forwarded-For is ignored',
      !!probeLine && probeLine.includes('"remoteAddress":"127.0.0.1"') && !probeLine.includes('9.9.9.9'),
      probeLine?.slice(0, 200),
    );
    check('/healthz and /readyz are not written to the request log', !/"url":"\/(healthz|readyz)/.test(serverLog.join('')));

    // ── browser ───────────────────────────────────────────────────────────────────────────────────────────────────
    log('\nBrowser (Chrome via Playwright): sign-up, sign-in, dashboard, developers, payment, sign-out');
    let browser: Browser;
    try {
      browser = await chromium.launch({ headless: true });
    } catch {
      browser = await chromium.launch({ headless: true, channel: 'chrome' });
    }
    cleanups.unshift(() => browser.close());
    const context: BrowserContext = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1360, height: 900 },
      locale: 'en-US',
    });
    const problems: string[] = [];
    const cspViolations: string[] = [];
    const watch = (page: Page) => {
      page.on('console', (m) => {
        const t = m.type();
        if (t !== 'error' && t !== 'warning') return;
        const text = m.text();
        // The signed-out app asks who it is; a 401 for that probe is the expected answer, not a fault.
        if (/status of 401/.test(text) && /\/api\/auth\/session/.test(m.location().url)) return;
        if (/Content Security Policy|violates the following/i.test(text)) cspViolations.push(text);
        else problems.push(`console.${t}: ${text} (${m.location().url})`);
      });
      page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
      page.on('requestfailed', (r) => {
        // ERR_ABORTED = the browser cancelled a request because the test navigated away mid-flight: not a server or CSP problem.
        if (r.failure()?.errorText !== 'net::ERR_ABORTED') problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`);
      });
      page.on('response', (r) => {
        const u = new URL(r.url());
        if (u.origin === origin && r.status() >= 400 && !(r.status() === 401 && u.pathname === '/api/auth/session'))
          problems.push(`HTTP ${r.status()}: ${u.pathname}`);
      });
    };
    await context.addInitScript(() => {
      (window as unknown as { __csp: string[] }).__csp = [];
      document.addEventListener('securitypolicyviolation', (e) =>
        (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} blocked ${e.blockedURI}`),
      );
    });
    // Control: prove the detector can see a violation (an injected inline script must be blocked and reported), on a page that is not watched.
    const control = await context.newPage();
    await control.goto(`${origin}/terms`, { waitUntil: 'load' });
    const seen = await control.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const el = document.createElement('script');
          el.textContent = 'window.__injected = true';
          document.head.appendChild(el);
          setTimeout(() => resolve((window as unknown as { __csp: string[] }).__csp), 300);
        }),
    );
    check(
      'control: the CSP blocks an injected inline script and the detector reports it',
      seen.length > 0 &&
        !(await control.evaluate(() => 'x' in window && (window as unknown as { __injected?: boolean }).__injected === true)),
      JSON.stringify(seen),
    );
    await control.close();
    const page = await context.newPage();
    watch(page);
    const collectCsp = async (label: string) => {
      const v = await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
      for (const x of v) cspViolations.push(`${label}: ${x}`);
    };
    const visit = async (path: string, ready: () => Promise<unknown>) => {
      await page.goto(`${origin}${path}`, { waitUntil: 'load' });
      await ready();
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await collectCsp(path);
    };

    const signOut = async () => {
      await page
        .getByRole('button', { name: /Account menu for/ })
        .first()
        .click();
      await page.getByRole('menuitem', { name: 'Sign out' }).click();
      await page.waitForURL(`${origin}/login`, { timeout: 15_000 });
    };
    await visit('/login', () => page.getByLabel('Email').waitFor());
    check('/login renders', true);
    await visit('/terms', () => page.getByRole('heading', { level: 1 }).first().waitFor());
    check('/terms renders', true);
    await visit('/privacy', () => page.getByRole('heading', { level: 1 }).first().waitFor());
    check('/privacy renders', true);
    // the front door: the bare address shows the landing page to a guest (the WebGL background must not violate the CSP either)
    await visit('/', () => page.waitForURL(`${origin}/welcome`, { timeout: 15_000 }));
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    check('/ sends a guest to the landing page', page.url() === `${origin}/welcome`);
    await visit('/welcome', () => page.getByRole('link', { name: 'Create account' }).first().waitFor());
    check('/welcome renders', true);

    // sign-up with the real e-mail round trip
    const email = `smoke-${secret(5)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, 'x')}@example.com`;
    const password = `Smoke-${secret(12)}-Pw1!`;
    await visit('/signup', () => page.getByLabel('First name').waitFor());
    await page.getByLabel('First name').fill('Ada');
    await page.getByLabel('Last name').fill('Lovelace');
    await page.getByLabel('Work email').fill(email);
    await page.getByRole('textbox', { name: 'Phone' }).fill('(201) 555-0123');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('checkbox', { name: /I agree to the Terms/ }).check(); // the form also has the optional marketing box
    await page.getByRole('button', { name: 'Create account' }).click();
    const dialog = page.getByRole('dialog', { name: 'Verify your email' });
    await dialog.waitFor({ timeout: 20_000 });
    let code: string | undefined;
    for (let i = 0; i < 60 && !code; i++) {
      const m = smtp.messages.find((x) => x.envelope.to.map((a) => a.toLowerCase()).includes(email));
      code = m && /\b(\d{6})\b/.exec(m.parsed.text ?? '')?.[1];
      if (!code) await sleep(250);
    }
    check('the sign-up code arrived through SMTP (STARTTLS, auth, multipart, branded)', !!code);
    const mail = smtp.messages.find((x) => x.envelope.to.map((a) => a.toLowerCase()).includes(email));
    check(
      'mail has text + HTML parts, logo URL from APP_ORIGIN, Message-ID on the sender domain',
      !!mail &&
        !!mail.parsed.html &&
        !!mail.parsed.text &&
        String(mail.parsed.html).includes(`${origin}/email-logo.png`) &&
        /@pay\.example\.test>$/.test(mail.parsed.messageId ?? '') &&
        mail.tls &&
        mail.authUser === smtpUser,
    );
    if (!code) throw new Error('no code received');
    await dialog.getByLabel('Verification code').fill(code);
    await page.waitForURL(`${origin}/home`, { timeout: 30_000 });
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await collectCsp('/signup -> /home');
    check('sign-up completes and lands on /home (session cookie set)', true);
    const cookies = await context.cookies(origin);
    const sid = cookies.find((c) => c.name === '__Host-cw_sid');
    check(
      'session cookie is __Host-, Secure, HttpOnly, SameSite=Strict, path /',
      !!sid && sid.secure && sid.httpOnly && sid.sameSite === 'Strict' && sid.path === '/' && !sid.domain.startsWith('.'),
      JSON.stringify(sid && { ...sid, value: '[hidden]' }),
    );

    // developers: every tab
    await visit('/developers', () => page.getByRole('heading', { name: 'Developers' }).waitFor());
    for (const tab of ['Webhooks', 'Documentation', 'Example project', 'API keys']) {
      await page.getByRole('tab', { name: tab }).click();
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await sleep(400);
      await collectCsp(`/developers (${tab})`);
    }
    check('/developers: all four tabs render', true);

    // create a test API key through the session, then a payment session through /v1, then pay in the browser
    const csrf = (await page.evaluate(async () => (await (await fetch('/api/auth/session')).json()).csrfToken)) as string;
    const keyRes = await page.evaluate(async (token) => {
      const r = await fetch('/api/developers/keys', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': token },
        body: JSON.stringify({ name: 'smoke', mode: 'test' }),
      });
      return { status: r.status, body: await r.json() };
    }, csrf);
    check(
      'POST /api/developers/keys works with the session + CSRF token (Origin check passes behind the proxy)',
      keyRes.status === 201,
      String(keyRes.status),
    );
    const sk = keyRes.body.secret as string;
    const ps = await fetch(`http://127.0.0.1:${backPort}/v1/payment-sessions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${sk}`, 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 2500, currency: 'eur', description: 'Smoke test' }),
    });
    const session = (await ps.json()) as { id: string; checkoutUrl: string };
    check('POST /v1/payment-sessions (API key) creates a checkout session', ps.status === 201 && !!session.id, String(ps.status));
    const payPath = new URL(session.checkoutUrl).pathname;
    const payPage = await context.newPage();
    watch(payPage);
    await payPage.goto(`${origin}${payPath}`, { waitUntil: 'load' });
    await payPage.getByRole('button', { name: /^Pay / }).waitFor({ timeout: 20_000 });
    const payCsp = (await get(payPath)).headers['content-security-policy'] as string;
    check(
      '/pay/:id (HTML) gets the checkout CSP (Stripe hosts allowed there only)',
      /js\.stripe\.com/.test(payCsp) && !/js\.stripe\.com/.test(csp),
      payCsp,
    );
    await payPage.getByRole('button', { name: /^Pay / }).click();
    await payPage.getByRole('heading', { name: 'Payment successful' }).waitFor({ timeout: 30_000 });
    const payViolations = await payPage.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
    for (const v of payViolations) cspViolations.push(`/pay: ${v}`);
    check('sandbox checkout: "Payment successful"', true);
    await payPage.close();
    await visit('/payments', () => page.getByRole('heading', { name: 'Payments' }).first().waitFor());
    await visit('/home', () =>
      page
        .getByRole('button', { name: /Account menu for/ })
        .first()
        .waitFor(),
    );
    const done = await fetch(`http://127.0.0.1:${backPort}/v1/payment-sessions/${session.id}`, {
      headers: { authorization: `Bearer ${sk}` },
    });
    check('the API reports the payment as succeeded', ((await done.json()) as { status: string }).status === 'succeeded');

    // sign out, then sign in again with the password
    await signOut();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: /Sign in/ }).click();
    await page.waitForURL(`${origin}/home`, { timeout: 30_000 });
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await collectCsp('login -> /home');
    check('sign-out then sign-in again', true);
    await signOut();
    check('final sign-out', true);

    check(
      'ZERO Content-Security-Policy violations across /login /signup /home /developers (all tabs) /pay /terms /privacy',
      cspViolations.length === 0,
      cspViolations.join(' | '),
    );
    check('zero console errors, page errors, failed requests or HTTP errors', problems.length === 0, problems.join(' | '));

    // ── logs ──────────────────────────────────────────────────────────────────────────────────────────────────────
    log('\nLogs and shutdown');
    const logs = serverLog.join('');
    const sensitive = [code, password, sid?.value, sk, pgAppPw, smtpPass, ENCRYPTION_KEY, PASSWORD_PEPPER, email].filter(
      (x): x is string => !!x,
    );
    const leaked = sensitive.filter((s) => logs.includes(s));
    check(
      'server log contains no code, password, session token, API key, DB/SMTP password, encryption key or full e-mail address',
      leaked.length === 0,
      `${leaked.length} leaked`,
    );
    check('server log is JSON lines with request ids', /"reqId":"[0-9a-f]{16}"/.test(logs) && /"outcome":"sent"/.test(logs));
    server.kill('SIGTERM');
    const code2 = await Promise.race([exited, sleep(15_000).then(() => 'timeout' as const)]);
    check('SIGTERM: graceful shutdown, exit code 0', code2 === 0, String(code2));
    check(
      'shutdown logged and no uncaught errors',
      /shutdown complete/.test(serverLog.join('')) && !/uncaught|unhandled|fatal/i.test(serverLog.join('')),
    );
  } catch (e) {
    failed = true;
    check('smoke test ran to the end', false, (e as Error).message);
  } finally {
    for (const c of cleanups) {
      try {
        await c();
      } catch {
        /* best effort */
      }
    }
  }
  const bad = results.filter((r) => !r.ok);
  log(`\n${results.length - bad.length}/${results.length} checks passed`);
  if (bad.length || failed) {
    log('\nSMOKE TEST FAILED');
    process.exit(1);
  }
  log('\nSMOKE TEST PASSED');
}

void main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
