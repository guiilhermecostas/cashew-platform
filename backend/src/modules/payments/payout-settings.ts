import {
  PAYOUT_DAILY_MAX_DEFAULT_USD,
  PAYOUT_FEE_DEFAULT_USD,
  PAYOUT_MAX_DEFAULT_USD,
  PAYOUT_MIN_DEFAULT,
  SECURITY_PAUSE_DEFAULT_HOURS,
  WALLET_COOLOFF_DEFAULT_HOURS,
  type AdminMerchantPayoutTermsDto,
  type AdminMerchantPayoutTermsUpdate,
  type AdminPayoutSettingsDto,
  type AdminPayoutSettingsUpdate,
  type WithdrawalTerms,
} from '@cashew/shared';
import type { Db } from '../../db/client.js';
import type { AuditActor } from '../../lib/audit.js';
import type { Ctx } from '../../lib/context.js';
import { Errors } from '../../lib/errors.js';
import { permissionsOfUser, type UserRow } from '../../lib/session.js';

/**
 * The terms of a withdrawal (ADR-0017): the platform's default flat fee, the minimums, the EUR→USD and BRL→USD rates, the limits and the anti-takeover pauses live
 * in ONE row (`payout_settings`); a merchant may have its own fee and limits (columns of `accounts`). Every change is a staff decision: step-up,
 * audited with before and after. A withdrawal reads the terms under the account row's lock and FREEZES what decides the amount on the payout row, so
 * a later change never touches a withdrawal already requested.
 */
interface SettingsRow {
  fee_usd: number;
  min_usd: number;
  min_eur: number;
  min_brl: number;
  eur_usd_rate_ppm: number | null;
  brl_usd_rate_ppm: number | null;
  rate_updated_at: string | null;
  max_withdrawal_usd: number;
  max_daily_usd: number;
  wallet_cooloff_hours: number;
  security_pause_hours: number;
  updated_at: string | null;
}
const SETTINGS_COLUMNS =
  'fee_usd, min_usd, min_eur, min_brl, eur_usd_rate_ppm, brl_usd_rate_ppm, rate_updated_at, max_withdrawal_usd, max_daily_usd, wallet_cooloff_hours, security_pause_hours, updated_at';

const nullable = (v: number | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));

export async function loadPayoutSettings(db: Db): Promise<AdminPayoutSettingsDto> {
  const r = await db.one<SettingsRow>(`SELECT ${SETTINGS_COLUMNS} FROM payout_settings WHERE id = 1`);
  return {
    feeUsd: Number(r?.fee_usd ?? PAYOUT_FEE_DEFAULT_USD),
    minUsd: Number(r?.min_usd ?? PAYOUT_MIN_DEFAULT),
    minEur: Number(r?.min_eur ?? PAYOUT_MIN_DEFAULT),
    minBrl: Number(r?.min_brl ?? PAYOUT_MIN_DEFAULT),
    eurUsdRatePpm: nullable(r?.eur_usd_rate_ppm),
    brlUsdRatePpm: nullable(r?.brl_usd_rate_ppm),
    rateUpdatedAt: r?.rate_updated_at ?? null,
    maxWithdrawalUsd: Number(r?.max_withdrawal_usd ?? PAYOUT_MAX_DEFAULT_USD),
    maxDailyUsd: Number(r?.max_daily_usd ?? PAYOUT_DAILY_MAX_DEFAULT_USD),
    walletCooloffHours: Number(r?.wallet_cooloff_hours ?? WALLET_COOLOFF_DEFAULT_HOURS),
    securityPauseHours: Number(r?.security_pause_hours ?? SECURITY_PAUSE_DEFAULT_HOURS),
    updatedAt: r?.updated_at ?? null,
  };
}

interface OwnRow {
  payout_fee_usd: number | null;
  payout_max_usd: number | null;
  payout_daily_max_usd: number | null;
  password_changed_at: string | null;
  mfa_enabled_at: string | null;
}

/**
 * The instant until which live withdrawals are paused because the password or the two-factor authentication of the merchant's users changed
 * (`password_changed_at` / `mfa_enabled_at`: the latest of them over all the account's users, plus `hours`), or null.
 */
export function pausedUntilOf(row: Pick<OwnRow, 'password_changed_at' | 'mfa_enabled_at'>, hours: number, now = Date.now()): string | null {
  if (hours <= 0) return null;
  const last = Math.max(Date.parse(row.password_changed_at ?? '') || 0, Date.parse(row.mfa_enabled_at ?? '') || 0);
  const until = last + hours * 3_600_000;
  return last > 0 && until > now ? new Date(until).toISOString() : null;
}

/** What a withdrawal costs and needs for ONE merchant right now: its own fee and limits if it has them, else the platform's. */
export async function withdrawalTermsFor(db: Db, accountId: string, now = Date.now()): Promise<WithdrawalTerms> {
  const s = await loadPayoutSettings(db);
  const acct = await db.one<Pick<OwnRow, 'payout_fee_usd' | 'payout_max_usd' | 'payout_daily_max_usd'>>(
    'SELECT payout_fee_usd, payout_max_usd, payout_daily_max_usd FROM accounts WHERE id = ?',
    accountId,
  );
  // The pause follows the people who can move the money (the owner, full access, and members who may withdraw or manage wallets): a developer changing
  // their password does not stop the finance team. People removed from the team no longer count.
  const movers = (
    await db.all<Pick<UserRow, 'password_changed_at' | 'mfa_enabled_at' | 'team_role' | 'team_permissions'>>(
      'SELECT password_changed_at, mfa_enabled_at, team_role, team_permissions FROM users WHERE account_id = ? AND disabled_at IS NULL',
      accountId,
    )
  ).filter((u) => {
    const held = permissionsOfUser(u);
    return held.includes('payouts:request') || held.includes('wallets:manage');
  });
  const latest = (xs: (string | null)[]) =>
    xs
      .filter((x): x is string => !!x)
      .sort()
      .pop() ?? null;
  const own: OwnRow | null = acct
    ? {
        ...acct,
        password_changed_at: latest(movers.map((u) => u.password_changed_at)),
        mfa_enabled_at: latest(movers.map((u) => u.mfa_enabled_at)),
      }
    : null;
  return {
    feeUsd: own?.payout_fee_usd == null ? s.feeUsd : Number(own.payout_fee_usd),
    minUsd: s.minUsd,
    minEur: s.minEur,
    minBrl: s.minBrl,
    eurUsdRatePpm: s.eurUsdRatePpm,
    brlUsdRatePpm: s.brlUsdRatePpm,
    rateUpdatedAt: s.rateUpdatedAt,
    maxWithdrawalUsd: own?.payout_max_usd == null ? s.maxWithdrawalUsd : Number(own.payout_max_usd),
    maxDailyUsd: own?.payout_daily_max_usd == null ? s.maxDailyUsd : Number(own.payout_daily_max_usd),
    walletCooloffHours: s.walletCooloffHours,
    pausedUntil: own ? pausedUntilOf(own, s.securityPauseHours, now) : null,
  };
}

/** Staff: set the platform's terms. One transaction; the row is locked, so two edits queue up. A rate only changes when one is given. */
export async function updatePayoutSettings(
  ctx: Ctx,
  update: AdminPayoutSettingsUpdate,
  by: { staffId: string; actor: AuditActor },
): Promise<AdminPayoutSettingsDto> {
  return ctx.db.tx(async () => {
    await ctx.db.run('INSERT INTO payout_settings (id) VALUES (1) ON CONFLICT DO NOTHING');
    const before = (await ctx.db.one<SettingsRow>(`SELECT ${SETTINGS_COLUMNS} FROM payout_settings WHERE id = 1 FOR UPDATE`))!;
    const now = new Date().toISOString();
    const beforeRate = nullable(before.eur_usd_rate_ppm);
    const beforeBrlRate = nullable(before.brl_usd_rate_ppm);
    const rateChanged = update.eurUsdRatePpm !== undefined && update.eurUsdRatePpm !== beforeRate;
    const brlRateChanged = update.brlUsdRatePpm !== undefined && update.brlUsdRatePpm !== beforeBrlRate;
    await ctx.db.run(
      `UPDATE payout_settings SET fee_usd = ?, min_usd = ?, min_eur = ?, min_brl = ?, eur_usd_rate_ppm = ?, brl_usd_rate_ppm = ?, rate_updated_at = ?,
              max_withdrawal_usd = ?, max_daily_usd = ?, wallet_cooloff_hours = ?, security_pause_hours = ?, updated_at = ?, updated_by = ? WHERE id = 1`,
      update.feeUsd,
      update.minUsd,
      update.minEur,
      update.minBrl,
      rateChanged ? update.eurUsdRatePpm! : before.eur_usd_rate_ppm,
      brlRateChanged ? update.brlUsdRatePpm! : before.brl_usd_rate_ppm,
      rateChanged || brlRateChanged ? now : before.rate_updated_at,
      update.maxWithdrawalUsd,
      update.maxDailyUsd,
      update.walletCooloffHours,
      update.securityPauseHours,
      now,
      by.staffId,
    );
    const change = <T>(from: T, to: T) => ({ from, to });
    await ctx.audit.record('admin.payout_settings.updated', by.actor, {
      staffId: by.staffId,
      feeUsd: change(Number(before.fee_usd), update.feeUsd),
      minUsd: change(Number(before.min_usd), update.minUsd),
      minEur: change(Number(before.min_eur), update.minEur),
      minBrl: change(Number(before.min_brl), update.minBrl),
      eurUsdRatePpm: change(beforeRate, rateChanged ? update.eurUsdRatePpm! : beforeRate),
      brlUsdRatePpm: change(beforeBrlRate, brlRateChanged ? update.brlUsdRatePpm! : beforeBrlRate),
      maxWithdrawalUsd: change(Number(before.max_withdrawal_usd), update.maxWithdrawalUsd),
      maxDailyUsd: change(Number(before.max_daily_usd), update.maxDailyUsd),
      walletCooloffHours: change(Number(before.wallet_cooloff_hours), update.walletCooloffHours),
      securityPauseHours: change(Number(before.security_pause_hours), update.securityPauseHours),
    });
    return loadPayoutSettings(ctx.db);
  });
}

export async function merchantPayoutTerms(db: Db, accountId: string): Promise<AdminMerchantPayoutTermsDto> {
  const own = await db.one<Pick<OwnRow, 'payout_fee_usd' | 'payout_max_usd' | 'payout_daily_max_usd'>>(
    'SELECT payout_fee_usd, payout_max_usd, payout_daily_max_usd FROM accounts WHERE id = ?',
    accountId,
  );
  if (!own) throw Errors.notFound('Merchant not found.');
  const s = await loadPayoutSettings(db);
  const line = (overrideUsd: number | null, defaultUsd: number) => ({ overrideUsd, defaultUsd, effectiveUsd: overrideUsd ?? defaultUsd });
  return {
    fee: line(nullable(own.payout_fee_usd), s.feeUsd),
    maxWithdrawal: line(nullable(own.payout_max_usd), s.maxWithdrawalUsd),
    maxDaily: line(nullable(own.payout_daily_max_usd), s.maxDailyUsd),
  };
}

/** Staff: a merchant's own fee and limits, each one or `null` to go back to the platform's. Idempotent; audited with before and after. */
export async function setMerchantPayoutTerms(
  ctx: Ctx,
  accountId: string,
  update: AdminMerchantPayoutTermsUpdate,
  by: { staffId: string; actor: AuditActor },
): Promise<AdminMerchantPayoutTermsDto> {
  await ctx.db.tx(async () => {
    const row = await ctx.db.one<Pick<OwnRow, 'payout_fee_usd' | 'payout_max_usd' | 'payout_daily_max_usd'>>(
      'SELECT payout_fee_usd, payout_max_usd, payout_daily_max_usd FROM accounts WHERE id = ? FOR UPDATE',
      accountId,
    );
    if (!row) throw Errors.notFound('Merchant not found.');
    await ctx.db.run(
      'UPDATE accounts SET payout_fee_usd = ?, payout_max_usd = ?, payout_daily_max_usd = ? WHERE id = ?',
      update.feeUsd,
      update.maxWithdrawalUsd,
      update.maxDailyUsd,
      accountId,
    );
    await ctx.audit.record(
      'admin.merchant.payout_terms_set',
      { ...by.actor, accountId },
      {
        staffId: by.staffId,
        feeUsd: { from: nullable(row.payout_fee_usd), to: update.feeUsd },
        maxWithdrawalUsd: { from: nullable(row.payout_max_usd), to: update.maxWithdrawalUsd },
        maxDailyUsd: { from: nullable(row.payout_daily_max_usd), to: update.maxDailyUsd },
      },
    );
  });
  return merchantPayoutTerms(ctx.db, accountId);
}
