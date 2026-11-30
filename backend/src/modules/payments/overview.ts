import {
  CURRENCIES,
  type CardBrand,
  type Currency,
  type Mode,
  type OverviewCurrencyDto,
  type PaymentMethod,
  type OverviewDto,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { DAY_MS } from './ledger.js';
import { toPaymentDto, type PaymentRow } from './payments.js';
import { withPixStatus } from '../checkout/pix-status.js';

/** One grouped row of the breakdown queries: `slice` is the payment method or the card network. */
interface SliceAgg {
  day: string;
  currency: Currency;
  slice: string;
  status: string;
  n: number;
  amount: number;
}
interface Slice {
  total: number;
  approved: number;
  amount: number;
  series: number[];
}
/** Rolls grouped rows of one currency up into per-slice statistics, most used first (ties alphabetical). */
function rollUp<K extends string>(
  rows: SliceAgg[],
  currency: Currency,
  dayKeys: string[],
): Array<{ key: K } & Slice & { successRate: number }> {
  const perSlice = new Map<string, Slice>();
  for (const r of rows) {
    if (r.currency !== currency) continue;
    const s = perSlice.get(r.slice) ?? { total: 0, approved: 0, amount: 0, series: dayKeys.map(() => 0) };
    s.total += Number(r.n);
    if (r.status === 'succeeded' || r.status === 'refunded') {
      s.approved += Number(r.n);
      const i = dayKeys.indexOf(r.day);
      if (i >= 0) s.series[i]! += Number(r.n);
    }
    if (r.status === 'succeeded') s.amount += Number(r.amount);
    perSlice.set(r.slice, s);
  }
  return [...perSlice.entries()]
    .map(([key, s]) => ({ key: key as K, ...s, successRate: s.total ? Math.round((s.approved / s.total) * 10_000) / 10_000 : 0 }))
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}
interface Agg {
  day: string;
  currency: Currency;
  status: string;
  n: number;
  amount: number;
  fee: number;
  net: number;
}
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const utcMidnight = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

/**
 * Dashboard numbers for the last `days` UTC days (today included) vs. the same-length window before it.
 * One grouped query feeds everything. Gross/net/fees count succeeded payments only (refunded ones are netted out);
 * successRate = processed payments that did not fail. `refunded` sums the amounts of payments in the window with that status; only real payments (succeeded / failed / refunded) are counted, an unpaid checkout link is not a payment;
 * `methods` / `cardBrands` break the window down per payment method and per card network (see `BreakdownStats` in the shared contract: approved = succeeded or refunded).
 */
export async function buildOverview(ctx: Ctx, accountId: string, mode: Mode, days: number, now: Date = new Date()): Promise<OverviewDto> {
  const start = utcMidnight(now) - (days - 1) * DAY_MS;
  const prevStart = start - days * DAY_MS;
  const aggs = await ctx.db.all<Agg>(
    `SELECT substr(created_at, 1, 10) AS day, currency, status, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount, COALESCE(SUM(fee), 0) AS fee, COALESCE(SUM(net), 0) AS net
       FROM payments WHERE account_id = ? AND mode = ? AND created_at >= ? GROUP BY day, currency, status`,
    accountId,
    mode,
    new Date(prevStart).toISOString(),
  );
  const windowStart = new Date(start).toISOString();
  const methodAggs = await ctx.db.all<SliceAgg>(
    `SELECT substr(created_at, 1, 10) AS day, currency, method AS slice, status, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount
       FROM payments WHERE account_id = ? AND mode = ? AND created_at >= ? GROUP BY day, currency, method, status`,
    accountId,
    mode,
    windowStart,
  );
  // Card payments whose network is known (older or undetermined ones are only part of the method-level numbers).
  const brandAggs = await ctx.db.all<SliceAgg>(
    `SELECT substr(created_at, 1, 10) AS day, currency, card_brand AS slice, status, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount
       FROM payments WHERE account_id = ? AND mode = ? AND created_at >= ? AND method = 'card' AND card_brand IS NOT NULL GROUP BY day, currency, card_brand, status`,
    accountId,
    mode,
    windowStart,
  );
  const at = new Map<string, Agg>(aggs.map((a) => [`${a.currency}|${a.day}|${a.status}`, a]));
  const cell = (c: Currency, day: string, status: string) => at.get(`${c}|${day}|${status}`);

  const currencies: OverviewCurrencyDto[] = CURRENCIES.map((currency) => {
    let gross = 0,
      net = 0,
      fees = 0,
      succeeded = 0,
      failed = 0,
      refunded = 0,
      previousGross = 0,
      refundedAmount = 0;
    const series: OverviewCurrencyDto['series'] = [];
    for (let i = 0; i < days; i++) {
      const day = isoDay(start + i * DAY_MS);
      const ok = cell(currency, day, 'succeeded');
      const prev = cell(currency, isoDay(prevStart + i * DAY_MS), 'succeeded');
      gross += Number(ok?.amount ?? 0);
      net += Number(ok?.net ?? 0);
      fees += Number(ok?.fee ?? 0);
      succeeded += Number(ok?.n ?? 0);
      failed += Number(cell(currency, day, 'failed')?.n ?? 0);
      refunded += Number(cell(currency, day, 'refunded')?.n ?? 0);
      previousGross += Number(prev?.amount ?? 0);
      refundedAmount += Number(cell(currency, day, 'refunded')?.amount ?? 0);
      series.push({ date: day, gross: Number(ok?.amount ?? 0), previousGross: Number(prev?.amount ?? 0), count: Number(ok?.n ?? 0) });
    }
    const dayKeys = series.map((x) => x.date);
    const methods = rollUp<PaymentMethod>(methodAggs, currency, dayKeys).map(({ key, ...stats }) => ({ method: key, ...stats }));
    const cardBrands = rollUp<CardBrand>(brandAggs, currency, dayKeys).map(({ key, ...stats }) => ({ brand: key, ...stats }));
    const processed = succeeded + refunded + failed;
    return {
      currency,
      gross,
      net,
      fees,
      succeededCount: succeeded,
      failedCount: failed,
      successRate: processed ? Math.round(((succeeded + refunded) / processed) * 10_000) / 10_000 : 0,
      previousGross,
      series,
      refunded: { count: refunded, amount: refundedAmount },
      methods,
      cardBrands,
    };
  });

  const recent = await withPixStatus(
    ctx,
    (
      await ctx.db.all<PaymentRow>(
        'SELECT * FROM payments WHERE account_id = ? AND mode = ? ORDER BY created_at DESC, id DESC LIMIT 8',
        accountId,
        mode,
      )
    ).map(toPaymentDto),
  );
  return { mode, days, currencies, recent };
}
