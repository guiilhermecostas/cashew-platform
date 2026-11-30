import type { DocSection } from './model';
import { REQ, sampleOf } from './examples';

export const startSections = (base: string): DocSection[] => [
  {
    id: 'overview',
    title: 'Overview',
    lead: 'Accept card payments in USD and EUR, MB WAY in Portugal (EUR) and Pix in Brazil (BRL), with a hosted checkout page. Your server talks to a small JSON API; your customers pay on a secure Cash.ew page.',
    blocks: [
      { t: 'flow' },
      {
        t: 'defs',
        items: [
          ['Base URL', `\`${base}\``],
          ['Format', 'JSON requests and responses over HTTPS. Amounts are integers in minor units (cents).'],
          ['Currencies', '`usd`, `eur` and `brl` (any letter case). Responses use upper case. BRL is paid with Pix only.'],
          [
            'Ways to pay',
            '**Cards** in USD and EUR ([Cards](#cards)), **MB WAY** in Portugal (EUR only, the customer approves in the MB WAY app: [MB WAY](#mbway)) and **Pix** in Brazil (BRL only, the customer pays in their bank app: [Pix](#pix)). Not sure which one you need? Use [What do you want to accept?](#accept).',
          ],
          [
            'Modes',
            '**Test** (`sk_test_` keys, simulated money) and **Live** (`sk_live_` keys, real money). The key decides the mode; they never mix.',
          ],
          [
            'Endpoints',
            '`POST /v1/payment-sessions`, `GET /v1/payment-sessions/:id`, `GET /v1/payment-sessions`, `POST /v1/payment-sessions/:id/refunds`, `GET /v1/balance`.',
          ],
        ],
      },
      {
        t: 'callout',
        tone: 'info',
        title: 'Base URL',
        text: 'The examples use the address of this app as the base URL. In production, use the API domain you were given when you deployed Cash.ew; the paths after it are the same.',
      },
    ],
  },
  {
    id: 'first-payment',
    title: 'First payment in 5 minutes',
    lead: 'The shortest path from nothing to a paid test payment, using the dashboard.',
    blocks: [
      {
        t: 'checklist',
        steps: [
          {
            title: 'Pick Test mode',
            text: 'Use the Test / Live switch in the header. Test mode uses simulated money, so you can experiment freely.',
          },
          {
            title: 'Create an API key',
            text: 'Keys are created in the mode selected in the header. Copy the secret when it is shown: you will not see it again.',
            link: { to: '/developers', label: 'Open API keys' },
          },
          {
            title: 'Create a payment',
            text: 'Create a payment in the dashboard (or call the API from the Quickstart below). You get a checkout link.',
            link: { to: '/payments?create=1', label: 'Create payment' },
          },
          {
            title: 'Open the checkout and pay with a test card',
            text: 'Open the link, then pay with `4242 4242 4242 4242`, any future expiry, any CVC and any ZIP. If the checkout shows a Simulated checkout, pick an outcome there instead.',
            link: { to: '/payments', label: 'Go to Payments' },
          },
          {
            title: 'Read the result from your server',
            text: 'Call `GET /v1/payment-sessions/:id` with your key and wait until `status` is no longer `open`. See [Getting the result](#webhooks).',
          },
        ],
      },
    ],
  },
  {
    id: 'authentication',
    title: 'Authentication',
    lead: 'Authenticate server-to-server requests with a secret API key in the Authorization header.',
    blocks: [
      { t: 'code', caption: 'Header', code: 'Authorization: Bearer YOUR_SECRET_KEY', language: 'http' },
      {
        t: 'ul',
        items: [
          'Keys are created under **Developers > API keys**, in the mode selected in the header: a **test** key (`sk_test_…`) works with simulated money; a **live** key (`sk_live_…`) moves real money and needs an approved account.',
          'The secret is shown **once** when you create the key. Store it in an environment variable or a secrets manager.',
          '**Never put a secret key in client-side code** (browsers, mobile apps, public repositories) and never paste one into a web page. Only your server should call `/v1`. Browsers only ever receive the hosted `checkoutUrl` of a payment session.',
          'Always send the key in the `Authorization` header. A key in a URL or query string is refused, because URLs end up in logs and browser history.',
          '**Rotate** by creating a new key, deploying it, then **revoking** the old one. A revoked key stops working immediately (401 `invalid_api_key`).',
        ],
      },
      {
        t: 'mistakes',
        items: [
          'Using a test key against live data (or the reverse): each key only sees its own mode, so you get `404 not_found`.',
          'Sending the key as `?api_key=…` or in a cookie. Only the `Authorization: Bearer` header works.',
          'Committing the key to git. Use an environment variable.',
        ],
      },
    ],
  },
  {
    id: 'quickstart',
    title: 'Quickstart',
    lead: 'Three steps from zero to a paid test payment.',
    blocks: [
      { t: 'sub', id: 'create-session', title: '1. Create a session on your server' },
      { t: 'p', text: 'Send the amount and currency. Add an `Idempotency-Key` so a retry never creates a second session.' },
      { t: 'request', caption: 'Create a payment session (USD)', sample: sampleOf(REQ.createUsd), allLangs: true },
      { t: 'sub', id: 'redirect', title: '2. Send the customer to checkoutUrl' },
      {
        t: 'p',
        text: 'Redirect the browser to `checkoutUrl` from the response. The customer pays on the hosted page; you never handle card details. In test mode use a [test card](#test-mode).',
      },
      { t: 'sub', id: 'handle-result', title: '3. Handle the result' },
      {
        t: 'p',
        text: 'Read the final `status` from your server with `GET /v1/payment-sessions/:id` (see [Getting the result](#webhooks)), then fulfil the order only when it is `succeeded`. Never trust the browser alone.',
      },
    ],
  },
  {
    id: 'example-project',
    title: 'Example project',
    lead: 'A complete, runnable shop (HTML + JavaScript in the browser, a tiny Node.js server that holds the key) that already uses the payment API.',
    blocks: [
      {
        t: 'p',
        text: 'The customer picks a product, is sent to the hosted checkout, pays there and comes back to a page that shows the **verified** result read from the API. It follows every rule of this guide: the secret key lives only on the server, the amount is decided by the server, every order has its own `Idempotency-Key`, and the status is never taken from the URL.',
      },
      {
        t: 'ul',
        items: [
          'Needs Node.js 18 or newer and a **test** key. No npm dependencies to install.',
          'Run it in four steps: create a test key, copy `.env.example` to `.env`, run `node server.js`, open `http://localhost:3000`.',
          'There are three examples: card, card with Apple Pay and Google Pay (no extra code is needed), and MB WAY. Read every file, copy it, or download a project as one zip, and open a test checkout of each one in test mode.',
          'The documentation and the example projects can also be opened without an account, at `/docs` on this site: share that link with your team.',
        ],
      },
      {
        t: 'cta',
        text: 'Open the Example project tab to read, copy and download the project.',
        link: { to: '/developers?tab=example', label: 'Open Example project' },
      },
    ],
  },
];
