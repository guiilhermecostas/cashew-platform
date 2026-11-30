/**
 * Typed model of the documentation. It is PURE DATA (no React, no CSS): the Documentation tab renders it and the LLM kit
 * (`llm.ts`, scripts/build-llm.ts) turns the very same data into Markdown, so there is a single source of truth.
 *
 * Text fields use a tiny Markdown subset: `code`, **bold**, [label](#section-id) or [label](https://…). Nothing is ever parsed as HTML.
 */
export const LANGS = ['curl', 'node', 'python', 'php', 'go'] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_LABEL: Record<Lang, string> = { curl: 'cURL', node: 'Node.js', python: 'Python', php: 'PHP', go: 'Go' };

/** One example per language. cURL is always present; the others are optional (hand-written loops, shell scripts). */
export type Sample = { curl: string } & Partial<Record<Exclude<Lang, 'curl'>, string>>;

export interface Param {
  name: string;
  type: string;
  /** true = required, false = optional; a string is a condition. */
  required?: boolean | string;
  description: string;
}

export type Tone = 'info' | 'warn' | 'bad' | 'good';

/** HTTP methods an endpoint block may show (the navigation badge and the endpoint line use the same colours for all four). */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface ChecklistStep {
  title: string;
  text: string;
  /** In-app link (react-router path). Rendered as a button in the UI and as plain words in Markdown. */
  link?: { to: string; label: string };
}

export type Block =
  | { t: 'p'; text: string }
  | { t: 'h3'; text: string }
  | { t: 'ul'; items: string[]; ordered?: boolean }
  | { t: 'defs'; items: Array<[string, string]> }
  | {
      t: 'endpoint';
      method: HttpMethod;
      path: string;
      summary: string;
      limit?: string;
      /** Names of the headers the call needs (shown as chips under the endpoint). The values are in the examples. */
      headers?: string[];
      /** Headers that may be sent but are not required. */
      optionalHeaders?: string[];
    }
  | { t: 'params'; caption: string; rows: Param[]; collapsible?: boolean; open?: boolean }
  | { t: 'table'; caption: string; head: string[]; rows: string[][]; collapsible?: boolean; open?: boolean }
  | { t: 'callout'; tone: Tone; title: string; text?: string }
  | { t: 'mistakes'; items: string[] }
  | { t: 'response'; caption: string; code: string | ((base: string) => string) }
  | {
      t: 'request';
      caption: string;
      sample: (base: string) => Sample;
      allLangs?: boolean;
      /** The request builder already shows this call inline; the code panel (wide screens) needs an example of its own, so it lists this one. */
      panelOnly?: boolean;
    }
  | { t: 'code'; caption: string; code: string; language?: string }
  | { t: 'builder'; id: string }
  /** Language tabs for code that is NOT a call to the API (for example a webhook receiver): no secret key, no request. */
  | { t: 'samples'; caption: string; sample: Sample }
  /** The webhook signature calculator (interactive only: runs in the browser, sends nothing anywhere). */
  | { t: 'sigcalc' }
  /** The payment flow diagram: the card flow by default, or the MB WAY flow (`kind: 'mbway'`), or the Pix flow (`kind: 'pix'`). */
  | { t: 'flow'; kind?: 'card' | 'mbway' | 'pix' }
  /** The Pix states and how they move (diagram). */
  | { t: 'pixstates' }
  /** "What do you want to accept?": pick where the customers are and how they pay, and see the exact request and rules (interactive; the Markdown export prints every option). */
  | { t: 'chooser' }
  | { t: 'testcards' }
  | { t: 'checklist'; steps: ChecklistStep[] }
  /** Starts a sub-section of the topic: it becomes a heading, an entry of the navigation tree and of "On this page". */
  | { t: 'sub'; id: string; title: string }
  /** A short call to action pointing at another part of the dashboard. */
  | { t: 'cta'; text: string; link: { to: string; label: string } }
  /** The "Use with AI" kit (interactive only; the Markdown export skips it). */
  | { t: 'ai' };

/** One topic (page) of the documentation. Its `sub` blocks split it into sub-sections; blocks before the first one are its introduction. */
export interface DocSection {
  id: string;
  title: string;
  /** One-sentence summary shown under the heading and used by the search. */
  lead: string;
  blocks: Block[];
  /** `false` = interactive-only topic that the AI kit (llms.txt, cashew-llm.md) leaves out. */
  llm?: boolean;
}

/** A request, language independent. Rendered to snippets by `renderRequest`. */
export interface Req {
  method: 'GET' | 'POST';
  /** Path after the base URL, e.g. /v1/payment-sessions */
  path: string;
  query?: Record<string, string | number>;
  /** Extra headers (Authorization and Content-Type are added automatically). */
  headers?: Record<string, string>;
  body?: unknown;
}
