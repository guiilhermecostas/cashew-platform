import type { Currency, Mode } from '@cashew/shared';
import { DAY_MS, addLedgerEntry, availableBalance } from '../modules/payments/ledger.js';
import { recordPayment, refundPayment } from '../modules/payments/payments.js';
import { AppError } from '../lib/errors.js';
import { createPayout, syncPayoutStatuses } from '../modules/payments/payouts.js';
import { openCtx } from './bootstrap.js';

/**
 * DEV ONLY. Adds ~90 days of realistic, back-dated activity to an EXISTING local account so the KPI dashboard has something
 * to show: business-hours and weekday skew, two currencies, Visa / Mastercard / wallets, a spread of decline reasons, repeat customers,
 * full and partial refunds and a few payouts. Everything goes through the same services as real traffic (recordPayment,
 * refundPayment, createPayout, ledger entries), so balances stay consistent with the history.
 *
 *   npm run seed:kpi -w @cashew/backend -- <email> [--days 90] [--per-day 14] [--seed 7] [--mode test|live]
 *
 * Refuses to run when NODE_ENV=production (see bootstrap.ts) and writes to the local development database only.
 * `--mode live` is allowed only for accounts whose KYC is approved (the same rule the API enforces).
 */

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function weighted<T>(r: () => number, items: Array<[T, number]>): T {
  let x = r() * items.reduce((s, [, w]) => s + w, 0);
  for (const [v, w] of items) {
    x -= w;
    if (x <= 0) return v;
  }
  return items[0]![0];
}

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const email = process.argv[2]?.trim().toLowerCase();
if (!email || email.startsWith('--')) {
  console.error('Usage: npm run seed:kpi -w @cashew/backend -- <email> [--days 90] [--per-day 14] [--seed 7] [--mode test|live]');
  process.exit(1);
}
const days = Math.min(365, Math.max(7, Number(arg('days', '90')) || 90));
const perDay = Math.min(60, Math.max(2, Number(arg('per-day', '14')) || 14));
const mode = (arg('mode', 'test') === 'live' ? 'live' : 'test') as Mode;
const r = rng(Number(arg('seed', '7')) || 7);

const HOUR_WEIGHT = [1, 1, 1, 1, 1, 2, 3, 5, 8, 10, 12, 13, 12, 11, 12, 13, 12, 10, 8, 7, 6, 4, 3, 2]; // busiest 11:00-17:00
const WEEKDAY_WEIGHT = [1.0, 1.1, 1.05, 1.15, 1.45, 0.8, 0.55]; // Mon..Sun: Friday is the best day
const PRICES: Array<[number, number]> = [
  [900, 10],
  [1900, 16],
  [2900, 18],
  [4900, 16],
  [9900, 14],
  [14900, 8],
  [24900, 5],
  [49900, 2],
  [120000, 1],
];
const FAILURES: Array<[string, number]> = [
  ['card_declined', 8],
  ['insufficient_funds', 6],
  ['expired_card', 3],
  ['incorrect_cvc', 2],
  ['incorrect_number', 1],
  ['processing_error', 1],
  ['fraudulent', 1],
  ['do_not_honor', 2],
];
const CUSTOMERS = Array.from({ length: 70 }, (_, i) => `customer${String(i + 1).padStart(2, '0')}@example.com`);

const { ctx, close } = await openCtx();
try {
  const user = await ctx.db.one<{ account_id: string }>('SELECT account_id FROM users WHERE lower(email) = lower(?)', email);
  if (!user) throw new Error(`No user with email ${email}. Sign up first, then run this script.`);
  const accountId = user.account_id;
  const kyc = (await ctx.db.one<{ kyc_status: string }>('SELECT kyc_status FROM accounts WHERE id = ?', accountId))?.kyc_status;
  if (mode === 'live' && kyc !== 'approved') throw new Error('Live data needs an approved account (npm run dev:approve-kyc -- <email>).');

  const now = Date.now();
  let made = 0;
  let failed = 0;
  let refunded = 0;
  for (let back = days - 1; back >= 0; back--) {
    const day = new Date(now - back * DAY_MS);
    const dayStart = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
    const weekday = (day.getUTCDay() + 6) % 7;
    const trend = 0.6 + 0.8 * ((days - back) / days); // growing business
    const expected = perDay * WEEKDAY_WEIGHT[weekday]! * trend;
    const n = Math.floor(expected) + (r() < expected % 1 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      const hour = weighted(
        r,
        HOUR_WEIGHT.map((w, h) => [h, w] as [number, number]),
      );
      const at = Math.min(now - 60_000, dayStart + hour * 3_600_000 + Math.floor(r() * 3_600_000));
      const currency: Currency = r() < 0.35 ? 'EUR' : 'USD';
      const base = weighted(r, PRICES);
      const amount = Math.max(100, Math.round((base * (0.9 + r() * 0.3)) / 10) * 10 - (r() < 0.5 ? 1 : 0));
      const wallet = r() < 0.18;
      const method = wallet ? (r() < 0.5 ? 'apple_pay' : 'google_pay') : 'card';
      const cardBrand = method === 'card' ? (r() < 0.62 ? 'visa' : 'mastercard') : null;
      // Mastercard is declined a little more often than Visa; evenings a bit more than mornings.
      const failChance = 0.055 + (cardBrand === 'mastercard' ? 0.03 : 0) + (hour >= 20 ? 0.03 : 0);
      const outcome = r() < failChance ? 'failed' : 'succeeded';
      // A third of customers come back: low indexes are drawn far more often.
      const customer = CUSTOMERS[Math.floor(Math.pow(r(), 1.8) * CUSTOMERS.length)]!;
      const p = await recordPayment(ctx, {
        accountId,
        mode,
        amount,
        currency,
        outcome,
        method,
        cardBrand,
        at: new Date(at),
        customerEmail: customer,
        description: `Order #${1000 + made}`,
        failureCode: weighted(r, FAILURES),
      });
      made++;
      if (outcome === 'failed') {
        failed++;
        continue;
      }
      const when = new Date(Math.min(now, at + (0.1 + r() * 3) * DAY_MS));
      const roll = r();
      if (roll < 0.035 && mode === 'test' && at < now - 4 * DAY_MS) {
        await refundPayment(ctx, accountId, p.id, when); // full refund (sandbox)
        refunded++;
      } else if (roll < 0.06 && at < now - 4 * DAY_MS) {
        // partial refund: the payment stays "succeeded", the ledger gets a refund entry
        await addLedgerEntry(ctx.db, {
          accountId,
          mode,
          currency,
          amount: -Math.max(50, Math.floor(amount * (0.2 + r() * 0.4))),
          type: 'refund',
          refId: p.id,
          availableOn: when,
          createdAt: when,
        });
        refunded++;
      }
    }
  }

  // A few withdrawals back in time (only what was available at that moment, so the ledger never goes negative). Live ones need an approved wallet;
  // EUR ones need the platform's EUR->USD rate (this dev script sets one if staff have not).
  const wallet =
    mode === 'live'
      ? await ctx.db.one<{ id: string }>(
          "SELECT id FROM bank_accounts WHERE account_id = ? AND status = 'approved' AND deleted_at IS NULL LIMIT 1",
          accountId,
        )
      : undefined;
  await ctx.db.run(
    'UPDATE payout_settings SET eur_usd_rate_ppm = COALESCE(eur_usd_rate_ppm, 1085000), brl_usd_rate_ppm = COALESCE(brl_usd_rate_ppm, 180000), rate_updated_at = COALESCE(rate_updated_at, ?) WHERE id = 1',
    new Date().toISOString(),
  );
  let payouts = 0;
  for (const [daysAgo, currency, share] of [
    [62, 'USD', 0.6],
    [41, 'USD', 0.5],
    [34, 'EUR', 0.5],
    [20, 'USD', 0.45],
    [13, 'EUR', 0.5],
    [6, 'USD', 0.4],
  ] as Array<[number, Currency, number]>) {
    if (daysAgo >= days) continue;
    const at = new Date(now - daysAgo * DAY_MS + 10 * 3_600_000);
    const available = await availableBalance(ctx.db, accountId, mode, currency, at);
    const amount = Math.floor((available * share) / 10_000) * 10_000;
    if (amount < 100 || (mode === 'live' && !wallet)) continue;
    try {
      await createPayout(ctx, { accountId, mode, currency, amount, walletId: wallet?.id ?? null, at });
      payouts++;
    } catch (e) {
      // a LIVE withdrawal of a real account may be refused by the anti-takeover pauses or the limits: the seed just goes without it
      if (!(e instanceof AppError)) throw e;
    }
  }
  await syncPayoutStatuses(ctx, accountId);
  console.log(`Seeded ${made} ${mode} payments (${failed} rejected, ${refunded} refunds) and ${payouts} payouts for ${email}.`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await close();
}
