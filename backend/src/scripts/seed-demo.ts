import { randomBytes } from 'node:crypto';
import type { Currency, Mode, PayoutAccountRequestBody } from '@cashew/shared';
import { encryptField } from '../lib/crypto.js';
import { newId } from '../lib/ids.js';
import { hashPassword } from '../lib/password.js';
import type { Ctx } from '../lib/context.js';
import { addPayoutAccount } from '../modules/kyc/service.js';
import { storeDocument } from '../modules/kyc/documents.js';
import { DAY_MS, availableBalance } from '../modules/payments/ledger.js';
import { recordPayment, refundPayment, methodsFor, randomCustomerEmail } from '../modules/payments/payments.js';
import { createPayout, syncPayoutStatuses } from '../modules/payments/payouts.js';
import { openCtx } from './bootstrap.js';

export const DEMO_EMAIL = 'demo@cash.ew';
export const DEMO_PASSWORD = 'Demo-Password-2026!'; // secret-scan:allow public password of the LOCAL demo account (seed:demo is refused in production)

/** Small deterministic PRNG so the demo data looks the same on every machine. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const HOUR_WEIGHTS = [1, 1, 1, 1, 1, 2, 3, 5, 8, 10, 12, 12, 12, 11, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2]; // UTC, busiest 09:00-16:00
const WEEKDAY_FACTOR = [0.45, 1.1, 1.15, 1.15, 1.1, 1.0, 0.55]; // Sun..Sat
const PRICES: [number, number][] = [
  [900, 12],
  [1900, 18],
  [2900, 20],
  [4900, 18],
  [9900, 14],
  [14900, 8],
  [24900, 6],
  [49900, 3],
  [120000, 1],
];
const DESCRIPTIONS = [
  'Pro plan - monthly',
  'Starter plan - monthly',
  'Annual subscription',
  'Order #',
  'Invoice #',
  'Workshop ticket',
  'Consulting hour',
  'Add-on seats',
];
const FAILURES = ['card_declined', 'insufficient_funds', 'expired_card'];

function pickWeighted<T>(r: () => number, items: [T, number][]): T {
  let x = r() * items.reduce((s, [, w]) => s + w, 0);
  for (const [v, w] of items) {
    x -= w;
    if (x <= 0) return v;
  }
  return items[0]![0];
}

async function seedPayments(
  ctx: Ctx,
  accountId: string,
  mode: Mode,
  opts: { total: number; days: number; seed: number; euroShare: number },
) {
  const r = rng(opts.seed);
  const now = Date.now();
  const weights = Array.from({ length: opts.days }, (_, i) => {
    const day = new Date(now - (opts.days - 1 - i) * DAY_MS);
    return (0.6 + 1.4 * (i / (opts.days - 1))) * WEEKDAY_FACTOR[day.getUTCDay()]!; // growth trend x weekday pattern
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  let made = 0,
    refunds = 0;
  for (const [i, w] of weights.entries()) {
    const expected = (w / sum) * opts.total;
    const n = Math.floor(expected) + (r() < expected % 1 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      const dayStart = Date.UTC(
        ...((d) => [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()] as [number, number, number])(
          new Date(now - (opts.days - 1 - i) * DAY_MS),
        ),
      );
      const hour = pickWeighted(
        r,
        HOUR_WEIGHTS.map((x, h) => [h, x] as [number, number]),
      );
      let at = dayStart + hour * 3_600_000 + Math.floor(r() * 3_600_000);
      if (at > now) at = now - Math.floor(r() * 3_600_000);
      const currency: Currency = r() < opts.euroShare ? 'EUR' : 'USD';
      const base = pickWeighted(r, PRICES);
      const amount = Math.max(100, Math.round((base * (0.9 + r() * 0.3)) / 10) * 10 - (r() < 0.5 ? 1 : 0));
      const methods = methodsFor(currency);
      const method = r() < 0.6 ? 'card' : methods[Math.floor(r() * methods.length)]!;
      const roll = r();
      const outcome = roll < 0.92 ? 'succeeded' : 'failed';
      const desc = DESCRIPTIONS[Math.floor(r() * DESCRIPTIONS.length)]!;
      const p = await recordPayment(ctx, {
        accountId,
        mode,
        amount,
        currency,
        outcome,
        method,
        at: new Date(at),
        customerEmail: randomCustomerEmail(),
        description: desc.endsWith('#') ? `${desc}${1000 + made}` : desc,
        failureCode: FAILURES[Math.floor(r() * FAILURES.length)]!,
      });
      made++;
      if (p.status === 'succeeded' && mode === 'test' && roll > 0.88 && at < now - DAY_MS) {
        // ~4% get refunded a day or two later
        await refundPayment(ctx, accountId, p.id, new Date(Math.min(now, at + (1 + r()) * DAY_MS)));
        refunds++;
      }
    }
  }
  return { made, refunds };
}

async function seedPayouts(
  ctx: Ctx,
  accountId: string,
  mode: Mode,
  plan: { daysAgo: number; currency: Currency; share: number }[],
  walletFor: (c: Currency) => string | null,
): Promise<void> {
  for (const { daysAgo, currency, share } of plan) {
    const at = new Date(Date.now() - daysAgo * DAY_MS);
    const available = await availableBalance(ctx.db, accountId, mode, currency, at);
    const amount = Math.floor((available * share) / 10_000) * 10_000; // whole units
    if (amount < 100) continue;
    const { payout: p } = await createPayout(ctx, { accountId, mode, currency, amount, walletId: walletFor(currency), at });
    // A live withdrawal is moved by staff, never by a timer: the older demo ones are shown as paid (a fake hash), the newest stays pending.
    if (mode === 'live' && daysAgo > 2)
      await ctx.db.run(
        "UPDATE payouts SET status = 'paid', tx_hash = ?, processed_at = ? WHERE id = ?",
        randomBytes(32).toString('hex'),
        new Date(at.getTime() + DAY_MS).toISOString(),
        p.id,
      );
  }
  await syncPayoutStatuses(ctx, accountId);
}

// Minimal but valid file headers: enough for the real upload validation (magic bytes) to accept them.
const FAKE_PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

async function main() {
  const { ctx, close } = await openCtx();
  const { db, env } = ctx;
  try {
    let user = await db.one<{ id: string; account_id: string }>(
      'SELECT id, account_id FROM users WHERE lower(email) = lower(?)',
      DEMO_EMAIL,
    );
    const now = new Date().toISOString();
    if (!user) {
      const accountId = newId('acct'),
        userId = newId('usr');
      const hash = await hashPassword(env.peppers, DEMO_PASSWORD);
      await db.tx(async () => {
        await db.run(
          'INSERT INTO accounts (id, kyc_status, kyc_business_type, kyc_country, kyc_submitted_at, kyc_reviewed_at, created_at) VALUES (?,?,?,?,?,?,?)',
          accountId,
          'approved',
          'individual',
          'US',
          now,
          now,
          new Date(Date.now() - 95 * DAY_MS).toISOString(),
        );
        await db.run(
          'INSERT INTO users (id, account_id, email, first_name, last_name, phone, password_hash, password_changed_at, email_verified_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
          userId,
          accountId,
          DEMO_EMAIL,
          'Demo',
          'Merchant',
          '+14155550134',
          hash,
          now,
          now,
          now,
          now,
        );
        await db.run(
          'UPDATE accounts SET kyc_details_enc = ? WHERE id = ?',
          encryptField(
            env.encryptionKey,
            JSON.stringify({
              businessType: 'individual',
              legalFirstName: 'Demo',
              legalLastName: 'Merchant',
              dateOfBirth: '1990-05-17',
              addressLine1: '1 Market Street',
              city: 'San Francisco',
              state: 'CA',
              postalCode: '94105',
            }),
            `account:${accountId}:kyc`,
          ),
          accountId,
        );
      });
      user = { id: userId, account_id: accountId };
      console.log(`Created ${DEMO_EMAIL}`);
    }
    const accountId = user.account_id;
    await db.run(
      "UPDATE accounts SET kyc_status = 'approved', kyc_reviewed_at = COALESCE(kyc_reviewed_at, ?) WHERE id = ?",
      now,
      accountId,
    );

    // Two demo wallets (public token contracts: valid addresses, not anyone's wallet), approved like the identity review does.
    const wallets = await db.all<{ network: string; id: string }>(
      'SELECT network, id FROM bank_accounts WHERE account_id = ? AND deleted_at IS NULL',
      accountId,
    );
    const addWallet = async (b: PayoutAccountRequestBody) => {
      if (!wallets.some((x) => x.network === b.network)) {
        const d = await addPayoutAccount(ctx, accountId, b);
        wallets.push({ network: d.network ?? b.network, id: d.id });
      }
    };
    await addWallet({ network: 'tron', name: 'Main wallet', address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' });
    await addWallet({ network: 'ethereum', name: 'Treasury', address: '0xdac17f958d2ee523a2206206994597c13d831ec7' });
    await db.run(
      "UPDATE bank_accounts SET status = 'approved', reviewed_at = ?, reviewed_by = 'kyc' WHERE account_id = ? AND status = 'in_review'",
      now,
      accountId,
    );
    // The demo's history is old: its wallets were approved and its password last changed days ago, so the anti-takeover waits do not apply to it.
    const longAgo = new Date(Date.now() - 3 * DAY_MS).toISOString();
    await db.run('UPDATE bank_accounts SET reviewed_at = ? WHERE account_id = ?', longAgo, accountId);
    await db.run('UPDATE users SET password_changed_at = ? WHERE account_id = ?', longAgo, accountId);
    // EUR and BRL balances need the platform's EUR->USD and BRL->USD rates; the demo sets them if staff have not.
    await db.run(
      'UPDATE payout_settings SET eur_usd_rate_ppm = COALESCE(eur_usd_rate_ppm, 1085000), brl_usd_rate_ppm = COALESCE(brl_usd_rate_ppm, 180000), rate_updated_at = COALESCE(rate_updated_at, ?) WHERE id = 1',
      now,
    );

    if (!(await db.one('SELECT 1 FROM kyc_documents WHERE account_id = ?', accountId))) {
      await db.run("UPDATE accounts SET kyc_status = 'in_progress' WHERE id = ?", accountId); // documents may only be uploaded while editable
      // The demo is a US individual: a passport (one file) and a utility bill (one file) satisfy the country rules.
      for (const [type, kind] of [
        ['identity_document', 'passport'],
        ['proof_of_address', 'utility_bill'],
      ] as const)
        await storeDocument(ctx, accountId, {
          type,
          kind,
          side: 'single',
          fileName: `${type}.pdf`,
          declaredMime: 'application/pdf',
          data: FAKE_PDF,
        });
      await db.run("UPDATE accounts SET kyc_status = 'approved' WHERE id = ?", accountId);
    }

    if (await db.one('SELECT 1 FROM payments WHERE account_id = ?', accountId)) {
      console.log('Demo payments already exist - nothing more to seed (delete the database to start over).');
      return;
    }
    const t = await seedPayments(ctx, accountId, 'test', { total: 180, days: 90, seed: 42, euroShare: 0.4 });
    const l = await seedPayments(ctx, accountId, 'live', { total: 36, days: 60, seed: 7, euroShare: 0.35 });
    const wallet = (c: Currency) => wallets.find((x) => x.network === (c === 'USD' ? 'tron' : 'ethereum'))!.id;
    await seedPayouts(
      ctx,
      accountId,
      'test',
      [
        { daysAgo: 45, currency: 'USD', share: 0.6 },
        { daysAgo: 20, currency: 'USD', share: 0.5 },
        { daysAgo: 12, currency: 'EUR', share: 0.5 },
        { daysAgo: 4, currency: 'EUR', share: 0.4 },
      ],
      () => null,
    );
    await seedPayouts(
      ctx,
      accountId,
      'live',
      [
        { daysAgo: 25, currency: 'USD', share: 0.5 },
        { daysAgo: 9, currency: 'EUR', share: 0.5 },
        { daysAgo: 1.25, currency: 'USD', share: 0.3 },
      ],
      wallet,
    );
    console.log(
      `Seeded ${t.made} test payments (${t.refunds} refunded), ${l.made} live payments and payouts.\nSign in with ${DEMO_EMAIL} / ${DEMO_PASSWORD}`,
    );
  } finally {
    await close();
  }
}

await main();
