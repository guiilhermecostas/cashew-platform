import { describe, expect, it } from 'vitest';
import { CreatePixOutRequestSchema, PIX_OUT_DEFAULTS, PIX_OUT_IDEMPOTENCY_RE } from '@cashew/shared';
import { buildLlmMarkdown, buildLlmsIndex } from './llm';
import { REQ } from './examples';
import { buildDocTree } from './tree';

const BASE = 'https://app.example.test';
const TOPIC = buildDocTree(BASE)
  .flatMap((g) => g.topics)
  .find((t) => t.id === 'pix-out')!;
const everything = JSON.stringify(TOPIC, (_k, v) => (typeof v === 'function' ? v(BASE) : v));

describe('the PIX OUT topic', () => {
  it('exists in the Account group, with its sub-sections', () => {
    expect(TOPIC.group).toBe('account');
    expect(TOPIC.method).toBe('POST');
    expect(TOPIC.subs.map((s) => s.id)).toEqual(['switch-on', 'create', 'statuses', 'limits', 'errors']);
  });

  it('documents every code of PIX OUT and the Idempotency-Key rule', () => {
    for (const c of [
      'pix_out_not_enabled',
      'pix_velocity_exceeded',
      'duplicate_payout',
      'idempotency_conflict',
      'insufficient_funds',
      'withdrawal_limit_exceeded',
    ])
      expect(everything, c).toContain(c);
    expect(everything).toContain('Idempotency-Key');
    for (const s of ['pending_review', 'pending', 'in_transit', 'paid', 'failed', 'canceled'])
      expect(everything, s).toContain('`' + s + '`');
  });

  it('the example is accepted by the real request schema and its idempotency key by the real rule (the docs cannot drift from the API)', () => {
    expect(CreatePixOutRequestSchema.safeParse(REQ.pixOutCreate.body).success).toBe(true);
    expect(PIX_OUT_IDEMPOTENCY_RE.test(REQ.pixOutCreate.headers['Idempotency-Key'])).toBe(true);
  });

  it('the figures it quotes are the platform defaults', () => {
    expect(everything).toContain('R$' + (PIX_OUT_DEFAULTS.fee / 100).toFixed(2));
    expect(everything).toContain('R$' + (PIX_OUT_DEFAULTS.maxPerTransfer / 100).toFixed(2));
  });

  it('never names the partner behind Pix', () => {
    expect(everything).not.toMatch(/mangofy|eaglepay|stripe/i);
  });

  it('is in the AI kit (llms.txt and the full Markdown)', () => {
    expect(buildLlmsIndex()).toContain('PIX OUT');
    expect(buildLlmMarkdown(BASE)).toContain('/v1/pix-payouts');
  });
});
