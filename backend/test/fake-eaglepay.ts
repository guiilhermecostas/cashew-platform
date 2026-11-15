import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';

/** A fake of the MB WAY payment partner: a real HTTP server on a random local port, programmable per test. No test ever touches the network. */
export interface FakeTx {
  id: string;
  amount: number;
  status: string; // the partner's words: pending | completed | rejected | refunded | chargeback | something-new
  grossAmount: number | null;
  body: Record<string, unknown>;
  headers: Record<string, string | string[] | undefined>;
}
export interface FakeEaglepay {
  url: string;
  txs: Map<string, FakeTx>;
  calls: Array<{ method: string; path: string; headers: Record<string, string | string[] | undefined>; body: unknown }>;
  /** Behaviour overrides for the NEXT calls. */
  mode: {
    create?:
      'ok' | '400' | '401' | '429' | '500' | 'timeout' | 'bad-json' | 'bad-shape' | 'huge' | 'redirect' | 'wrong-base' | 'wrong-total';
    lookup?: 'ok' | '500' | 'wrong-id' | 'bad-json';
    balance?: 'ok' | '401';
  };
  /** What lookups report for the gross amount of a completed charge (null = not reported). */
  grossOf?: (tx: FakeTx) => number | null;
  close(): Promise<void>;
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });

export async function startFakeEaglepay(): Promise<FakeEaglepay> {
  const f: FakeEaglepay = {
    url: '',
    txs: new Map(),
    calls: [],
    mode: {},
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
  const server: Server = createServer(async (req, res) => {
    const raw = await readBody(req);
    let body: unknown = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = raw;
    }
    const path = (req.url ?? '').split('?')[0]!;
    f.calls.push({ method: req.method ?? '', path, headers: req.headers, body });
    const json = (status: number, obj: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.method === 'POST' && path === '/api/v1/public/payment/transaction') {
      const m = f.mode.create ?? 'ok';
      if (m === 'timeout') return; // never answers
      if (m === '400') return json(400, { message: 'secret detail: do not forward sk_live_LEAK' });
      if (m === '401') return json(401, { message: 'bad credentials' });
      if (m === '429') return json(429, { message: 'slow down' });
      if (m === '500') return json(500, { message: 'boom' });
      if (m === 'bad-json') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end('{not json');
      }
      if (m === 'bad-shape') return json(200, { hello: 'world' });
      if (m === 'huge') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end('{"id":"x","pad":"' + 'a'.repeat(400 * 1024) + '"}');
      }
      if (m === 'redirect') {
        res.writeHead(302, { location: 'https://evil.example/steal' });
        return res.end();
      }
      const b = body as { amount: number };
      const id = `tx-${randomBytes(6).toString('hex')}`;
      const vat = Math.floor((b.amount * 2300 + 5000) / 10000);
      f.txs.set(id, {
        id,
        amount: b.amount,
        status: 'pending',
        grossAmount: null,
        body: b as Record<string, unknown>,
        headers: req.headers,
      });
      return json(200, {
        id,
        amount: b.amount,
        paymentMethod: 'mbway',
        currency: 'EUR',
        status: 'pending',
        vat: {
          rate: 0.23,
          included: false,
          baseAmount: m === 'wrong-base' ? b.amount + 1 : b.amount,
          amount: vat,
          totalAmount: m === 'wrong-total' ? b.amount + vat + 5 : b.amount + vat,
        },
        instructions: { expiresAt: new Date(Date.now() + 4 * 60_000).toISOString() },
      });
    }
    const look = /^\/api\/v1\/public\/payment\/transaction\/([^/]+)$/.exec(path);
    if (req.method === 'GET' && look) {
      const m = f.mode.lookup ?? 'ok';
      if (m === '500') return json(500, { message: 'boom' });
      if (m === 'bad-json') {
        res.writeHead(200);
        return res.end('nope');
      }
      const tx = f.txs.get(look[1]!);
      if (!tx) return json(404, { message: 'not found' });
      return json(200, {
        id: m === 'wrong-id' ? 'someone-else' : tx.id,
        amount: tx.amount,
        paymentMethod: 'mbway',
        status: tx.status,
        ...(tx.status === 'completed'
          ? {
              grossAmount: f.grossOf ? f.grossOf(tx) : (tx.grossAmount ?? tx.amount),
              feeAmount: 100,
              netAmount: tx.amount - 100,
              paidAt: new Date().toISOString(),
            }
          : {}),
      });
    }
    if (req.method === 'GET' && path === '/api/v1/balance')
      return (f.mode.balance ?? 'ok') === '401' ? json(401, { message: 'no' }) : json(200, { available: 0 });
    json(404, { message: 'no route' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  f.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return f;
}
