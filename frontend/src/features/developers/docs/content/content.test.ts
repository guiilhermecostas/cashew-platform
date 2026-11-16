import { describe, expect, it } from 'vitest';
import { BUILDERS, EXAMPLE_ID, amountToMinor } from './builders';
import { REQ } from './examples';
import { GROUPS, SECTION_SOURCES, buildDocTree, buildSections, resolveTopicId, splitTopic, LANGS, renderRequest, type Req } from './index';
import { sectionText } from './text';

const BASE = 'http://localhost:5173';
const KEY_LIKE = /sk_(test|live)_[A-Za-z0-9_-]{8,}/;

describe('renderRequest', () => {
  it('writes the Bearer header, the endpoint and the body in every language', () => {
    for (const lang of LANGS) {
      const code = renderRequest(REQ.createUsd, lang, BASE);
      expect(code, lang).toContain('Bearer YOUR_SECRET_KEY');
      expect(code, lang).toContain(`${BASE}/v1/payment-sessions`);
      expect(code, lang).toContain('2500');
      expect(code, lang).toContain('usd');
      expect(code, lang).toContain('order-1042');
      expect(code, lang).not.toMatch(KEY_LIKE);
    }
  });

  it('uses each language’s idioms', () => {
    expect(renderRequest(REQ.createUsd, 'curl', BASE)).toMatch(
      /^curl -X POST "http:\/\/localhost:5173\/v1\/payment-sessions" \\\n {2}-H "Authorization: Bearer YOUR_SECRET_KEY"/,
    );
    expect(renderRequest(REQ.createUsd, 'node', BASE)).toContain("'Idempotency-Key': 'order-1042'");
    expect(renderRequest(REQ.createUsd, 'python', BASE)).toContain('requests.post(');
    expect(renderRequest(REQ.createUsd, 'php', BASE)).toContain("CURLOPT_CUSTOMREQUEST => 'POST'");
    expect(renderRequest(REQ.createUsd, 'go', BASE)).toContain('http.NewRequest("POST"');
  });

  it('handles GET requests with a query string and no body', () => {
    const r: Req = { method: 'GET', path: '/v1/payment-sessions', query: { status: 'succeeded', limit: 5, cursor: 'a b&c' } };
    expect(renderRequest(r, 'curl', BASE)).toContain('?status=succeeded&limit=5&cursor=a%20b%26c"');
    expect(renderRequest(r, 'curl', BASE)).not.toContain('-d ');
    expect(renderRequest(r, 'python', BASE)).toContain('params=');
    expect(renderRequest(r, 'go', BASE)).toContain('nil)');
    expect(renderRequest(r, 'go', BASE)).not.toContain('strings');
  });

  it('escapes quotes so snippets stay valid', () => {
    const r: Req = {
      method: 'POST',
      path: '/v1/payment-sessions',
      body: { amount: 50, currency: 'usd', description: `It's "quoted" \\ back` },
    };
    expect(renderRequest(r, 'curl', BASE)).toContain(`It'\\''s`);
    expect(renderRequest(r, 'node', BASE)).toContain(`It\\'s "quoted" \\\\ back`);
    expect(renderRequest(r, 'php', BASE)).toContain(`It\\'s "quoted" \\\\ back`);
    expect(renderRequest(r, 'python', BASE)).toContain(`"It's \\"quoted\\" \\\\ back"`);
  });

  it('adds the mode note as a comment, never as part of the key', () => {
    const code = renderRequest(REQ.balance, 'curl', BASE, 'Test mode: use a key that starts with sk_test_');
    expect(code.startsWith('# Test mode')).toBe(true);
    expect(renderRequest(REQ.balance, 'php', BASE, 'note').startsWith('<?php\n// note')).toBe(true);
  });
});

describe('the description parameter', () => {
  it('tells merchants to name the product they really sell, in the reference and in the builders', async () => {
    const { CREATE_PARAMS } = await import('./sessions');
    const row = CREATE_PARAMS.find((p) => p.name === 'description');
    expect(row?.description).toContain('Terms of Service');
  });
});

describe('request builders', () => {
  const create = BUILDERS.create!;
  const ok = (v: Record<string, unknown>) => {
    const r = create.build({ ...create.defaults, ...(v as object) } as never);
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    return r.req;
  };

  it('converts major units to minor units with the shared helper', () => {
    expect(amountToMinor('12.34')).toEqual({ ok: true, minor: 1234 });
    expect(amountToMinor('0.5')).toEqual({ ok: true, minor: 50 });
    expect(amountToMinor('1,234.50')).toEqual({ ok: true, minor: 123450 });
    for (const bad of ['', 'abc', '1.234', '0.49', '-5', '9999999999.00']) expect(amountToMinor(bad).ok, bad).toBe(false);
    expect((ok({ amount: '12.34' }).body as { amount: number }).amount).toBe(1234);
  });

  it('writes usd and eur in lower case whatever the case of the input', () => {
    expect((ok({ currency: 'USD' }).body as { currency: string }).currency).toBe('usd');
    expect((ok({ currency: 'eur' }).body as { currency: string }).currency).toBe('eur');
    expect((ok({ currency: ' EUR ' }).body as { currency: string }).currency).toBe('eur');
  });

  it('includes only the optional fields that were filled in', () => {
    const r = ok({ description: '', customerEmail: '', metadata: [], idempotencyKey: '', returnUrl: '' });
    expect(r.body).toEqual({ amount: 2500, currency: 'usd' });
    expect(r.headers).toBeUndefined();
    const full = ok({
      customerEmail: 'a@example.com',
      returnUrl: 'https://shop.example.com/ok',
      metadata: [
        { k: 'order_id', v: '7' },
        { k: '', v: '' },
      ],
    });
    expect(full.body).toMatchObject({
      customerEmail: 'a@example.com',
      returnUrl: 'https://shop.example.com/ok',
      metadata: { order_id: '7' },
    });
    expect(full.headers).toEqual({ 'Idempotency-Key': 'order-1042' });
  });

  it('reports the same problems as the API', () => {
    const bad = (v: Record<string, unknown>) => {
      const r = create.build({ ...create.defaults, ...(v as object) } as never);
      return r.ok ? {} : r.errors;
    };
    expect(bad({ amount: '1.234' }).amount).toMatch(/at most 2 decimals/);
    expect(bad({ customerEmail: 'nope' }).customerEmail).toBeTruthy();
    expect(bad({ returnUrl: 'http://evil.example.com' }).returnUrl).toBeTruthy();
    expect(bad({ idempotencyKey: 'has space' }).idempotencyKey).toBeTruthy();
    expect(bad({ metadata: [{ k: 'bad key!', v: 'x' }] }).metadata).toBeTruthy();
    expect(
      bad({
        metadata: [
          { k: 'a', v: '1' },
          { k: 'a', v: '2' },
        ],
      }).metadata,
    ).toBeTruthy();
    expect(bad({ description: 'x'.repeat(201) }).description).toBeTruthy();
  });

  it('builds retrieve, list, refund and balance requests', () => {
    expect(BUILDERS.retrieve!.build({ id: EXAMPLE_ID })).toEqual({
      ok: true,
      req: { method: 'GET', path: `/v1/payment-sessions/${EXAMPLE_ID}` },
    });
    expect(BUILDERS.retrieve!.build({ id: 'nope' }).ok).toBe(false);
    expect(BUILDERS.list!.build({ limit: '10', status: 'succeeded', currency: 'eur', cursor: '' })).toEqual({
      ok: true,
      req: { method: 'GET', path: '/v1/payment-sessions', query: { limit: 10, status: 'succeeded', currency: 'eur' } },
    });
    expect(BUILDERS.list!.build({ limit: '101' }).ok).toBe(false);
    expect(BUILDERS.refund!.build({ id: EXAMPLE_ID, amount: '' })).toMatchObject({ ok: true, req: { body: {} } });
    expect(BUILDERS.refund!.build({ id: EXAMPLE_ID, amount: '10.00' })).toMatchObject({ ok: true, req: { body: { amount: 1000 } } });
    expect(BUILDERS.balance!.build({})).toMatchObject({ ok: true, req: { path: '/v1/balance' } });
  });
});

describe('docs content', () => {
  const sections = buildSections(BASE);
  it('has unique section ids and a heading, lead and blocks for each', () => {
    expect(new Set(sections.map((s) => s.id)).size).toBe(sections.length);
    for (const s of sections) {
      expect(s.title).toBeTruthy();
      expect(s.lead).toBeTruthy();
      expect(s.blocks.length).toBeGreaterThan(0);
    }
  });
  it('every request sample uses the placeholder key and never a key-like value', () => {
    for (const s of sections)
      for (const b of s.blocks)
        if (b.t === 'request')
          for (const [lang, code] of Object.entries(b.sample(BASE))) {
            expect(code, `${s.id}/${b.caption}/${lang}`).toContain('YOUR_SECRET_KEY');
            expect(code).not.toMatch(KEY_LIKE);
          }
  });
  it('has endpoint cards, example responses and common mistakes for every endpoint section', () => {
    for (const id of ['create-payment', 'retrieve-payment', 'refunds', 'balance']) {
      const s = sections.find((x) => x.id === id)!;
      expect(
        s.blocks.some((b) => b.t === 'endpoint'),
        id,
      ).toBe(true);
      expect(
        s.blocks.some((b) => b.t === 'response'),
        id,
      ).toBe(true);
      expect(
        s.blocks.some((b) => b.t === 'mistakes'),
        id,
      ).toBe(true);
      expect(
        s.blocks.some((b) => b.t === 'builder'),
        id,
      ).toBe(true);
    }
  });
  it('indexes text for search', () => {
    expect(
      sectionText(
        sections.find((s) => s.id === 'errors')!,
        BASE,
      ),
    ).toContain('rate_limited');
  });
});

describe('documentation tree', () => {
  const tree = buildDocTree(BASE);
  const topics = tree.flatMap((g) => g.topics);

  it('places every section in exactly one group (nothing is orphaned) and every group entry exists', () => {
    const defined = SECTION_SOURCES.flatMap((source) => source(BASE)).map((s) => s.id);
    const grouped = GROUPS.flatMap((g) => g.topics);
    expect([...grouped].sort()).toEqual([...defined].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(topics.map((t) => t.id)).toEqual(grouped);
  });

  it('builds sub-sections from `sub` blocks with unique, URL-safe ids, and keeps all other content', () => {
    for (const t of topics) {
      const { intro, subs } = splitTopic(t.blocks);
      expect(t.subs.map((s) => s.id)).toEqual(subs.map((s) => s.id));
      for (const s of t.subs) {
        expect(s.id, `${t.id}/${s.id}`).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
        expect(s.title).toBeTruthy();
      }
      expect(new Set(t.subs.map((s) => s.id)).size, t.id).toBe(t.subs.length);
      // splitting loses nothing: every non-`sub` block lands in the introduction or in one sub-section
      const kept = intro.length + subs.reduce((n, s) => n + s.blocks.length, 0);
      expect(kept, t.id).toBe(t.blocks.filter((b) => b.t !== 'sub').length);
    }
  });

  it('resolves topic ids: unknown and missing fall back to the first topic, old ids are mapped', () => {
    expect(resolveTopicId('errors', topics)).toBe('errors');
    expect(resolveTopicId('nope', topics)).toBe('overview');
    expect(resolveTopicId(null, topics)).toBe('overview');
    expect(resolveTopicId('', topics)).toBe('overview');
    expect(resolveTopicId('create', topics)).toBe('create-payment');
    expect(resolveTopicId('go-live', topics)).toBe('going-live');
    expect(resolveTopicId('integration', topics)).toBe('hosted-checkout');
    expect(resolveTopicId('retrieve', topics)).toBe('retrieve-payment');
  });

  it('every in-text link points at an existing topic (and sub-section)', () => {
    const ids = new Map(topics.map((t) => [t.id, new Set(t.subs.map((s) => s.id))]));
    const text = JSON.stringify(topics, (_k, v) => (typeof v === 'function' ? v(BASE) : v));
    for (const m of text.matchAll(/\]\(#([a-z0-9-]+)(?:\/([a-z0-9-]+))?\)/g)) {
      expect(ids.has(m[1]!), `link #${m[1]}`).toBe(true);
      if (m[2]) expect(ids.get(m[1]!)!.has(m[2]), `link #${m[1]}/${m[2]}`).toBe(true);
    }
  });
});
