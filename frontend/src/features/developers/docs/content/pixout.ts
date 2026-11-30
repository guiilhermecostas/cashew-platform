import { PIX_OUT_DEFAULTS } from '@cashew/shared';
import type { DocSection } from './model';
import { REQ, RES, sampleOf } from './examples';

const brl = (minor: number) => `R$${(minor / 100).toFixed(2)}`;

/**
 * PIX OUT (ADR-0034, docs/pix-out.md): withdraw to ANY Pix key from your own system. Pure data like every topic; the Markdown export and the AI kit read the same.
 */
export const pixOutSections = (): DocSection[] => [
  {
    id: 'pix-out',
    title: 'PIX OUT (Pix withdrawals)',
    lead: 'Let your own server send a withdrawal of your BRL balance to any Pix key, with a secret API key. It is off until Cash.ew and you have both switched it on.',
    blocks: [
      {
        t: 'endpoint',
        method: 'POST',
        path: '/v1/pix-payouts',
        summary: 'Request a Pix withdrawal of your BRL balance to a Pix key. The recipient receives `amount`; the fee is added on top.',
        limit: '10 requests/min per key',
        headers: ['Authorization', 'Content-Type', 'Idempotency-Key'],
      },
      {
        t: 'callout',
        tone: 'warn',
        title: 'This moves real money out of your balance',
        text: 'Anyone who holds a key with the PIX OUT permission can send your available balance to any Pix key. Keep it on one server, never in client-side code, and revoke it if it may have leaked. A Pix payment cannot be undone once it is sent.',
      },

      { t: 'sub', id: 'switch-on', title: 'Switching it on' },
      {
        t: 'ul',
        ordered: true,
        items: [
          'Ask Cash.ew to allow PIX OUT for your account (contact support). Our team switches it on after a check.',
          'The account **owner** switches it on in Settings › Withdrawals › PIX OUT, with a code from the authenticator app and the password. Everyone on the account gets an e-mail.',
          'The owner creates a **live secret key with the PIX OUT permission** in Developers. Keys you already have never get it.',
          'After switching it on, and after creating such a key, there is a short waiting period (24 hours by default) before the API accepts anything.',
        ],
      },
      {
        t: 'p',
        text: 'Either side can switch it off at any time. If **Cash.ew** switches it off, everything stops at once and your own switch is cleared too: you have to switch it on again. A **test** key (`sk_test_`) always works as a simulation and moves no money.',
      },

      { t: 'sub', id: 'create', title: 'Request a withdrawal' },
      {
        t: 'params',
        caption: 'Body',
        rows: [
          {
            name: 'keyType',
            type: 'string',
            required: true,
            description:
              'One of `cpf`, `cnpj`, `email`, `phone`, `random`. The key is read as the type you send: a CPF is never taken for a phone number.',
          },
          {
            name: 'key',
            type: 'string',
            required: true,
            description:
              'The Pix key of the recipient, in the usual way of writing it ("529.982.247-25" works). It is checked for its type and never returned in full.',
          },
          {
            name: 'amount',
            type: 'integer',
            required: true,
            description: `What the **recipient receives**, in centavos: 50000 = ${brl(50_000)}. The fee is added on top and both leave your balance.`,
          },
          { name: 'description', type: 'string', required: false, description: 'Up to 140 characters, for you.' },
          { name: 'metadata', type: 'object', required: false, description: 'Your own data, echoed back. Never put secrets in it.' },
        ],
      },
      {
        t: 'p',
        text: 'The **`Idempotency-Key` header is required** (16 to 64 characters: letters, digits, `-` and `_`). Use a new one for every withdrawal and **reuse it when you retry** after a timeout: the same key with the same request returns the first withdrawal (`200`, header `idempotent-replayed: true`) and never sends money twice. The same key with a different request is a `409 idempotency_conflict`.',
      },
      { t: 'request', caption: 'Request a Pix withdrawal', sample: sampleOf(REQ.pixOutCreate) },
      { t: 'response', caption: 'What you’ll see (201)', code: RES.pixOutCreated },
      {
        t: 'defs',
        items: [
          ['`amount`', 'What the recipient receives (centavos).'],
          ['`fee`', 'The flat fee, added on top.'],
          ['`total`', 'What left your balance: `amount + fee`.'],
          ['`keyMasked`', 'The key, masked. The full key is never returned.'],
          ['`endToEndId`', 'The bank’s id of the Pix payment, once it is `paid`.'],
        ],
      },

      { t: 'sub', id: 'statuses', title: 'Statuses' },
      {
        t: 'table',
        caption: 'The life of a Pix withdrawal',
        head: ['Status', 'Meaning'],
        rows: [
          [
            '`pending_review`',
            'A large amount waits for a member of our team to approve it. You can cancel it in the dashboard meanwhile.',
          ],
          ['`pending`', 'Requested and debited. Our team sends it next. Cancelable in the dashboard until it starts.'],
          ['`in_transit`', 'Being sent.'],
          ['`paid`', 'Sent. `endToEndId` is the bank’s proof.'],
          ['`failed`', 'It could not be sent. The **whole** amount, fee included, is back in your balance. `failureReason` says why.'],
          ['`canceled`', 'Canceled by you while it was `pending`: everything is back in your balance.'],
        ],
      },
      { t: 'request', caption: 'Read one withdrawal', sample: sampleOf(REQ.pixOutGet) },
      {
        t: 'p',
        text: '`GET /v1/pix-payouts` lists them (`status`, `limit`, `cursor`). You are also told by the webhooks you already have: `payout.paid` and `payout.failed` carry the same fields (`rail: "pix"`, `netAmount`, `endToEndId`).',
      },

      { t: 'sub', id: 'limits', title: 'Limits and checks' },
      { t: 'request', caption: 'What you may ask for right now', sample: sampleOf(REQ.pixOutLimits) },
      { t: 'response', caption: 'Limits', code: RES.pixOutLimits },
      {
        t: 'table',
        caption: 'What is checked before any money moves',
        head: ['Check', 'Default'],
        rows: [
          ['Smallest amount the recipient can receive', brl(PIX_OUT_DEFAULTS.min)],
          ['Fee per withdrawal (added on top)', brl(PIX_OUT_DEFAULTS.fee)],
          ['Most debited by one withdrawal (`amount + fee`)', brl(PIX_OUT_DEFAULTS.maxPerTransfer)],
          ['Most debited in a rolling 24 hours (pending ones count)', brl(PIX_OUT_DEFAULTS.maxDaily)],
          ['Withdrawals per hour', String(PIX_OUT_DEFAULTS.maxPerHour)],
          ['From this total, our team approves it first', brl(PIX_OUT_DEFAULTS.approvalThreshold)],
        ],
      },
      {
        t: 'p',
        text: 'The terms can differ for your account. The balance is checked to the centavo at the moment of the request, and the same recipient and amount asked again within two minutes under **another** idempotency key is refused as a probable duplicate (`409 duplicate_payout`).',
      },

      { t: 'sub', id: 'errors', title: 'Answers to expect' },
      {
        t: 'table',
        caption: 'The answers to expect',
        head: ['Code', 'When'],
        rows: [
          [
            '`pix_out_not_enabled`',
            'PIX OUT is off (Cash.ew or the owner has not switched it on, it is in its waiting period, the account is paused), or this key does not carry the permission. Nothing was debited.',
          ],
          ['`invalid_api_key`', 'The key is missing, revoked or wrong.'],
          [
            '`validation_error`',
            'The body or the `Idempotency-Key` is not valid (a key that is not what its type says, an amount below the minimum…). `fields` names what.',
          ],
          ['`insufficient_funds`', 'Your available balance cannot cover `amount + fee`.'],
          ['`withdrawal_limit_exceeded`', 'Above the limit of one withdrawal or of 24 hours.'],
          ['`pix_velocity_exceeded`', 'Too many withdrawals in the last hour (`429`, `retry-after`).'],
          ['`duplicate_payout`', 'The same recipient and amount a moment ago under another idempotency key.'],
          ['`idempotency_conflict`', 'This `Idempotency-Key` was used for a different request.'],
          ['`account_blocked`', 'The account is blocked.'],
        ],
      },
      { t: 'response', caption: 'PIX OUT is not on', code: RES.pixOutNotEnabled },
      {
        t: 'mistakes',
        items: [
          'Sending a new `Idempotency-Key` when you retry: you may pay twice. Reuse the key of the first attempt.',
          'Treating a timeout as a failure: read the withdrawal (or retry with the **same** key) before sending another.',
          'Putting the key in a mobile app or a web page: anyone can then empty your balance.',
        ],
      },
    ],
  },
];
