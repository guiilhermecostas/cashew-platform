import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activate } from '../../../i18n/runtime';
import { setActiveLocale } from '../../../i18n';
import chrome from '../../../i18n/pt-BR/docs/chrome';
import content from '../../../i18n/pt-BR/docs/content';
import ptDocs from '../../../i18n/pt-BR/docs';
import { mockApi, renderApp, renderAppIn, session } from '../../../test/helpers';
import { buildDocTree } from './content';
import { collectDocsText, isProse, topicProse } from './content/i18n';
import { LLM_FILENAME, buildLlmMarkdown } from './content/llm';
import { plain } from './content/text';
import { searchTopics } from './SearchResults';

/**
 * The documentation in Brazilian Portuguese (ADR-0028). The one rule: the PROSE is translated, the API never is. These tests keep that true:
 * every prose string has its translation, no translation can change a code span, a link or a number, nothing is left over, every topic renders in
 * Portuguese with exactly the same code, endpoints, headers and anchors as in English, and the AI export stays English.
 */
vi.setConfig({ testTimeout: 120_000 });
configure({ asyncUtilTimeout: 30_000 });

const BASE = window.location.origin;
const TREE = buildDocTree(BASE);
const TOPICS = TREE.flatMap((g) => g.topics);
const PROSE = collectDocsText(BASE);

/** What a translation is not allowed to change: code spans (in order), link targets (in order), {placeholders}, the numbers outside code, the bold marks. */
const signature = (s: string) => ({
  code: s.match(/`[^`]*`/g) ?? [],
  links: [...s.matchAll(/\]\(([^)]*)\)/g)].map((m) => m[1]),
  placeholders: (s.match(/\{\w+\}/g) ?? []).sort(),
  numbers: (s.replace(/`[^`]*`/g, '').match(/\d+/g) ?? []).sort(),
  bold: s.split('**').length - 1,
});

describe('every prose string has its Portuguese', () => {
  it('collects the prose of the whole documentation (a large, stable set)', () => {
    expect(PROSE.length).toBeGreaterThan(800);
    expect(new Set(PROSE).size).toBe(PROSE.length);
    // API terms are not prose: they are never collected
    for (const api of [
      'POST /v1/payment-sessions',
      'GET /v1/payment-sessions/:id',
      'Idempotency-Key',
      'succeeded',
      'usd',
      '429',
      '`payment.succeeded`',
    ])
      expect(isProse(api), api).toBe(false);
    for (const prose of ['Create a payment session and get its checkout link.', 'Overview', 'Request body'])
      expect(isProse(prose), prose).toBe(true);
  });

  it('none is missing from the catalogue', () => {
    const missing = PROSE.filter((s) => !(s in content));
    expect(missing, `no pt-BR entry for ${missing.length} text(s):\n${missing.slice(0, 15).join('\n')}`).toEqual([]);
  });

  it('none of the catalogue is unused (an English text that changed leaves its old entry behind)', () => {
    const used = new Set(PROSE);
    const unused = Object.keys(content).filter((k) => !used.has(k));
    expect(unused, `unused pt-BR entries:\n${unused.slice(0, 15).join('\n')}`).toEqual([]);
  });

  it('every translation is written: not empty, and different from the English unless it is a word that is the same in both languages', () => {
    // Words and names that are the same in both languages (product and framework names, API words, or an identical term).
    const SAME = new Set([
      'Endpoints',
      'MB WAY (Portugal)',
      'Pix',
      'Portugal',
      'Euro',
      'Use `"currency": "eur"`.',
      'Webhooks',
      'Framework',
      'Express',
      'Flask / FastAPI',
      'Go `net/http`',
      'Status',
      'Cursor',
      'Script',
      'Timestamp (t)',
    ]);
    const same = Object.entries({ ...content, ...chrome }).filter(([k, v]) => k === v && !SAME.has(k));
    expect(
      same.map(([k]) => k),
      'left untranslated',
    ).toEqual([]);
    for (const [k, v] of Object.entries({ ...content, ...chrome })) expect(v.trim(), k).not.toBe('');
  });
});

describe('the API is never altered by a translation', () => {
  it('every translation keeps the code spans, the link targets, the {placeholders}, the numbers and the bold marks of its English', () => {
    const bad: string[] = [];
    for (const [en, pt] of Object.entries({ ...content, ...chrome })) {
      const a = signature(en);
      const b = signature(pt);
      for (const k of Object.keys(a) as (keyof typeof a)[])
        if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) bad.push(`${k}: ${en.slice(0, 80)}`);
    }
    expect(bad, bad.slice(0, 15).join('\n')).toEqual([]);
  });

  it('no translation carries markup: only the Markdown subset of the content (code, bold, links) and the tags of the English text', () => {
    for (const [en, pt] of Object.entries({ ...content, ...chrome })) {
      const tags = (s: string) => (s.replace(/`[^`]*`/g, '').match(/<\/?\w+>/g) ?? []).sort();
      expect(tags(pt), en).toEqual(tags(en));
      expect(pt.replace(/`[^`]*`/g, ''), en).not.toMatch(/<(script|img|iframe|svg|a\s|style)/i);
    }
  });

  it('the links only point where the English points: a topic of the documentation, or the same https address', () => {
    const topicIds = new Set(TOPICS.map((t) => t.id));
    const subIds = new Set(TOPICS.flatMap((t) => t.subs.map((s) => s.id)));
    for (const pt of Object.values(content))
      for (const m of pt.matchAll(/\]\(([^)]*)\)/g)) {
        const target = m[1]!;
        if (target.startsWith('#')) {
          const [topic, sub] = target.slice(1).split('/');
          expect(topicIds.has(topic!), target).toBe(true);
          if (sub) expect(subIds.has(sub), target).toBe(true);
        } else expect(target, 'an external link').toMatch(/^https:\/\//);
      }
  });
});

describe('the interface texts of the documentation', () => {
  const dir = join(__dirname);
  const keys = new Set<string>();
  for (const f of readdirSync(dir).filter((n) => /\.tsx$/.test(n) && !/\.test\./.test(n))) {
    const sf = ts.createSourceFile(f, readFileSync(join(dir, f), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['t', 'rich'].includes(n.expression.text)) {
        const a = n.arguments[0];
        const lits = a && ts.isConditionalExpression(a) ? [a.whenTrue, a.whenFalse] : [a];
        for (const l of lits) if (l && (ts.isStringLiteral(l) || ts.isNoSubstitutionTemplateLiteral(l))) keys.add(l.text);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  it('every t() text of the documentation components has an entry, and no entry is left over', () => {
    expect(keys.size).toBeGreaterThan(80);
    expect([...keys].filter((k) => !(k in chrome))).toEqual([]);
    expect(Object.keys(chrome).filter((k) => !keys.has(k))).toEqual([]);
  });
  it('the catalogue the tab loads is the prose plus the interface', () => {
    expect(Object.keys(ptDocs).length).toBe(new Set([...Object.keys(content), ...Object.keys(chrome)]).size);
  });
});

// ── what the reader sees ─────────────────────────────────────────────────────────────────────────────────────────
const api = () =>
  mockApi((url) => {
    if (url === '/api/auth/session') return { body: session() };
    if (url === '/api/developers/keys') return { body: { data: [] } };
    if (url === '/api/developers/webhooks') return { body: { data: [] } };
    return undefined;
  });

beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  activate('en', []);
});

/** jsdom has no layout: answer `(min-width: Npx)` queries as if the window were `width` pixels wide (the navigation shows from 1000 px). */
function viewport(width: number) {
  window.matchMedia = ((q: string) => {
    const min = /min-width:\s*(\d+)px/.exec(q);
    return {
      matches: min ? width >= Number(min[1]) : false,
      media: q,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    };
  }) as typeof window.matchMedia;
}

/** The things that must be identical in every language: code (spans and blocks, in order), endpoint paths, header chips, links of the page and anchors. */
const technical = (root: HTMLElement) => ({
  code: [...root.querySelectorAll('code, pre')].map((e) => e.textContent),
  hrefs: [...root.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')),
  ids: [...root.querySelectorAll('[id]')].map((e) => e.id).filter((id) => !/^:r|^radix|-tab-|-body$|-panel$/.test(id) && !id.includes(':')),
  methods: [...root.querySelectorAll('.docs-method')].map((e) => e.textContent),
});

describe('every topic, rendered', () => {
  it('in Portuguese: the prose is Portuguese, and the code, endpoints, headers, links and anchors are exactly the English ones', async () => {
    const english = new Map<string, ReturnType<typeof technical>>();
    const stale: string[] = [];
    for (const pass of ['en', 'pt-BR'] as const) {
      for (const t of TOPICS) {
        api();
        const app =
          pass === 'en' ? renderApp(`/developers?tab=docs&doc=${t.id}`) : await renderAppIn(`/developers?tab=docs&doc=${t.id}`, 'pt-BR');
        const article = await screen.findByRole('article', { name: pass === 'en' ? 'API documentation' : 'Documentação da API' });
        const tech = technical(article);
        if (pass === 'en') english.set(t.id, tech);
        else {
          expect(tech, t.id).toEqual(english.get(t.id));
          // no English sentence of this topic is left on the page
          const shown = (article.textContent ?? '').replace(/\s+/g, ' ');
          for (const s of topicProse(t)) {
            const en = plain(s).replace(/\s+/g, ' ').trim();
            if (en.length >= 28 && content[s] && content[s] !== s && shown.includes(en)) stale.push(`${t.id}: ${en.slice(0, 70)}`);
          }
          expect(shown, t.id).toContain(
            plain(content[t.lead] ?? t.lead)
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 40),
          );
        }
        app.unmount();
        cleanup();
        vi.unstubAllGlobals();
      }
      if (pass === 'en') activate('en', []);
    }
    expect(stale, 'still in English:\n' + stale.join('\n')).toEqual([]);
  });

  it('the navigation, the group titles, the eyebrow and "On this page" are Portuguese; the anchors and addresses are the same', async () => {
    api();
    viewport(1000);
    await renderAppIn('/developers?tab=docs&doc=create-payment', 'pt-BR');
    const nav = await screen.findByRole('navigation', { name: 'Documentação' });
    expect(nav).toHaveTextContent('Primeiros passos');
    expect(nav).toHaveTextContent('Criar um pagamento');
    expect(nav).toHaveTextContent('Pagamentos locais');
    expect(nav).toHaveTextContent('API de pagamentos');
    expect(nav).toHaveTextContent('Cartões');
    expect(nav).toHaveTextContent('Pix (Brasil)');
    const link = nav.querySelector('a[aria-current="page"]')!;
    expect(link.getAttribute('href')).toBe('/developers?tab=docs&doc=create-payment');
    expect(link.querySelector('.docs-method')).toHaveTextContent('POST'); // the method is the API's word
    expect(screen.getByRole('navigation', { name: 'Nesta página' })).toBeInTheDocument();
    for (const a of screen.getByRole('navigation', { name: 'Nesta página' }).querySelectorAll('a'))
      expect(a.getAttribute('href')).toMatch(/^\/developers\?tab=docs&doc=create-payment#[a-z0-9-]+$/);
    // the heading ids are the English-derived ones
    expect(document.getElementById('docs-topic-h')).toHaveTextContent('Criar um pagamento');
    expect(document.getElementById('docs-sub-parameters')).not.toBeNull();
    expect(document.querySelector('.docs-endpoint code')).toHaveTextContent('/v1/payment-sessions');
    expect(screen.getByRole('searchbox', { name: 'Pesquisar na documentação' })).toBeInTheDocument();
    expect(screen.getAllByText(/modo de teste/).length).toBeGreaterThan(0);
  });

  it('the page shows a quiet placeholder while the documentation text loads, then the Portuguese (never a flash of English)', async () => {
    api();
    await renderAppIn('/developers?tab=docs&doc=overview', 'pt-BR');
    expect(screen.queryAllByText('Get started')).toEqual([]);
    expect((await screen.findAllByText('Primeiros passos')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Get started')).toEqual([]);
  });
});

describe('search', () => {
  it('finds a topic by a Portuguese word AND by an API term, in Portuguese; in English it still finds English words', async () => {
    const find = (q: string) => searchTopics(TREE, BASE, q).flatMap((g) => g.hits.map((h) => h.topic));
    expect(find('reembolso')).toEqual([]); // English: the word is not there
    await setActiveLocale('pt-BR');
    activate('pt-BR', [{ ...(await import('../../../i18n/pt-BR/index')).default, ...ptDocs }]);
    expect(find('reembolso')).toContain('refunds');
    expect(find('idempotência')).toContain('idempotency');
    expect(find('assinatura')).toContain('webhooks-verify');
    // API terms and English words keep working (the English text is searched too)
    expect(find('payment_not_refundable')).toContain('refunds');
    expect(find('Idempotency-Key')).toContain('idempotency');
    expect(find('checkoutUrl')).toContain('hosted-checkout');
    expect(find('refund')).toContain('refunds');
    expect(find('zzzzqqq')).toEqual([]);
  });

  it('in the tab: typing a Portuguese word lists the topics (their titles in Portuguese), an unknown word says so in Portuguese', async () => {
    const user = userEvent.setup();
    api();
    await renderAppIn('/developers?tab=docs&doc=overview', 'pt-BR');
    const box = await screen.findByRole('searchbox', { name: 'Pesquisar na documentação' });
    await user.type(box, 'reembolso');
    const results = await screen.findByRole('region', { name: 'Resultados da pesquisa' });
    expect(results).toHaveTextContent('Reembolsos');
    await user.clear(box);
    await user.type(box, 'zzzzqqq');
    expect(await screen.findByText('Nada corresponde à sua pesquisa')).toBeInTheDocument();
    await user.click(screen.getByText('Limpar a pesquisa'));
    expect((box as HTMLInputElement).value).toBe('');
  });
});

describe('the tools keep their API terms', () => {
  it('the request builder is Portuguese around the code, and the snippets are still English code with YOUR_SECRET_KEY', async () => {
    api();
    await renderAppIn('/developers?tab=docs&doc=create-payment', 'pt-BR');
    const builder = await screen.findByRole('region', { name: /Construtor de requisições: / });
    expect(builder).toHaveTextContent('Valor (unidades maiores)');
    expect(builder).toHaveTextContent('YOUR_SECRET_KEY');
    const code = [...builder.querySelectorAll('pre')].map((p) => p.textContent).join('\n');
    expect(code).toContain('curl');
    expect(code).toContain('Idempotency-Key: order-1042');
    expect(code).toContain('"currency": "usd"');
    expect(code).not.toMatch(/Valor|chave de API|pagamento/i);
    // a validation message of the builder is translated too
    const amount = within(builder).getByLabelText('Valor (unidades maiores)');
    fireEvent.change(amount, { target: { value: '0.10' } });
    expect(await screen.findByText('O mínimo é 0,50.')).toBeInTheDocument();
  });

  it('the signature calculator keeps v1, t= and the secret prefix', async () => {
    api();
    await renderAppIn('/developers?tab=docs&doc=webhooks-verify', 'pt-BR');
    expect((await screen.findAllByText('Calculadora de assinatura')).length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Segredo de assinatura')).toBeInTheDocument();
    expect(screen.getAllByText('v1 esperado').length).toBeGreaterThan(0);
    expect(screen.getByPlaceholderText('cwhs_…')).toBeInTheDocument(); // the prefix is the API's
    await userEvent.click(screen.getByRole('button', { name: 'Preencher com um vetor de teste' }));
    await waitFor(() => expect(document.querySelector('.docs-calc-hex')?.textContent).toMatch(/^[0-9a-f]{64}$/));
  });

  it('the test cards and the flow diagram: the card numbers, the paths and the field names are untouched', async () => {
    api();
    await renderAppIn('/developers?tab=docs&doc=test-mode', 'pt-BR');
    expect(await screen.findByText('4242 4242 4242 4242')).toBeInTheDocument();
    expect(screen.getAllByText('Pagamento aprovado').length).toBeGreaterThan(0);
    expect(screen.getByText('Exige autenticação 3-D Secure')).toBeInTheDocument();
    cleanup();
    await renderAppIn('/developers?tab=docs&doc=overview', 'pt-BR');
    const svg = (await screen.findByRole('img', { name: /Fluxo|fluxo|Payment flow/ })) as unknown as SVGElement;
    expect(svg.textContent).toContain('POST /v1/payment-sessions');
    expect(svg.textContent).toContain('GET /v1/payment-sessions/:id');
    expect(svg.textContent).toContain('Seu servidor');
  });
});

describe('the export for AI assistants stays in English', () => {
  it('the Markdown guide and the file name are the same in every language of the screen', async () => {
    const english = buildLlmMarkdown(BASE);
    await setActiveLocale('pt-BR');
    expect(buildLlmMarkdown(BASE)).toBe(english);
    expect(english).toContain('You are a senior backend engineer.');
    expect(english).not.toContain('Visão geral');
    expect(LLM_FILENAME).toBe('cashew-llm.md');
  });
  it('the button says "Copiar o prompt" and still offers the same file', async () => {
    api();
    await renderAppIn('/developers?tab=docs&doc=use-with-ai', 'pt-BR');
    expect(await screen.findByRole('button', { name: 'Copiar o prompt' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Baixar ${LLM_FILENAME}` })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '/llms.txt' })).toHaveAttribute('href', '/llms.txt');
  });
});
