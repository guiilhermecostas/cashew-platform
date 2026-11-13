// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 as nodeCrc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { tokenize } from './highlight';
import { PROJECT_NAME, SOURCE_BASE_URL, projectFiles, zipEntries } from './project';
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
    expect(zip.map((z) => z.name)).toEqual(expected.map((f) => `${PROJECT_NAME}/${f.path}`));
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
