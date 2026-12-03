/**
 * The guard of the translations (ADR-0028):  `npm run i18n:check`
 *
 * Reads the source of the web app, extracts every text that goes through `t()`, `tc()`, `tn()`, `rich()` and `msg()`, and compares it with the catalogue of
 * each language (`src/i18n/<code>/*.ts`, except `docs`, which has its own test next to the documentation). It fails when:
 *   - a text of the code has no entry in a catalogue (the screen would show English);
 *   - an entry is no longer used by the code (dead weight; entries of `messages.ts` are texts that come from the server and are exempt);
 *   - the `{placeholders}` of an entry differ from the English text, or the `<tags>` of a `rich()` text differ, or a plural has the wrong number of forms;
 *   - a text is ASSEMBLED at run time (`t(`a ${b}`)`, `t(a + b)`): it cannot be extracted. Use `{placeholders}`. (`t(LABELS[x])` is fine: the table's texts are marked with `msg('…')`.)
 * Strings inside tests and the i18n folder itself are not scanned. The staff console's texts live in `src/i18n/<code>/admin/*.ts` (their own chunk).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const only = (process.argv.find((a) => a.startsWith('--paths='))?.slice(8) ?? '').split(',').filter(Boolean);
const root = fileURLToPath(new URL('..', import.meta.url));
const src = join(root, 'src');
const CONTEXT = '\u0004';
const SKIP = [
  /\.test\.tsx?$/,
  /\.d\.ts$/,
  /^i18n\//,
  /^test\//,
  /features\/developers\/docs\/content\//,
  // the example project's FILES are code samples shown to developers (English by design); the panel around them is translated
  /features\/developers\/example\/files\//,
];

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.tsx?$/.test(name)) yield p;
  }
}

interface Found {
  key: string;
  at: string;
  /** Found in the documentation's own components: checked against the documentation catalogue (`docs/chrome.ts`) as well as the app's. */
  docs: boolean;
  kind: 't' | 'tc' | 'tn' | 'rich' | 'msg';
  /** Found in the staff console (`features/admin`). Its texts may live in the staff catalogue (`admin/`, a chunk only /admin loads); every other screen needs them in the app's. */
  staff: boolean;
}
const found: Found[] = [];
const problems: string[] = [];

const literal = (n: ts.Node | undefined): string | null =>
  n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null;

for (const file of walk(src)) {
  const rel = relative(src, file).split(sep).join('/');
  if (SKIP.some((re) => re.test(rel))) continue;
  if (only.length && !only.some((p) => rel.startsWith(p))) continue;
  const text = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = text.split('\n');
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['t', 'tc', 'tn', 'rich', 'msg'].includes(n.expression.text)) {
      const kind = n.expression.text as Found['kind'];
      const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
      const at = `${rel}:${line + 1}`;
      const ignored = /i18n-ignore/.test(lines[line] ?? '') || /i18n-ignore/.test(lines[line - 1] ?? '');
      const a = n.arguments;
      let key: string | null = null;
      if (kind === 'tc') {
        const c = literal(a[0]);
        const s = literal(a[1]);
        key = c !== null && s !== null ? `${c}${CONTEXT}${s}` : null;
      } else if (kind === 'tn') {
        const one = literal(a[1]);
        const other = literal(a[2]);
        key = one !== null && other !== null ? `${one}|${other}` : null;
      } else if (a[0] && ts.isConditionalExpression(a[0]) && literal(a[0].whenTrue) !== null && literal(a[0].whenFalse) !== null) {
        // `t(cond ? 'one text' : 'another text')`: both branches are texts of the code
        for (const branch of [a[0].whenTrue, a[0].whenFalse])
          found.push({
            key: literal(branch)!,
            at,
            kind,
            docs: rel.startsWith('features/developers/docs/'),
            staff: rel.startsWith('features/admin/') || rel.startsWith('features/meet/'),
          });
        ts.forEachChild(n, visit);
        return;
      } else key = literal(a[0]);
      // A lookup in a table of labels (`t(LABELS[status])`, `t(step.label)`, `t(title)`) is fine: the table's texts are marked with msg(). What cannot work is a
      // sentence BUILT at run time (a template with ${…} or a concatenation): it can never be extracted.
      const built = (n: ts.Node | undefined): boolean =>
        !!n &&
        (ts.isTemplateExpression(n) ||
          (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) ||
          (ts.isParenthesizedExpression(n) && built(n.expression)));
      if (key === null && kind !== 'tn' && kind !== 'tc' && !built(a[0])) {
        ts.forEachChild(n, visit); // a lookup (`t(LABELS[x])`): nothing to extract here, but the arguments may hold more texts
        return;
      }
      if (key === null) {
        if (!ignored)
          problems.push(
            `${at}  ${kind}(…) is built at run time and cannot be extracted: use a literal text, {placeholders}, or msg('…') for a table of labels (or // i18n-ignore)`,
          );
      } else
        found.push({
          key,
          at,
          kind,
          docs: rel.startsWith('features/developers/docs/'),
          staff: rel.startsWith('features/admin/') || rel.startsWith('features/meet/'),
        });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

const keys = new Map<string, Found>();
for (const f of found) {
  const seen = keys.get(f.key);
  if (!seen) keys.set(f.key, { ...f });
  else {
    if (f.docs) seen.docs = true; // a text used in the documentation AND elsewhere counts as used by the documentation
    if (!f.staff) {
      seen.staff = false; // used outside the staff console too: it must be in the app's catalogue
      seen.at = f.at;
    }
  }
}

const placeholders = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1]!)
    .sort()
    .join(',');
const tags = (s: string) =>
  [...s.matchAll(/<(\w+)>/g)]
    .map((m) => m[1]!)
    .sort()
    .join(',');

const locales = readdirSync(join(src, 'i18n')).filter((n) => statSync(join(src, 'i18n', n)).isDirectory());
let total = 0;
const allEntryKeys = new Set<string>();
for (const locale of locales) {
  const dir = join(src, 'i18n', locale);
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'index.ts' && f !== 'docs.ts');
  const entries = new Map<string, { value: string; file: string }>();
  const appKeys = new Set<string>(); // the entries of the app's catalogue (not the staff one): what every screen but the staff console can use
  const adminDir = join(dir, 'admin');
  const adminFiles = (() => {
    try {
      return readdirSync(adminDir).filter((f) => f.endsWith('.ts') && f !== 'index.ts');
    } catch {
      return [];
    }
  })();
  for (const f of [...files, ...adminFiles.map((a) => `admin/${a}`)]) {
    const mod = (await import(pathToFileURL(join(dir, f)).href)) as { default: Record<string, string> };
    for (const [k, v] of Object.entries(mod.default)) {
      const prior = entries.get(k);
      if (prior && prior.value !== v)
        problems.push(
          `[${locale}] ${f}: "${k.slice(0, 60)}" is also in ${prior.file} with a DIFFERENT translation (the same text must read the same everywhere: keep it in ONE file, ui.ts for common words)`,
        );
      entries.set(k, { value: v, file: f });
      if (!f.startsWith('admin/')) appKeys.add(k);
    }
  }
  const chromeFile = join(dir, 'docs', 'chrome.ts');
  const chrome = new Map<string, string>();
  try {
    const mod = (await import(pathToFileURL(chromeFile).href)) as { default: Record<string, string> };
    for (const [k, v] of Object.entries(mod.default)) chrome.set(k, v);
  } catch {
    /* a language without documentation catalogue */
  }
  const shown = (k: string) => JSON.stringify(k.replace(CONTEXT, ' ⟨ctx⟩ ').slice(0, 70));
  for (const [k, f] of keys) {
    const e = entries.get(k) ?? (f.docs && chrome.has(k) ? { value: chrome.get(k)!, file: 'docs/chrome.ts' } : undefined);
    if (!e) {
      problems.push(`[${locale}] missing ${shown(k)}  (${f.at})`);
      continue;
    }
    if (!f.staff && !appKeys.has(k) && !(f.docs && chrome.has(k)))
      problems.push(
        `[${locale}] ${shown(k)} is used outside the staff console (${f.at}) but is only in the STAFF catalogue (${e.file}): people who are not in /admin never load it, so they would see English. Add it to the app's catalogue.`,
      );
    if (e.value.trim() === '') problems.push(`[${locale}] ${e.file}: empty translation for ${shown(k)}`);
    if (f.kind === 'tn') {
      const forms = e.value.split('|');
      const eng = k.split('|');
      if (forms.length !== 2) problems.push(`[${locale}] ${e.file}: plural ${shown(k)} needs exactly 2 forms separated by "|"`);
      forms.forEach(
        (form, i) =>
          placeholders(form) !== placeholders(eng[i] ?? '') &&
          problems.push(`[${locale}] ${e.file}: placeholders differ in plural form ${i + 1} of ${shown(k)}`),
      );
    } else {
      const source = k.includes(CONTEXT) ? k.split(CONTEXT)[1]! : k;
      if (placeholders(e.value) !== placeholders(source))
        problems.push(
          `[${locale}] ${e.file}: placeholders differ for ${shown(k)}  (English {${placeholders(source)}} vs {${placeholders(e.value)}})`,
        );
      if (f.kind === 'rich' && tags(e.value) !== tags(source)) problems.push(`[${locale}] ${e.file}: <tags> differ for ${shown(k)}`);
    }
  }
  for (const [k, e] of entries)
    if (!only.length && !keys.has(k) && e.file !== 'messages.ts') problems.push(`[${locale}] ${e.file}: unused entry ${shown(k)}`);
  if (!only.length)
    for (const k of chrome.keys())
      if (!keys.has(k) || !keys.get(k)!.docs) problems.push(`[${locale}] docs/chrome.ts: unused entry ${shown(k)}`);
  total += entries.size + chrome.size;
  for (const k of [...entries.keys(), ...chrome.keys()]) allEntryKeys.add(k);
  console.log(
    `[${locale}] ${entries.size} entries, ${[...keys.keys()].filter((k) => entries.has(k) || chrome.has(k)).length}/${keys.size} texts of the code translated`,
  );
}

const jsonOut = process.argv.find((a) => a.startsWith('--json='))?.slice(7);
if (jsonOut) {
  const miss = [...keys].filter(([k]) => !allEntryKeys.has(k)).map(([k, f]) => ({ key: k, kind: f.kind, at: f.at }));
  (await import('node:fs')).writeFileSync(jsonOut, JSON.stringify(miss, null, 1));
}
if (problems.length) {
  console.error(
    `\n${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems
      .slice(0, process.argv.includes('--all') ? problems.length : 200)
      .map((p) => `  ${p}`)
      .join('\n')}${problems.length > 200 && !process.argv.includes('--all') ? `\n  … and ${problems.length - 200} more` : ''}`,
  );
  process.exit(1);
}
console.log(`i18n: ${keys.size} texts in the code, ${total} catalogue entries, no problems.`);
