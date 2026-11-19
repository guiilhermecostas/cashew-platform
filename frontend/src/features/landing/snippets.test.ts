// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { REQ, RES } from '../developers/docs/content/examples';
import { renderRequest } from '../developers/docs/content/requests';
import { API_BASE, CURL_SNIPPET, NODE_SNIPPET, REQUEST_SNIPPET, RESPONSE_SNIPPET, WEBHOOK_SNIPPET, tokenize } from './snippets';

describe('landing code snippets', () => {
  it('are the documentation’s own request (cURL and Node.js), character for character', () => {
    expect(CURL_SNIPPET).toBe(renderRequest(REQ.createEur, 'curl', API_BASE));
    expect(NODE_SNIPPET).toBe(renderRequest(REQ.createEur, 'node', API_BASE));
  });

  it('show the same request as the HTTP message, and the real fields of the answer', () => {
    const body = REQ.createEur.body;
    expect(JSON.parse(REQUEST_SNIPPET.slice(REQUEST_SNIPPET.indexOf('{')))).toEqual(body);
    expect(REQUEST_SNIPPET).toContain(`${REQ.createEur.method} ${REQ.createEur.path}`);
    expect(REQUEST_SNIPPET).toContain(`Idempotency-Key: ${REQ.createEur.headers['Idempotency-Key']}`);
    const answer = JSON.parse(RESPONSE_SNIPPET) as Record<string, unknown>;
    const docs = JSON.parse(RES.sessionEur(API_BASE)) as Record<string, unknown>;
    for (const key of Object.keys(answer)) expect(answer[key]).toEqual(docs[key]);
    expect(answer).toHaveProperty('checkoutUrl');
  });

  it('use the real webhook header names', () => {
    expect(WEBHOOK_SNIPPET).toContain('Cash.ew-Signature: t=');
    expect(WEBHOOK_SNIPPET).toContain('Cash.ew-Event-Type: payment.succeeded');
    expect(JSON.parse(WEBHOOK_SNIPPET.slice(WEBHOOK_SNIPPET.indexOf('{')))).toMatchObject({ type: 'payment.succeeded' });
  });
});

describe('tokenize', () => {
  const all = [CURL_SNIPPET, NODE_SNIPPET, REQUEST_SNIPPET, RESPONSE_SNIPPET, WEBHOOK_SNIPPET];
  it.each(all.map((code, i) => [i, code] as const))('gives back exactly the input (snippet %i)', (_i, code) => {
    expect(
      tokenize(code)
        .map(([text]) => text)
        .join(''),
    ).toBe(code);
  });

  it('colours strings, keys, numbers, flags, headers, paths and comments', () => {
    const kinds = (code: string) => tokenize(code).filter(([, k]) => k);
    expect(kinds('{ "a": "b", "n": 5 }')).toEqual(
      expect.arrayContaining([
        ['"a"', 'key'],
        ['"b"', 'str'],
        ['5', 'num'],
      ]),
    );
    expect(kinds('curl -X POST "https://x.test/a"')).toEqual(
      expect.arrayContaining([
        ['curl', 'kw'],
        ['-X', 'flag'],
        ['POST', 'kw'],
        ['"https://x.test/a"', 'str'],
      ]),
    );
    expect(kinds('Cash.ew-Signature: t=1')).toEqual(expect.arrayContaining([['Cash.ew-Signature', 'hdr']]));
    expect(kinds('POST /v1/payment-sessions')).toEqual(expect.arrayContaining([['/v1/payment-sessions', 'path']]));
    expect(kinds("  Authorization: 'x',")).toEqual(
      expect.arrayContaining([
        ['Authorization', 'key'],
        ["'x'", 'str'],
      ]),
    );
    expect(kinds('// Server-side only')).toEqual([['// Server-side only', 'com']]);
    expect(kinds('const a = await fetch(x)')).toEqual(
      expect.arrayContaining([
        ['const', 'kw'],
        ['await', 'kw'],
        ['fetch', 'fn'],
      ]),
    );
  });

  it('never throws, whatever it is given', () => {
    for (const odd of ['', '"unterminated', "'", '\\', '###', '{{{{', '\u0000\ud83d', 'a'.repeat(5000)]) {
      expect(() => tokenize(odd)).not.toThrow();
      expect(
        tokenize(odd)
          .map(([t]) => t)
          .join(''),
      ).toBe(odd);
    }
  });
});
