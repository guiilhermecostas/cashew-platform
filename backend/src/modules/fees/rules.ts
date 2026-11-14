import {
  computeFee,
  type AdminFeeDefaultsDto,
  type AdminFeePreviewDto,
  type AdminFeePreviewQuery,
  type AdminFeeRuleDto,
  type AdminFeeRuleUpsert,
  type AdminMerchantFeesDto,
  type FeeCurrency,
  type FeeMethod,
  type PricingDto,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { FEE_RULE_COLUMNS, resolveRate, scheduleOf, toRule, type FeeRuleRow } from './resolve.js';

/** Who made a change, for the audit trail (an id, never a name or an e-mail address). */
export interface FeeActor {
  id: string;
  ip: string | null;
  userAgent: string | null;
}

interface RuleWithStaff extends FeeRuleRow {
  staff_name: string | null;
}
const SELECT_RULE = `SELECT ${FEE_RULE_COLUMNS.split(', ')
  .map((c) => `r.${c}`)
  .join(', ')}, s.name AS staff_name
  FROM fee_rules r LEFT JOIN staff_users s ON s.id = r.updated_by`;

const toDto = (r: RuleWithStaff): AdminFeeRuleDto => ({
  id: r.id,
  accountId: r.account_id,
  method: r.method as FeeMethod,
  currency: r.currency as FeeCurrency,
  installments: Number(r.installments),
  percentBps: Number(r.percent_bps),
  fixedAmount: Number(r.fixed_amount),
  updatedAt: r.updated_at,
  updatedBy: r.staff_name ?? (r.updated_by === 'system' ? 'System' : r.updated_by ? 'Former staff member' : null),
});

/** What is written to the audit trail about a rule: the rate and its key, nothing else. */
const snapshot = (r: Pick<FeeRuleRow, 'account_id' | 'method' | 'currency' | 'installments' | 'percent_bps' | 'fixed_amount'>) => ({
  method: r.method,
  currency: r.currency,
  installments: Number(r.installments),
  percentBps: Number(r.percent_bps),
  fixedAmount: Number(r.fixed_amount),
});

const rulesOf = (ctx: Ctx, accountId: string | null): Promise<RuleWithStaff[]> =>
  accountId === null
    ? ctx.db.all<RuleWithStaff>(`${SELECT_RULE} WHERE r.account_id IS NULL ORDER BY r.currency, r.method, r.installments`)
    : ctx.db.all<RuleWithStaff>(`${SELECT_RULE} WHERE r.account_id = ? ORDER BY r.currency, r.method, r.installments`, accountId);

/** Every rule that can apply to a merchant: its own, then the platform's. */
const applicableRules = async (ctx: Ctx, accountId: string | null) => {
  const own = accountId ? await rulesOf(ctx, accountId) : [];
  const defaults = await rulesOf(ctx, null);
  return { own, defaults, all: [...own, ...defaults].map(toRule) };
};

const scheduleDto = (rules: ReturnType<typeof toRule>[]) => scheduleOf(rules);

export async function listDefaults(ctx: Ctx): Promise<AdminFeeDefaultsDto> {
  const { defaults, all } = await applicableRules(ctx, null);
  return { rules: defaults.map(toDto), schedule: scheduleDto(all) };
}

export async function merchantFees(ctx: Ctx, accountId: string): Promise<AdminMerchantFeesDto> {
  if (!(await ctx.db.one('SELECT 1 FROM accounts WHERE id = ?', accountId))) throw Errors.notFound('Merchant not found.');
  const { own, all } = await applicableRules(ctx, accountId);
  return { accountId, rules: own.map(toDto), schedule: scheduleDto(all) };
}

/** What the merchant itself sees: the rates that apply to it, with no rule ids and no hint of where they come from. */
export async function merchantPricing(ctx: Ctx, accountId: string): Promise<PricingDto> {
  const { all } = await applicableRules(ctx, accountId);
  return {
    data: scheduleDto(all).map(({ method, currency, installments, percentBps, fixedAmount }) => ({
      method,
      currency,
      installments,
      percentBps,
      fixedAmount,
    })),
  };
}

/** Two staff members editing the same rule at once are serialised on this lock (the unique key alone would also keep the data right). */
const lockName = (b: { accountId: string | null; method: string; currency: string; installments: number }) =>
  `cashew.fee_rule:${b.accountId ?? ''}:${b.method}:${b.currency}:${b.installments}`;

/** Creates the rule, or replaces the one with the same key. Saving identical values changes nothing and is not audited. */
export async function upsertRule(ctx: Ctx, actor: FeeActor, body: AdminFeeRuleUpsert): Promise<AdminFeeRuleDto> {
  const { db } = ctx;
  return db.tx(async () => {
    await db.run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', lockName(body));
    if (body.accountId && !(await db.one('SELECT 1 FROM accounts WHERE id = ?', body.accountId)))
      throw Errors.notFound('Merchant not found.');
    const key = [body.accountId, body.method, body.currency, body.installments] as const;
    const before = await db.one<FeeRuleRow>(
      `SELECT ${FEE_RULE_COLUMNS} FROM fee_rules WHERE COALESCE(account_id, '') = COALESCE(?, '') AND method = ? AND currency = ? AND installments = ? FOR UPDATE`,
      ...key,
    );
    if (before && Number(before.percent_bps) === body.percentBps && Number(before.fixed_amount) === body.fixedAmount) {
      return toDto((await db.one<RuleWithStaff>(`${SELECT_RULE} WHERE r.id = ?`, before.id))!);
    }
    const now = new Date().toISOString();
    const id = before?.id ?? newId('fee');
    if (before) {
      await db.run(
        'UPDATE fee_rules SET percent_bps = ?, fixed_amount = ?, updated_at = ?, updated_by = ? WHERE id = ?',
        body.percentBps,
        body.fixedAmount,
        now,
        actor.id,
        id,
      );
    } else {
      await db.run(
        'INSERT INTO fee_rules (id, account_id, method, currency, installments, percent_bps, fixed_amount, created_at, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
        id,
        body.accountId,
        body.method,
        body.currency,
        body.installments,
        body.percentBps,
        body.fixedAmount,
        now,
        now,
        actor.id,
      );
    }
    await ctx.audit.record(
      'admin.fees.rule_set',
      { ip: actor.ip, userAgent: actor.userAgent, accountId: body.accountId },
      {
        staffId: actor.id,
        ruleId: id,
        scope: body.accountId ? 'merchant' : 'default',
        before: before ? snapshot(before) : null,
        after: snapshot({
          account_id: body.accountId,
          method: body.method,
          currency: body.currency,
          installments: body.installments,
          percent_bps: body.percentBps,
          fixed_amount: body.fixedAmount,
        }),
      },
    );
    return toDto((await db.one<RuleWithStaff>(`${SELECT_RULE} WHERE r.id = ?`, id))!);
  });
}

/** The two catch-all platform rates (every method, one currency, any installments) are what every payment falls back to: they are edited, never deleted. */
const isCatchAll = (r: FeeRuleRow) => r.account_id === null && r.method === '*' && Number(r.installments) === 0 && r.currency !== '*';

export async function deleteRule(ctx: Ctx, actor: FeeActor, id: string): Promise<void> {
  const { db } = ctx;
  await db.tx(async () => {
    const rule = await db.one<FeeRuleRow>(`SELECT ${FEE_RULE_COLUMNS} FROM fee_rules WHERE id = ? FOR UPDATE`, id);
    if (!rule) throw Errors.notFound('Fee rule not found.');
    if (isCatchAll(rule)) throw new AppError('conflict', "The platform's rate for a currency cannot be deleted: edit it instead.", 409);
    await db.run('DELETE FROM fee_rules WHERE id = ?', id);
    await ctx.audit.record(
      'admin.fees.rule_deleted',
      { ip: actor.ip, userAgent: actor.userAgent, accountId: rule.account_id },
      { staffId: actor.id, ruleId: id, scope: rule.account_id ? 'merchant' : 'default', before: snapshot(rule) },
    );
  });
}

/** What a payment of this kind would be charged right now. Read-only; uses the same code path as a real payment. */
export async function previewFee(ctx: Ctx, q: AdminFeePreviewQuery): Promise<AdminFeePreviewDto> {
  if (q.accountId && !(await ctx.db.one('SELECT 1 FROM accounts WHERE id = ?', q.accountId))) throw Errors.notFound('Merchant not found.');
  // With no merchant the platform default applies (an account id that owns no rule can never match a merchant rule).
  const rate = await resolveRate(ctx, q.accountId ?? 'acct_none', { method: q.method, currency: q.currency, installments: q.installments });
  const { fee, net } = computeFee(q.amount, rate);
  return {
    amount: q.amount,
    fee,
    net,
    percentBps: rate.percentBps,
    fixedAmount: rate.fixedAmount,
    source: rate.source,
    ruleId: rate.ruleId,
  };
}
