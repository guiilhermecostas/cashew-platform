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

/**
 * The terms of a withdrawal (ADR-0017): the platform's default flat fee, the minimums, the EUR→USD rate, the limits and the anti-takeover pauses live
 * in ONE row (`payout_settings`); a merchant may have its own fee and limits (columns of `accounts`). Every change is a staff decision: step-up,
 * audited with before and after. A withdrawal reads the terms under the account row's lock and FREEZES what decides the amount on the payout row, so
 * a later change never touches a withdrawal already requested.
 */
interface SettingsRow {
  fee_usd: number;
  min_usd: number;
  min_eur: number;
  eur_usd_rate_ppm: number | null;
  rate_updated_at: string | null;
  max_withdrawal_usd: number;
  max_daily_usd: number;
  wallet_cooloff_hours: number;
  security_pause_hours: number;
  updated_at: string | null;
}
const SETTINGS_COLUMNS =
  'fee_usd, min_usd, min_eur, eur_usd_rate_ppm, rate_updated_at, max_withdrawal_usd, max_daily_usd, wallet_cooloff_hours, security_pause_hours, updated_at';

const nullable = (v: number | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));

export async function loadPayoutSettings(db: Db): Promise<AdminPayoutSettingsDto> {
  const r = await db.one<SettingsRow>(`SELECT ${SETTINGS_COLUMNS} FROM payout_settings WHERE id = 1`);
  return {
    feeUsd: Number(r?.fee_usd ?? PAYOUT_FEE_DEFAULT_USD),
    minUsd: Number(r?.min_usd ?? PAYOUT_MIN_DEFAULT),
    minEur: Number(r?.min_eur ?? PAYOUT_MIN_DEFAULT),
    eurUsdRatePpm: nullable(r?.eur_usd_rate_ppm),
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
  const own = await db.one<OwnRow>(
    `SELECT a.payout_fee_usd, a.payout_max_usd, a.payout_daily_max_usd,
            (SELECT MAX(password_changed_at) FROM users WHERE account_id = a.id) AS password_changed_at,
            (SELECT MAX(mfa_enabled_at) FROM users WHERE account_id = a.id) AS mfa_enabled_at
       FROM accounts a WHERE a.id = ?`,
    accountId,
  );
  return {
    feeUsd: own?.payout_fee_usd == null ? s.feeUsd : Number(own.payout_fee_usd),
    minUsd: s.minUsd,
    minEur: s.minEur,
    eurUsdRatePpm: s.eurUsdRatePpm,
    rateUpdatedAt: s.rateUpdatedAt,
    maxWithdrawalUsd: own?.payout_max_usd == null ? s.maxWithdrawalUsd : Number(own.payout_max_usd),
    maxDailyUsd: own?.payout_daily_max_usd == null ? s.maxDailyUsd : Number(own.payout_daily_max_usd),
    walletCooloffHours: s.walletCooloffHours,
    pausedUntil: own ? pausedUntilOf(own, s.securityPauseHours, now) : null,
  };
}

/** Staff: set the platform's terms. One transaction; the row is locked, so two edits queue up. The rate only changes when one is given. */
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
    const rateChanged = update.eurUsdRatePpm !== undefined && update.eurUsdRatePpm !== beforeRate;
    await ctx.db.run(
      `UPDATE payout_settings SET fee_usd = ?, min_usd = ?, min_eur = ?, eur_usd_rate_ppm = ?, rate_updated_at = ?,
              max_withdrawal_usd = ?, max_daily_usd = ?, wallet_cooloff_hours = ?, security_pause_hours = ?, updated_at = ?, updated_by = ? WHERE id = 1`,
      update.feeUsd,
      update.minUsd,
      update.minEur,
      rateChanged ? update.eurUsdRatePpm! : before.eur_usd_rate_ppm,
      rateChanged ? now : before.rate_updated_at,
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
      eurUsdRatePpm: change(beforeRate, rateChanged ? update.eurUsdRatePpm! : beforeRate),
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
