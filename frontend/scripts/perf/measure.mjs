#!/usr/bin/env node
/**
 * Measures how fast the merchant app feels, in a real Chrome (docs/performance.md). NOT part of CI: it needs a running server with data.
 *
 *   node frontend/scripts/perf/measure.mjs --base http://localhost:4020 --email perf-user@example.com --password '...' [--runs 3] [--out result.json]
 *        [--checkout http://localhost:4020/pay/pay_xxx] [--profiles desktop|slow-phone] [--routes home,payments|none] [--hover-ms 250]
 *
 * For every key route and for two network/CPU profiles (desktop, and "slow phone": 4x CPU slowdown + 1.6 Mbps / 150 ms) it reports the median of:
 *   - bytes transferred for JS / CSS / everything and the number of requests on a COLD first load (the browser's own encoded sizes: Brotli as served)
 *   - ready:  ms from navigation start until the page's own heading is on screen
 *   - lcp, cls, tbt (sum of long-task time above 50 ms), long tasks (count and the longest)
 * and, starting from a warm /home, the time and long tasks of CLIENT-SIDE route transitions (click on a sidebar link -> the next heading on screen).
 * Only the playwright-core package of the repository and an installed Google Chrome are needed. It never prints the password and sends nothing off the machine.
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(resolve(process.cwd(), 'package.json'));
const { chromium } = require('playwright-core');

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const BASE = arg('base', 'http://localhost:4020').replace(/\/$/, '');
const EMAIL = arg('email');
const PASSWORD = arg('password') ?? process.env.PERF_PASSWORD;
const RUNS = Number(arg('runs', '3'));
const OUT = arg('out');
const CHECKOUT = arg('checkout');
/** `--profiles desktop` or `--profiles slow-phone` (default: both); `--routes home,payments` limits the cold loads. */
const ONLY_PROFILES = arg('profiles')?.split(',');
const ONLY_ROUTES = arg('routes')?.split(',');
/** A person hovers a link for a moment before clicking it; the prefetch uses that moment. `--hover-ms 0` measures the worst case (a click with no hover). */
const HOVER_MS = Number(arg('hover-ms', '250'));
if (!EMAIL || !PASSWORD) {
  console.error(
    'Usage: --email <merchant e-mail> --password <password> (or PERF_PASSWORD) [--base url] [--runs n] [--out file.json] [--checkout url]',
  );
  process.exit(1);
}

const PROFILES = {
  desktop: { cpu: 1, net: null },
  'slow-phone': { cpu: 4, net: { latency: 150, down: (1.6 * 1024 * 1024) / 8, up: (750 * 1024) / 8 } },
};
/** [name, path, the heading that proves the page is on screen] */
const ALL_ROUTES = [
  ['home', '/home', /^Hello,/],
  ['payments', '/payments', /^Payments$/],
  ['balances', '/balances', /^Balances$/],
  ['kpi', '/kpi/overview', /^KPI$/],
  ['kpi-sales', '/kpi/sales', /^KPI$/],
  ['developers-docs', '/developers?tab=docs&doc=create-payment', /^Developers$/],
  ['settings', '/settings', /^Settings$/],
  ['onboarding', '/onboarding', /^Verify your identity$/],
];
const ROUTES = ONLY_ROUTES ? ALL_ROUTES.filter(([n]) => ONLY_ROUTES.includes(n)) : ALL_ROUTES;
/** Sidebar transitions measured from a warm /home: [link name, heading] */
const TRANSITIONS = [
  ['Payments', /^Payments$/],
  ['Balances', /^Balances$/],
  ['KPI', /^KPI$/],
  ['Developers', /^Developers$/],
  ['Settings', /^Settings$/],
  ['Dashboard', /^Hello,/],
];

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const round = (x) => (x === null ? null : Math.round(x * 10) / 10);

async function login() {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`sign-in failed (${res.status})`);
  const body = await res.json();
  if (body.status !== 'ok') throw new Error('this merchant has two-step sign-in on: use one without it for measuring');
  const [pair] = res.headers.getSetCookie()[0].split(';');
  const i = pair.indexOf('=');
  return { name: pair.slice(0, i), value: pair.slice(i + 1) };
}

/** Runs in the page before anything else: collects long tasks, layout shifts, LCP and when a heading matching `re` shows up. */
const initScript = () => {
  const w = window;
  w.__perf = { long: [], cls: 0, lcp: 0, ready: null };
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__perf.long.push(e.duration))).observe({
      type: 'longtask',
      buffered: true,
    });
    new PerformanceObserver((l) =>
      l.getEntries().forEach((e) => {
        if (!e.hadRecentInput) w.__perf.cls += e.value;
      }),
    ).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (w.__perf.lcp = e.startTime))).observe({
      type: 'largest-contentful-paint',
      buffered: true,
    });
  } catch {
    /* an observer type the browser lacks */
  }
  w.__watch = (src) => {
    const re = new RegExp(src);
    const check = () => {
      const h = document.querySelector('main h1, #main h1');
      return h && re.test(h.textContent.trim()) ? performance.now() : null;
    };
    return new Promise((ok) => {
      const t0 = check();
      if (t0 !== null) return ok(t0);
      const mo = new MutationObserver(() => {
        const t = check();
        if (t !== null) {
          mo.disconnect();
          ok(t);
        }
      });
      mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    });
  };
};

async function newPage(browser, profileName, cookie) {
  const profile = PROFILES[profileName];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (cookie) await context.addCookies([{ name: cookie.name, value: cookie.value, url: BASE }]);
  const page = await context.newPage();
  await page.addInitScript(initScript);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
  if (profile.net)
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: profile.net.latency,
      downloadThroughput: profile.net.down,
      uploadThroughput: profile.net.up,
    });
  if (profile.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  const bytes = { js: 0, css: 0, other: 0, requests: 0 };
  const types = new Map();
  cdp.on('Network.responseReceived', (e) => types.set(e.requestId, e.type));
  cdp.on('Network.loadingFinished', (e) => {
    const t = types.get(e.requestId);
    bytes.requests++;
    if (t === 'Script') bytes.js += e.encodedDataLength;
    else if (t === 'Stylesheet') bytes.css += e.encodedDataLength;
    else bytes.other += e.encodedDataLength;
  });
  return { context, page, bytes };
}

const stats = async (page) =>
  page.evaluate(() => {
    const p = window.__perf;
    const tbt = p.long.reduce((s, d) => s + Math.max(0, d - 50), 0);
    return { lcp: p.lcp, cls: p.cls, tbt, longTasks: p.long.length, longest: Math.max(0, ...p.long) };
  });

async function coldLoad(browser, profileName, cookie, path, heading) {
  const { context, page, bytes } = await newPage(browser, profileName, cookie);
  try {
    await page.goto(`${BASE}${path}`, { waitUntil: 'commit' });
    const ready = await page.evaluate((src) => window.__watch(src), heading.source);
    await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => undefined);
    const s = await stats(page);
    return {
      ready,
      ...s,
      jsKB: bytes.js / 1024,
      cssKB: bytes.css / 1024,
      totalKB: (bytes.js + bytes.css + bytes.other) / 1024,
      requests: bytes.requests,
    };
  } finally {
    await context.close();
  }
}

async function transitions(browser, profileName, cookie) {
  const { context, page } = await newPage(browser, profileName, cookie);
  const result = {};
  try {
    await page.goto(`${BASE}/home`, { waitUntil: 'networkidle', timeout: 60_000 });
    await page.evaluate((src) => window.__watch(src), '^Hello,');
    for (const [link, heading] of TRANSITIONS) {
      await page.evaluate(() => {
        window.__perf.long.length = 0;
        window.__perf.cls = 0;
      });
      if (HOVER_MS > 0) {
        await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: link, exact: true }).hover();
        await page.waitForTimeout(HOVER_MS);
      }
      const t = await page.evaluate(
        ({ name, src }) =>
          new Promise((ok) => {
            const a = [...document.querySelectorAll('nav a')].find((x) => x.textContent.trim() === name);
            const t0 = performance.now();
            const re = new RegExp(src);
            const check = () => {
              const h = document.querySelector('main h1, #main h1');
              return h && re.test(h.textContent.trim());
            };
            const mo = new MutationObserver(() => {
              if (check()) {
                mo.disconnect();
                ok(performance.now() - t0);
              }
            });
            mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
            a.click();
          }),
        { name: link, src: heading.source },
      );
      await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
      const s = await stats(page);
      result[link] = { ms: t, longTasks: s.longTasks, longest: s.longest, cls: s.cls };
    }
  } finally {
    await context.close();
  }
  return result;
}

const cookie = await login();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const report = { base: BASE, runs: RUNS, at: new Date().toISOString(), profiles: {} };
try {
  for (const profileName of Object.keys(PROFILES).filter((p) => !ONLY_PROFILES || ONLY_PROFILES.includes(p))) {
    const routes = { ...ROUTES.reduce((a, [n]) => ({ ...a, [n]: [] }), {}) };
    const trans = {};
    for (let i = 0; i < RUNS; i++) {
      for (const [name, path, heading] of ROUTES) routes[name].push(await coldLoad(browser, profileName, cookie, path, heading));
      const tr = await transitions(browser, profileName, cookie);
      for (const [k, v] of Object.entries(tr)) (trans[k] ??= []).push(v);
    }
    const checkout = CHECKOUT ? [] : null;
    if (CHECKOUT)
      for (let i = 0; i < RUNS; i++) checkout.push(await coldLoad(browser, profileName, null, CHECKOUT.replace(BASE, ''), /^.+/));
    const med = (rows, k) => round(median(rows.map((r) => r[k])));
    report.profiles[profileName] = {
      cold: Object.fromEntries(
        Object.entries(routes).map(([n, rows]) => [
          n,
          Object.fromEntries(
            ['ready', 'lcp', 'cls', 'tbt', 'longTasks', 'longest', 'jsKB', 'cssKB', 'totalKB', 'requests'].map((k) => [k, med(rows, k)]),
          ),
        ]),
      ),
      transitions: Object.fromEntries(
        Object.entries(trans).map(([n, rows]) => [
          n,
          { ms: med(rows, 'ms'), longTasks: med(rows, 'longTasks'), longest: med(rows, 'longest'), cls: med(rows, 'cls') },
        ]),
      ),
      ...(checkout
        ? { checkout: Object.fromEntries(['ready', 'lcp', 'cls', 'tbt', 'jsKB', 'totalKB', 'requests'].map((k) => [k, med(checkout, k)])) }
        : {}),
    };
  }
} finally {
  await browser.close();
}

const line = (n, r) =>
  `${n.padEnd(16)} ready ${String(r.ready).padStart(7)} ms | lcp ${String(r.lcp).padStart(7)} | cls ${String(r.cls).padStart(5)} | tbt ${String(r.tbt).padStart(6)} | long ${String(r.longTasks).padStart(2)} (max ${String(r.longest).padStart(6)}) | js ${String(r.jsKB).padStart(7)} KB | css ${String(r.cssKB).padStart(5)} KB | all ${String(r.totalKB).padStart(7)} KB | ${r.requests} req`;
for (const [p, v] of Object.entries(report.profiles)) {
  console.log(`\n== ${p} (median of ${RUNS}) ==`);
  for (const [n, r] of Object.entries(v.cold)) console.log(line(n, r));
  if (v.checkout) console.log(line('checkout', { longTasks: '-', longest: '-', cssKB: '-', ...v.checkout }));
  console.log('-- client-side transitions from /home --');
  for (const [n, r] of Object.entries(v.transitions))
    console.log(`${n.padEnd(16)} ${String(r.ms).padStart(7)} ms | long tasks ${r.longTasks} (max ${r.longest} ms) | cls ${r.cls}`);
}
if (OUT) writeFileSync(OUT, JSON.stringify(report, null, 2));
