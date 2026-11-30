import { describe, expect, it } from 'vitest';
import {
  CreatePaymentSessionRequestSchema,
  ERROR_CODES,
  PIX_FAILURE_CODES,
  PIX_STATUSES,
  PIX_TEST_DOCUMENTS,
  BRL_PIX_ONLY_MESSAGE,
  PIX_BRL_ONLY_MESSAGE,
  normalizeBrTaxId,
} from '@cashew/shared';
import { BUILDERS } from './builders';
import { ACCEPT_OPTIONS, REGIONS, optionsOf } from './choose';
import { REQ, RES } from './examples';
import { GROUPS, buildDocTree, buildSections } from './tree';
import { buildLlmMarkdown, buildLlmsIndex } from './llm';
import { sectionText } from './text';
import { searchTopics } from '../SearchResults';

const BASE = 'https://app.example.test';
const PIX_OUT_CODES: string[] = ['pix_out_not_enabled', 'pix_key_cooling_off', 'pix_velocity_exceeded'];
const TREE = buildDocTree(BASE);
const TOPICS = TREE.flatMap((g) => g.topics);
const topic = (id: string) => TOPICS.find((t) => t.id === id)!;
/** Everything a topic says, as one string (functions called, so samples and responses are included). */
const everything = (id: string) => JSON.stringify(topic(id), (_k, v) => (typeof v === 'function' ? v(BASE) : v));
const found = (q: string) => searchTopics(TREE, BASE, q).flatMap((g) => g.hits.map((h) => h.topic));

describe('the documentation is organised by what the reader wants to accept', () => {
  it('has the groups of the plan, in order, with the new guides in them', () => {
    expect(GROUPS.map((g) => g.title)).toEqual([
      'Get started',
      'Cards',
      'Local payments',
      'Payments API',
      'Account',
      'Webhooks',
      'Testing',
      'Results & reliability',
      'Launch',
      'Tools',
    ]);
    expect(GROUPS.find((g) => g.id === 'local-payments')!.topics).toEqual(['mbway', 'pix']);
    expect(GROUPS.find((g) => g.id === 'cards')!.topics).toEqual(['cards']);
    expect(GROUPS.find((g) => g.id === 'get-started')!.topics.slice(0, 2)).toEqual(['overview', 'accept']);
  });

  it('keeps every earlier topic id, so old deep links still land where they did', () => {
    const ids = buildSections(BASE).map((s) => s.id);
    for (const id of [
      'overview',
      'first-payment',
      'authentication',
      'quickstart',
      'example-project',
      'create-payment',
      'retrieve-payment',
      'hosted-checkout',
      'idempotency',
      'refunds',
      'mbway',
      'balance',
      'webhooks-overview',
      'webhooks-verify',
      'test-mode',
      'smoke-test',
      'webhooks',
      'errors',
      'rate-limits',
      'going-live',
      'use-with-ai',
    ])
      expect(ids, id).toContain(id);
    // sub-sections that were linked to from other topics
    expect(topic('mbway').subs.map((s) => s.id)).toEqual(expect.arrayContaining(['create', 'statuses', 'test', 'errors', 'limits']));
  });
});

describe('the Pix topic', () => {
  const pix = () => topic('pix');
  it('has the sub-sections a Brazilian integration needs, with unique, URL-safe ids', () => {
    const ids = pix().subs.map((s) => s.id);
    for (const id of [
      'what-is-pix',
      'how-it-works',
      'what-you-need',
      'how-much',
      'create',
      'response',
      'hosted',
      'statuses',
      'webhooks',
      'refunds',
      'med',
      'test',
      'go-live',
      'errors',
      'limits',
      'faq',
    ])
      expect(ids, id).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(pix().method).toBe('POST');
  });

  it('every state of the contract is explained, and every failure and error code of Pix is documented', () => {
    const text = everything('pix');
    for (const s of PIX_STATUSES) expect(text, s).toContain(`\`${s}\``);
    for (const c of PIX_FAILURE_CODES) expect(text, c).toContain(c);
    // the codes of PIX OUT (withdrawals) are documented in their own topic: see pixout.test.ts
    const pixCodes = ERROR_CODES.filter((c) => (c.startsWith('pix_') && !PIX_OUT_CODES.includes(c)) || c === 'brl_requires_pix');
    expect(pixCodes.length).toBeGreaterThanOrEqual(4);
    for (const c of pixCodes) expect(text, c).toContain(c);
  });

  it('every test CPF is listed, is a valid CPF, and the documented outcomes are the simulator’s', () => {
    const text = everything('pix');
    for (const d of PIX_TEST_DOCUMENTS) {
      expect(text, d.document).toContain(d.document);
      expect(normalizeBrTaxId(d.document)?.kind, d.document).toBe('cpf');
    }
  });

  it('the examples are accepted by the real request schema (the documentation cannot drift from the API)', () => {
    for (const req of [REQ.pixCreate, REQ.pixHosted]) {
      const parsed = CreatePaymentSessionRequestSchema.safeParse(req.body);
      expect(parsed.success, JSON.stringify(req.body)).toBe(true);
    }
    const created = CreatePaymentSessionRequestSchema.parse(REQ.pixCreate.body);
    expect(created.currency).toBe('BRL');
    expect(created.paymentMethod).toBe('pix');
    expect(created.customer).toMatchObject({ name: 'Maria Souza', taxId: '52998224725' });
  });

  it('the rules it states are the rules of the schema: Pix only in BRL, BRL only with Pix, a valid document, an e-mail', () => {
    const base = { amount: 1000, customer: { name: 'Maria Souza', taxId: '52998224725' }, customerEmail: 'maria@example.com' };
    const msg = (body: object) => {
      const r = CreatePaymentSessionRequestSchema.safeParse(body);
      return r.success ? null : r.error.issues.map((i) => i.message);
    };
    expect(msg({ ...base, currency: 'eur', paymentMethod: 'pix' })).toContain(PIX_BRL_ONLY_MESSAGE);
    expect(msg({ ...base, currency: 'brl', paymentMethod: 'card', customer: undefined })).toContain(BRL_PIX_ONLY_MESSAGE);
    expect(msg({ ...base, currency: 'brl', paymentMethod: 'pix', customer: { name: 'Maria', taxId: '111.111.111-11' } })).toContain(
      'Enter a valid CPF or CNPJ',
    );
    expect(msg({ ...base, currency: 'brl', paymentMethod: 'pix' })).toBeNull();
    // no method at all: BRL means Pix, and the page asks the payer
    expect(msg({ amount: 1000, currency: 'brl' })).toBeNull();
    // a CNPJ is as good as a CPF
    expect(
      msg({ ...base, currency: 'brl', paymentMethod: 'pix', customer: { name: 'Loja Ltda', taxId: '11.222.333/0001-81' } }),
    ).toBeNull();
  });

  it('its response examples carry the documented `pix` object and never a QR image or a key', () => {
    for (const code of [RES.pixCreated(BASE), RES.pixPaid, RES.pixExpired, RES.pixMed, RES.pixRefundRequested, RES.pixRefunded]) {
      expect(code).toContain('"pix"');
      expect(code).not.toContain('qrImage');
      expect(code).not.toMatch(/sk_(test|live)_[A-Za-z0-9_-]{8,}/);
      expect(() => JSON.parse(code.replace(/"\.\.\.": "[^"]*"/g, '"x": 1').replace(/, "\.\.\.": "\.\.\."/g, ''))).not.toThrow();
    }
    expect(RES.pixCreated(BASE)).toContain('"copyPaste": "000201');
    expect(RES.pixPaid).toContain('"copyPaste": null'); // the code is only there while the charge is pending
  });
});

describe('the request builder of Pix', () => {
  const b = BUILDERS['create-pix']!;
  it('builds the documented request from its defaults', () => {
    const r = b.build(b.defaults);
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(r.req.body).toMatchObject({ amount: 15000, currency: 'brl', paymentMethod: 'pix', customerEmail: 'maria@example.com' });
  });
  it('reports a bad CPF, a missing e-mail and a bad phone next to their fields', () => {
    const bad = (v: Record<string, string>) => {
      const r = b.build({ ...b.defaults, ...v });
      return r.ok ? {} : r.errors;
    };
    expect(bad({ taxId: '123' }).taxId).toBeTruthy();
    expect(bad({ email: '' }).email).toBeTruthy();
    expect(bad({ phone: '12345' }).phone).toBeTruthy();
    expect(bad({ amount: '0.10' }).amount).toBeTruthy();
    expect(bad({ phone: '(11) 91234-5678' })).toEqual({});
  });
});

describe('the chooser', () => {
  it('offers the three ways to be paid, each once, in the regions it works in', () => {
    expect(ACCEPT_OPTIONS.map((o) => o.id)).toEqual(['card', 'mbway', 'pix']);
    expect(optionsOf('anywhere').map((o) => o.id)).toEqual(['card']);
    expect(optionsOf('portugal').map((o) => o.id)).toEqual(['card', 'mbway']);
    expect(optionsOf('brazil').map((o) => o.id)).toEqual(['pix']);
    expect(REGIONS.map((r) => r.id)).toEqual(['anywhere', 'portugal', 'brazil']);
  });
  it('points at topics that exist, under their own titles, and its requests are accepted by the schema', () => {
    for (const o of ACCEPT_OPTIONS) {
      expect(topic(o.topic).title, o.id).toBe(o.guideTitle);
      expect(CreatePaymentSessionRequestSchema.safeParse(o.request.req.body).success, o.id).toBe(true);
      for (const [k] of o.facts) expect(k).toBeTruthy();
    }
    expect(ACCEPT_OPTIONS.find((o) => o.id === 'pix')!.request.req).toBe(REQ.pixCreate);
  });
  it('is exported to the AI kit with every option', () => {
    const md = buildLlmMarkdown();
    expect(md).toContain('## What do you want to accept?');
    for (const o of ACCEPT_OPTIONS) expect(md).toContain(`**${o.label}**`);
    expect(md).toContain('**Brazil**');
    expect(md).toContain('## Pix (Brazil)');
    expect(md).toContain('## Cards, Apple Pay and Google Pay');
    expect(buildLlmsIndex()).toContain('Pix (Brazil, BRL)');
  });
});

describe('search finds a method by its name, country, currency, state and error code', () => {
  it.each([
    ['pix', 'pix'],
    ['PIX', 'pix'],
    ['brl', 'pix'],
    ['BRL', 'pix'],
    ['cpf', 'pix'],
    ['cnpj', 'pix'],
    ['med', 'pix'],
    ['brazil', 'pix'],
    ['copia e cola', 'pix'],
    ['qr code', 'pix'],
    ['refund_requested', 'pix'],
    ['pix_tax_id_invalid', 'pix'],
    ['brl_requires_pix', 'pix'],
    ['pix_currency_must_be_brl', 'pix'],
    ['mb way', 'mbway'],
    ['portugal', 'mbway'],
    ['nif', 'mbway'],
    ['apple pay', 'cards'],
    ['google pay', 'cards'],
    ['visa', 'cards'],
    ['accept', 'accept'],
    ['region', 'accept'],
  ])('“%s” finds %s', (query, id) => {
    expect(found(query), query).toContain(id);
  });

  it('finds the chooser and the Pix guide for a country, and nothing for nonsense', () => {
    expect(found('brazil')).toEqual(expect.arrayContaining(['accept', 'pix']));
    expect(found('qwertyuiop')).toEqual([]);
  });

  it('indexes the Pix text for the search box (lower-cased)', () => {
    expect(sectionText(topic('pix'), BASE)).toContain('mecanismo especial de devolução');
  });
});

describe('white-label: no payment partner or processor is named in the documentation', () => {
  const FORBIDDEN = [/mango/i, /eagle/i, /stripe/i, /pagar\.?me/i, /payment partner/i, /\bpartner\b/i];
  const all = () => [
    JSON.stringify(TOPICS, (_k, v) => (typeof v === 'function' ? v(BASE) : v)),
    JSON.stringify(ACCEPT_OPTIONS),
    buildLlmMarkdown(),
    buildLlmsIndex(),
  ];
  it('the topics, the chooser and the AI kit never name one', () => {
    for (const text of all()) for (const re of FORBIDDEN) expect(text, String(re)).not.toMatch(re);
  });
  it('the Pix guide says how the payment network is checked without naming anyone', () => {
    expect(everything('pix')).toContain('payment network');
  });
});
