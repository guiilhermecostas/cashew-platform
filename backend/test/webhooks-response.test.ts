import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WEBHOOK_LIMITS } from '@cashew/shared';
import { MAX_RESPONSE_READ_BYTES, summariseResponse } from '../src/modules/webhooks/response.js';
import { HttpWebhookSender } from '../src/modules/webhooks/sender.js';

/**
 * What is kept of the answer of a receiving server (ADR-0027). It is a third party's text: cut, cleaned, text only, and never interpreted.
 */
const buf = (s: string | number[]) => Buffer.from(s as string);

describe('summariseResponse', () => {
  it('keeps a JSON or plain-text answer verbatim, with its content type', () => {
    expect(
      summariseResponse({ 'content-type': 'application/json; charset=utf-8' }, buf('{"ok":false,"error":"bad signature"}'), false),
    ).toEqual({
      contentType: 'application/json; charset=utf-8',
      location: null,
      body: '{"ok":false,"error":"bad signature"}',
      truncated: false,
    });
    expect(summariseResponse({ 'content-type': 'text/plain' }, buf('Internal Server Error'), false).body).toBe('Internal Server Error');
    expect(summariseResponse({ 'content-type': 'application/problem+json' }, buf('{}'), false).body).toBe('{}');
    expect(summariseResponse({ 'content-type': 'text/html' }, buf('<h1>502 Bad Gateway</h1>'), false).body).toBe(
      '<h1>502 Bad Gateway</h1>',
    ); // stored as TEXT: the screen shows it as text
  });

  it('cuts the body at the maximum number of CHARACTERS (never in the middle of one) and says so', () => {
    const max = WEBHOOK_LIMITS.responseBodyMaxChars;
    const long = summariseResponse({ 'content-type': 'text/plain' }, buf('a'.repeat(max + 500)), false);
    expect([...long.body!]).toHaveLength(max);
    expect(long.truncated).toBe(true);
    const exact = summariseResponse({ 'content-type': 'text/plain' }, buf('a'.repeat(max)), false);
    expect(exact.truncated).toBe(false);
    const emoji = summariseResponse({ 'content-type': 'text/plain' }, buf('😀'.repeat(max + 10)), false);
    expect([...emoji.body!]).toHaveLength(max);
    expect(emoji.body).not.toContain('�');
    // the server had more than we read
    expect(summariseResponse({ 'content-type': 'text/plain' }, buf('short'), true).truncated).toBe(true);
    // a multi-byte character split by the read limit leaves no replacement character at the end
    const split = buf('x'.repeat(10)).subarray(0, 10);
    expect(summariseResponse({ 'content-type': 'text/plain' }, Buffer.concat([split, Buffer.from('😀').subarray(0, 2)]), true).body).toBe(
      'x'.repeat(10),
    );
  });

  it('does not store what is not text: an image, a compressed stream, a body with NUL bytes (only the type is kept)', () => {
    for (const ct of ['image/png', 'application/octet-stream', 'application/gzip', 'application/pdf'])
      expect(summariseResponse({ 'content-type': ct }, buf('PNGDATA'), false)).toEqual({
        contentType: ct,
        location: null,
        body: null,
        truncated: false,
      });
    expect(summariseResponse({ 'content-type': 'text/plain' }, buf([0x61, 0x00, 0x62] as never), false).body).toBeNull();
    // no declared type: text is kept, binary is not
    expect(summariseResponse({}, buf('plain'), false).body).toBe('plain');
    expect(summariseResponse({}, Buffer.from([0x89, 0x50, 0x00, 0x47]), false).body).toBeNull();
  });

  it('removes control characters and the bidirectional overrides that make text read differently from how it is stored; keeps tabs and new lines', () => {
    const dirty = 'ok\u0007\u001b[31m red‮ txt⁦⁩ \u007f\u0085 end\ttab\nline\r\n';
    const r = summariseResponse({ 'content-type': 'text/plain' }, buf(dirty), false);
    expect(r.body).toBe('ok[31m red txt end\ttab\nline\r\n');
    // markup and script are NOT touched: they are text, and are shown as text
    const xss = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    expect(summariseResponse({ 'content-type': 'text/html' }, buf(xss), false).body).toBe(xss);
  });

  it('keeps only the content type and, for a redirect, where it points: one line, cut, never other headers', () => {
    const r = summariseResponse(
      {
        'content-type': ['text/plain', 'x'],
        location: `https://example.com/${'p'.repeat(900)}\r\nSet-Cookie: a=b`,
        ...({ 'set-cookie': 'secret=1', server: 'nginx' } as object),
      },
      buf('moved'),
      false,
    );
    expect(r.location).toMatch(/^https:\/\/example\.com\/p+/);
    expect([...r.location!].length).toBeLessThanOrEqual(500);
    expect(r.location).not.toMatch(/[\r\n]/);
    expect(JSON.stringify(r)).not.toMatch(/secret=1|nginx/);
    expect(summariseResponse({ 'content-type': 'x'.repeat(400) }, buf('a'), false).contentType!.length).toBe(200);
    expect(summariseResponse({}, Buffer.alloc(0), false)).toEqual({ contentType: null, location: null, body: null, truncated: false });
  });
});

describe('HttpWebhookSender keeps the answer (real sockets, loopback only)', () => {
  let server: http.Server;
  let base: string;
  let handler: http.RequestListener = (_q, s) => s.end('ok');
  beforeAll(async () => {
    server = http.createServer((req, res) => req.on('data', () => undefined).on('end', () => handler(req, res)));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });
  const send = (url = `${base}/h`) =>
    new HttpWebhookSender({ policy: { allowLoopback: true }, timeoutMs: 2_000 }).send({
      url,
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });

  it('a 500 with a JSON body: the status, the type and the text', async () => {
    handler = (_q, s) => {
      s.writeHead(500, { 'Content-Type': 'application/json' });
      s.end('{"error":"db down"}');
    };
    const r = await send();
    expect(r.status).toBe(500);
    expect(r.response).toEqual({ contentType: 'application/json', location: null, body: '{"error":"db down"}', truncated: false });
  });

  it('a redirect: the status and where it points, and it is NOT followed', async () => {
    let followed = false;
    handler = (q, s) => {
      if (q.url === '/h') {
        s.writeHead(302, { Location: 'https://example.com/new', 'Content-Type': 'text/html' });
        return s.end('<a href="https://example.com/new">moved</a>');
      }
      followed = true;
      s.end('no');
    };
    const r = await send();
    expect(r.status).toBe(302);
    expect(r.response).toMatchObject({ location: 'https://example.com/new', body: '<a href="https://example.com/new">moved</a>' });
    expect(followed).toBe(false);
  });

  it('a huge answer is cut at the read limit, marked truncated, and the connection is dropped (the rest is never stored)', async () => {
    handler = (_q, s) => {
      s.writeHead(200, { 'Content-Type': 'text/plain' });
      s.end('z'.repeat(MAX_RESPONSE_READ_BYTES * 4));
    };
    const r = await send();
    expect(r.status).toBe(200);
    expect(r.response!.truncated).toBe(true);
    expect([...r.response!.body!].length).toBeLessThanOrEqual(WEBHOOK_LIMITS.responseBodyMaxChars);
  });

  it('an empty answer and a binary one keep no body; a server that does not answer has no response at all', async () => {
    handler = (_q, s) => s.writeHead(204).end();
    expect((await send()).response).toMatchObject({ body: null, truncated: false });
    handler = (_q, s) => {
      s.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      s.end(Buffer.from([1, 2, 3]));
    };
    expect((await send()).response).toMatchObject({ contentType: 'application/octet-stream', body: null });
    const refused = await send('http://127.0.0.1:1/h');
    expect(refused.status).toBeNull();
    expect(refused.error).toBe('connection_failed');
    expect(refused.response).toBeUndefined();
  });
});
