import { TEST_CARDS, TEST_CARD_HELP } from '@cashew/shared';
import { BUILDERS, BUILDER_MESSAGES } from './builders';
import { ACCEPT_OPTIONS, REGIONS } from './choose';
import {
  FLOW_DESCRIPTION,
  FLOW_NOTE,
  FLOW_STEPS,
  MBWAY_FLOW_DESCRIPTION,
  MBWAY_FLOW_NOTE,
  MBWAY_FLOW_STEPS,
  PIX_FLOW_DESCRIPTION,
  PIX_FLOW_NOTE,
  PIX_FLOW_STEPS,
  PIX_STATES_DESCRIPTION,
  PIX_STATES_NOTE,
  PIX_STATE_BRANCHES,
  PIX_STATE_STEPS,
} from './flow';
import type { Block, DocSection } from './model';
import { buildDocTree } from './tree';

/**
 * Every piece of PROSE of the documentation, as the English text the renderer asks the translator for (ADR-0028). Pure data: the tests compare it with the
 * Brazilian Portuguese catalogue, and the renderer applies `t()` to exactly these strings (see `Inline`, `blocks.tsx`, `Render.tsx`).
 *
 * What is NOT prose, and never translated: code blocks and samples, endpoint paths, header names, parameter names and types, event names, error codes,
 * JSON, anything in a `code span`. A string that is only such tokens (an uppercase word, an identifier, a number, a path) is not collected.
 */

/** Removes what is never translated from a text: code spans, link targets, bold markers and placeholders. */
const withoutCode = (s: string): string =>
  s
    .replace(/`[^`]*`/g, ' ')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/[[\]*]/g, ' ')
    .replace(/\{\w+\}/g, ' ');

/**
 * A word that is a token of the API rather than English: UPPERCASE (POST, HMAC, USD), a header name (`Idempotency-Key`), an identifier (snake_case,
 * camelCase, dotted), a path or a URL (it has a slash), or anything with digits.
 */
const isToken = (w: string): boolean =>
  /^[A-Z0-9][A-Z0-9_./:#@+-]*$/.test(w) ||
  /^[A-Z][a-z]+(-[A-Z][a-z]+)+$/.test(w) ||
  /[_./:\\#@=]/.test(w) ||
  /\d/.test(w) ||
  /^[a-z]+[A-Z]/.test(w);

/** True when a text has at least one ordinary word of English outside its code. */
export function isProse(s: string): boolean {
  if (API_VALUES.has(s.trim())) return false;
  return withoutCode(s)
    .split(/\s+/)
    .map((w) => w.replace(/^[,;:!?()"“”‘’…—–]+|[,;:!?()"“”‘’….—–]+$/g, ''))
    .some((w) => /^[A-Za-z][a-z]*(?:['’-][A-Za-z][a-z]*)*$/.test(w) && !isToken(w) && /[a-z]/.test(w));
}

/** Plain words that are VALUES of the API (statuses, currencies, a column named after a field), shown unformatted in a table cell: never translated. */
const API_VALUES = new Set([
  'open',
  'succeeded',
  'failed',
  'refunded',
  'expired',
  'usd',
  'eur',
  'brl',
  'code',
  't',
  'pix',
  'paid',
  'pending',
  'med',
]);

const ALWAYS = new Set<string>();

function addBlock(out: Set<string>, b: Block): void {
  const add = (s: string | undefined) => {
    if (s && isProse(s)) out.add(s);
  };
  switch (b.t) {
    case 'p':
    case 'h3':
      return add(b.text);
    case 'ul':
    case 'mistakes':
      return b.items.forEach(add);
    case 'defs':
      return b.items.forEach(([k, v]) => (add(k), add(v)));
    case 'endpoint':
      add(b.summary);
      return add(b.limit);
    case 'params':
      add(b.caption);
      return b.rows.forEach((r) => (add(r.description), typeof r.required === 'string' && add(r.required)));
    case 'table':
      add(b.caption);
      b.head.forEach(add);
      return b.rows.forEach((r) => r.forEach(add));
    case 'callout':
      add(b.title);
      return add(b.text);
    case 'response':
    case 'request':
    case 'code':
    case 'samples':
      return add(b.caption);
    case 'checklist':
      return b.steps.forEach((s) => (add(s.title), add(s.text), s.link && add(s.link.label)));
    case 'sub':
      return add(b.title);
    case 'chooser':
      for (const r of REGIONS) {
        add(r.label);
        add(r.detail);
      }
      for (const o of ACCEPT_OPTIONS) {
        add(o.label);
        add(o.summary);
        add(o.guide);
        add(o.request.caption);
        for (const [k, v] of o.facts) {
          add(k);
          add(v);
        }
      }
      return;
    case 'cta':
      add(b.text);
      return add(b.link.label);
    default:
      return;
  }
}

/** The prose ONE topic shows: its title and lead, and every block (the group title belongs to the navigation). */
export function topicProse(topic: Pick<DocSection, 'title' | 'lead' | 'blocks'>): string[] {
  const out = new Set<string>();
  for (const s of [topic.title, topic.lead]) if (isProse(s)) out.add(s);
  topic.blocks.forEach((b) => addBlock(out, b));
  return [...out];
}

/** The prose of the whole documentation (content data, the request builders, the flow diagrams, the test cards). */
export function collectDocsText(base = 'https://example.test'): string[] {
  const out = new Set<string>(ALWAYS);
  const add = (s: string | undefined) => {
    if (s && isProse(s)) out.add(s);
  };
  for (const g of buildDocTree(base)) {
    add(g.title);
    for (const t of g.topics) topicProse(t).forEach((x) => out.add(x));
  }
  for (const b of Object.values(BUILDERS)) {
    add(b.title);
    add(b.intro);
    for (const f of b.fields) {
      add(f.label);
      add(f.hint);
      if (f.kind === 'select') f.options.forEach(([, l]) => add(l));
    }
  }
  for (const s of [...FLOW_STEPS, ...MBWAY_FLOW_STEPS, ...PIX_FLOW_STEPS]) {
    add(s.actor);
    add(s.action);
  }
  // the states of a Pix charge are API values (never translated); what each branch says is prose
  for (const s of PIX_STATE_STEPS) add(s.action);
  for (const s of PIX_STATE_BRANCHES) add(s.action);
  [
    FLOW_DESCRIPTION,
    FLOW_NOTE,
    MBWAY_FLOW_DESCRIPTION,
    MBWAY_FLOW_NOTE,
    PIX_FLOW_DESCRIPTION,
    PIX_FLOW_NOTE,
    PIX_STATES_DESCRIPTION,
    PIX_STATES_NOTE,
  ].forEach(add);
  Object.values(BUILDER_MESSAGES).forEach(add);
  TEST_CARDS.forEach((c) => add(c.outcome));
  Object.values(TEST_CARD_HELP).forEach(add);
  return [...out];
}
