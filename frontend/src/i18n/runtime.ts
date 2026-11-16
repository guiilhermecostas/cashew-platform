import { createElement, Fragment, type ReactNode } from 'react';
import { DEFAULT_LOCALE, localeInfo, type LocaleCode } from './locales';

/**
 * The translation runtime (ADR-0028): tiny, synchronous, and free for English.
 *
 *  - The KEY is the English text itself, so the code reads as it always did and a missing translation shows English, never a blank or a key.
 *  - `t('Hello, {name}', { name })`: `{name}` is replaced by plain TEXT. Nothing is ever interpreted as HTML.
 *  - `tn(n, '{n} payment', '{n} payments')`: the form is chosen with Intl.PluralRules of the language; `{n}` is the formatted number.
 *  - `tc('status', 'Open')`: the same English word with another meaning gets its own entry (the context is part of the key).
 *  - `rich('Read the <link>guide</link>', { link: (c) => <a>{c}</a> })`: markup comes from the CODE, never from the catalogue text.
 *  - `msg('text')` only marks a string for the extraction check (a table of labels used later as `t(LABELS[x])`); it returns the text unchanged.
 * The language is module state, set by the provider before the tree renders, and the tree is re-created when it changes: components call `t` directly,
 * with no hook, so conversions stay a one-line change and no component can be left showing the old language.
 */
export type Catalogue = Readonly<Record<string, string>>;

let locale: LocaleCode = DEFAULT_LOCALE;
let catalogue: Catalogue = {};
/** Named parts that win over the app's texts for the screens that own them (the documentation says "Response" and "Description" its own way). */
const layers = new Map<string, Catalogue>();
/** The entries that are texts of the SERVER. Only they are matched as patterns; null (tests that pass their own catalogue) allows every entry. */
let serverKeys: ReadonlySet<string> | null = null;
const loaded = new Map<string, Catalogue>(); // by namespace

export const currentLocale = (): LocaleCode => locale;

/** Switches the runtime. Called by the provider (and by tests) once the catalogues of the language are in memory. */
export function activate(next: LocaleCode, catalogues: readonly Catalogue[], server?: Iterable<string>): void {
  serverKeys = server ? new Set(server) : null;
  locale = next;
  catalogue = Object.assign({}, ...catalogues);
  loaded.clear();
  layers.clear();
  plural = null;
  patterns = null;
}
/** Registers (or, with null, removes) a layer for the active language. Switching language drops every layer. */
export function setLayer(name: string, c: Catalogue | null): void {
  if (c) layers.set(name, c);
  else layers.delete(name);
}
/**
 * Adds a catalogue to the active language (an on-demand part, such as the documentation). What the language already has WINS: a part loaded later can add
 * texts, never change how the rest of the app says something it already says (the documentation's "Description" must not rename the app's).
 */
export function extend(c: Catalogue): void {
  catalogue = { ...c, ...catalogue };
  patterns = null;
}

const CONTEXT = '\u0004';
const PLACEHOLDER = /\{(\w+)\}/g;
/** A copy WITHOUT the global flag: `.test()` on a global regex remembers where it stopped and skips every other entry. */
const HAS_PLACEHOLDER = /\{\w+\}/;

const interpolate = (text: string, params?: Readonly<Record<string, string | number>>): string =>
  params ? text.replace(PLACEHOLDER, (m, k: string) => (k in params ? String(params[k]) : m)) : text;

export type Params = Readonly<Record<string, string | number>>;

/** Translate an English text. Unknown text (or English) comes back unchanged. */
export function t(source: string, params?: Params): string {
  return interpolate(catalogue[source] ?? source, params);
}
/** Like `t`, but the named layer is asked first (a screen that owns its wording), then the app's catalogue, then English. */
export function tIn(layer: string, source: string, params?: Params): string {
  return interpolate(layers.get(layer)?.[source] ?? catalogue[source] ?? source, params);
}
/** Translate with a context (the same English word, another meaning). */
export function tc(context: string, source: string, params?: Params): string {
  return interpolate(catalogue[`${context}${CONTEXT}${source}`] ?? source, params);
}
/** Marks a string for the extraction check without translating it now. */
export const msg = (source: string): string => source;

let plural: Intl.PluralRules | null = null;
/** A count: `one` and `other` are the English forms; the catalogue entry for `one|other` holds the forms of the language, separated by `|`. */
export function tn(n: number, one: string, other: string, params?: Params): string {
  const entry = catalogue[`${one}|${other}`];
  const forms = entry ? entry.split('|') : [one, other];
  plural ??= new Intl.PluralRules(locale);
  const form = plural.select(n) === 'one' ? forms[0]! : (forms[1] ?? forms[0]!);
  return interpolate(form, { n: new Intl.NumberFormat(localeInfo(locale).number).format(n), ...params });
}

interface Pattern {
  re: RegExp;
  names: string[];
  out: string;
  /** How much of the English text is fixed (not a value): the more, the more specific the entry. */
  fixed: number;
}
let patterns: Pattern[] | null = null;
const buildPatterns = (): Pattern[] =>
  Object.entries(catalogue)
    .filter(([k]) => (!serverKeys || serverKeys.has(k)) && HAS_PLACEHOLDER.test(k) && !k.includes(CONTEXT) && !k.includes('|'))
    .map(([k, out]) => {
      const names: string[] = [];
      const source = k
        .split(/(\{\w+\})/)
        .map((part) => {
          const m = /^\{(\w+)\}$/.exec(part);
          if (!m) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          names.push(m[1]!);
          return '(.+?)';
        })
        .join('');
      return { re: new RegExp(`^${source}$`), names, out, fixed: k.replace(/\{\w+\}/g, '').length };
    })
    // The most specific entry first: `Type {x}` must not capture `Type FULL ACCESS to give full access.`, which has an entry of its own.
    .sort((a, b) => b.fixed - a.fixed);
/**
 * Text that comes FROM THE SERVER (an error message): looked up exactly, and when it carries values (`Try again in 5 minutes.`) matched against the
 * catalogue entries that have placeholders (`Try again in {n} minutes.`). Anything else stays as the server wrote it (English).
 */
export function tServer(text: string): string {
  const hit = catalogue[text];
  if (hit !== undefined) return hit;
  if (locale === DEFAULT_LOCALE) return text;
  patterns ??= buildPatterns();
  for (const p of patterns) {
    const m = p.re.exec(text);
    if (m) return p.out.replace(PLACEHOLDER, (x, k: string) => m[p.names.indexOf(k) + 1] ?? x);
  }
  return text;
}

const TAG = /<(\w+)>([\s\S]*?)<\/\1>/g;
/** A sentence with a few marked parts (`<link>…</link>`, `<b>…</b>`): the CODE decides what each part becomes. Parts cannot be nested. */
export function rich(source: string, parts: Readonly<Record<string, (children: string) => ReactNode>>, params?: Params): ReactNode {
  const text = interpolate(catalogue[source] ?? source, params);
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(TAG)) {
    const [whole, name, inner] = m as unknown as [string, string, string];
    if (m.index! > last) out.push(text.slice(last, m.index));
    const make = parts[name];
    out.push(make ? createElement(Fragment, { key: i++ }, make(inner)) : inner); // an unknown tag is shown as its text, never as markup
    last = m.index! + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out.length === 1 ? out[0] : createElement(Fragment, null, ...out);
}

/** For tests and diagnostics: is there an entry for this English text in the active language? */
export const hasTranslation = (source: string): boolean => source in catalogue;
