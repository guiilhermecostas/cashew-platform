import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES, SUPPORT_EMAIL, TEST_CARDS, WEBHOOK_ROTATION_VECTOR, WEBHOOK_TEST_VECTORS } from '@cashew/shared';
import { ERROR_ROWS } from './operate';
import { SAMPLE_TX_HASH } from './webhooks-samples';
import { MASTER_PROMPT, STATIC_BASE, buildLlmMarkdown, buildLlmsIndex } from './llm';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const doc = buildLlmMarkdown();

describe('LLM kit', () => {
  it('committed public files match the generator (run: npm run docs:llm -w @cashew/frontend)', () => {
    expect(read('../../../../../public/llms-full.txt')).toBe(doc);
    expect(read('../../../../../public/llms.txt')).toBe(buildLlmsIndex());
  });

  it('llms.txt follows the convention: H1, blockquote summary, link list to the full guide', () => {
    const idx = buildLlmsIndex();
    expect(idx.startsWith('# Cash.ew\n')).toBe(true);
    expect(idx).toMatch(/\n> /);
    expect(idx).toContain('[Full integration guide for AI assistants](/llms-full.txt)');
  });

  it('starts with the master prompt and its rules', () => {
    expect(doc).toContain(MASTER_PROMPT);
    for (const rule of [
      'Server-side only',
      'environment variable',
      'Idempotency-Key',
      'Never trust the browser',
      'minor units',
      'usd',
      'Retry-After',
      'test key and the test cards first',
      'No card data',
      "Integrate ONLY through Cash.ew's API and hosted checkout",
      'do not assume or mention a payment processor',
      'Produce tests',
      'which programming language',
    ])
      expect(MASTER_PROMPT.toLowerCase(), rule).toContain(rule.toLowerCase());
  });

  it('contains no secrets: no key-like strings, tokens, or personal email addresses', () => {
    expect(doc).not.toMatch(/sk_(test|live)_[A-Za-z0-9_-]{8,}/);
    expect(doc).not.toMatch(/pk_(test|live)_[A-Za-z0-9_-]{8,}/);
    expect(doc).not.toMatch(/whsec_[A-Za-z0-9]{8,}/);
    expect(doc).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/); // JWT / base64 JSON
    // long opaque tokens, except the documented webhook test vectors (fixed, public, non-secret example values)
    const documented = [
      ...WEBHOOK_TEST_VECTORS.flatMap((v) => [v.secret, v.signature]),
      WEBHOOK_ROTATION_VECTOR.previousSecret,
      ...(WEBHOOK_ROTATION_VECTOR.header.match(/[0-9a-f]{64}/g) ?? []),
      SAMPLE_TX_HASH, // the made-up transaction hash of the payout.paid example
    ];
    const stripped = documented.reduce((d, v) => d.split(v).join(''), doc);
    expect(stripped.match(/\b[A-Za-z0-9_]{40,}\b/g) ?? []).toEqual([]);
    const emails = doc.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? [];
    // Only placeholders (@example.com) and the platform's own public support address (shared constant): never a person's e-mail address.
    for (const e of emails) expect(e.endsWith('@example.com') || e.replace(/\.$/, '') === SUPPORT_EMAIL, e).toBe(true);
    expect(doc).toContain('YOUR_SECRET_KEY');
    expect(doc).toContain(STATIC_BASE);
  });

  it('documents every /v1 endpoint and every error code of docs/api.md', () => {
    const api = read('../../../../../../docs/api.md');
    const section = api.slice(api.indexOf('## Payment sessions - public API'));
    const v1 = section.slice(0, section.indexOf('\n## ', 10));
    const endpoints = [...v1.matchAll(/\| (GET|POST) `(\/v1\/[^`]+)`/g)].map((m) => `\`${m[1]} ${m[2]}\``);
    expect(endpoints.length).toBeGreaterThanOrEqual(5);
    for (const e of endpoints) expect(doc, e).toContain(e);

    const codes = new Set(
      [...v1.matchAll(/\b([a-z]+(?:_[a-z]+)+)\b/g)].map((m) => m[1]!).filter((c) => (ERROR_CODES as readonly string[]).includes(c)),
    );
    expect(codes.size).toBeGreaterThanOrEqual(5); // 7 once docs/api.md names the renamed processor_unavailable / payments_unavailable codes
    for (const c of codes) expect(doc, c).toContain(`\`${c}\``);
    // and our own table only lists real codes
    for (const e of ERROR_ROWS) expect(ERROR_CODES as readonly string[], e.code).toContain(e.code);
    // the processor-agnostic codes are always documented, with the agreed wording
    expect(doc).toContain(
      '| 502 | `processor_unavailable` | The card processing service failed or is unreachable. Nothing was created; safe to retry. |',
    );
    expect(doc).toContain('| 503 | `payments_unavailable` | Card payments are not enabled for this mode yet. |');
  });

  it('keeps the whole reference after the navigation rework, and leaves interactive-only tools out', () => {
    for (const h of ['### Parameters', '### Examples', '### Response', '### The payment session object & statuses', '### 429 rate_limited'])
      expect(doc, h).toContain(h);
    expect(doc).not.toContain('### Request builder'); // interactive only, nothing to export
    expect(doc).not.toContain('## Use with AI');
    expect(buildLlmsIndex()).not.toContain('Use with AI');
    expect(doc).toContain('(Open Example project in the dashboard)');
  });

  it('includes auth, statuses, error table, rate limits, test cards, going-live and code examples', () => {
    for (const h of [
      '## Authentication',
      '## Create a payment',
      '## Retrieve a payment',
      '## Hosted checkout',
      '## Example project',
      '## Errors',
      '## Rate limits',
      '## Test mode',
      '## Going live',
      '## Smoke test',
    ])
      expect(doc).toContain(h);
    for (const c of TEST_CARDS) expect(doc).toContain(c.number);
    expect(doc).toContain('Authorization: Bearer YOUR_SECRET_KEY');
    expect(doc).toContain('Idempotent-Replayed');
    expect(doc).toContain('Webhooks are the recommended way');
    for (const lang of ['Node.js', 'Python', 'PHP', 'Go']) expect(doc).toContain(`${lang}:`);
    expect(doc).toContain('```bash');
  });
});
