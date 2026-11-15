import type { Block, DocSection } from './model';

/** Strips the inline Markdown subset down to plain words (for search). */
export const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '');

const resolve = (c: string | ((b: string) => string), base: string) => (typeof c === 'function' ? c(base) : c);

function blockText(b: Block, base: string): string {
  switch (b.t) {
    case 'p':
    case 'h3':
      return plain(b.text);
    case 'ul':
      return b.items.map(plain).join(' ');
    case 'defs':
      return b.items.map(([k, v]) => `${plain(k)} ${plain(v)}`).join(' ');
    case 'endpoint':
      return `${b.method} ${b.path} ${plain(b.summary)}`;
    case 'params':
      return `${b.caption} ${b.rows.map((r) => `${r.name} ${r.type} ${plain(r.description)}`).join(' ')}`;
    case 'table':
      return `${b.caption} ${b.head.join(' ')} ${b.rows.map((r) => r.map(plain).join(' ')).join(' ')}`;
    case 'callout':
      return `${b.title} ${plain(b.text ?? '')}`;
    case 'mistakes':
      return `common mistakes ${b.items.map(plain).join(' ')}`;
    case 'response':
      return `${b.caption} ${resolve(b.code, base)}`;
    case 'request':
      return `${b.caption} ${Object.values(b.sample(base)).join(' ')}`;
    case 'code':
      return `${b.caption} ${b.code}`;
    case 'checklist':
      return b.steps.map((s) => `${s.title} ${plain(s.text)}`).join(' ');
    case 'builder':
      return `request builder playground ${b.id}`;
    case 'samples':
      return `${b.caption} ${Object.values(b.sample).join(' ')}`;
    case 'sigcalc':
      return 'signature calculator hmac sha256 browser secret timestamp body';
    case 'testcards':
      return 'test cards expiry cvc zip';
    case 'flow':
      return b.kind === 'mbway' ? 'flow diagram mb way customer approves in the mb way app' : 'flow diagram';
    case 'sub':
      return b.title;
    case 'cta':
      return `${plain(b.text)} ${b.link.label}`;
    case 'ai':
      return 'use with ai prompt assistant llms.txt llms-full.txt cashew-llm.md';
  }
}

/** Everything a section says, lower-cased, for the search box. */
export const sectionText = (s: DocSection, base: string) =>
  `${s.title} ${plain(s.lead)} ${s.blocks.map((b) => blockText(b, base)).join(' ')}`.toLowerCase();

/** What each sub-section of a topic says, lower-cased (to tell the reader WHICH part of a topic matched). */
export function subTexts(s: DocSection, base: string): Array<{ id: string; title: string; text: string }> {
  const out: Array<{ id: string; title: string; text: string }> = [];
  for (const b of s.blocks) {
    if (b.t === 'sub') out.push({ id: b.id, title: b.title, text: b.title.toLowerCase() });
    else if (out.length) out.at(-1)!.text += ` ${blockText(b, base).toLowerCase()}`;
  }
  return out;
}
