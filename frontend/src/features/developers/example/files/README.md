# Cash.ew example shop: card

A tiny shop that takes **card** payments with the Cash.ew API. The customer picks a product, is sent to the Cash.ew hosted checkout, pays there, and
comes back to a page that shows the **verified** result.

This is the card-only version. The Cash.ew checkout also offers Apple Pay and Google Pay on its own where the customer's device supports them; the
Apple Pay and Google Pay version of this project explains what the customer sees. There is also a version for MB WAY.

- `public/`: the web page (HTML, CSS and plain JavaScript, no build step, no external scripts or fonts).
- `server.js`: a small Node.js server with **zero dependencies**. It holds your secret key and talks to the Cash.ew API.

**Why is there a server?** Creating a payment needs your secret key (`sk_test_...` / `sk_live_...`). A secret key must never be placed in a web
page: anyone could read it and create payments or refunds as you. So the browser only talks to `server.js`, and `server.js` talks to Cash.ew.

## Requirements

- Node.js 18 or newer (`node --version`).
- A Cash.ew account and a **test** secret key.

## Run it in 4 steps

1. **Create a test key.** In the Cash.ew dashboard, switch the header to **Test**, open **Developers > API keys** and create a key. Copy it: it is shown once.
2. **Add it to `.env`.** Copy `.env.example` to `.env` and paste the key after `CASHEW_SECRET_KEY=`. Set `CASHEW_BASE_URL` to your Cash.ew address.
3. **Start the server.** Run `node server.js` (or `npm start`).
4. **Open the shop.** Go to http://localhost:3000, choose a product and press **Pay with Cash.ew**.

The server refuses to start if the key is missing, is still the placeholder, or does not start with `sk_test_` or `sk_live_`.

## Pay with a test card

On the Cash.ew checkout use `4242 4242 4242 4242`, any future expiry, any CVC and any ZIP code. The full list of test cards (declines, 3-D Secure) is
in the Cash.ew documentation under **Test mode**. If the checkout shows a **Simulated checkout**, pick an outcome there instead. You return to
`complete.html`, which shows paid, declined, expired or still waiting.

## How it works

1. `public/app.js` calls `POST /api/checkout` with only `{ productId, quantity }`.
2. `server.js` looks the price up in its own catalogue, then calls `POST /v1/payment-sessions` with your key and an `Idempotency-Key` derived from the
   order id. It answers the browser with `{ checkoutUrl, orderId }` and nothing else.
3. The browser goes to `checkoutUrl`. The customer pays on Cash.ew; card details never touch this project.
4. Cash.ew sends the customer back to `/complete.html?order=<orderId>`.
5. `public/complete.js` polls `GET /api/orders/:orderId` every 2 seconds for up to a minute. `server.js` reads the status with
   `GET /v1/payment-sessions/:id` and returns `{ status, amount, currency }`. Status values: `open`, `succeeded`, `failed`, `refunded`, `expired`.

Two rules matter most: the **amount is decided by the server**, and the **status is read from the API**, never from the address the customer
arrives with.

## Webhooks (optional)

Polling is enough to learn that a payment finished, but Cash.ew can also **call your server** when something happens. `server.js` already has a
complete receiver, `POST /webhooks/cashew`:

1. In the dashboard open **Developers > Webhooks > Add endpoint**, enter your public https URL ending in `/webhooks/cashew` and copy the **signing
   secret** (it starts with `cwhs_` and is shown once). While you develop, expose this server with a tunnel such as `ngrok http 3000`.
2. Put the secret in `.env` as `CASHEW_WEBHOOK_SECRET=...` and restart `node server.js`. Press **Send test event** in the dashboard.
3. Pay with a test card: the server logs `Webhook payment.succeeded applied to an order of this shop`, and the order page still reads the real status from the API.

What the receiver does, in order (and why):

- It reads the **raw body** (bytes) first. The signature covers those exact bytes; parsing and re-serialising the JSON would break it.
- It recomputes `HMAC-SHA256(secret, "<t>." + rawBody)` and compares it in **constant time** (`crypto.timingSafeEqual`) with every `v1` in the
  `Cash.ew-Signature` header, and rejects timestamps more than **5 minutes** old (replay protection). Anything unverified gets a bare `400`.
- It ignores event ids it already handled (Cash.ew delivers at least once; retries and resends repeat the event).
- It updates the order from the verified event, answers `2xx` quickly, and then **asks the API** what is true now. An event is a hint: confirm
  money-related facts with `GET /v1/payment-sessions/:id` before you ship.

The mode (test or live) is decided by the key. The Test / Live switch in the Cash.ew dashboard header does not affect this project.

## Configuration

| Variable                | Default                 | Meaning                                                                             |
| ----------------------- | ----------------------- | ----------------------------------------------------------------------------------- |
| `CASHEW_SECRET_KEY`     | (required)              | Your secret key. Server only. Never commit it.                                      |
| `CASHEW_BASE_URL`       | `http://localhost:5173` | Where the Cash.ew API lives. Use your API domain in production.                     |
| `PORT`                  | `3000`                  | Port of this shop.                                                                  |
| `CASHEW_WEBHOOK_SECRET` | (optional)              | Signing secret of your webhook endpoint. Without it `/webhooks/cashew` answers 503. |
| `HOST`                  | `127.0.0.1`             | Address to listen on. The default only accepts connections from this computer.      |
| `SHOP_URL`              | `http://localhost:PORT` | Public address of the shop (used for the return link). Set it in production.        |
| `CASHEW_TIMEOUT_MS`     | `10000`                 | How long to wait for the Cash.ew API.                                               |

## Before you use this in production

This is a learning example. It is deliberately small. Before taking real payments:

- Serve everything over **HTTPS** and set `SHOP_URL` to your public https address.
- Store orders in a **database** instead of memory (this example forgets them when it restarts), and mark an order as paid only when the API says `succeeded`.
- Add **rate limiting** and authentication (who is allowed to see which order) in front of the `/api` routes.
- Keep one `Idempotency-Key` per order (as done here) so a retry never creates a second payment session.
- Keep the secret key in your host's **secrets manager**. Never expose it to the browser, a repository or a log.
- Remove the refund route unless you need it. It only works with test keys here.
- Keep handled **webhook event ids** in your database (a unique constraint), not in memory, and do the real work (shipping, e-mail) after answering `2xx`.

## Switch to live

Create a live key (header on **Live**, account approved), put it in `.env` as `CASHEW_SECRET_KEY`, use an https `CASHEW_BASE_URL`, and make a small real
payment to check the flow. The server prints a loud warning when a live key is in use. Nothing else changes.
