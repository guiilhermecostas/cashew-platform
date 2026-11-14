import { spawnSync } from 'node:child_process';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_LIMITS,
  WEBHOOK_ROTATION_VECTOR,
  WEBHOOK_TEST_VECTORS,
  WebhookEventPayloadSchema,
} from '@cashew/shared';
import { buildDocTree, buildSections } from './tree';
import { sectionText } from './text';
import { buildLlmMarkdown, buildLlmsIndex } from './llm';
import { OPENSSL_SNIPPET, VERIFY_SAMPLES, eventExample, eventJson } from './webhooks-samples';

const BASE = 'https://api.example.com';
const GROUP = () => buildDocTree(BASE).find((g) => g.id === 'merchant-webhooks')!;
const v = WEBHOOK_TEST_VECTORS[0];
const reference = (secret: string, t: number, body: string) => createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');

describe('Webhooks documentation group', () => {
  it('is a top-level group with the planned topics, in order', () => {
    const g = GROUP();
    expect(g.title).toBe('Webhooks');
    expect(g.topics.map((t) => t.title)).toEqual([
      'Webhooks overview',
      'Set up an endpoint',
      'Events',
      'Event object & payloads',
      'Request headers',
      'Verify signatures (HMAC-SHA256)',
      'Delivery, retries & failures',
      'Handle events safely',
      'Test your endpoint',
      'Troubleshooting',
      'Security best practices',
    ]);
    expect(buildDocTree(BASE).map((x) => x.title)).toContain('Results & reliability');
    // the old "not available yet" statement is gone, and the polling topic still exists
    const all = buildSections(BASE);
    expect(all.find((s) => s.id === 'webhooks')!.title).toBe('Getting the result: webhooks or polling');
    expect(all.map((s) => sectionText(s, BASE)).join(' ')).not.toMatch(/not available yet|not delivered/);
    // ... and so is it in the short index for AI assistants (the generated llms.txt)
    expect(buildLlmsIndex()).not.toMatch(/not available yet|not delivered/);
    expect(buildLlmsIndex()).toMatch(/signed webhooks/);
  });

  it('the verification topic has every sub-section the brief asks for', () => {
    const t = GROUP().topics.find((x) => x.id === 'webhooks-verify')!;
    expect(t.subs.map((s) => s.id)).toEqual(['algorithm', 'raw-body', 'code', 'rotation', 'shell', 'vectors', 'calculator']);
    const text = sectionText(t, BASE);
    for (const word of ['constant-time', 'raw', '300 seconds', 'express', 'flask', 'php://input', 'io.readall', 'openssl', 'cwhs_'])
      expect(text, word).toContain(word);
  });

  it('shows an example payload for EVERY event type, and each one is a valid event', () => {
    for (const type of WEBHOOK_EVENT_TYPES) {
      const ex = eventExample(type, BASE);
      expect(WebhookEventPayloadSchema.safeParse(ex).success, type).toBe(true);
      expect(ex.type).toBe(type);
      expect(JSON.parse(eventJson(type, BASE))).toEqual(ex);
    }
    const payloads = GROUP().topics.find((t) => t.id === 'webhooks-payloads')!;
    const shown = payloads.blocks.filter((b) => b.t === 'response').map((b) => (b.t === 'response' ? b.caption : ''));
    expect(shown).toEqual(['payment.succeeded', 'payment.failed', 'payment.refunded', 'payout.paid', 'payout.failed', 'webhook.test']);
    // payment events are payments (never "pending"); payouts may use their own statuses
    for (const t of ['payment.succeeded', 'payment.failed', 'payment.refunded'] as const)
      expect(eventJson(t, BASE)).not.toMatch(/pending/i);
  });

  it('the displayed test vectors are what a correct signer produces', () => {
    for (const x of WEBHOOK_TEST_VECTORS) expect(reference(x.secret, x.timestamp, x.body), x.name).toBe(x.signature);
    expect(reference(WEBHOOK_ROTATION_VECTOR.currentSecret, WEBHOOK_ROTATION_VECTOR.timestamp, WEBHOOK_ROTATION_VECTOR.body)).toBe(
      WEBHOOK_TEST_VECTORS[0].signature,
    );
    expect(WEBHOOK_ROTATION_VECTOR.header).toBe(
      `t=${WEBHOOK_ROTATION_VECTOR.timestamp},v1=${reference(WEBHOOK_ROTATION_VECTOR.currentSecret, WEBHOOK_ROTATION_VECTOR.timestamp, WEBHOOK_ROTATION_VECTOR.body)},v1=${reference(WEBHOOK_ROTATION_VECTOR.previousSecret, WEBHOOK_ROTATION_VECTOR.timestamp, WEBHOOK_ROTATION_VECTOR.body)}`,
    );
    const page = sectionText(
      GROUP().topics.find((t) => t.id === 'webhooks-verify')!,
      BASE,
    );
    for (const x of WEBHOOK_TEST_VECTORS) expect(page).toContain(x.signature);
    expect(OPENSSL_SNIPPET).toContain(WEBHOOK_TEST_VECTORS[1].signature);
  });

  it('the retry table follows the shared constants', () => {
    const t = GROUP().topics.find((x) => x.id === 'webhooks-delivery')!;
    const table = t.blocks.find((b) => b.t === 'table' && b.caption === 'Attempts');
    expect(table && table.t === 'table' && table.rows).toHaveLength(WEBHOOK_LIMITS.maxAttempts);
    expect(table && table.t === 'table' && table.rows.map((r) => r[1])).toEqual([
      'Immediately (when the event happens)',
      '1 min after attempt 1 failed',
      '5 min after attempt 2 failed',
      '30 min after attempt 3 failed',
      '2 h after attempt 4 failed',
      '6 h after attempt 5 failed',
      '12 h after attempt 6 failed',
      '1 day after attempt 7 failed',
    ]);
  });

  it('is white-label: no processor vocabulary, no processor-shaped secret prefix, in the typed content or the AI kit', () => {
    const FORBIDDEN = /stripe|payment[_ ]?intent|\bpi_[A-Za-z0-9]|client[_ ]?secret|publishable|gateway|\bwhsec_|\bpk_(test|live)_/i;
    const text = GROUP()
      .topics.map((t) => sectionText(t, BASE))
      .join(' ');
    expect(text).not.toMatch(FORBIDDEN);
    for (const s of Object.values(VERIFY_SAMPLES)) expect(s).not.toMatch(FORBIDDEN);
    expect(buildLlmMarkdown()).toContain('Verify a Cash.ew webhook');
  });
});

describe('the verification samples really verify (they are executed against the documented vectors)', () => {
  const nodeSource = VERIFY_SAMPLES.node!;
  const fn = nodeSource.slice(nodeSource.indexOf('function verifySignature'), nodeSource.indexOf('const app = express()'));
  const withClock = (seconds: number) =>
    runInNewContext(`${fn}; verifySignature`, {
      createHmac,
      timingSafeEqual,
      TOLERANCE_SECONDS: WEBHOOK_LIMITS.toleranceSeconds,
      Buffer,
      Date: { now: () => seconds * 1000 },
    }) as (raw: Buffer, header: string | undefined, secret: string) => boolean;

  it('Node.js', () => {
    const ok = withClock(v.timestamp + 10);
    const header = `t=${v.timestamp},v1=${v.signature}`;
    expect(ok(Buffer.from(v.body), header, v.secret)).toBe(true);
    expect(ok(Buffer.from(`${v.body} `), header, v.secret)).toBe(false); // tampered body
    expect(ok(Buffer.from(v.body), header, `${v.secret}x`)).toBe(false); // wrong secret
    expect(ok(Buffer.from(v.body), `t=${v.timestamp},v1=zz`, v.secret)).toBe(false);
    expect(ok(Buffer.from(v.body), undefined, v.secret)).toBe(false);
    expect(ok(Buffer.from(WEBHOOK_ROTATION_VECTOR.body), WEBHOOK_ROTATION_VECTOR.header, WEBHOOK_ROTATION_VECTOR.previousSecret)).toBe(
      true,
    ); // either v1
    expect(ok(Buffer.from(WEBHOOK_ROTATION_VECTOR.body), WEBHOOK_ROTATION_VECTOR.header, WEBHOOK_ROTATION_VECTOR.currentSecret)).toBe(true);
    expect(withClock(v.timestamp + WEBHOOK_LIMITS.toleranceSeconds + 1)(Buffer.from(v.body), header, v.secret)).toBe(false); // stale
    const w = WEBHOOK_TEST_VECTORS[2];
    expect(ok(Buffer.from(w.body, 'utf8'), `t=${w.timestamp},v1=${w.signature}`, w.secret)).toBe(true); // non-ASCII body
  });

  const python = spawnSync('python3', ['-I', '-c', 'print(1)']);
  it.skipIf(python.status !== 0)('Python', () => {
    const src = VERIFY_SAMPLES.python!;
    const def = src.slice(src.indexOf('def verify_signature'), src.indexOf('@app.post'));
    const script = `
import hashlib, hmac, time
SECRET = ${JSON.stringify(v.secret)}.encode()
TOLERANCE_SECONDS = ${WEBHOOK_LIMITS.toleranceSeconds}
time.time = lambda: ${v.timestamp + 10}
${def}
body = ${JSON.stringify(v.body)}.encode()
h = "t=${v.timestamp},v1=${v.signature}"
print(verify_signature(body, h), verify_signature(body + b" ", h), verify_signature(body, "t=${v.timestamp},v1=zz"), verify_signature(body, None), verify_signature(body, "t=${v.timestamp},v1=\\u00e9"))
time.time = lambda: ${v.timestamp + 301}
print(verify_signature(body, h))
`;
    const r = spawnSync('python3', ['-I', '-c', script], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.stdout.trim().split('\n')).toEqual(['True False False False False', 'False']);
  });

  const openssl = spawnSync('openssl', ['version']);
  it.skipIf(openssl.status !== 0)('the openssl one-liner prints the documented signature', () => {
    const script = OPENSSL_SNIPPET.replace(/#.*$/gm, '');
    const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
    expect(r.stdout.trim()).toBe(WEBHOOK_TEST_VECTORS[1].signature);
  });
});
