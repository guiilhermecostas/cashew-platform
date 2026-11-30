import { EXAMPLE_ID } from './builders';
import { renderAll } from './requests';
import type { Req, Sample } from './model';

/** Example ids and payloads shown in the docs. Placeholders only. */
export const MISSING_ID = 'pay_AAAAAAAAAAAAAAAAAAAAAA';
export const checkoutUrlOf = (base: string, id = EXAMPLE_ID) => `${base}/pay/${id}`;

const createBody = (currency: string, amount: number, description: string, order: string) => ({
  amount,
  currency,
  description,
  customerEmail: 'ada@example.com',
  metadata: { order_id: order },
  returnUrl: 'https://shop.example.com/thanks',
});

export const REQ = {
  createUsd: {
    method: 'POST',
    path: '/v1/payment-sessions',
    headers: { 'Idempotency-Key': 'order-1042' },
    body: createBody('usd', 2500, 'Order #1042', '1042'),
  } satisfies Req,
  createEur: {
    method: 'POST',
    path: '/v1/payment-sessions',
    headers: { 'Idempotency-Key': 'order-1043' },
    body: createBody('eur', 1999, 'Order #1043', '1043'),
  } satisfies Req,
  mbwayCreate: {
    method: 'POST',
    path: '/v1/payment-sessions',
    headers: { 'Idempotency-Key': 'order-1042' },
    body: {
      amount: 10_000,
      currency: 'eur',
      paymentMethod: 'mbway',
      description: 'Online course',
      metadata: { order_id: '1042' },
      customer: { name: 'Rita Almeida', phone: '912345678', taxId: '123456789' },
    },
  } satisfies Req,
  mbwayHosted: {
    method: 'POST',
    path: '/v1/payment-sessions',
    headers: { 'Idempotency-Key': 'order-1044' },
    body: {
      amount: 4999,
      currency: 'eur',
      paymentMethods: ['card', 'mbway'],
      description: 'Order #1044',
      returnUrl: 'https://shop.example.com/thanks',
    },
  } satisfies Req,
  pixCreate: {
    method: 'POST',
    path: '/v1/payment-sessions',
    headers: { 'Idempotency-Key': 'order-1050' },
    body: {
      amount: 15_000,
      currency: 'brl',
      paymentMethod: 'pix',
      description: 'Online course',
      customerEmail: 'maria@example.com',
      metadata: { order_id: '1050' },
      customer: { name: 'Maria Souza', taxId: '52998224725' },
    },
  } satisfies Req,
  pixOutCreate: {
    method: 'POST',
    path: '/v1/pix-payouts',
    headers: { 'Idempotency-Key': 'payout-2041-attempt-1' },
    body: {
      keyType: 'cpf',
      key: '52998224725',
      amount: 50_000,
      description: 'Supplier invoice 2041',
      metadata: { invoice: '2041' },
    },
  } satisfies Req,
  pixOutGet: { method: 'GET', path: '/v1/pix-payouts/po_Hk2nB8vT5xC7aQ3mR9dEfJ' } satisfies Req,
  pixOutLimits: { method: 'GET', path: '/v1/pix-payouts/limits' } satisfies Req,
  pixHosted: {
    method: 'POST',
    path: '/v1/payment-sessions',
    headers: { 'Idempotency-Key': 'order-1051' },
    body: {
      amount: 4990,
      currency: 'brl',
      paymentMethods: ['pix'],
      description: 'Order #1051',
      returnUrl: 'https://shop.example.com/obrigado',
    },
  } satisfies Req,
  pixRefund: { method: 'POST', path: `/v1/payment-sessions/${EXAMPLE_ID}/refunds`, body: {} } satisfies Req,
  createMinimal: { method: 'POST', path: '/v1/payment-sessions', body: { amount: 2500, currency: 'usd' } } satisfies Req,
  retrieve: { method: 'GET', path: `/v1/payment-sessions/${EXAMPLE_ID}` } satisfies Req,
  list: { method: 'GET', path: '/v1/payment-sessions', query: { limit: 10 } } satisfies Req,
  listFiltered: { method: 'GET', path: '/v1/payment-sessions', query: { status: 'succeeded', currency: 'eur', limit: 5 } } satisfies Req,
  listNext: { method: 'GET', path: '/v1/payment-sessions', query: { limit: 10, cursor: 'NEXT_CURSOR_FROM_PREVIOUS_PAGE' } } satisfies Req,
  refundFull: { method: 'POST', path: `/v1/payment-sessions/${EXAMPLE_ID}/refunds`, body: {} } satisfies Req,
  refundPartial: { method: 'POST', path: `/v1/payment-sessions/${EXAMPLE_ID}/refunds`, body: { amount: 1000 } } satisfies Req,
  balance: { method: 'GET', path: '/v1/balance' } satisfies Req,
  idemFirst: {
    method: 'POST',
    path: '/v1/payment-sessions',
    headers: { 'Idempotency-Key': 'order-2001' },
    body: { amount: 2500, currency: 'usd' },
  } satisfies Req,
  idemDifferent: {
    method: 'POST',
    path: '/v1/payment-sessions',
    headers: { 'Idempotency-Key': 'order-2001' },
    body: { amount: 9900, currency: 'usd' },
  } satisfies Req,
  badAmount: { method: 'POST', path: '/v1/payment-sessions', body: { amount: 10, currency: 'gbp' } } satisfies Req,
  missing: { method: 'GET', path: `/v1/payment-sessions/${MISSING_ID}` } satisfies Req,
};

export const sampleOf =
  (r: Req) =>
  (base: string): Sample =>
    renderAll(r, base);
/** cURL with response headers (-i), for examples where a header matters. */
export const curlWithHeaders =
  (r: Req) =>
  (base: string): Sample => {
    const s = renderAll(r, base);
    return { curl: s.curl.replace(/^curl /, 'curl -i ') };
  };

export const RES = {
  session: (base: string) => `{
  "id": "${EXAMPLE_ID}",
  "object": "payment_session",
  "mode": "test",
  "amount": 2500,
  "currency": "USD",
  "status": "open",
  "description": "Order #1042",
  "customerEmail": "ada@example.com",
  "metadata": { "order_id": "1042" },
  "checkoutUrl": "${checkoutUrlOf(base)}",
  "expiresAt": "2026-01-03T10:00:00.000Z",
  "createdAt": "2026-01-02T10:00:00.000Z"
}`,
  sessionEur: (base: string) => `{
  "id": "pay_Qm3nT7vB1xK5aZ9cR2dEfG",
  "object": "payment_session",
  "mode": "test",
  "amount": 1999,
  "currency": "EUR",
  "status": "open",
  "description": "Order #1043",
  "customerEmail": "ada@example.com",
  "metadata": { "order_id": "1043" },
  "checkoutUrl": "${checkoutUrlOf(base, 'pay_Qm3nT7vB1xK5aZ9cR2dEfG')}",
  "expiresAt": "2026-01-03T10:05:00.000Z",
  "createdAt": "2026-01-02T10:05:00.000Z"
}`,
  mbwayCreated: (base: string) => `{
  "id": "pay_Zk4nB8vT2xC6aQ9mR1dEfH",
  "object": "payment_session",
  "mode": "test",
  "amount": 10000,
  "currency": "EUR",
  "status": "open",
  "description": "Online course",
  "customerEmail": null,
  "metadata": { "order_id": "1042" },
  "checkoutUrl": "${checkoutUrlOf(base, 'pay_Zk4nB8vT2xC6aQ9mR1dEfH')}",
  "expiresAt": "2026-01-03T10:00:00.000Z",
  "createdAt": "2026-01-02T10:00:00.000Z",
  "paymentMethods": ["mbway"],
  "mbway": {
    "status": "awaiting_approval",
    "phone": "+351 91•••••78",
    "amount": 10000,
    "vat": { "rate": 0.23, "amount": 2300 },
    "totalAmount": 12300,
    "expiresAt": "2026-01-02T10:04:00.000Z",
    "failureCode": null
  }
}`,
  mbwayPaid: `{
  "id": "pay_Zk4nB8vT2xC6aQ9mR1dEfH",
  "object": "payment_session",
  "status": "succeeded",
  "paymentMethod": "mbway",
  "amount": 10000,
  "currency": "EUR",
  "mbway": {
    "status": "succeeded",
    "phone": "+351 91•••••78",
    "amount": 10000,
    "vat": { "rate": 0.23, "amount": 2300 },
    "totalAmount": 12300,
    "expiresAt": "2026-01-02T10:04:00.000Z",
    "failureCode": null
  },
  "...": "(same fields as above)"
}`,
  mbwayFailed: `{
  "id": "pay_Zk4nB8vT2xC6aQ9mR1dEfH",
  "object": "payment_session",
  "status": "failed",
  "paymentMethod": "mbway",
  "amount": 10000,
  "currency": "EUR",
  "mbway": {
    "status": "failed",
    "phone": "+351 91•••••78",
    "amount": 10000,
    "vat": { "rate": 0.23, "amount": 2300 },
    "totalAmount": 12300,
    "expiresAt": "2026-01-02T10:04:00.000Z",
    "failureCode": "mbway_declined"
  },
  "...": "(same fields as above)"
}`,
  mbwayHosted: (base: string) => `{
  "id": "pay_Wd7mK2xT9bC4aQ1nR8eFgH",
  "object": "payment_session",
  "mode": "test",
  "amount": 4999,
  "currency": "EUR",
  "status": "open",
  "description": "Order #1044",
  "customerEmail": null,
  "metadata": {},
  "checkoutUrl": "${checkoutUrlOf(base, 'pay_Wd7mK2xT9bC4aQ1nR8eFgH')}",
  "expiresAt": "2026-01-03T10:10:00.000Z",
  "createdAt": "2026-01-02T10:10:00.000Z",
  "paymentMethods": ["card", "mbway"],
  "mbway": null
}`,
  mbwayWebhook: `{
  "id": "evt_4Nf7aQ0cD2xK9mL3pQ8sTu",
  "object": "event",
  "type": "payment.succeeded",
  "apiVersion": "2026-01-01",
  "mode": "test",
  "createdAt": "2026-01-02T10:00:42.000Z",
  "data": {
    "object": {
      "id": "pay_Zk4nB8vT2xC6aQ9mR1dEfH",
      "object": "payment_session",
      "status": "succeeded",
      "paymentMethod": "mbway",
      "amount": 10000,
      "currency": "EUR",
      "failureCode": null,
      "mbway": { "status": "succeeded", "phone": "+351 91•••••78", "amount": 10000, "vat": { "rate": 0.23, "amount": 2300 }, "totalAmount": 12300, "expiresAt": "2026-01-02T10:04:00.000Z", "failureCode": null },
      "...": "(the other fields of the payment session)"
    }
  }
}`,
  mbwayEur: `{ "error": { "code": "mbway_currency_must_be_eur", "message": "MB WAY is only available in EUR", "fields": { "currency": "MB WAY is only available in EUR" }, "requestId": "..." } }`,
  mbwayPhone: `{ "error": { "code": "mbway_phone_invalid", "message": "Enter a Portuguese mobile number, e.g. +351 912 345 678", "fields": { "customer.phone": "Enter a Portuguese mobile number, e.g. +351 912 345 678" }, "requestId": "..." } }`,
  mbwayNotRefundable: `{ "error": { "code": "payment_not_refundable", "message": "MB WAY payments cannot be refunded through the API. The money is returned outside Cash.ew: contact support to arrange it.", "requestId": "..." } }`,
  pixOutCreated: `{
  "id": "po_Hk2nB8vT5xC7aQ3mR9dEfJ",
  "object": "pix_payout",
  "mode": "live",
  "status": "pending",
  "currency": "BRL",
  "amount": 50000,
  "fee": 300,
  "total": 50300,
  "keyType": "cpf",
  "keyMasked": "Pix · CPF · •••.982.247-••",
  "description": "Supplier invoice 2041",
  "metadata": { "invoice": "2041" },
  "endToEndId": null,
  "failureReason": null,
  "createdAt": "2026-01-02T10:00:00.000Z",
  "idempotencyKey": "payout-2041-attempt-1"
}`,
  pixOutNotEnabled: `{ "error": { "code": "pix_out_not_enabled", "message": "PIX OUT is not enabled for this account. Contact support to ask for it.", "requestId": "..." } }`,
  pixOutLimits: `{
  "active": true,
  "inactiveReason": null,
  "mode": "live",
  "fee": 300,
  "min": 1000,
  "maxPerTransfer": 5000000,
  "maxDaily": 10000000,
  "usedToday": 50300,
  "maxPerHour": 10,
  "usedThisHour": 1,
  "approvalThreshold": 1000000,
  "available": 949700
}`,
  pixCreated: (base: string) => `{
  "id": "pay_Hk2nB8vT5xC7aQ3mR9dEfJ",
  "object": "payment_session",
  "mode": "test",
  "amount": 15000,
  "currency": "BRL",
  "status": "open",
  "description": "Online course",
  "customerEmail": "maria@example.com",
  "metadata": { "order_id": "1050" },
  "checkoutUrl": "${checkoutUrlOf(base, 'pay_Hk2nB8vT5xC7aQ3mR9dEfJ')}",
  "expiresAt": "2026-01-03T10:00:00.000Z",
  "createdAt": "2026-01-02T10:00:00.000Z",
  "paymentMethods": ["pix"],
  "pix": {
    "status": "pending",
    "amount": 15000,
    "expiresAt": "2026-01-03T10:00:00.000Z",
    "paidAt": null,
    "refundedAt": null,
    "failureCode": null,
    "copyPaste": "00020126580014br.gov.bcb.pix0136a1b2c3d4-e5f6-4789-a012-3456789abcde5204000053039865406150.005802BR5909Cash.ew6009SAO PAULO62070503***6304F1A2"
  }
}`,
  pixHosted: (base: string) => `{
  "id": "pay_Wd7mK2xT9bC4aQ1nR8eFgP",
  "object": "payment_session",
  "mode": "test",
  "amount": 4990,
  "currency": "BRL",
  "status": "open",
  "description": "Order #1051",
  "customerEmail": null,
  "metadata": {},
  "checkoutUrl": "${checkoutUrlOf(base, 'pay_Wd7mK2xT9bC4aQ1nR8eFgP')}",
  "expiresAt": "2026-01-03T10:10:00.000Z",
  "createdAt": "2026-01-02T10:10:00.000Z",
  "paymentMethods": ["pix"],
  "pix": null
}`,
  pixPaid: `{
  "id": "pay_Hk2nB8vT5xC7aQ3mR9dEfJ",
  "object": "payment_session",
  "status": "succeeded",
  "paymentMethod": "pix",
  "amount": 15000,
  "currency": "BRL",
  "pix": {
    "status": "paid",
    "amount": 15000,
    "expiresAt": "2026-01-03T10:00:00.000Z",
    "paidAt": "2026-01-02T10:00:07.000Z",
    "refundedAt": null,
    "failureCode": null,
    "copyPaste": null
  },
  "...": "(same fields as above)"
}`,
  pixRefundRequested: `{
  "id": "pay_Hk2nB8vT5xC7aQ3mR9dEfJ",
  "object": "payment_session",
  "status": "succeeded",
  "paymentMethod": "pix",
  "amount": 15000,
  "currency": "BRL",
  "pix": { "status": "refund_requested", "paidAt": "2026-01-02T10:00:07.000Z", "refundedAt": null, "...": "..." },
  "...": "(same fields as above)"
}`,
  pixRefunded: `{
  "id": "pay_Hk2nB8vT5xC7aQ3mR9dEfJ",
  "object": "payment_session",
  "status": "refunded",
  "paymentMethod": "pix",
  "amount": 15000,
  "currency": "BRL",
  "pix": { "status": "refunded", "paidAt": "2026-01-02T10:00:07.000Z", "refundedAt": "2026-01-02T11:00:12.000Z", "...": "..." },
  "...": "(same fields as above)"
}`,
  pixMed: `{
  "id": "pay_Hk2nB8vT5xC7aQ3mR9dEfJ",
  "object": "payment_session",
  "status": "succeeded",
  "paymentMethod": "pix",
  "amount": 15000,
  "currency": "BRL",
  "pix": { "status": "med", "paidAt": "2026-01-02T10:00:07.000Z", "refundedAt": null, "...": "..." },
  "...": "(same fields as above)"
}`,
  pixExpired: `{
  "id": "pay_Wd7mK2xT9bC4aQ1nR8eFgP",
  "object": "payment_session",
  "status": "expired",
  "amount": 4990,
  "currency": "BRL",
  "pix": {
    "status": "expired",
    "amount": 4990,
    "expiresAt": "2026-01-03T10:10:00.000Z",
    "paidAt": null,
    "refundedAt": null,
    "failureCode": "pix_expired",
    "copyPaste": null
  },
  "...": "(same fields as above)"
}`,
  pixRefund: `{
  "id": "ref_7Hq2aQ0cD2xK9mL3pQ8s",
  "paymentId": "pay_Hk2nB8vT5xC7aQ3mR9dEfJ",
  "amount": 15000,
  "currency": "BRL",
  "status": "pending",
  "createdAt": "2026-01-02T11:00:00.000Z"
}`,
  pixWebhook: `{
  "id": "evt_8Pq4aQ0cD2xK9mL3pQ8sTv",
  "object": "event",
  "type": "payment.succeeded",
  "apiVersion": "2026-01-01",
  "mode": "test",
  "createdAt": "2026-01-02T10:00:08.000Z",
  "data": {
    "object": {
      "id": "pay_Hk2nB8vT5xC7aQ3mR9dEfJ",
      "object": "payment_session",
      "status": "succeeded",
      "paymentMethod": "pix",
      "amount": 15000,
      "currency": "BRL",
      "failureCode": null,
      "pix": { "status": "paid", "amount": 15000, "expiresAt": "2026-01-03T10:00:00.000Z", "paidAt": "2026-01-02T10:00:07.000Z", "refundedAt": null, "failureCode": null, "copyPaste": null },
      "...": "(the other fields of the payment session)"
    }
  }
}`,
  pixBrl: `{ "error": { "code": "pix_currency_must_be_brl", "message": "Pix is only available in BRL", "fields": { "currency": "Pix is only available in BRL" }, "requestId": "..." } }`,
  pixOnlyBrl: `{ "error": { "code": "brl_requires_pix", "message": "BRL can only be paid with Pix", "fields": { "currency": "BRL can only be paid with Pix" }, "requestId": "..." } }`,
  pixTaxId: `{ "error": { "code": "pix_tax_id_invalid", "message": "Enter a valid CPF or CNPJ", "fields": { "customer.taxId": "Enter a valid CPF or CNPJ" }, "requestId": "..." } }`,
  pixPartialRefund: `{ "error": { "code": "validation_error", "message": "A Pix payment can only be refunded in full.", "fields": { "amount": "A Pix payment can only be refunded in full" }, "requestId": "..." } }`,
  succeeded: `{
  "id": "${EXAMPLE_ID}",
  "object": "payment_session",
  "status": "succeeded",
  "amount": 2500,
  "currency": "USD",
  "...": "(same fields as above)"
}`,
  list: `{
  "data": [
    { "id": "${EXAMPLE_ID}", "object": "payment_session", "status": "succeeded", "...": "..." }
  ],
  "nextCursor": "opaque-cursor-string"
}`,
  refund: `{
  "id": "ref_4Nf7aQ0cD2xK9mL3pQ8s",
  "paymentId": "${EXAMPLE_ID}",
  "amount": 1000,
  "currency": "USD",
  "status": "succeeded",
  "createdAt": "2026-01-02T11:00:00.000Z"
}`,
  balance: `{
  "mode": "test",
  "balances": [
    { "currency": "USD", "available": 123400, "pending": 2500 },
    { "currency": "EUR", "available": 0, "pending": 0 }
  ],
  "settlementDays": 2
}`,
  replay: `HTTP/1.1 201 Created
idempotent-replayed: true
content-type: application/json; charset=utf-8

{ "id": "${EXAMPLE_ID}", "object": "payment_session", "status": "open", "...": "(the original session)" }`,
  conflict: `{ "error": { "code": "idempotency_conflict", "message": "This Idempotency-Key was already used with a different request.", "requestId": "d563720c67ac67d4" } }`,
  invalidKey: `HTTP/1.1 401 Unauthorized
www-authenticate: Bearer realm="cashew"

{ "error": { "code": "invalid_api_key", "message": "Invalid API key.", "requestId": "af29909512462b64" } }`,
  validation: `{
  "error": {
    "code": "validation_error",
    "message": "Please check the highlighted fields.",
    "fields": { "amount": "Minimum amount is 50 (0.50)", "currency": "Unsupported currency. Use \\"usd\\", \\"eur\\" or \\"brl\\"." },
    "requestId": "02836fa67386ed84"
  }
}`,
  notFound: `{ "error": { "code": "not_found", "message": "Payment session not found.", "requestId": "6af22d93d524e815" } }`,
  notRefundable: `{ "error": { "code": "payment_not_refundable", "message": "Only succeeded payments that are not fully refunded can be refunded.", "requestId": "..." } }`,
  rateLimited: `HTTP/1.1 429 Too Many Requests
retry-after: 12

{ "error": { "code": "rate_limited", "message": "Too many requests. Please wait a moment and try again.", "requestId": "..." } }`,
};

/** Hand-written loops and scripts. Variables: CASHEW_BASE_URL and CASHEW_SECRET_KEY come from your shell environment. */
export const LIST_LOOP = (base: string): Sample => ({
  curl: `# Walk through every page (needs jq). Replace YOUR_SECRET_KEY, or export CASHEW_SECRET_KEY first.
KEY="\${CASHEW_SECRET_KEY:-YOUR_SECRET_KEY}"
CURSOR=""
while :; do
  PAGE=$(curl -sS -G "${base}/v1/payment-sessions" \\
    -H "Authorization: Bearer $KEY" \\
    --data-urlencode "limit=100" \\
    --data-urlencode "cursor=$CURSOR")
  echo "$PAGE" | jq -r '.data[] | [.id, .status, .amount, .currency] | @tsv'
  CURSOR=$(echo "$PAGE" | jq -r '.nextCursor // empty')
  [ -z "$CURSOR" ] && break
done`,
  node: `const BASE_URL = '${base}';
const headers = { Authorization: 'Bearer YOUR_SECRET_KEY' }; // server-side only

async function* allSessions() {
  let cursor;
  do {
    const url = new URL(\`\${BASE_URL}/v1/payment-sessions\`);
    url.searchParams.set('limit', '100');
    if (cursor) url.searchParams.set('cursor', cursor);
    const page = await (await fetch(url, { headers })).json();
    yield* page.data;
    cursor = page.nextCursor; // null on the last page
  } while (cursor);
}

for await (const s of allSessions()) console.log(s.id, s.status, s.amount, s.currency);`,
  python: `import requests

BASE_URL = "${base}"
HEADERS = {"Authorization": "Bearer YOUR_SECRET_KEY"}  # server-side only

def all_sessions():
    cursor = None
    while True:
        params = {"limit": 100, **({"cursor": cursor} if cursor else {})}
        page = requests.get(f"{BASE_URL}/v1/payment-sessions", headers=HEADERS, params=params, timeout=10).json()
        yield from page["data"]
        cursor = page["nextCursor"]  # None on the last page
        if not cursor:
            break

for s in all_sessions():
    print(s["id"], s["status"], s["amount"], s["currency"])`,
});

export const POLL = (base: string): Sample => ({
  curl: `# Poll every 2 seconds until the status is no longer "open" (needs jq).
ID=${EXAMPLE_ID}
for i in $(seq 1 60); do
  STATUS=$(curl -sS "${base}/v1/payment-sessions/$ID" -H "Authorization: Bearer YOUR_SECRET_KEY" | jq -r '.status')
  echo "status: $STATUS"
  [ "$STATUS" != "open" ] && break
  sleep 2
done`,
  node: `const BASE_URL = '${base}';

async function waitForResult(id, { tries = 30, delayMs = 2000 } = {}) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(\`\${BASE_URL}/v1/payment-sessions/\${id}\`, {
      headers: { Authorization: 'Bearer YOUR_SECRET_KEY' }, // server-side only
    });
    const session = await res.json();
    if (session.status !== 'open') return session; // succeeded | failed | refunded | expired
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return null; // still open: the customer may not have paid yet
}`,
  python: `import time
import requests

BASE_URL = "${base}"
HEADERS = {"Authorization": "Bearer YOUR_SECRET_KEY"}  # server-side only

def wait_for_result(session_id, tries=30, delay=2):
    for _ in range(tries):
        session = requests.get(f"{BASE_URL}/v1/payment-sessions/{session_id}", headers=HEADERS, timeout=10).json()
        if session["status"] != "open":
            return session  # succeeded | failed | refunded | expired
        time.sleep(delay)
    return None  # still open: the customer may not have paid yet`,
});

export const RETRY_429 = (base: string): Sample => ({
  curl: `# Retry on 429, waiting as long as the Retry-After header says.
request() {
  while :; do
    CODE=$(curl -sS -o body.json -D headers.txt -w '%{http_code}' "$@")
    [ "$CODE" != "429" ] && break
    WAIT=$(awk -F': ' 'tolower($1)=="retry-after" {print $2+0}' headers.txt)
    echo "rate limited, waiting \${WAIT:-5}s" >&2
    sleep "\${WAIT:-5}"
  done
  cat body.json
}

request "${base}/v1/balance" -H "Authorization: Bearer YOUR_SECRET_KEY"`,
  node: `async function call(url, init, attempt = 0) {
  const res = await fetch(url, init);
  if (res.status === 429 && attempt < 5) {
    const wait = Number(res.headers.get('retry-after')) || 5; // seconds
    await new Promise((r) => setTimeout(r, wait * 1000));
    return call(url, init, attempt + 1);
  }
  return res;
}

const res = await call('${base}/v1/balance', { headers: { Authorization: 'Bearer YOUR_SECRET_KEY' } });`,
  python: `import time
import requests

def call(method, url, attempts=5, **kwargs):
    for _ in range(attempts):
        res = requests.request(method, url, timeout=10, **kwargs)
        if res.status_code != 429:
            return res
        time.sleep(int(res.headers.get("Retry-After", 5)))  # seconds
    return res

res = call("GET", "${base}/v1/balance", headers={"Authorization": "Bearer YOUR_SECRET_KEY"})`,
});

export const SMOKE_TEST = (base: string) => `#!/usr/bin/env bash
# End-to-end smoke test: create -> pay -> poll -> refund. Needs only curl and jq.
#   export CASHEW_BASE_URL="${base}"
#   export CASHEW_SECRET_KEY="YOUR_SECRET_KEY"   # a TEST key (sk_test_...) from Developers > API keys
set -euo pipefail
: "\${CASHEW_BASE_URL:?set CASHEW_BASE_URL}" "\${CASHEW_SECRET_KEY:?set CASHEW_SECRET_KEY}"
AUTH="Authorization: Bearer $CASHEW_SECRET_KEY"

echo "1/4 Creating a payment session..."
SESSION=$(curl -sS -X POST "$CASHEW_BASE_URL/v1/payment-sessions" \\
  -H "$AUTH" -H "Content-Type: application/json" \\
  -H "Idempotency-Key: smoke-$(date +%s)" \\
  -d '{"amount":2500,"currency":"usd","description":"Smoke test"}')
ID=$(echo "$SESSION" | jq -r '.id // empty')
if [ -z "$ID" ]; then echo "$SESSION" | jq .; exit 1; fi

echo "2/4 Open this URL and pay (test card 4242 4242 4242 4242, or pick an outcome on the simulated checkout):"
echo "$SESSION" | jq -r '.checkoutUrl'

echo "3/4 Waiting for the result (up to 3 minutes)..."
STATUS=open
for i in $(seq 1 90); do
  STATUS=$(curl -sS "$CASHEW_BASE_URL/v1/payment-sessions/$ID" -H "$AUTH" | jq -r '.status')
  echo "  status: $STATUS"
  [ "$STATUS" != "open" ] && break
  sleep 2
done

if [ "$STATUS" = "succeeded" ]; then
  echo "4/4 Refunding the payment in full..."
  curl -sS -X POST "$CASHEW_BASE_URL/v1/payment-sessions/$ID/refunds" \\
    -H "$AUTH" -H "Content-Type: application/json" -d '{}' | jq .
else
  echo "4/4 The payment ended as '$STATUS': nothing to refund."
fi`;
