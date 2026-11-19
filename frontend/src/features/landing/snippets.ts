/**
 * The code shown on the landing page. These are the SAME requests the documentation shows (`features/developers/docs/content/examples.ts`, `REQ.createEur`),
 * kept here as plain strings so the landing chunk does not pull the documentation's code in; `snippets.test.ts` renders the documentation's own output and
 * compares, so the two cannot drift. Code is never translated.
 */
export const API_BASE = 'https://api.example.com';

export const CURL_SNIPPET = `curl -X POST "${API_BASE}/v1/payment-sessions" \\
  -H "Authorization: Bearer YOUR_SECRET_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order-1043" \\
  -d '{
  "amount": 1999,
  "currency": "eur",
  "description": "Order #1043",
  "customerEmail": "ada@example.com",
  "metadata": {
    "order_id": "1043"
  },
  "returnUrl": "https://shop.example.com/thanks"
}'`;

export const NODE_SNIPPET = `// Server-side only: never run this in a browser or ship the key in client code.
const res = await fetch('${API_BASE}/v1/payment-sessions', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer YOUR_SECRET_KEY',
    'Content-Type': 'application/json',
    'Idempotency-Key': 'order-1043',
  },
  body: JSON.stringify({
    amount: 1999,
    currency: 'eur',
    description: 'Order #1043',
    customerEmail: 'ada@example.com',
    metadata: {
      order_id: '1043',
    },
    returnUrl: 'https://shop.example.com/thanks',
  }),
});
const data = await res.json();
console.log(res.status, data);`;

/** The request of the showpiece: the same call, written as the HTTP message the API receives. */
export const REQUEST_SNIPPET = `POST /v1/payment-sessions
Authorization: Bearer YOUR_SECRET_KEY
Idempotency-Key: order-1043

{
  "amount": 1999,
  "currency": "eur",
  "description": "Order #1043",
  "customerEmail": "ada@example.com",
  "metadata": { "order_id": "1043" },
  "returnUrl": "https://shop.example.com/thanks"
}`;

/** The answer (201): the fields a merchant needs; the session is \`open\` and \`checkoutUrl\` is where the customer goes. */
export const RESPONSE_SNIPPET = `{
  "id": "pay_Qm3nT7vB1xK5aZ9cR2dEfG",
  "object": "payment_session",
  "status": "open",
  "checkoutUrl": "${API_BASE}/pay/pay_Qm3nT7vB1xK5aZ9cR2dEfG"
}`;

/** The headers a signed webhook carries (docs/webhooks.md) and the part of the event a receiver reads first. */
export const WEBHOOK_SNIPPET = `Cash.ew-Event-Type: payment.succeeded
Cash.ew-Signature: t=1767225600,v1=<hex>

{
  "type": "payment.succeeded",
  "data": { "object": { "status": "succeeded" } }
}`;

/** A token of highlighted code: its text and the kind that colours it (`tk-<kind>` in the stylesheet), or `null` for plain text. */
export type Token = readonly [text: string, kind: TokenKind | null];
export type TokenKind = 'str' | 'key' | 'num' | 'kw' | 'fn' | 'flag' | 'pun' | 'com' | 'hdr' | 'path';

const KEYWORDS = new Set(['const', 'await', 'async', 'return', 'true', 'false', 'null', 'new', 'curl', 'POST', 'GET']);
// One pass, leftmost match wins (the order of the alternatives breaks ties): comment, header name at the start of a line, string, number, curl flag, path,
// identifier, punctuation. Anything else (spaces, `<hex>`) stays plain text.
const RE =
  /(\/\/[^\n]*|#(?!\d)[^\n]*)|(^[A-Z][A-Za-z0-9]*(?:[-.][A-Za-z0-9]+)*(?=:))|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(\b\d+(?:\.\d+)?\b)|(\B-[A-Za-z]\b)|(\/[A-Za-z0-9_./:-]+)|([A-Za-z_$][\w$]*)|([{}[\](),:;=.\\])/gm;

/**
 * A tiny static tokenizer for the few shapes of code on this page (JSON, HTTP messages, curl and JavaScript): enough to colour strings, keys, numbers,
 * keywords, paths and punctuation, nothing more. It never throws, and joining the text of the tokens gives back exactly the input.
 */
export function tokenize(code: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  for (const m of code.matchAll(RE)) {
    const at = m.index ?? 0;
    if (at > last) out.push([code.slice(last, at), null]);
    const text = m[0];
    const end = at + text.length;
    let kind: TokenKind | null = null;
    if (m[1]) kind = 'com';
    else if (m[2]) kind = 'hdr';
    else if (m[3]) kind = /^\s*:/.test(code.slice(end)) ? 'key' : 'str';
    else if (m[4]) kind = 'num';
    else if (m[5]) kind = 'flag';
    else if (m[6]) kind = 'path';
    else if (m[7]) {
      if (KEYWORDS.has(text)) kind = 'kw';
      else if (code[end] === '(' || (text === 'stringify' && code[at - 1] === '.')) kind = 'fn';
      else if (/^[ \t]*:/.test(code.slice(end)) && !/^[ \t]*:\/\//.test(code.slice(end))) kind = 'key';
    } else kind = 'pun';
    out.push([text, kind]);
    last = end;
  }
  if (last < code.length) out.push([code.slice(last), null]);
  return out;
}
