#!/usr/bin/env node
// Scans the files that would be committed for secrets: known key shapes, private keys, credentials in connection strings, secret-looking
// assignments (ENCRYPTION_KEY=..., SMTP_PASS=...) and long high-entropy strings. Exits 1 on any finding. Findings never print the secret.
//
//   npm run check:secrets
//
// Documented placeholders and test fixtures are allowed (see ALLOW_* below). A single line can be excused with the comment
// `secret-scan:allow` (use sparingly, and say why in the same comment).
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const rootArg = argv.indexOf('--root');
const root = rootArg !== -1 ? resolve(argv[rootArg + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ── which files ────────────────────────────────────────────────────────────────────────────────────────────────
const SKIP_DIRS = new Set(['node_modules', 'dist', 'data', 'coverage', '.git', '.vite', '.cache', 'playwright-report', 'test-results']);
const SKIP_FILES = /(^|\/)(package-lock\.json)$|\.(png|jpe?g|gif|webp|ico|woff2?|ttf|eot|pdf|zip|gz|br|map|tsbuildinfo|sqlite|db)$|\.svg$/i;
// A local .env is git-ignored and expected to hold real values; it is checked separately (the .gitignore must cover it).
const IGNORED_ENV = /(^|\/)\.env(\.(?!example$)[^/]+)?$/;

let viaGit = false;
function listFiles() {
  if (existsSync(join(root, '.git'))) {
    try {
      const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
        cwd: root,
        maxBuffer: 64 * 1024 * 1024,
      });
      viaGit = true;
      return out.toString('utf8').split('\0').filter(Boolean);
    } catch {
      /* fall through to the walker */
    }
  }
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const p = join(dir, name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) walk(p);
      else files.push(relative(root, p).split(sep).join('/'));
    }
  };
  walk(root);
  return files;
}

// ── what counts as a placeholder or fixture ────────────────────────────────────────────────────────────────────
const PLACEHOLDER =
  /example|your[-_ ]|<[^>]+>|\.\.\.|…|x{4,}|change[-_ ]?me|replace[-_ ]?me|placeholder|dummy|fake|sample|redacted|unit[-_]?test|unit000|0{6,}|\$\{|\{\{|^\*+$|<paste|paste[-_ ]/i;
// Test code builds credentials with the right prefix so that prefix checks can be tested; they never reach a real service.
const FIXTURE_PATH = /^(backend|frontend|shared)\/(test|src\/test)\/|\.test\.[cm]?[jt]sx?$|(^|\/)fake-[^/]+\.[cm]?[jt]s$/;

const KNOWN_SHAPES = [
  ['Stripe live secret key', /\b[sr]k_live_[A-Za-z0-9]{16,}/],
  ['Stripe test secret key', /\b[sr]k_test_[A-Za-z0-9]{16,}/, { fixtures: true }],
  ['Stripe live publishable key', /\bpk_live_[A-Za-z0-9]{16,}/],
  ['Stripe webhook signing secret', /\bwhsec_[A-Za-z0-9+/=_-]{16,}/, { fixtures: true }],
  ['Cash.ew webhook signing secret', /\bcwhs_[A-Za-z0-9]{16,}/, { fixtures: true }],
  ['Cash.ew API key', /\bcw_(?:live|test)_[A-Za-z0-9]{16,}/, { fixtures: true }],
  ['private key block', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY(?: BLOCK)?-----/],
  ['Supabase secret key', /\bsb_secret_[A-Za-z0-9_-]{16,}/],
  ['Supabase access token', /\bsbp_[0-9a-f]{30,}/],
  ['Render API key', /\brnd_[A-Za-z0-9]{20,}/],
  ['npm access token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['AWS access key id', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Resend API key', /\bre_[A-Za-z0-9]{20,}/],
  ['SendGrid API key', /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/],
  ['JSON web token', /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/],
];

// name = value assignments in env files, YAML, JSON, shell, docs, code
const SECRET_NAMES =
  '(?:ENCRYPTION_KEY|PASSWORD_PEPPERS?|SMTP_PASS(?:WORD)?|MAIL_PASS(?:WORD)?|[A-Z_]*_PASSWORD|DATABASE_ADMIN_URL|DATABASE_URL|STRIPE_[A-Z_]*(?:SECRET_KEY|WEBHOOK_SECRET)|[A-Z_]*API_KEY|[A-Z_]*PRIVATE_KEY|[A-Z_]*_TOKEN|[A-Z_]*_SECRET)';
const ASSIGNMENT = new RegExp(`\\b(${SECRET_NAMES})\\b["']?\\s*[=:]\\s*["']?([^\\s"'#,;)}\\]]{12,})`);
const URL_CREDENTIALS = /\b[a-z][a-z0-9+.-]*:\/\/([^\s:/@'"`]+):([^\s@'"`/]{6,})@[^\s'"`]+/i;

function entropy(s) {
  const freq = new Map();
  for (const c of s) freq.set(c, (freq.get(c) ?? 0) + 1);
  let h = 0;
  for (const n of freq.values()) h -= (n / s.length) * Math.log2(n / s.length);
  return h;
}
const looksRandom = (v) => v.length >= 20 && new Set(v).size >= 10 && entropy(v) >= 3.6 && /[A-Za-z]/.test(v) && /[0-9]/.test(v);
// A variable that holds a PASSWORD is a secret even when a person chose it: no "looks random" test, only a plausible length and no reference/placeholder.
const PASSWORD_NAME = /(?:^|_)PASS(?:WORD)?$/;
const looksLikePassword = (v) =>
  v.length >= 8 && /[A-Za-z]/.test(v) && /[^A-Za-z]/.test(v) && !/^(?:true|false|null|undefined|none)$/i.test(v);
// Where a connection URL is a real service whatever the file it sits in (a pasted production URL in a test file is still a leak).
const REAL_HOST = /\.(?:supabase\.(?:co|com)|onrender\.com|render\.com|rds\.amazonaws\.com|neon\.tech|railway\.app)\b/i;

const findings = [];
const add = (file, line, rule, text) => findings.push({ file, line, rule, hint: `${text.slice(0, 4)}… (${text.length} chars)` });

function scan(file, text, isFixture) {
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.includes('secret-scan:allow')) return;
    for (const [rule, re, opts] of KNOWN_SHAPES) {
      const m = re.exec(line);
      if (!m) continue;
      if (PLACEHOLDER.test(m[0]) || (PLACEHOLDER.test(line.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40)) && opts?.fixtures))
        continue;
      if (opts?.fixtures && isFixture) continue;
      add(file, i + 1, rule, m[0]);
    }
    const a = ASSIGNMENT.exec(line);
    // a reference (process.env.X, ${X}, <x>), a call, or a URL path (a constant such as ADMIN_PASSWORD = '/admin/password') is not a value
    const reference = (v) => /^(?:process\.env|env\.|source\.|e\.|import\.meta|\$|<|\{|\/)/.test(v) || /[()[\]]|=>/.test(v);
    if (
      a &&
      !PLACEHOLDER.test(a[2]) &&
      !isFixture &&
      !reference(a[2]) &&
      (looksRandom(a[2]) || (PASSWORD_NAME.test(a[1]) && looksLikePassword(a[2])))
    )
      add(file, i + 1, `${a[1]} has a real-looking value`, a[2]);
    const u = URL_CREDENTIALS.exec(line);
    // The password of a connection URL is a secret however short or human it is; only an obvious placeholder word excuses it. A URL that names a real
    // hosting domain is checked in test files as well.
    if (
      u &&
      !PLACEHOLDER.test(u[0]) &&
      (!isFixture || REAL_HOST.test(u[0])) &&
      !/^(?:password|pass|pw|secret|\$|\{|<)/i.test(u[2]) &&
      !/^[A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)+$/.test(u[2]) && // THE-DATABASE-PASSWORD: a placeholder written in words
      !/^(?:localhost|127\.0\.0\.1)/.test(u[0].split('@')[1] ?? '') &&
      u[2].length >= 6
    )
      add(file, i + 1, 'credentials inside a connection URL', u[2]);
    if (!isFixture)
      for (const tok of line.match(/[A-Za-z0-9+/_=-]{40,}/g) ?? []) {
        if (PLACEHOLDER.test(tok) || /^[/.-]|\/.*\/|^[a-z]+(?:[A-Z][a-z0-9]+)+$|^[A-Za-z]+[-_][A-Za-z-_]+$|^[0-9a-f]{40,}$/.test(tok))
          continue;
        if (/[A-Z]/.test(tok) && /[a-z]/.test(tok) && /[0-9]/.test(tok) && entropy(tok) >= 4.6)
          add(file, i + 1, 'high-entropy string', tok);
      }
  });
}

const files = listFiles();
let scanned = 0;
for (const f of files) {
  if (SKIP_FILES.test(f) || IGNORED_ENV.test(f) || f.split('/').some((p) => SKIP_DIRS.has(p))) continue;
  const abs = join(root, f);
  let buf;
  try {
    if (lstatSync(abs).isSymbolicLink() || !lstatSync(abs).isFile()) continue;
    buf = readFileSync(abs);
  } catch {
    continue;
  }
  if (buf.length > 2_000_000 || buf.includes(0)) continue; // binary or huge generated file
  scanned++;
  scan(f, buf.toString('utf8'), FIXTURE_PATH.test(f));
}

// The .gitignore must keep real environment files and runtime data out of git.
const gi = existsSync(join(root, '.gitignore'))
  ? readFileSync(join(root, '.gitignore'), 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
  : [];
for (const need of ['.env', '.env.*', '!.env.example', 'node_modules/', 'dist/', 'data/'])
  if (!gi.includes(need)) findings.push({ file: '.gitignore', line: 0, rule: `.gitignore must contain "${need}"`, hint: '' });
// A real .env that is tracked would be caught by the file list; this checks that no env file other than the example is part of it.
if (viaGit)
  for (const f of files)
    if (IGNORED_ENV.test(f) && existsSync(join(root, f)))
      findings.push({ file: f, line: 0, rule: 'environment file would be committed', hint: '' });

if (findings.length) {
  console.error(`check:secrets: ${findings.length} finding(s) in ${scanned} files\n`);
  for (const f of findings) console.error(`  ${f.file}${f.line ? `:${f.line}` : ''}  ${f.rule}${f.hint ? `  [${f.hint}]` : ''}`);
  console.error(
    '\nRemove the secret (and rotate it if it was ever real). A documented placeholder must look like one (example, <your-...>, xxxx).',
  );
  process.exit(1);
}
console.log(`check:secrets: ${scanned} files scanned, no secrets found.`);
