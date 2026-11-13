import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ListPaymentsQuerySchema, PAYMENT_TOTAL_CAP } from '@cashew/shared';
import { escapeLike, parseAmountTerm } from '../src/modules/payments/search.js';
import { redactSearchUrl } from '../src/lib/redact.js';
import { encodeCursor } from '../src/modules/payments/cursor.js';
import { Client, approvedUser, makeApp, signedUp, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

interface Seed {
  key: string;
  amount: number;
  currency?: 'USD' | 'EUR';
  status?: 'succeeded' | 'failed' | 'refunded';
  method?: string;
  brand?: string | null;
  email?: string | null;
  description?: string | null;
  at: string;
  mode?: 'test' | 'live';
}

/** Inserts rows directly (fixed ids and dates, so every assertion is deterministic). Returns key → id. */
async function seed(accountId: string, rows: Seed[]): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const r of rows) {
    const id = `pay_${r.key}`;
    ids[r.key] = id;
    const method = r.method ?? 'card';
    await t.db.run(
      'INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, card_brand, description, customer_email, failure_code, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id,
      accountId,
      r.mode ?? 'test',
      r.amount,
      r.currency ?? 'USD',
      0,
      0,
      r.status ?? 'succeeded',
      method,
      method === 'card' ? (r.brand === undefined ? 'visa' : r.brand) : null,
      r.description ?? null,
      r.email === undefined ? null : r.email,
      null,
      r.at,
    );
  }
  return ids;
}

const search = async (c: Client, params: Record<string, string | number>) => {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]): [string, string] => [k, String(v)])).toString();
  return c.get(`/api/payments?${qs}`);
};
const keys = (r: { body: { data: Array<{ id: string }> } }) => r.body.data.map((p) => p.id.replace(/^pay_/, ''));
const found = async (c: Client, q: string, extra: Record<string, string | number> = {}) => {
  const r = await search(c, { q, ...extra });
  expect(r.status, `${q}: ${JSON.stringify(r.body)}`).toBe(200);
  return keys(r);
};

describe('payment search (GET /api/payments?q=)', () => {
  let a: Awaited<ReturnType<typeof signedUp>>;
  beforeAll(async () => {
    a = await signedUp(t);
    await seed(a.session.account.id, [
      { key: 'visa1', amount: 4870, email: 'Maria.Garcia12@example.com', description: 'Workshop ticket', at: '2026-03-01T10:00:00.000Z' },
      {
        key: 'mc1',
        amount: 127_240,
        currency: 'EUR',
        brand: 'mastercard',
        email: 'liam.oconnor@example.com',
        description: 'Order #1028',
        at: '2026-03-02T10:00:00.000Z',
      },
      {
        key: 'apple1',
        amount: 4800,
        status: 'failed',
        method: 'apple_pay',
        email: 'sophie.martin@example.com',
        description: 'Pro plan',
        at: '2026-03-03T10:00:00.000Z',
      },
      {
        key: 'google1',
        amount: 2500,
        currency: 'EUR',
        status: 'refunded',
        method: 'google_pay',
        email: 'maria.garcia44@example.com',
        description: 'Gift card',
        at: '2026-03-04T10:00:00.000Z',
      },
      { key: 'cafe1', amount: 999, email: 'joao@example.com', description: 'Café do João', at: '2026-03-05T10:00:00.000Z' },
      { key: 'wild1', amount: 1500, email: 'wild@example.com', description: '100% off_deal', at: '2026-03-06T10:00:00.000Z' },
      {
        key: 'slash1',
        amount: 1600,
        email: 'slash@example.com',
        description: String.raw`back\slash "quote" O'Brien`,
        at: '2026-03-07T10:00:00.000Z',
      },
      {
        key: 'legacy1',
        amount: 7000,
        method: 'sepa_debit',
        email: 'legacy@example.com',
        description: 'SEPA mandate',
        at: '2026-03-08T10:00:00.000Z',
      },
      { key: 'plain1', amount: 100, brand: 'visa', email: null, description: null, at: '2026-03-09T10:00:00.000Z' },
    ]);
  });

  it('matches an e-mail fragment, so a customer "name" works, ignoring case', async () => {
    expect((await found(a.c, 'garcia')).sort()).toEqual(['google1', 'visa1']);
    expect((await found(a.c, 'MARIA.GARCIA12')).sort()).toEqual(['visa1']);
    expect(await found(a.c, '@example.com')).toHaveLength(8);
    expect(await found(a.c, 'oconnor')).toEqual(['mc1']);
  });

  it('matches the description (also with # and punctuation) and ignores accents in both directions', async () => {
    expect(await found(a.c, 'workshop')).toEqual(['visa1']);
    expect(await found(a.c, '#1028')).toEqual(['mc1']);
    expect(await found(a.c, 'Order')).toEqual(['mc1']);
    expect(await found(a.c, 'cafe')).toEqual(['cafe1']); // "Café"
    expect(await found(a.c, 'joao')).toEqual(['cafe1']); // "João" in the description, "joao" in the e-mail
    expect(await found(a.c, 'café')).toEqual(['cafe1']); // accent typed, stored without or with
    expect(await found(a.c, 'JOÃO')).toEqual(['cafe1']);
  });

  it('matches a payment id, a prefix or a fragment (4+ characters)', async () => {
    expect(await found(a.c, 'pay_visa1')).toEqual(['visa1']);
    expect(await found(a.c, 'pay_mc')).toEqual(['mc1']);
    expect(await found(a.c, 'PAY_APPLE')).toEqual(['apple1']);
    expect(await found(a.c, 'oogle1')).toEqual(['google1']);
    expect(await found(a.c, 'pay_')).toHaveLength(9); // every id starts with it
  });

  it('matches an amount in every common form (equal in minor units), and the same text as a plain substring', async () => {
    expect(await found(a.c, '48.70')).toEqual(['visa1']);
    expect(await found(a.c, '$48.70')).toEqual(['visa1']);
    expect(await found(a.c, '€48.70')).toEqual(['visa1']); // the symbol does not narrow the currency: use the Currency filter
    expect(await found(a.c, '48.7')).toEqual(['visa1']);
    expect(await found(a.c, '48,70')).toEqual(['visa1']);
    expect(await found(a.c, '1,272.40')).toEqual(['mc1']);
    expect(await found(a.c, '€1,272.40')).toEqual(['mc1']);
    expect(await found(a.c, '1272.4')).toEqual(['mc1']);
    expect(await found(a.c, '1272.40')).toEqual(['mc1']);
    expect(await found(a.c, '48')).toEqual(['apple1']); // 48.00 exactly, not 48.70
    expect(await found(a.c, '48.00')).toEqual(['apple1']);
    expect(await found(a.c, '48.71')).toEqual([]);
    expect(await found(a.c, '1028')).toEqual(['mc1']); // description "Order #1028"; no payment has amount 10.28
    expect(await found(a.c, '12', { currency: 'EUR' })).toEqual([]); // no amount of 12.00; "12" is not in those e-mails
    expect(await found(a.c, '12')).toEqual(['visa1']); // "garcia12" in an e-mail
  });

  it('matches the method / network label and the status word', async () => {
    expect((await found(a.c, 'visa')).sort()).toEqual(['cafe1', 'plain1', 'slash1', 'visa1', 'wild1']);
    expect(await found(a.c, 'mastercard')).toEqual(['mc1']);
    expect(await found(a.c, 'apple pay')).toEqual(['apple1']); // two words, both in "apple pay"
    expect(await found(a.c, 'google pay')).toEqual(['google1']);
    expect((await found(a.c, 'pay')).sort()).toEqual(['apple1', 'google1']); // 3 letters: ids are not searched, labels are
    expect(await found(a.c, 'failed')).toEqual(['apple1']);
    expect(await found(a.c, 'FAIL')).toEqual(['apple1']);
    expect(await found(a.c, 'refunded')).toEqual(['google1']);
    expect((await found(a.c, 'succeeded')).length).toBe(7);
    expect(await found(a.c, 'sepa')).toEqual(['legacy1']); // legacy methods are still searchable by text
  });

  it('ANDs several words, in any order', async () => {
    expect(await found(a.c, 'maria workshop')).toEqual(['visa1']);
    expect(await found(a.c, 'workshop maria')).toEqual(['visa1']);
    expect(await found(a.c, 'maria visa succeeded')).toEqual(['visa1']);
    expect(await found(a.c, 'maria failed')).toEqual([]);
    expect(await found(a.c, '  maria   gift  ')).toEqual(['google1']);
  });

  it('treats %, _ and \\ as plain characters', async () => {
    expect(await found(a.c, '%')).toEqual(['wild1']); // only the description with a literal %
    expect(await found(a.c, '100%')).toEqual(['wild1']);
    expect(await found(a.c, 'off_deal')).toEqual(['wild1']);
    expect(await found(a.c, 'off%deal')).toEqual([]); // not a wildcard
    expect(await found(a.c, 'off_dea_')).toEqual([]);
    expect(await found(a.c, '_')).toEqual(['wild1']); // underscore in the description; "_" in no e-mail
    expect(await found(a.c, '\\')).toEqual(['slash1']);
    expect(await found(a.c, String.raw`back\slash`)).toEqual(['slash1']);
    expect(await found(a.c, String.raw`\%`)).toEqual([]);
    expect(await found(a.c, String.raw`k\s`)).toEqual(['slash1']);
  });

  it('is immune to SQL injection and odd characters (still scoped, never an error)', async () => {
    for (const q of [
      "' OR 1=1 --",
      "'; DROP TABLE payments; --",
      '"; DROP TABLE payments; --',
      "x' UNION SELECT * FROM users",
      "O'Brien",
      '"quote"',
      '日本語 💳',
      'ñandú',
      '<img src=x onerror=alert(1)>',
      '${7*7} {{7*7}}',
      '́', // lone combining mark
    ]) {
      const r = await search(a.c, { q });
      expect(r.status, q).toBe(200);
      for (const p of r.body.data) expect(p.mode).toBe('test');
    }
    expect(await found(a.c, "O'Brien")).toEqual(['slash1']);
    expect(await found(a.c, '"quote"')).toEqual(['slash1']);
    expect(await found(a.c, "' OR 1=1 --")).toEqual([]);
    expect((await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM payments'))!.n).toBeGreaterThan(5); // nothing was dropped
  });

  it('rejects empty, whitespace-only, over-long, control-character and too-many-word searches', async () => {
    for (const q of ['', '   ', 'x'.repeat(101), 'a\u0000b', 'a\nb', 'a\tb\u007f', 'a b c d e f g', ' ']) {
      const r = await search(a.c, { q });
      expect(r.status, JSON.stringify(q)).toBe(400);
      expect(r.body.error.code).toBe('validation_error');
      expect(r.body.error.fields.q).toBeTruthy();
    }
    expect((await search(a.c, { q: 'x'.repeat(100) })).status).toBe(200);
    expect((await search(a.c, { q: 'a b c d e f' })).status).toBe(200);
    expect((await a.c.get('/api/payments?q=a&q=b')).status).toBe(400); // repeated parameter
  });

  it('can be combined with status, currency and method', async () => {
    expect(await found(a.c, 'maria', { status: 'refunded' })).toEqual(['google1']);
    expect(await found(a.c, 'maria', { currency: 'USD' })).toEqual(['visa1']);
    expect(await found(a.c, 'maria', { method: 'visa' })).toEqual(['visa1']);
    expect(await found(a.c, 'maria', { method: 'google_pay' })).toEqual(['google1']);
    expect(await found(a.c, 'maria', { method: 'mastercard' })).toEqual([]);
    expect(await found(a.c, 'example', { status: 'failed', currency: 'USD', method: 'apple_pay' })).toEqual(['apple1']);
  });
});

describe('method / network filter', () => {
  it('maps visa and mastercard to card + network, and wallets to their method; legacy methods are not filters', async () => {
    const a = await signedUp(t);
    await seed(a.session.account.id, [
      { key: 'm_v', amount: 1000, brand: 'visa', at: '2026-04-01T00:00:00.000Z' },
      { key: 'm_m', amount: 1000, brand: 'mastercard', at: '2026-04-02T00:00:00.000Z' },
      { key: 'm_c', amount: 1000, brand: null, at: '2026-04-03T00:00:00.000Z' }, // card, network unknown
      { key: 'm_a', amount: 1000, method: 'apple_pay', at: '2026-04-04T00:00:00.000Z' },
      { key: 'm_g', amount: 1000, method: 'google_pay', at: '2026-04-05T00:00:00.000Z' },
      { key: 'm_s', amount: 1000, method: 'sepa_debit', at: '2026-04-06T00:00:00.000Z' },
    ]);
    const by = async (method: string) => keys(await search(a.c, { method }));
    expect(await by('visa')).toEqual(['m_v']);
    expect(await by('mastercard')).toEqual(['m_m']);
    expect(await by('apple_pay')).toEqual(['m_a']);
    expect(await by('google_pay')).toEqual(['m_g']);
    expect(keys(await a.c.get('/api/payments'))).toHaveLength(6); // legacy and unknown-network payments still listed
    for (const bad of ['card', 'sepa_debit', 'ideal', 'VISA', "visa' OR 1=1", ''])
      expect((await search(a.c, { method: bad })).status, bad).toBe(400);
  });
});

describe('created range', () => {
  const day = (d: number, h = 0, m = 0, s = 0, ms = 0) => new Date(Date.UTC(2026, 4, d, h, m, s, ms)).toISOString();
  let a: Awaited<ReturnType<typeof signedUp>>;
  beforeAll(async () => {
    a = await signedUp(t);
    await seed(a.session.account.id, [
      { key: 'd0_last', amount: 1000, at: day(9, 23, 59, 59, 999) },
      { key: 'd1_first', amount: 1000, at: day(10) },
      { key: 'd1_mid', amount: 1000, at: day(10, 12) },
      { key: 'd1_last', amount: 1000, at: day(10, 23, 59, 59, 999) },
      { key: 'd2_first', amount: 1000, at: day(11) },
    ]);
  });
  const range = async (from?: string, to?: string) =>
    (await search(a.c, { ...(from ? { createdFrom: from } : {}), ...(to ? { createdTo: to } : {}) })) as {
      status: number;
      body: { data: Array<{ id: string }>; total?: number };
    };

  it('includes the start instant and excludes the end instant (half-open)', async () => {
    expect(keys(await range(day(10), day(11)))).toEqual(['d1_last', 'd1_mid', 'd1_first']);
    expect(keys(await range(day(10), day(10, 12)))).toEqual(['d1_first']);
    expect(keys(await range(day(10, 12), day(10, 12, 0, 0, 1)))).toEqual(['d1_mid']);
  });
  it('supports open ends', async () => {
    expect(keys(await range(day(11)))).toEqual(['d2_first']);
    expect(keys(await range(undefined, day(10)))).toEqual(['d0_last']);
  });
  it('accepts offsets and normalises them to UTC (a São Paulo calendar day)', async () => {
    // 10 May in UTC-03:00 = 10 May 03:00Z … 11 May 03:00Z
    const r = await range('2026-05-10T00:00:00-03:00', '2026-05-11T00:00:00-03:00');
    expect(keys(r)).toEqual(['d2_first', 'd1_last', 'd1_mid']); // 11 May 00:00Z is still 10 May 21:00 in São Paulo
  });
  it('reports the number of matches on the first page, when asked', async () => {
    const r = (await search(a.c, { createdFrom: day(10), createdTo: day(11), includeTotal: 'true' })) as { body: { total?: number } };
    expect(r.body.total).toBe(3);
  });
  it('rejects a reversed, empty, malformed or too wide range', async () => {
    for (const [from, to] of [
      [day(11), day(10)],
      [day(10), day(10)],
      ['2026-05-10', day(11)],
      ['yesterday', day(11)],
      ['2026-13-40T00:00:00Z', day(11)],
      ['2024-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'],
    ] as const) {
      const r = await search(a.c, { createdFrom: from, createdTo: to });
      expect(r.status, `${from} → ${to}`).toBe(400);
    }
    expect((await search(a.c, { createdFrom: '2025-05-10T00:00:00.000Z', createdTo: '2026-05-10T00:00:00.000Z' })).status).toBe(200); // 365 days
    expect((await search(a.c, { createdFrom: '2025-05-10T00:00:00.000Z', createdTo: '2026-05-13T00:00:00.000Z' })).status).toBe(400); // 368 days
  });
});

describe('pagination with filters', () => {
  it('walks every page of a filtered list: no duplicates, no gaps, newest first, ties broken by id', async () => {
    const a = await signedUp(t);
    const rows: Seed[] = [];
    for (let i = 0; i < 40; i++)
      rows.push({
        key: `pg${String(i).padStart(2, '0')}`,
        amount: 1000 + i,
        email: i % 2 ? 'odd@example.com' : 'even@example.com',
        // five payments share each instant, to exercise the (created_at, id) tie-break
        at: new Date(Date.UTC(2026, 5, 1, 0, 0, 0) + Math.floor(i / 5) * 60_000).toISOString(),
      });
    await seed(a.session.account.id, rows);
    const expected = rows
      .filter((r) => r.email === 'odd@example.com')
      .sort((x, y) => (x.at === y.at ? (x.key < y.key ? 1 : -1) : x.at < y.at ? 1 : -1))
      .map((r) => r.key);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    let firstTotal: number | undefined;
    do {
      const r = await search(a.c, { q: 'odd', limit: 7, includeTotal: 'true', ...(cursor ? { cursor } : {}) });
      expect(r.status).toBe(200);
      if (pages === 0) firstTotal = r.body.total;
      else expect(r.body.total).toBeUndefined(); // the count is computed once, on the first page
      seen.push(...keys(r));
      cursor = r.body.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(firstTotal).toBe(20);
    expect(seen).toEqual(expected);
    expect(new Set(seen).size).toBe(20);
  });

  it('a cursor made under other filters only narrows the result: it never breaks, leaks or reaches another account', async () => {
    const a = await signedUp(t);
    const b = await signedUp(t);
    await seed(a.session.account.id, [
      { key: 'cx1', amount: 1000, email: 'cur@example.com', at: '2026-06-01T00:00:00.000Z' },
      { key: 'cx2', amount: 1000, email: 'cur@example.com', at: '2026-06-02T00:00:00.000Z' },
      { key: 'cx3', amount: 1000, email: 'other@example.com', at: '2026-06-03T00:00:00.000Z' },
    ]);
    await seed(b.session.account.id, [{ key: 'cxb1', amount: 1000, email: 'cur@example.com', at: '2026-05-01T00:00:00.000Z' }]);
    const first = await search(a.c, { limit: 1 }); // cx3 …
    const cursor = first.body.nextCursor as string;
    const r = await search(a.c, { q: 'cur', cursor }); // … used under a different filter
    expect(r.status).toBe(200);
    expect(keys(r)).toEqual(['cx2', 'cx1']); // b's cxb1 (older, same e-mail) is never seen
    expect(r.body.total).toBeUndefined();
    // a cursor that points to another account's row is only a position
    const foreign = encodeCursor({ at: '2026-05-01T00:00:00.000Z', id: 'pay_cxb1' });
    expect(keys(await search(a.c, { cursor: foreign }))).toEqual([]);
    for (const bad of [
      'garbage',
      Buffer.from('["x","y"]').toString('base64url'),
      Buffer.from(`["2026-01-01T00:00:00.000Z","a' OR 1=1--"]`).toString('base64url'),
    ])
      expect((await search(a.c, { q: 'cur', cursor: bad })).status, bad).toBe(400);
  });
});

describe('scoping, modes and contract', () => {
  it("never returns another account's payments, even with identical e-mails, ids fragments or amounts", async () => {
    const a = await signedUp(t);
    const b = await signedUp(t);
    await seed(a.session.account.id, [
      { key: 'sc_a', amount: 4242, email: 'same@example.com', description: 'Shared text', at: '2026-07-01T00:00:00.000Z' },
    ]);
    await seed(b.session.account.id, [
      { key: 'sc_b', amount: 4242, email: 'same@example.com', description: 'Shared text', at: '2026-07-01T00:00:00.000Z' },
    ]);
    for (const q of ['same@example.com', 'Shared', '42.42', 'pay_sc', 'sc_b', 'succeeded']) {
      expect(await found(a.c, q), q).not.toContain('sc_b');
      expect(await found(b.c, q), q).not.toContain('sc_a');
    }
    expect(await found(a.c, 'sc_a')).toEqual(['sc_a']);
    expect(await found(b.c, 'sc_b')).toEqual(['sc_b']);
    // an account id smuggled into the query is refused, not honoured
    expect((await a.c.get(`/api/payments?q=same&accountId=${b.session.account.id}`)).status).toBe(400);
    expect((await a.c.get(`/api/payments?q=same&account_id=${b.session.account.id}`)).status).toBe(400);
    // signed out
    expect((await new Client(t.app).get('/api/payments?q=same')).status).toBe(401);
  });

  it('keeps test and live data apart, and live stays behind identity verification', async () => {
    const u = await approvedUser(t);
    await seed(u.session.account.id, [
      { key: 'ml_t', amount: 1111, email: 'modes@example.com', at: '2026-07-02T00:00:00.000Z', mode: 'test' },
      { key: 'ml_l', amount: 1111, email: 'modes@example.com', at: '2026-07-02T00:00:00.000Z', mode: 'live' },
    ]);
    expect(await found(u.c, 'modes')).toEqual(['ml_t']);
    expect(await found(u.c, 'modes', { mode: 'test' })).toEqual(['ml_t']);
    expect(await found(u.c, 'modes', { mode: 'live' })).toEqual(['ml_l']);
    const notVerified = await signedUp(t);
    const r = await search(notVerified.c, { q: 'modes', mode: 'live' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('live_mode_unavailable');
  });

  it('refuses unknown parameters (strict query) and invalid values', async () => {
    const a = await signedUp(t);
    for (const qs of ['foo=1', 'sort=amount', 'query=x', 'status=pending', 'currency=GBP', 'limit=0', 'limit=101', 'mode=staging', 'q=%00'])
      expect((await a.c.get(`/api/payments?${qs}`)).status, qs).toBe(400);
    expect((await a.c.get('/api/payments')).status).toBe(200); // backwards compatible: every parameter is optional
    expect((await a.c.get('/api/payments?status=succeeded&currency=USD&limit=10&mode=test')).status).toBe(200);
  });

  it('returns the documented shape, no store header, and nothing about other accounts', async () => {
    const a = await signedUp(t);
    const b = await signedUp(t);
    await seed(a.session.account.id, [{ key: 'sh_a', amount: 3000, email: 'shape@example.com', at: '2026-07-03T00:00:00.000Z' }]);
    await seed(b.session.account.id, [
      { key: 'sh_b1', amount: 3000, email: 'shape@example.com', at: '2026-07-03T00:00:00.000Z' },
      { key: 'sh_b2', amount: 3000, email: 'shape@example.com', at: '2026-07-04T00:00:00.000Z' },
    ]);
    // existing clients: the body is exactly what it always was
    const plain = await search(a.c, { q: 'shape' });
    expect(Object.keys(plain.body).sort()).toEqual(['data', 'nextCursor']);
    expect(Object.keys((await a.c.get('/api/payments')).body).sort()).toEqual(['data', 'nextCursor']);
    // asking for the total adds two fields, about the caller's own rows only
    const r = await search(a.c, { q: 'shape', includeTotal: 'true' });
    expect(Object.keys(r.body).sort()).toEqual(['data', 'nextCursor', 'total', 'totalCapped']);
    expect(r.body).toMatchObject({ nextCursor: null, total: 1, totalCapped: false });
    expect(r.headers['cache-control']).toMatch(/no-store/);
    expect(JSON.stringify(r.body)).not.toMatch(/select |from payments|account_id|sh_b/i);
    expect(r.body.data[0]).not.toHaveProperty('accountId');
    expect((await search(a.c, { includeTotal: 'yes' })).status).toBe(400);
    expect((await search(a.c, { includeTotal: 'false' })).body).not.toHaveProperty('total');
  });

  it('counts exactly up to the cap, then says so', async () => {
    const a = await signedUp(t);
    await t.db.tx(async () => {
      const rows: Seed[] = [];
      for (let i = 0; i < PAYMENT_TOTAL_CAP + 5; i++)
        rows.push({ key: `cap${i}`, amount: 1000, email: 'cap@example.com', at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString() });
      await seed(a.session.account.id, rows);
    });
    const r = await search(a.c, { q: 'cap', limit: 5, includeTotal: 'true' });
    expect(r.body).toMatchObject({ total: PAYMENT_TOTAL_CAP, totalCapped: true });
    expect(r.body.data).toHaveLength(5);
    const few = await search(a.c, { q: 'cap', limit: 5, status: 'failed', includeTotal: 'true' });
    expect(few.body).toMatchObject({ total: 0, totalCapped: false, data: [] });
  });
});

describe('query parsing (unit)', () => {
  it('parseAmountTerm understands amounts and nothing else', () => {
    const ok: Array<[string, number]> = [
      ['48', 4800],
      ['48.7', 4870],
      ['48.70', 4870],
      ['$48.70', 4870],
      ['€1,272.40', 127_240],
      ['1,272.40', 127_240],
      ['1,272', 127_200],
      ['1272.4', 127_240],
      ['48,70', 4870],
      ['0.5', 50],
      ['999999999', 99_999_999_900],
    ];
    for (const [s, n] of ok) expect(parseAmountTerm(s), s).toBe(n);
    for (const s of ['', '$', 'abc', '48.701', '1.272,40', '12,34,56', '1,27,2', '-5', '4 8', '48.', '.5', '1234567890', '0x10', '1e3'])
      expect(parseAmountTerm(s), s).toBeNull();
  });
  it('escapeLike escapes %, _ and the escape character only', () => {
    expect(escapeLike('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
    expect(escapeLike("it's")).toBe("it's");
  });
  it('the shared schema normalises dates to UTC and trims the search', () => {
    const r = ListPaymentsQuerySchema.parse({
      q: '  maria  ',
      createdFrom: '2026-05-10T00:00:00-03:00',
      createdTo: '2026-05-11T00:00:00-03:00',
    });
    expect(r).toMatchObject({
      q: 'maria',
      createdFrom: '2026-05-10T03:00:00.000Z',
      createdTo: '2026-05-11T03:00:00.000Z',
      mode: 'test',
      limit: 25,
    });
  });
});

describe('request log', () => {
  it('keeps the search text out of logged URLs', () => {
    expect(redactSearchUrl('/api/payments?mode=test&q=maria.garcia%40example.com&limit=25')).toBe(
      '/api/payments?mode=test&q=[redacted]&limit=25',
    );
    expect(redactSearchUrl('/api/payments?q=a&q=b#x')).toBe('/api/payments?q=[redacted]&q=[redacted]#x');
    expect(redactSearchUrl('/api/payments?status=failed')).toBe('/api/payments?status=failed');
    expect(redactSearchUrl('/api/payments/pay_q=1')).toBe('/api/payments/pay_q=1');
  });
});

describe('performance', () => {
  it('serves a filtered page from 5,000 payments well under 300 ms, on the account + mode + date index (no full scan)', async () => {
    const a = await signedUp(t);
    const other = await signedUp(t);
    await t.admin.run(
      `INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, card_brand, description, customer_email, failure_code, created_at)
       SELECT 'pay_perf' || i, CASE WHEN i % 5 = 4 THEN ?::text ELSE ?::text END, 'test', 1000 + i, CASE WHEN i % 2 = 1 THEN 'USD' ELSE 'EUR' END, 0, 0,
              CASE WHEN i % 9 = 0 THEN 'failed' ELSE 'succeeded' END, CASE WHEN i % 3 = 0 THEN 'apple_pay' ELSE 'card' END,
              CASE WHEN i % 3 = 0 THEN NULL WHEN i % 2 = 1 THEN 'visa' ELSE 'mastercard' END, 'Order #' || i, 'customer' || (i % 40) || '@example.com', NULL,
              to_char(timestamp '2026-01-01 00:00:00' + i * interval '10 minutes', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         FROM generate_series(0, 4999) AS i`,
      other.session.account.id,
      a.session.account.id,
    );
    await t.admin.script('ANALYZE payments');
    // Best of three, so a busy machine (parallel test files, CI neighbours) does not decide the outcome.
    const timed = async (params: Record<string, string | number>) => {
      let best = Infinity;
      let last: Awaited<ReturnType<typeof search>> | undefined;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        last = await search(a.c, params);
        best = Math.min(best, performance.now() - t0);
        expect(last.status).toBe(200);
      }
      return { r: last!, ms: best };
    };
    await timed({ limit: 25 }); // warm-up (statement cache, JIT)
    const cases: Array<Record<string, string | number>> = [
      { q: 'customer7 order', limit: 25, includeTotal: 'true' },
      { q: 'zzz-no-match', limit: 25, includeTotal: 'true' },
      { q: '12.34', limit: 25 },
      { status: 'failed', method: 'visa', limit: 25 },
      { createdFrom: '2026-01-10T00:00:00.000Z', createdTo: '2026-01-12T00:00:00.000Z', q: 'customer', limit: 25 },
    ];
    for (const params of cases) {
      const { r, ms } = await timed(params);
      expect(ms, JSON.stringify(params)).toBeLessThan(300);
      expect(r.body.data.length).toBeLessThanOrEqual(25);
    }
    // deep page: the keyset cursor seeks into the index instead of skipping rows
    const first = await search(a.c, { limit: 100 });
    let cursor = first.body.nextCursor as string;
    for (let i = 0; i < 20 && cursor; i++) {
      const r = await search(a.c, { limit: 100, cursor });
      cursor = r.body.nextCursor;
    }
    const deep = await timed({ limit: 100, cursor });
    expect(deep.ms).toBeLessThan(300);

    // query plans: the index on (account_id, mode, created_at) serves the main path; a date range narrows it further
    const plan = async (sql: string, ...args: Array<string | number>) =>
      (await t.admin.all<{ 'QUERY PLAN': string }>(`EXPLAIN ${sql}`, ...args)).map((x) => x['QUERY PLAN']).join(' | ');
    const base = 'SELECT * FROM payments WHERE account_id = ? AND mode = ?';
    expect(await plan(`${base} AND status = ? ORDER BY created_at DESC, id DESC LIMIT 26`, 'x', 'test', 'failed')).toMatch(
      /Index Scan.* on payments .*idx_payments_acct|idx_payments_acct/,
    );
    expect(
      await plan(`${base} AND created_at >= ? AND created_at < ? ORDER BY created_at DESC, id DESC LIMIT 26`, 'x', 'test', 'a', 'b'),
    ).toMatch(/created_at >= .*created_at < /);
    expect(
      await plan(
        `${base} AND created_at <= ? AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT 26`,
        'x',
        'test',
        'a',
        'a',
        'a',
        'b',
      ),
    ).toMatch(/created_at <= /);
    for (const sql of [`${base} ORDER BY created_at DESC, id DESC`, `${base} AND currency = 'USD'`])
      expect(await plan(sql, 'x', 'test')).not.toMatch(/Seq Scan on payments/);
  });
});
