// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 as nodeCrc32 } from 'node:zlib';
import { DashboardCreateSessionRequestSchema } from '@cashew/shared';
import { describe, expect, it } from 'vitest';
import { tokenize } from './highlight';
import { SOURCE_BASE_URL, projectFiles, zipEntries } from './project';
import { VARIANT_IDS, VARIANTS, projectName, sampleRequest, zipFilename } from './variants';
import { createZip } from './zip';
import { readZip } from './zip-reader';

const DIR = fileURLToPath(new URL('./files/', import.meta.url));
const onDisk = (rel: string) => readFileSync(join(DIR, rel), 'utf8');
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [relative(DIR, join(dir, e.name))],
  );
/** The repo stores `.env.example` as `env.example` (Vite refuses to import `.env*` files). */
const projectPath = (diskPath: string) => (diskPath === 'env.example' ? '.env.example' : diskPath);

describe('example project: single source of truth', () => {
  it('the tab, Copy and the zip cover exactly the files in ./files, byte for byte', () => {
    const disk = walk(DIR).sort();
    const listed = projectFiles().map((f) => f.path);
    expect([...disk.map(projectPath)].sort()).toEqual([...listed].sort());
    for (const f of projectFiles()) expect(f.content, f.path).toBe(onDisk(f.path === '.env.example' ? 'env.example' : f.path));
  });

  it('only the base URL of .env.example follows the app origin (the docs convention)', () => {
    const origin = 'https://api.cashew.example';
    const files = projectFiles(origin);
    expect(files.find((f) => f.path === '.env.example')!.content).toContain(`CASHEW_BASE_URL=${origin}\n`);
    expect(files.find((f) => f.path === '.env.example')!.content).not.toContain(SOURCE_BASE_URL);
    for (const f of files.filter((x) => x.path !== '.env.example'))
      expect(f.content, f.path).toBe(projectFiles()[files.indexOf(f)]!.content);
    expect(projectFiles(SOURCE_BASE_URL).find((f) => f.path === '.env.example')!.content).toBe(onDisk('env.example'));
  });

  it('the zip holds those exact bytes under one folder, with correct CRCs', () => {
    const zip = readZip(createZip(zipEntries('https://api.cashew.example'), new Date(Date.UTC(2026, 0, 2))));
    const expected = projectFiles('https://api.cashew.example');
    expect(zip.map((z) => z.name)).toEqual(expected.map((f) => `${projectName('card')}/${f.path}`));
    for (const [i, z] of zip.entries()) {
      const bytes = new TextEncoder().encode(expected[i]!.content);
      expect([...z.data], z.name).toEqual([...bytes]);
      expect(z.crc, z.name).toBe(nodeCrc32(bytes));
    }
  });
});

describe('example project: what merchants receive', () => {
  const html = ['public/index.html', 'public/complete.html'];
  const scripts = ['public/app.js', 'public/complete.js'];

  it('package.json: zero dependencies, Node 18+, npm start runs the server', () => {
    const pkg = JSON.parse(onDisk('package.json'));
    expect(pkg.scripts.start).toBe('node server.js');
    expect(pkg.engines.node).toBe('>=18');
    expect(pkg.type).toBe('module');
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.devDependencies).toBeUndefined();
  });

  it('server.js imports only Node built-ins and uses the key in exactly one place (the Authorization header)', () => {
    const server = onDisk('server.js');
    const imports = [...server.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]!);
    expect(imports.length).toBeGreaterThan(3);
    for (const i of imports) expect(i, i).toMatch(/^node:/);
    expect(server.match(/config\.key/g)).toHaveLength(1);
    expect(server).toContain('Authorization: `Bearer ${config.key}`');
    expect(server).not.toMatch(/console\.\w+\([^)]*config\.key/);
    expect(server).toContain("redirect: 'error'");
    expect(server).toContain('AbortSignal.timeout');
  });

  it('.env.example has placeholders only and the three settings', () => {
    const env = onDisk('env.example');
    expect(env).toMatch(/^CASHEW_SECRET_KEY=sk_test_REPLACE_ME$/m);
    expect(env).toMatch(/^CASHEW_BASE_URL=http:\/\/localhost:5173$/m);
    expect(env).toMatch(/^PORT=3000$/m);
    expect(env).not.toMatch(/sk_(test|live)_(?!REPLACE_ME)[A-Za-z0-9_-]{8,}/);
  });

  it('README explains the four steps, the test cards and the production notes', () => {
    const readme = onDisk('README.md');
    for (const needle of [
      '## Requirements',
      '## Run it in 4 steps',
      '.env.example',
      'node server.js',
      'http://localhost:3000',
      '4242 4242 4242 4242',
      'Developers > API keys',
      '## How it works',
      '## Before you use this in production',
      'HTTPS',
      'rate limiting',
      'Idempotency-Key',
      '## Switch to live',
      'Why is there a server?',
    ])
      expect(readme, needle).toContain(needle);
    expect(readme).not.toMatch(/sk_(test|live)_(?!\.\.\.)[A-Za-z0-9_-]{8,}/);
  });

  it('the pages load nothing from other sites, run no inline script and set no inline styles or handlers', () => {
    for (const f of html) {
      const text = onDisk(f);
      expect(text, f).not.toMatch(/<script(?![^>]*\ssrc=)/i);
      expect(text, f).not.toMatch(/\son[a-z]+\s*=/i);
      expect(text, f).not.toMatch(/\sstyle\s*=/i);
      expect(text, f).not.toMatch(/(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i);
      expect(text, f).toContain('<html lang="en">');
      expect(text, f).toContain('name="viewport"');
    }
    const css = onDisk('public/style.css');
    expect(css).not.toMatch(/@import|url\(\s*["']?(https?:)?\/\//i);
    expect(css).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important/); // .button { display } must not defeat the hidden attribute
    expect(css).toContain('prefers-color-scheme: dark');
    expect(css).toContain('focus-visible');
  });

  it('page scripts write text only (no innerHTML, no eval) and keep the secret away from the browser', () => {
    for (const f of scripts) {
      const text = onDisk(f).replace(/\/\*[\s\S]*?\*\//g, ''); // comments may say "never innerHTML"

      expect(text, f).not.toMatch(
        /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|localStorage|sessionStorage/,
      );
      expect(text, f).not.toMatch(/sk_(test|live)_|Authorization|Bearer/);
      expect(text, f).toContain('textContent');
    }
    expect(onDisk('public/app.js')).toContain('JSON.stringify({ productId: product.id, quantity })'); // no amount from the browser
    expect(onDisk('public/app.js')).not.toMatch(/amount\s*:/);
    const complete = onDisk('public/complete.js');
    expect(complete).toContain('POLL_MS = 2000');
    expect(complete).toContain('MAX_MS = 60000');
    expect(complete).toMatch(/\^ord_\[a-f0-9\]\{32\}\$/);
  });
});

describe('syntax highlighter', () => {
  it('never loses or changes a character: the tokens always add up to the original text', () => {
    for (const f of projectFiles()) {
      const tokens = tokenize(f.content, f.language);
      expect(tokens.map((t) => t.text).join(''), f.path).toBe(f.content);
    }
  });

  it('recognises the basics of each language', () => {
    const kinds = (code: string, lang: Parameters<typeof tokenize>[1]) => new Set(tokenize(code, lang).map((t) => t.type));
    expect(kinds("const a = 'x'; // note", 'js')).toEqual(new Set(['keyword', 'plain', 'string', 'comment']));
    expect(kinds('<a href="/x">hi\'s</a>', 'html')).toEqual(new Set(['tag', 'attr', 'string', 'plain']));
    expect(kinds('a { color: #fff; margin: 4px }', 'css')).toContain('number');
    expect(kinds('{ "a": [1, true] }', 'json')).toEqual(new Set(['plain', 'key', 'number', 'keyword']));
    expect(kinds('# c\nA=b', 'env')).toEqual(new Set(['comment', 'plain', 'key', 'string']));
    expect(tokenize("text with 'quote", 'md')).toEqual([{ type: 'plain', text: "text with 'quote" }]);
    // an apostrophe in HTML text must not start a string
    expect(tokenize("<p>Cash.ew's page</p>", 'html').filter((t) => t.type === 'string')).toEqual([]);
  });
});

// ── the three example checkouts ──────────────────────────────────────────────────────────────────────────────────────
const files = (variant: (typeof VARIANT_IDS)[number], base?: string) => projectFiles(base, variant);
const text = (variant: (typeof VARIANT_IDS)[number], path: string) => files(variant).find((f) => f.path === path)!.content;
const SECRET_LIKE = /sk_(test|live)_(?![A-Za-z0-9_-]*REPLACE)[A-Za-z0-9_-]{8,}|whsec_|pk_(test|live)_/;

describe('example checkouts: names and files', () => {
  it('has the three checkouts, with the documented zip names and one folder each', () => {
    expect(VARIANT_IDS).toEqual(['card', 'wallets', 'mbway']);
    expect(VARIANT_IDS.map(zipFilename)).toEqual([
      'cashew-example-shop-card.zip',
      'cashew-example-shop-wallets.zip',
      'cashew-example-shop-mbway.zip',
    ]);
    for (const v of VARIANT_IDS) {
      expect(
        zipEntries(SOURCE_BASE_URL, v).every((e) => e.path.startsWith(`cashew-example-shop-${v}/`)),
        v,
      ).toBe(true);
      expect(JSON.parse(text(v, 'package.json')).name).toBe(`cashew-example-shop-${v}`);
    }
  });

  it('lists the same files for card and wallets, and adds only public/mbway.js for MB WAY', () => {
    const paths = (v: (typeof VARIANT_IDS)[number]) => files(v).map((f) => f.path);
    expect(paths('wallets')).toEqual(paths('card'));
    expect(paths('mbway')).toEqual([
      'server.js',
      'package.json',
      '.env.example',
      'README.md',
      'public/index.html',
      'public/app.js',
      'public/mbway.js',
      'public/complete.html',
      'public/complete.js',
      'public/style.css',
    ]);
  });

  it('every variant has unique paths, a purpose for each file, no secret-looking text, and only the base URL follows the app origin', () => {
    for (const v of VARIANT_IDS) {
      const list = files(v, 'https://api.cashew.example');
      expect(new Set(list.map((f) => f.path)).size, v).toBe(list.length);
      for (const f of list) {
        expect(f.purpose, `${v} ${f.path}`).not.toBe('');
        expect(f.content, `${v} ${f.path}`).not.toMatch(SECRET_LIKE);
      }
      expect(list.find((f) => f.path === '.env.example')!.content).toContain('CASHEW_BASE_URL=https://api.cashew.example\n');
      expect(list.find((f) => f.path === '.env.example')!.content).toMatch(/^CASHEW_SECRET_KEY=sk_test_REPLACE_ME$/m);
    }
  });

  it('the zip of each variant packs exactly the bytes shown, with correct CRCs', () => {
    for (const v of VARIANT_IDS) {
      const zip = readZip(createZip(zipEntries('https://api.cashew.example', v), new Date(Date.UTC(2026, 0, 2))));
      const expected = files(v, 'https://api.cashew.example');
      expect(
        zip.map((z) => z.name),
        v,
      ).toEqual(expected.map((f) => `${projectName(v)}/${f.path}`));
      for (const [i, z] of zip.entries()) {
        const bytes = new TextEncoder().encode(expected[i]!.content);
        expect([...z.data], `${v} ${z.name}`).toEqual([...bytes]);
        expect(z.crc, `${v} ${z.name}`).toBe(nodeCrc32(bytes));
      }
    }
  });

  it('the card project is exactly the files on disk (the others are composed from them)', () => {
    for (const f of files('card')) expect(f.content, f.path).toBe(onDisk(f.path === '.env.example' ? 'env.example' : f.path));
  });
});

describe('example checkouts: what each README tells', () => {
  it('card says it is card only and points to the wallet and MB WAY versions', () => {
    const readme = text('card', 'README.md');
    expect(readme).toMatch(/^# Cash\.ew example shop: card$/m);
    expect(readme).toContain('card-only version');
  });

  it('wallets is honest that no code is needed, explains the devices, and has a checklist', () => {
    const readme = text('wallets', 'README.md');
    expect(readme).toMatch(/^# Cash\.ew example shop: card, Apple Pay and Google Pay$/m);
    for (const needle of [
      'need no extra code',
      'no `paymentMethod`',
      '## Apple Pay and Google Pay',
      'Safari',
      'Apple Wallet',
      'Chrome',
      'Simulated checkout',
      '**Wallet checklist**',
      '- [ ]',
      '4242 4242 4242 4242',
      '## Run it in 4 steps', // the rest of the base README is still there
      '## Before you use this in production',
    ])
      expect(readme, needle).toContain(needle);
    expect(text('wallets', 'public/index.html')).toContain('Pay with card, Apple Pay or Google Pay');
    // a merchant never has to register anything: that is the platform's job
    expect(readme).not.toMatch(/register (a|your|the) domain|domain association|verify your domain/i);
    expect(readme).toContain('Nothing to turn on or register on your side');
  });

  it('mbway explains the request, the VAT, the test numbers, the NIF and the card-or-MB WAY choice', () => {
    const readme = text('mbway', 'README.md');
    expect(readme).toMatch(/^# Cash\.ew example shop: MB WAY$/m);
    for (const needle of [
      'paymentMethod: "mbway"',
      '`currency: "eur"`',
      '## Amounts and VAT',
      '23%',
      '14.76',
      '910000001',
      '910000002',
      '910000003',
      '910000004',
      '910000005',
      '123456789',
      'PAYMENT_METHODS=card,mbway',
      '`paymentMethods: ["card", "mbway"]`',
      '**Pay with MB WAY**',
      '`PAYMENT_METHODS`',
      '## Webhooks (optional)', // the base README is still there
    ])
      expect(readme, needle).toContain(needle);
    expect(readme).not.toContain('## Pay with a test card');
    expect(text('mbway', '.env.example')).toMatch(/^PAYMENT_METHODS=mbway$/m);
  });
});

describe('example checkouts: hygiene of the shipped code', () => {
  it('every variant page stays strict: no inline script, handler or style, nothing loaded from other sites', () => {
    for (const v of VARIANT_IDS)
      for (const f of files(v).filter((x) => x.path.endsWith('.html'))) {
        expect(f.content, `${v} ${f.path}`).not.toMatch(/<script(?![^>]*\ssrc=)/i);
        expect(f.content, `${v} ${f.path}`).not.toMatch(/\son[a-z]+\s*=/i);
        expect(f.content, `${v} ${f.path}`).not.toMatch(/\sstyle\s*=/i);
        expect(f.content, `${v} ${f.path}`).not.toMatch(/(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i);
        expect(f.content, `${v} ${f.path}`).toContain('<html lang="en">');
      }
    for (const v of VARIANT_IDS) {
      const css = text(v, 'public/style.css');
      expect(css, v).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important/);
      expect(css, v).not.toMatch(/@import|url\(\s*["']?(https?:)?\/\//i);
    }
  });

  it('page scripts write text only, never hold a key, and the MB WAY page never sends an amount', () => {
    for (const v of VARIANT_IDS)
      for (const f of files(v).filter((x) => x.path.startsWith('public/') && x.path.endsWith('.js'))) {
        const code = f.content.replace(/\/\*[\s\S]*?\*\//g, '');
        expect(code, `${v} ${f.path}`).not.toMatch(
          /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|localStorage|sessionStorage|sk_(test|live)_|Authorization|Bearer/,
        );
      }
    const app = text('mbway', 'public/app.js');
    expect(app).toContain('textContent');
    expect(app).toContain('JSON.stringify({ productId: product.id, quantity, ...(customer ? { customer } : {}) })');
    expect(app).not.toMatch(/amount\s*:/);
    expect(app).toContain("from '/mbway.js'");
  });

  it('the MB WAY server imports only Node built-ins and the shared rules file, and still uses the key in one place', () => {
    const server = text('mbway', 'server.js');
    const imports = [...server.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]!);
    for (const i of imports) expect(i, i).toMatch(/^node:|^\.\/public\/mbway\.js$/);
    expect(imports).toContain('./public/mbway.js');
    expect(server.match(/config\.key/g)).toHaveLength(1);
    expect(server).toContain("redirect: 'error'");
    expect(server).toContain("paymentMethod: 'mbway'");
    expect(server).toContain('paymentMethods: METHODS');
    expect(server).not.toMatch(/console\.\w+\([^)]*customer/);
  });

  it('every variant server says what it does in its first lines (server.variants.test.ts runs them)', () => {
    for (const v of VARIANT_IDS) {
      const server = text(v, 'server.js');
      expect(server.split('\n').slice(0, 20).join('\n')).toContain('POST /api/checkout');
    }
    expect(text('mbway', 'server.js').split('\n').slice(0, 20).join('\n')).toContain('{ productId, quantity, customer }');
  });
});

describe('example checkouts: the request of the test button', () => {
  it('is valid for the dashboard endpoint, in test mode, and matches what the project sends', () => {
    for (const v of VARIANT_IDS) {
      for (const choice of ['mbway', 'card,mbway'] as const) {
        const body = sampleRequest(v, choice);
        const parsed = DashboardCreateSessionRequestSchema.safeParse(body);
        expect(parsed.success, `${v} ${choice}`).toBe(true);
        expect(body.mode).toBe('test');
        expect(JSON.stringify(body)).not.toMatch(SECRET_LIKE);
      }
    }
    expect(sampleRequest('card')).toEqual(sampleRequest('wallets')); // the same API call: that is the point
    expect(sampleRequest('card')).not.toHaveProperty('paymentMethod');
    expect(sampleRequest('mbway')).toMatchObject({
      currency: 'eur',
      paymentMethod: 'mbway',
      customer: { phone: '+351910000001', taxId: '123456789' },
    });
    expect(sampleRequest('mbway', 'card,mbway')).toMatchObject({ paymentMethods: ['card', 'mbway'] });
    expect(sampleRequest('mbway', 'card,mbway')).not.toHaveProperty('customer');
  });

  it('describes every checkout, never naming a card processor', () => {
    for (const v of VARIANT_IDS) {
      expect(VARIANTS[v].label).not.toBe('');
      expect(`${VARIANTS[v].label} ${VARIANTS[v].description}`).not.toMatch(/stripe|payment[\s_-]?intent|gateway|eagle/i);
    }
  });
});
