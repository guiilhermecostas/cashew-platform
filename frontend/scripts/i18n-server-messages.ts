/**
 * The guard of the texts that come FROM THE SERVER (ADR-0028):  `npm run i18n:check-server`
 *
 * The API answers in English with stable error codes; the web app translates the message where `ApiError` is created (`tServer`: an exact entry, or an
 * entry with `{placeholders}` matched against the message). That only works if `src/i18n/pt-BR/messages.ts` has an entry for EVERY message a person can
 * receive. This script finds them in the source, with the TypeScript compiler, and fails when one is missing:
 *
 *   backend/src   `new AppError(code, message, …, fields)`, `Errors.*(message)`, `Errors.validation(message, fields)`, `new GatewayError(kind, message)`,
 *                 the functions that pass their argument on to `AppError` (`stateConflict(message)`), and error envelopes `{ error: { message } }`;
 *   shared/src    the messages of the validation schemas (`.min(1, 'text')`, `.email('text')`, `.regex(re, 'text')`, `.refine(fn, 'text')`, `message: 'text'`,
 *                 `required_error`, `invalid_type_error`).
 *
 * A message with a value in it (`Try again in ${minutes} minutes`) becomes an entry whose key has `{placeholders}` where the values go; a conditional part
 * (`${n === 1 ? '' : 's'}`) becomes one entry per wording. The placeholder names are fixed by `nameOf()` below: `--list` prints every key the guard expects.
 *
 *   npm run i18n:check-server                 fails on a message with no entry (file:line), an entry whose placeholders differ, and a message built at run time
 *   npm run i18n:check-server -- --list       prints every message the guard found, with where
 *
 * Messages that never reach a person (start-up errors, the staff console, the command line, payloads that are data) are listed in `EXEMPT` with the reason.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const listOnly = process.argv.includes('--list');

/** Folders (and files) whose messages do not reach a person who uses the dashboard, with the reason. Matched against the path from the repository root. */
const EXEMPT_PATHS: [RegExp, string][] = [
  [/^backend\/src\/modules\/admin\//, 'the staff console is English-only (ADR-0028)'],
  [/^backend\/src\/modules\/acquirer\//, 'provider keys are managed in the staff console only'],
  [/^backend\/src\/modules\/campaigns\/(service|routes|worker)\.ts$/, 'campaigns are composed in the staff console only'],
  [/^backend\/src\/(dev|scripts|config)\//, 'development tools, the command line and start-up checks'],
  [/^backend\/src\/modules\/dev\//, 'development routes, not registered in production'],
  [
    /^backend\/src\/lib\/(mailbox|smtp-mailer|mailer|logger|redact|audit|audit-verifier|retention|keyring|crypto|peppers|threadpool|argon-gate)\.ts$/,
    'internal infrastructure: never sent to a person',
  ],
  [/^backend\/src\/db\//, 'database layer'],
  [/^backend\/src\/modules\/webhooks\/(events|samples|ssrf|sender|response)\.ts$/, 'event payload content and egress internals'],
  [/^backend\/src\/modules\/privacy\//, 'operator tools (data export / erasure) run from the command line'],
  [/^backend\/src\/lib\/[\w-]*mails?\.ts$/, 'e-mail templates are not API messages'],
  [
    /^backend\/src\/modules\/gateway\/(stripe|sandbox|registry|mbway\/eaglepay|mbway\/types)\.ts$/,
    'provider adapters: their errors are mapped to the messages of the checkout routes',
  ],
];
/** Single messages that never reach a person, by exact text. */
const EXEMPT_TEXT = new Map<string, string>([]);
/**
 * Functions whose RETURNED text ends up as an error message at the places that call them (`const problem = passwordProblem(…); throw new AppError(…, problem)`):
 * every text they can return is collected from the source instead.
 */
const RETURN_SOURCES: [file: string, fn: string][] = [
  ['backend/src/lib/password.ts', 'passwordProblem'],
  ['shared/src/kyc-countries.ts', 'validateUpload'],
];
/** Names that, passed as the message, carry a text collected somewhere else (a return source above, or a validation message of a shared schema). */
const COVERED_ELSEWHERE = new Set(['problem', 'phone', 'tax']);

interface Hit {
  key: string;
  at: string;
}
const hits: Hit[] = [];
const problems: string[] = [];
const dynamic: string[] = [];

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === 'node_modules' || name === 'dist') continue;
      yield* walk(p);
    } else if (/\.ts$/.test(name) && !/\.(test|d)\.ts$/.test(name)) yield p;
  }
}

// ── turning an expression into the message(s) it can produce ────────────────────────────────────────────────────────
const SKIP_NAMES = new Set(['Math', 'Number', 'String', 'Date', 'JSON', 'Object', 'Array', 'Intl', 'this']);
/** The placeholder name of a value: the identifier, the property, or the first meaningful name inside; `n` when there is none. */
function nameOf(e: ts.Expression): string {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  if (ts.isNonNullExpression(e) || ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) return nameOf(e.expression);
  let found = 'n';
  const visit = (n: ts.Node): void => {
    if (found !== 'n') return;
    if (ts.isIdentifier(n) && !SKIP_NAMES.has(n.text) && !/^(ceil|floor|round|max|min|abs|toFixed|toString)$/.test(n.text)) found = n.text;
    else ts.forEachChild(n, visit);
  };
  visit(e);
  return found;
}

type Variants = string[] | null; // null = cannot be resolved
/** While a call of a "template wrapper" is being expanded: the words the wrapper's parameter can take (`tooMany('for this payment link')`). */
let substitution: Map<string, string[]> | null = null;
/** Top-level constants of all the scanned files (a message kept in `shared` and used in `backend`). */
const constants = new Map<string, { init: ts.Expression; sf: ts.SourceFile }>();
const cross = (a: string[], b: string[]): string[] => a.flatMap((x) => b.map((y) => x + y));

function resolve(e: ts.Expression, sf: ts.SourceFile, used: Map<string, number>, depth = 0): Variants {
  if (depth > 6) return null;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e))
    return resolve(e.expression, sf, used, depth + 1);
  if (ts.isConditionalExpression(e)) {
    const a = resolve(e.whenTrue, sf, used, depth + 1);
    const b = resolve(e.whenFalse, sf, used, depth + 1);
    return a && b ? [...a, ...b] : null;
  }
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const l = resolve(e.left, sf, used, depth + 1) ?? [`{${unique(nameOf(e.left), used)}}`];
    const r = resolve(e.right, sf, used, depth + 1) ?? [`{${unique(nameOf(e.right), used)}}`];
    return cross(l, r);
  }
  if (
    ts.isBinaryExpression(e) &&
    (e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || e.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  ) {
    const right = resolve(e.right, sf, used, depth + 1);
    const left = resolve(e.left, sf, used, depth + 1);
    return right ? [...(left ?? []), ...right] : null;
  }
  if (ts.isTemplateExpression(e)) {
    let out = [e.head.text];
    for (const span of e.templateSpans) {
      // a value that is only one of a few words (a conditional of literals) gives one wording each; any other value is a placeholder
      const words =
        ts.isIdentifier(span.expression) && substitution?.has(span.expression.text)
          ? substitution.get(span.expression.text)!
          : ts.isConditionalExpression(span.expression)
            ? resolve(span.expression, sf, used, depth + 1)
            : ts.isIdentifier(span.expression)
              ? localText(span.expression, sf, used, depth)
              : null;
      out = cross(out, words ?? [`{${unique(nameOf(span.expression), used)}}`]);
      out = out.map((o) => o + span.literal.text);
    }
    return out;
  }
  if (ts.isIdentifier(e)) {
    // a constant of the same file, or a top-level constant of another scanned file
    let value: ts.Expression | undefined;
    const visit = (n: ts.Node): void => {
      if (value) return;
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === e.text && n.initializer) value = n.initializer;
      else ts.forEachChild(n, visit);
    };
    visit(sf);
    if (value) return resolve(value, sf, used, depth + 1);
    const global = constants.get(e.text);
    return global ? resolve(global.init, global.sf, used, depth + 1) : null;
  }
  return null;
}
/** A value that is a constant text declared in the same function (`const message = \`The minimum is ${x}\`; … \`${message}.\``): its wording is part of the message. */
function localText(id: ts.Identifier, sf: ts.SourceFile, used: Map<string, number>, depth: number): Variants {
  for (let n: ts.Node | undefined = id.parent; n; n = n.parent) {
    if (!(ts.isBlock(n) || ts.isSourceFile(n))) continue;
    for (const st of n.statements) {
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations)
        if (
          ts.isIdentifier(d.name) &&
          d.name.text === id.text &&
          d.initializer &&
          (ts.isTemplateExpression(d.initializer) || ts.isStringLiteral(d.initializer))
        )
          return resolve(d.initializer, sf, used, depth + 1);
    }
    if (ts.isSourceFile(n)) break;
  }
  return null;
}
const unique = (name: string, used: Map<string, number>): string => {
  const n = (used.get(name) ?? 0) + 1;
  used.set(name, n);
  return n === 1 ? name : `${name}${n}`;
};

// ── finding the places where a message is written ───────────────────────────────────────────────────────────────────
/** Functions that hand one of their parameters to AppError as the message: name → index of that parameter. Found in a first pass over all the files. */
const wrappers = new Map<string, number>([
  ['Errors.unauthorized', 0],
  ['Errors.forbidden', 0],
  ['Errors.notFound', 0],
  ['Errors.conflict', 0],
  ['Errors.validation', 0],
]);

const calleeName = (e: ts.Expression): string | null =>
  ts.isIdentifier(e)
    ? e.text
    : ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression)
      ? `${e.expression.text}.${e.name.text}`
      : null;

const fileWrappers = new Map<string, Map<string, number>>();
/** Functions that put their parameter INSIDE the message (`const tooMany = (what) => new AppError(…, \`Too many requests ${what}.\`)`): expanded at each call. */
const templateWrappers = new Map<string, { index: number; param: string; template: ts.Expression; sf: ts.SourceFile }>();
const defaults: { sf: ts.SourceFile; e: ts.Expression }[] = [];
function findWrappers(sf: ts.SourceFile): void {
  const local = new Map<string, number>();
  fileWrappers.set(sf.fileName, local);
  const consider = (name: string, fn: ts.FunctionLikeDeclaration) => {
    const params = fn.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : ''));
    const found = () => {
      // the text used when the caller gives none (`Errors.unauthorized()`): it is a message too
      fn.parameters.forEach((p, i) => {
        if (
          p.initializer &&
          (ts.isStringLiteral(p.initializer) || ts.isNoSubstitutionTemplateLiteral(p.initializer)) &&
          local.get(name) === i
        )
          defaults.push({ sf, e: p.initializer });
      });
    };
    const visit = (n: ts.Node): void => {
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && ['AppError', 'GatewayError'].includes(n.expression.text)) {
        const arg = n.arguments?.[1];
        if (arg && ts.isIdentifier(arg) && params.includes(arg.text)) local.set(name, params.indexOf(arg.text));
        if (arg && ts.isTemplateExpression(arg))
          for (const span of arg.templateSpans)
            if (ts.isIdentifier(span.expression) && params.includes(span.expression.text))
              templateWrappers.set(`${sf.fileName}:${name}`, {
                index: params.indexOf(span.expression.text),
                param: span.expression.text,
                template: arg,
                sf,
              });
      }
      ts.forEachChild(n, visit);
    };
    if (fn.body) visit(fn.body);
    found();
  };
  const visit = (n: ts.Node): void => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))
    )
      consider(n.name.text, n.initializer);
    else if (
      ts.isPropertyAssignment(n) &&
      ts.isIdentifier(n.name) &&
      ts.isArrowFunction(n.initializer) &&
      ts.isObjectLiteralExpression(n.parent) &&
      ts.isVariableDeclaration(n.parent.parent) &&
      ts.isIdentifier(n.parent.parent.name) &&
      n.parent.parent.name.text === 'Errors'
    )
      consider(`Errors.${n.name.text}`, n.initializer);
    else if (ts.isFunctionDeclaration(n) && n.name) consider(n.name.text, n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

/** String values of an object literal (the `fields` of an error, or `{ message }`), one hit each. */
function objectValues(o: ts.ObjectLiteralExpression): ts.Expression[] {
  return o.properties.filter(ts.isPropertyAssignment).map((p) => p.initializer);
}

const ZOD_FIRST = new Set([
  'email',
  'url',
  'int',
  'positive',
  'negative',
  'nonnegative',
  'nonpositive',
  'nonempty',
  'finite',
  'datetime',
  'uuid',
  'cuid',
  'ip',
  'trim',
]);
const ZOD_SECOND = new Set([
  'min',
  'max',
  'length',
  'gte',
  'lte',
  'gt',
  'lt',
  'multipleOf',
  'regex',
  'refine',
  'superRefine',
  'custom',
  'startsWith',
  'endsWith',
  'includes',
  'array',
]);

type Area = 'backend' | 'shared' | 'frontend';
function scan(file: string, area: Area): void {
  const rel = relative(repo, file).split(sep).join('/');
  if (EXEMPT_PATHS.some(([re]) => re.test(rel))) return;
  const text = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const record = (e: ts.Expression, how: string) => {
    const { line } = sf.getLineAndCharacterOfPosition(e.getStart());
    const at = `${rel}:${line + 1}`;
    const lines = text.split('\n');
    if (/i18n-server-ignore/.test(lines[line] ?? '') || /i18n-server-ignore/.test(lines[line - 1] ?? '')) return;
    // the definition of a template wrapper: its messages are the ones at its calls
    if (ts.isTemplateExpression(e) && [...templateWrappers.values()].some((w) => w.sf.fileName === sf.fileName && w.template.pos === e.pos))
      return;
    const v = resolve(e, sf, new Map());
    if (!v) {
      // a message that is only a pass-through of a parameter inside a wrapper is checked where the wrapper is CALLED
      if (ts.isIdentifier(e) && inWrapperParam(e)) return;
      if (ts.isIdentifier(e) && COVERED_ELSEWHERE.has(e.text)) return;
      if (ts.isNewExpression(e) || ts.isCallExpression(e)) return; // an Error object passed along, not a message
      dynamic.push(`${at}  ${how}: built at run time (${e.getText(sf).slice(0, 60)}): use a literal, or a template with simple values`);
      return;
    }
    for (const key of v) if (!EXEMPT_TEXT.has(key)) hits.push({ key, at });
  };
  const inWrapperParam = (id: ts.Identifier): boolean => {
    let n: ts.Node | undefined = id.parent;
    while (n) {
      if (ts.isFunctionLike(n))
        return (n as ts.FunctionLikeDeclaration).parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === id.text);
      n = n.parent;
    }
    return false;
  };

  const visit = (n: ts.Node): void => {
    if (area === 'frontend') {
      // the messages the web app itself puts in an ApiError (no connection, an upload that failed…)
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'ApiError' && n.arguments?.[2])
        record(n.arguments[2], 'ApiError');
    }
    if (area === 'backend') {
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && ['AppError', 'GatewayError'].includes(n.expression.text)) {
        const a = n.arguments ?? [];
        if (a[1]) record(a[1], n.expression.text);
        const fields = n.expression.text === 'AppError' ? a[3] : undefined;
        if (fields && ts.isObjectLiteralExpression(fields)) for (const v of objectValues(fields)) record(v, 'field message');
      }
      if (ts.isCallExpression(n)) {
        const name = calleeName(n.expression);
        const idx = name ? (wrappers.get(name) ?? fileWrappers.get(sf.fileName)?.get(name)) : undefined;
        if (name && idx !== undefined && n.arguments[idx]) record(n.arguments[idx]!, name);
        const tw = name ? templateWrappers.get(`${sf.fileName}:${name}`) : undefined;
        const word = tw ? n.arguments[tw.index] : undefined;
        if (tw && word && (ts.isStringLiteral(word) || ts.isNoSubstitutionTemplateLiteral(word))) {
          substitution = new Map([[tw.param, [word.text]]]);
          const v = resolve(tw.template, tw.sf, new Map());
          substitution = null;
          const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
          if (v) for (const key of v) hits.push({ key, at: `${rel}:${line + 1}` });
        }
        if (name === 'Errors.validation' && n.arguments[1] && ts.isObjectLiteralExpression(n.arguments[1]!))
          for (const v of objectValues(n.arguments[1] as ts.ObjectLiteralExpression)) record(v, 'field message');
        // a wrapper that takes the fields object itself (a function whose 2nd argument is such an object): any call with an object literal of strings that is named `fields`
      }
      // the error envelope written by hand: { error: { code, message } }
      if (ts.isObjectLiteralExpression(n)) {
        const has = (k: string) => n.properties.some((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === k);
        if (has('code') && has('message'))
          for (const p of n.properties)
            if (
              ts.isPropertyAssignment(p) &&
              ts.isIdentifier(p.name) &&
              p.name.text === 'message' &&
              (ts.isStringLiteral(p.initializer) || ts.isTemplateExpression(p.initializer))
            )
              record(p.initializer, 'error envelope');
      }
    }
    if (area !== 'frontend') {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const m = n.expression.name.text;
        const a = n.arguments;
        const at = ZOD_FIRST.has(m) ? 0 : ZOD_SECOND.has(m) ? 1 : -1;
        const arg = at >= 0 ? a[at] : undefined;
        if (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg) || ts.isTemplateExpression(arg)))
          record(arg, `.${m}()`);
        if (arg && ts.isObjectLiteralExpression(arg))
          for (const p of arg.properties)
            if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'message')
              record(p.initializer, `.${m}({ message })`);
      }
      if (
        ts.isPropertyAssignment(n) &&
        ts.isIdentifier(n.name) &&
        ['message', 'required_error', 'invalid_type_error'].includes(n.name.text)
      ) {
        const v = n.initializer;
        if (ts.isStringLiteral(v) || ts.isNoSubstitutionTemplateLiteral(v) || ts.isTemplateExpression(v)) record(v, n.name.text);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

// ── run ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const files: (readonly [string, Area])[] = [
  ...[...walk(join(repo, 'frontend/src'))]
    .filter((f) => !/\/(features\/admin|i18n|test)\//.test(f.split(sep).join('/')) && !/(^|\/)admin\.tsx?$/.test(f))
    .map((f) => [f, 'frontend'] as const),
  ...[...walk(join(repo, 'backend/src'))].map((f) => [f, 'backend'] as const),
  ...[...walk(join(repo, 'shared/src'))].map((f) => [f, 'shared'] as const),
];
const parsed = new Map<string, ts.SourceFile>();
for (const [f] of files) {
  const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
  parsed.set(f, sf);
  findWrappers(sf);
  for (const st of sf.statements)
    if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations)
        if (ts.isIdentifier(d.name) && d.initializer && !constants.has(d.name.text))
          constants.set(d.name.text, { init: d.initializer, sf });
}
/** Every text a listed function can return (its `return` statements and an arrow function's expression body). */
for (const [rel, fn] of RETURN_SOURCES) {
  const f = join(repo, rel);
  const sf = parsed.get(f);
  if (!sf) {
    problems.push(`return source ${rel} not found`);
    continue;
  }
  let body: ts.Node | undefined;
  const find = (n: ts.Node): void => {
    if (body) return;
    if (ts.isFunctionDeclaration(n) && n.name?.text === fn) body = n.body;
    else if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.name.text === fn &&
      n.initializer &&
      (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))
    )
      body = n.initializer.body;
    else ts.forEachChild(n, find);
  };
  find(sf);
  if (!body) {
    problems.push(`return source ${fn} not found in ${rel}`);
    continue;
  }
  const take = (e: ts.Expression) => {
    const v = resolve(e, sf, new Map());
    const { line } = sf.getLineAndCharacterOfPosition(e.getStart());
    if (v) for (const key of v) hits.push({ key, at: `${rel}:${line + 1}` });
  };
  if (!ts.isBlock(body)) take(body as ts.Expression);
  else {
    const visit = (n: ts.Node): void => {
      if (ts.isReturnStatement(n) && n.expression && !ts.isIdentifier(n.expression) && !(n.expression.kind === ts.SyntaxKind.NullKeyword))
        take(n.expression);
      if (!ts.isFunctionLike(n) || n === body) ts.forEachChild(n, visit);
    };
    visit(body);
  }
}
for (const [f, area] of files) scan(f, area);

for (const d of defaults) {
  const v = resolve(d.e, d.sf, new Map());
  const { line } = d.sf.getLineAndCharacterOfPosition(d.e.getStart());
  if (v) for (const key of v) hits.push({ key, at: `${relative(repo, d.sf.fileName).split(sep).join('/')}:${line + 1}` });
}
const keys = new Map<string, string>();
for (const h of hits) if (!keys.has(h.key)) keys.set(h.key, h.at);

if (listOnly) {
  for (const [k, at] of [...keys].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`${at}\t${JSON.stringify(k)}`);
  if (dynamic.length) console.error(`\n${dynamic.length} built at run time:\n${dynamic.map((d) => `  ${d}`).join('\n')}`);
  console.error(`\n${keys.size} messages found.`);
  process.exit(0);
}

const catalogue = (
  (await import(pathToFileURL(join(repo, 'frontend/src/i18n/pt-BR/messages.ts')).href)) as { default: Record<string, string> }
).default;
const placeholders = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1]!)
    .sort()
    .join(',');

for (const [key, at] of keys) {
  const e = catalogue[key];
  if (e === undefined) problems.push(`missing ${JSON.stringify(key.slice(0, 90))}  (${at})`);
  else if (e.trim() === '') problems.push(`empty translation for ${JSON.stringify(key.slice(0, 90))}`);
  else if (placeholders(e) !== placeholders(key))
    problems.push(`placeholders differ for ${JSON.stringify(key.slice(0, 90))}  (English {${placeholders(key)}} vs {${placeholders(e)}})`);
}
problems.push(...dynamic);

if (problems.length) {
  console.error(
    `\n${problems.length} problem${problems.length === 1 ? '' : 's'} in the server texts:\n${problems
      .slice(0, 200)
      .map((p) => `  ${p}`)
      .join(
        '\n',
      )}${problems.length > 200 ? `\n  … and ${problems.length - 200} more` : ''}\n\nAdd the English text (copied from the source) to frontend/src/i18n/pt-BR/messages.ts; \`npm run i18n:check-server -- --list\` prints every key expected.`,
  );
  process.exit(1);
}
console.log(
  `i18n server texts: ${keys.size} messages in the API and shared schemas, all translated (${Object.keys(catalogue).length} entries).`,
);
