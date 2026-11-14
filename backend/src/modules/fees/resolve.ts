import {
  FALLBACK_FEE_RATES,
  computeFee,
  effectiveSchedule,
  resolveRule,
  type Currency,
  type FeeCurrency,
  type FeeMethod,
  type FeeQuery,
  type PaymentMethod,
  type ResolvableRule,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';

/** A row of `fee_rules`. BIGINT columns arrive as strings from the driver: always go through `toRule`. */
export interface FeeRuleRow {
  id: string;
  account_id: string | null;
  method: string;
  currency: string;
  installments: number;
  percent_bps: number;
  fixed_amount: number | string;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
}
export const FEE_RULE_COLUMNS =
  'id, account_id, method, currency, installments, percent_bps, fixed_amount, created_at, updated_at, updated_by';

/** A stored rule, ready for the pure resolver in @cashew/shared. */
export interface StoredRule extends ResolvableRule {
  id: string;
}
export const toRule = (r: FeeRuleRow): StoredRule => ({
  id: r.id,
  scope: r.account_id ? 'merchant' : 'default',
  method: r.method as FeeMethod,
  currency: r.currency as FeeCurrency,
  installments: Number(r.installments),
  percentBps: Number(r.percent_bps),
  fixedAmount: Number(r.fixed_amount),
});

export type FeeSource = 'merchant' | 'default' | 'fallback';
export interface ResolvedRate {
  percentBps: number;
  fixedAmount: number;
  source: FeeSource;
  ruleId: string | null;
}

/**
 * The rate that applies to ONE payment of this merchant. Runs on `ctx.db`, so inside the transaction that books the payment it reads (and is
 * consistent with) that transaction. If no rule matches (someone deleted the defaults, which the API refuses to allow) the built-in rates apply and a
 * warning is logged: a payment is never silently free.
 */
export async function resolveRate(ctx: Ctx, accountId: string, q: FeeQuery): Promise<ResolvedRate> {
  const rows = await ctx.db.all<FeeRuleRow>(
    `SELECT ${FEE_RULE_COLUMNS} FROM fee_rules
      WHERE (account_id = ? OR account_id IS NULL) AND method IN ('*', ?) AND currency IN ('*', ?) AND installments IN (0, ?)`,
    accountId,
    q.method,
    q.currency,
    q.installments,
  );
  const hit = resolveRule(rows.map(toRule), q);
  if (hit) return { percentBps: hit.percentBps, fixedAmount: hit.fixedAmount, source: hit.scope, ruleId: hit.id };
  ctx.log.warn({ currency: q.currency, method: q.method }, 'no fee rule matched: the built-in rate was used');
  return { ...FALLBACK_FEE_RATES[q.currency], source: 'fallback', ruleId: null };
}

export interface PaymentFee {
  fee: number;
  net: number;
  percentBps: number;
  fixedAmount: number;
  installments: number;
}

/** The fee of a succeeded payment (what is booked in `payments` and in the ledger), with the rate that produced it (the snapshot). */
export async function feeForPayment(
  ctx: Ctx,
  accountId: string,
  p: { amount: number; currency: Currency; method: PaymentMethod; installments?: number },
): Promise<PaymentFee> {
  const installments = p.installments ?? 1;
  const rate = await resolveRate(ctx, accountId, { method: p.method, currency: p.currency, installments });
  const { fee, net } = computeFee(p.amount, rate);
  return { fee, net, percentBps: rate.percentBps, fixedAmount: rate.fixedAmount, installments };
}

/** The platform's built-in rate of a currency, for code that has no account at hand (kept for the default schedule and old call sites). */
export const defaultFee = (amount: number, currency: Currency): number => computeFee(amount, FALLBACK_FEE_RATES[currency]).fee;

/** The schedule of a rule set, one row per currency × method × installment count, with the id of the rule behind each rate. */
export const scheduleOf = (rules: readonly StoredRule[]) =>
  effectiveSchedule(rules).map(({ rule, ...row }) => ({ ...row, ruleId: rule?.id ?? null }));
