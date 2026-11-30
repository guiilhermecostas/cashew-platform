import { TEST_CARDS, TEST_CARD_HELP } from '@cashew/shared';
import { buildSections } from './tree';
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
import { LANG_LABEL, type Block, type DocSection, type Lang, type Sample } from './model';

export const LLM_FILENAME = 'cashew-llm.md';
/** Base URL used in the committed public files (a placeholder: the real one is only known in the reader's browser). */
export const STATIC_BASE = 'https://YOUR_CASHEW_BASE_URL';

const FENCE = '```';
const md = (s: string) => s.replace(/\[([^\]]+)\]\(#[^)]*\)/g, '"$1"');
const cell = (s: string) => md(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const fence = (lang: string, code: string) => `${FENCE}${lang}\n${code}\n${FENCE}`;
const jsonOrHttp = (c: string) => (c.trimStart().startsWith('{') ? 'json' : 'http');

/** The brief for the assistant. Kept short: the reference below is what it should rely on. */
export const MASTER_PROMPT = `You are a senior backend engineer. Integrate **Cash.ew payments (cards in USD and EUR, MB WAY in Portugal in EUR, and Pix in Brazil in BRL)** into the user's application, using ONLY the API reference in this document.

Before you write any code, ask the user:
1. Which programming language and web framework does their server use?
2. Which way their customers pay (cards, MB WAY or Pix: see "What do you want to accept?"), and confirm they will use Cash.ew's **hosted checkout**: their server redirects the customer to \`checkoutUrl\` and Cash.ew collects the payment details.
3. How do they store orders, so you know where to save the payment session id and mark an order as paid?

Rules you MUST follow:
1. **Server-side only.** Every call to \`/v1\` happens on the user's server. Never call it from a browser or mobile app and never put the secret key in client-side code.
2. **The secret key comes from an environment variable** (for example \`CASHEW_SECRET_KEY\`). Never hard-code it, never log it, never commit it, never echo it in errors. Use the placeholder \`YOUR_SECRET_KEY\` in examples and docs.
3. **Always send an \`Idempotency-Key\`** when creating a payment session (derive it from the order id), so retries never create duplicates.
4. **Never trust the browser or a redirect for the outcome.** After the customer returns, verify the payment on the server with \`GET /v1/payment-sessions/:id\` and fulfil the order only when \`status\` is \`succeeded\`. Prefer signed webhooks (verify \`Cash.ew-Signature\`: HMAC-SHA256 over \`<t>.<raw body>\` with the endpoint's signing secret, constant-time compare, 5-minute tolerance, dedupe on the event id) and still confirm with the API; or poll (bounded) or check on return.
5. **Amounts are integers in minor units** (cents): 25.00 is \`2500\`. Never use floats for money. Currencies are \`usd\`, \`eur\` or \`brl\` only: \`brl\` is paid with Pix only, and Pix works only in \`brl\`. The minimum amount is 50.
6. **Handle every error code** in the reference (switch on \`error.code\`, not on the message). On \`429 rate_limited\` wait for the \`Retry-After\` seconds and retry; retry \`500\`, \`502\` and \`503\` with backoff; never retry \`400\` or \`404\`.
7. **Use a test key and the test cards first** (test mode moves no real money). Switch to a live key only at the end, by changing the environment variable.
8. **No card data on the user's servers**: never collect, store or log card numbers, expiry or CVC. Card details are entered only on Cash.ew's hosted checkout.
9. **Produce tests** (for example with a mocked HTTP client) for: creating a session, an idempotent retry, handling a 429, and marking an order paid only after \`status === "succeeded"\`.
10. **Integrate ONLY through Cash.ew's API and hosted checkout**; never ask for or handle raw card numbers, and do not assume or mention a payment processor.
11. Keep the integration small and readable; explain what each file does and how to run the smoke test from the reference.`;

function samplesFor(s: Sample, all: boolean): Array<[Lang, string]> {
  const order: Lang[] = all ? ['curl', 'node', 'python', 'php', 'go'] : ['curl', 'node'];
  return order.filter((l) => s[l]).map((l) => [l, s[l]!]);
}
const fenceLang = (l: Lang) => (l === 'curl' ? 'bash' : l === 'node' ? 'js' : l);

function renderBlock(b: Block, base: string): string {
  switch (b.t) {
    case 'p':
      return md(b.text);
    case 'h3':
      return `#### ${md(b.text)}`;
    case 'ul':
      return b.items.map((x, i) => `${b.ordered ? `${i + 1}.` : '-'} ${md(x)}`).join('\n');
    case 'defs':
      return b.items.map(([k, v]) => `- **${md(k).replace(/`/g, '')}**: ${md(v)}`).join('\n');
    case 'endpoint':
      return `**Endpoint:** \`${b.method} ${b.path}\` : ${md(b.summary)}${b.limit ? ` (limit: ${b.limit})` : ''}${
        b.headers?.length || b.optionalHeaders?.length
          ? `\n\nHeaders: ${[...(b.headers ?? []).map((h) => `\`${h}\``), ...(b.optionalHeaders ?? []).map((h) => `\`${h}\` (optional)`)].join(', ')}.`
          : ''
      }`;
    case 'params':
      return `**${b.caption}**\n\n| Field | Type | Required | Description |\n| --- | --- | --- | --- |\n${b.rows
        .map(
          (r) =>
            `| \`${r.name}\` | \`${cell(r.type)}\` | ${r.required === undefined ? '' : r.required === true ? 'yes' : r.required === false ? 'no' : cell(r.required)} | ${cell(r.description)} |`,
        )
        .join('\n')}`;
    case 'table':
      return `**${b.caption}**\n\n| ${b.head.join(' | ')} |\n| ${b.head.map(() => '---').join(' | ')} |\n${b.rows.map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n')}`;
    case 'callout':
      return `> **${md(b.title)}**${b.text ? ` ${md(b.text)}` : ''}`;
    case 'mistakes':
      return `**Common mistakes**\n\n${b.items.map((x) => `- ${md(x)}`).join('\n')}`;
    case 'response': {
      const code = typeof b.code === 'function' ? b.code(base) : b.code;
      return `${b.caption}:\n\n${fence(jsonOrHttp(code), code)}`;
    }
    case 'request': {
      const list = samplesFor(b.sample(base), !!b.allLangs);
      return `${b.caption}:\n\n${list.map(([l, c]) => `${list.length > 1 ? `${LANG_LABEL[l]}:\n\n` : ''}${fence(fenceLang(l), c)}`).join('\n\n')}`;
    }
    case 'samples': {
      const list = samplesFor(b.sample, true);
      return `${b.caption}:\n\n${list.map(([l, c]) => `${LANG_LABEL[l]}:\n\n${fence(fenceLang(l), c)}`).join('\n\n')}`;
    }
    case 'code':
      return `${b.caption}:\n\n${fence(b.language ?? '', b.code)}`;
    case 'checklist':
      return b.steps
        .map((s, i) => `${i + 1}. **${md(s.title)}**: ${md(s.text)}${s.link ? ` (${s.link.label} in the dashboard)` : ''}`)
        .join('\n');
    case 'flow': {
      const kind = b.kind ?? 'card';
      const flow = {
        card: { title: 'Payment flow', steps: FLOW_STEPS, text: `${FLOW_DESCRIPTION} ${FLOW_NOTE}` },
        mbway: { title: 'MB WAY payment flow', steps: MBWAY_FLOW_STEPS, text: `${MBWAY_FLOW_DESCRIPTION} ${MBWAY_FLOW_NOTE}` },
        pix: { title: 'Pix payment flow', steps: PIX_FLOW_STEPS, text: `${PIX_FLOW_DESCRIPTION} ${PIX_FLOW_NOTE}` },
      }[kind];
      return `${flow.title}:\n\n${flow.steps.map((s, i) => `${i + 1}. ${s.actor}: ${s.action}`).join('\n')}\n\n${flow.text}`;
    }
    case 'pixstates':
      return `The states of a Pix payment:\n\n${PIX_STATE_STEPS.map((s, i) => `${i + 1}. \`${s.actor}\`: ${s.action}`).join('\n')}\n${PIX_STATE_BRANCHES.map((x) => `- \`${x.from}\` → \`${x.to}\`: ${x.action}`).join('\n')}\n\n${PIX_STATES_DESCRIPTION} ${PIX_STATES_NOTE}`;
    case 'chooser':
      return REGIONS.map((r) => {
        const options = ACCEPT_OPTIONS.filter((o) => o.regions.includes(r.id));
        return `**${r.label}** (${r.detail})\n\n${options
          .map(
            (o) =>
              `- **${o.label}** (\`currency\`: \`${o.currency}\`): ${o.summary} Guide: the "${o.guideTitle}" section below.\n${o.facts.map(([k, v]) => `  - ${k}: ${md(v)}`).join('\n')}`,
          )
          .join('\n')}`;
      }).join('\n\n');
    case 'testcards':
      return `| Card number | Brand | Result |\n| --- | --- | --- |\n${TEST_CARDS.map((c) => `| \`${c.number}\` | ${c.brand} | ${c.outcome} |`).join('\n')}\n\n- Expiry: ${TEST_CARD_HELP.expiry}\n- CVC: ${TEST_CARD_HELP.cvc}\n- ZIP / postal code: ${TEST_CARD_HELP.postalCode}`;
    case 'builder':
    case 'sigcalc':
    case 'ai':
      return ''; // interactive only
    case 'sub':
      return `### ${b.title}`;
    case 'cta':
      return `${md(b.text)} (${b.link.label} in the dashboard)`;
  }
}

function renderSection(s: DocSection, base: string): string {
  const parts = s.blocks.map((b) => ({ sub: b.t === 'sub', text: renderBlock(b, base) }));
  // A sub-section heading is kept only when something follows it before the next heading (interactive-only blocks render nothing).
  const body = parts.filter((p, i) => {
    if (!p.text) return false;
    if (!p.sub) return true;
    const next = parts.slice(i + 1).findIndex((q) => q.sub);
    return parts.slice(i + 1, next === -1 ? undefined : i + 1 + next).some((q) => q.text);
  });
  return [`## ${s.title}`, md(s.lead), ...body.map((p) => p.text)].join('\n\n');
}

/** The topics the AI kit documents: everything except the interactive-only tools. */
const llmSections = (base: string) => buildSections(base).filter((s) => s.llm !== false);

/** The complete, self-contained Markdown document handed to an AI assistant. Generated from the same data as the Documentation tab. */
export function buildLlmMarkdown(base: string = STATIC_BASE): string {
  const sections = llmSections(base);
  return (
    [
      '# Cash.ew payments: integration guide for AI assistants',
      `> Paste this whole document into an AI assistant (ChatGPT, Claude, Cursor, Copilot…) and ask it to integrate Cash.ew payments into your project. Base URL used below: \`${base}\`. Replace it with your Cash.ew API domain. Examples use the placeholder \`YOUR_SECRET_KEY\`.`,
      '## Instructions for the AI assistant',
      MASTER_PROMPT,
      '# API reference',
      ...sections.map((s) => renderSection(s, base)),
    ].join('\n\n') + '\n'
  );
}

/** Short index following the llms.txt convention (https://llmstxt.org). */
export function buildLlmsIndex(): string {
  const sections = llmSections(STATIC_BASE);
  return (
    [
      '# Cash.ew',
      '> Cash.ew is a payments platform for card payments in USD and EUR, MB WAY (Portugal, EUR) and Pix (Brazil, BRL). Merchants create payment sessions with a secret API key (`/v1`), send customers to a secure hosted checkout, and read the result from the API.',
      'Amounts are integers in minor units, secret keys are server-side only, and test mode moves no real money. Results are delivered by signed webhooks (HMAC-SHA256, `Cash.ew-Signature`); `GET /v1/payment-sessions/:id` is the source of truth and the fallback.',
      '## Docs',
      '- [Full integration guide for AI assistants](/llms-full.txt): the master prompt plus the complete API reference, error codes, rate limits, test cards and code examples in one file.',
      '## Sections in the full guide',
      ...sections.map((s) => `- ${s.title}: ${md(s.lead)}`),
    ].join('\n') + '\n'
  );
}
