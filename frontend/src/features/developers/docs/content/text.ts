import { ACCEPT_OPTIONS, REGIONS } from './choose';
import type { Block, DocSection } from './model';

/** Strips the inline Markdown subset down to plain words (for search). */
export const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '');

const resolve = (c: string | ((b: string) => string), base: string) => (typeof c === 'function' ? c(base) : c);

/**
 * `tx` turns a piece of English prose into the language on screen (the search looks at what the reader SEES). It is applied to prose only: code, paths,
 * headers and event names are searched as they are. The identity function (English) gives exactly the text the search always used.
 */
export type Translate = (prose: string) => string;
const same: Translate = (s) => s;

function blockText(b: Block, base: string, tx: Translate = same): string {
  const p = (s: string) => plain(tx(s));
  switch (b.t) {
    case 'p':
    case 'h3':
      return p(b.text);
    case 'ul':
      return b.items.map(p).join(' ');
    case 'defs':
      return b.items.map(([k, v]) => `${p(k)} ${p(v)}`).join(' ');
    case 'endpoint':
      return `${b.method} ${b.path} ${p(b.summary)}`;
    case 'params':
      return `${tx(b.caption)} ${b.rows.map((r) => `${r.name} ${r.type} ${p(r.description)}`).join(' ')}`;
    case 'table':
      return `${tx(b.caption)} ${b.head.map(tx).join(' ')} ${b.rows.map((r) => r.map(p).join(' ')).join(' ')}`;
    case 'callout':
      return `${p(b.title)} ${p(b.text ?? '')}`;
    case 'mistakes':
      return `common mistakes ${b.items.map(p).join(' ')}`;
    case 'response':
      return `${tx(b.caption)} ${resolve(b.code, base)}`;
    case 'request':
      return `${tx(b.caption)} ${Object.values(b.sample(base)).join(' ')}`;
    case 'code':
      return `${tx(b.caption)} ${b.code}`;
    case 'checklist':
      return b.steps.map((s) => `${tx(s.title)} ${p(s.text)}`).join(' ');
    case 'builder':
      return `request builder playground ${b.id}`;
    case 'samples':
      return `${tx(b.caption)} ${Object.values(b.sample).join(' ')}`;
    case 'sigcalc':
      return 'signature calculator hmac sha256 browser secret timestamp body';
    case 'testcards':
      return 'test cards expiry cvc zip';
    case 'flow':
      return b.kind === 'mbway'
        ? 'flow diagram mb way customer approves in the mb way app'
        : b.kind === 'pix'
          ? 'flow diagram pix customer scans the qr code or pastes the copia e cola code in the bank app'
          : 'flow diagram';
    case 'pixstates':
      return 'pix states pending paid refund_requested refunded med expired mecanismo especial de devolução diagram';
    case 'chooser':
      return `choose what to accept region country currency method ${REGIONS.map((r) => `${p(r.label)} ${p(r.detail)}`).join(' ')} ${ACCEPT_OPTIONS.map(
        (o) => `${p(o.label)} ${p(o.summary)} ${o.currency} ${o.facts.map(([k, v]) => `${p(k)} ${p(v)}`).join(' ')}`,
      ).join(' ')}`;
    case 'sub':
      return tx(b.title);
    case 'cta':
      return `${p(b.text)} ${tx(b.link.label)}`;
    case 'ai':
      return 'use with ai prompt assistant llms.txt llms-full.txt cashew-llm.md';
  }
}

/** Everything a section says, lower-cased, for the search box. */
export const sectionText = (s: DocSection, base: string, tx: Translate = same) =>
  `${tx(s.title)} ${plain(tx(s.lead))} ${s.blocks.map((b) => blockText(b, base, tx)).join(' ')}`.toLowerCase();

/** What each sub-section of a topic says, lower-cased (to tell the reader WHICH part of a topic matched). */
export function subTexts(s: DocSection, base: string, tx: Translate = same): Array<{ id: string; title: string; text: string }> {
  const out: Array<{ id: string; title: string; text: string }> = [];
  for (const b of s.blocks) {
    if (b.t === 'sub') out.push({ id: b.id, title: b.title, text: tx(b.title).toLowerCase() });
    else if (out.length) out.at(-1)!.text += ` ${blockText(b, base, tx).toLowerCase()}`;
  }
  return out;
}
