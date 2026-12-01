import {
  PIX_OUT_DEFAULTS,
  type AdminPixOutMerchant,
  type AdminPixSettings,
  type AdminPixTermsUpdate,
  type PixOutState,
  type PixPayoutTerms,
} from '@cashew/shared';
import type { Db } from '../../db/client.js';
import type { AuditActor } from '../../lib/audit.js';
import type { Ctx } from '../../lib/context.js';
import { Errors } from '../../lib/errors.js';
import { withdrawalTermsFor } from '../payments/payout-settings.js';

/**
 * The terms of the Pix rail (ADR-0034): the platform's defaults live in ONE row (`payout_settings`), a merchant may have its own fee and limits (columns of
 * `accounts`, `null` = the platform's), and everything a withdrawal is decided by is read under the account row's lock and FROZEN on the withdrawal.
 * Amounts are integer centavos; a count is a count; hours are hours. Staff set them: step-up, audited with before and after.
 */
interface SettingsRow {
  pix_fee: number;
  pix_min: number;
  pix_max_transfer: number;
  pix_max_daily: number;
  pix_max_per_hour: number;
  pix_approval_threshold: number;
  pix_out_cooloff_hours: number;
}
interface OwnRow {
  pix_fee: number | null;
  pix_max_transfer: number | null;
  pix_max_daily: number | null;
  pix_max_per_hour: number | null;
  pix_approval_threshold: number | null;
}

const num = (v: number | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));
const SETTINGS_COLUMNS =
  'pix_fee, pix_min, pix_max_transfer, pix_max_daily, pix_max_per_hour, pix_approval_threshold, pix_out_cooloff_hours';
const OWN_COLUMNS = 'pix_fee, pix_max_transfer, pix_max_daily, pix_max_per_hour, pix_approval_threshold';

export async function loadPixSettings(db: Db): Promise<AdminPixSettings> {
  const r = await db.one<SettingsRow>(`SELECT ${SETTINGS_COLUMNS} FROM payout_settings WHERE id = 1`);
  return {
    fee: Number(r?.pix_fee ?? PIX_OUT_DEFAULTS.fee),
    min: Number(r?.pix_min ?? PIX_OUT_DEFAULTS.min),
    maxPerTransfer: Number(r?.pix_max_transfer ?? PIX_OUT_DEFAULTS.maxPerTransfer),
    maxDaily: Number(r?.pix_max_daily ?? PIX_OUT_DEFAULTS.maxDaily),
    maxPerHour: Number(r?.pix_max_per_hour ?? PIX_OUT_DEFAULTS.maxPerHour),
    approvalThreshold: Number(r?.pix_approval_threshold ?? PIX_OUT_DEFAULTS.approvalThreshold),
    cooloffHours: Number(r?.pix_out_cooloff_hours ?? PIX_OUT_DEFAULTS.cooloffHours),
  };
}

/** What the Pix rail costs and allows for ONE merchant right now: its own values if it has them, else the platform's; plus the anti-takeover pause. */
export async function pixTermsFor(db: Db, accountId: string, now = Date.now()): Promise<PixPayoutTerms & { outCooloffHours: number }> {
  const s = await loadPixSettings(db);
  const own = await db.one<OwnRow>(`SELECT ${OWN_COLUMNS} FROM accounts WHERE id = ?`, accountId);
  const base = await withdrawalTermsFor(db, accountId, now); // the same pause and key cool-off as every other withdrawal
  return {
    fee: own?.pix_fee == null ? s.fee : Number(own.pix_fee),
    min: s.min,
    maxPerTransfer: own?.pix_max_transfer == null ? s.maxPerTransfer : Number(own.pix_max_transfer),
    maxDaily: own?.pix_max_daily == null ? s.maxDaily : Number(own.pix_max_daily),
    maxPerHour: own?.pix_max_per_hour == null ? s.maxPerHour : Number(own.pix_max_per_hour),
    approvalThreshold: own?.pix_approval_threshold == null ? s.approvalThreshold : Number(own.pix_approval_threshold),
    keyCooloffHours: base.walletCooloffHours,
    pausedUntil: base.pausedUntil,
    outCooloffHours: s.cooloffHours,
  };
}

/** The terms as the dashboard and the API show them (without the internal cool-off of PIX OUT, which is part of the state). */
export const publicTerms = (t: PixPayoutTerms & { outCooloffHours?: number }): PixPayoutTerms => ({
  fee: t.fee,
  min: t.min,
  maxPerTransfer: t.maxPerTransfer,
  maxDaily: t.maxDaily,
  maxPerHour: t.maxPerHour,
  approvalThreshold: t.approvalThreshold,
  keyCooloffHours: t.keyCooloffHours,
  pausedUntil: t.pausedUntil,
});

interface SwitchRow {
  pix_out_staff_enabled_at: string | null;
  pix_out_enabled_at: string | null;
  kyc_status: string;
  blocked_at: string | null;
  face_hold_at: string | null;
}

/** The merchant's owner has two-factor authentication on (PIX OUT needs it: switching it on and off is protected by the authenticator code). */
export async function ownerHasTwoStep(db: Db, accountId: string): Promise<boolean> {
  const r = await db.one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM users WHERE account_id = ? AND team_role = 'owner' AND disabled_at IS NULL AND mfa_enabled_at IS NOT NULL",
    accountId,
  );
  return Number(r?.n ?? 0) > 0;
}

/**
 * Whether PIX OUT is on for the account, and if not, the one reason to tell: both switches (Cash.ew staff and the owner), then the safety conditions. The API
 * accepts a live request only when `active`. A switch that was turned off wins over everything else: staff off = the capability is gone at once.
 */
export async function pixOutStateFor(db: Db, accountId: string, now = Date.now()): Promise<PixOutState> {
  const a = await db.one<SwitchRow>(
    'SELECT pix_out_staff_enabled_at, pix_out_enabled_at, kyc_status, blocked_at, face_hold_at FROM accounts WHERE id = ?',
    accountId,
  );
  if (!a) throw Errors.notFound('Account not found.');
  const terms = await pixTermsFor(db, accountId, now);
  const staffEnabled = !!a.pix_out_staff_enabled_at;
  const merchantEnabled = staffEnabled && !!a.pix_out_enabled_at;
  let cooloffUntil: string | null = null;
  if (merchantEnabled && terms.outCooloffHours > 0) {
    const at = Date.parse(a.pix_out_enabled_at!);
    // An instant that cannot be read counts as "just now": the account waits the whole period (never an open door).
    const until = (Number.isFinite(at) ? at : now) + terms.outCooloffHours * 3_600_000;
    if (until > now) cooloffUntil = new Date(until).toISOString();
  }
  let inactiveReason: PixOutState['inactiveReason'] = null;
  if (a.blocked_at) inactiveReason = 'blocked';
  else if (a.face_hold_at) inactiveReason = 'face_check';
  else if (a.kyc_status !== 'approved') inactiveReason = 'kyc';
  else if (!staffEnabled) inactiveReason = 'staff_off';
  else if (!merchantEnabled) inactiveReason = 'merchant_off';
  else if (!(await ownerHasTwoStep(db, accountId))) inactiveReason = 'two_step';
  else if (terms.pausedUntil) inactiveReason = 'paused';
  else if (cooloffUntil) inactiveReason = 'cooling_off';
  return {
    staffEnabled,
    merchantEnabled,
    active: inactiveReason === null,
    cooloffUntil,
    inactiveReason,
    terms: publicTerms(terms),
  };
}

// ── staff: the platform's terms and a merchant's own ────────────────────────
export async function updatePixSettings(
  ctx: Ctx,
  update: AdminPixSettings,
  by: { staffId: string; actor: AuditActor },
): Promise<AdminPixSettings> {
  return ctx.db.tx(async () => {
    await ctx.db.run('INSERT INTO payout_settings (id) VALUES (1) ON CONFLICT DO NOTHING');
    const before = (await ctx.db.one<SettingsRow>(`SELECT ${SETTINGS_COLUMNS} FROM payout_settings WHERE id = 1 FOR UPDATE`))!;
    await ctx.db.run(
      `UPDATE payout_settings SET pix_fee = ?, pix_min = ?, pix_max_transfer = ?, pix_max_daily = ?, pix_max_per_hour = ?, pix_approval_threshold = ?,
              pix_out_cooloff_hours = ?, updated_at = ?, updated_by = ? WHERE id = 1`,
      update.fee,
      update.min,
      update.maxPerTransfer,
      update.maxDaily,
      update.maxPerHour,
      update.approvalThreshold,
      update.cooloffHours,
      new Date().toISOString(),
      by.staffId,
    );
    const change = <T>(from: T, to: T) => ({ from, to });
    await ctx.audit.record('admin.pix_settings.updated', by.actor, {
      staffId: by.staffId,
      fee: change(Number(before.pix_fee), update.fee),
      min: change(Number(before.pix_min), update.min),
      maxPerTransfer: change(Number(before.pix_max_transfer), update.maxPerTransfer),
      maxDaily: change(Number(before.pix_max_daily), update.maxDaily),
      maxPerHour: change(Number(before.pix_max_per_hour), update.maxPerHour),
      approvalThreshold: change(Number(before.pix_approval_threshold), update.approvalThreshold),
      cooloffHours: change(Number(before.pix_out_cooloff_hours), update.cooloffHours),
    });
    return loadPixSettings(ctx.db);
  });
}

export async function adminPixOutMerchant(db: Db, accountId: string): Promise<AdminPixOutMerchant> {
  const a = await db.one<Omit<SwitchRow, 'face_hold_at' | 'blocked_at'> & OwnRow>(
    `SELECT pix_out_staff_enabled_at, pix_out_enabled_at, kyc_status, blocked_at, ${OWN_COLUMNS} FROM accounts WHERE id = ?`,
    accountId,
  );
  if (!a) throw Errors.notFound('Merchant not found.');
  const state = await pixOutStateFor(db, accountId);
  const line = (override: number | null | undefined, effective: number) => ({ override: num(override), effective });
  const keys = await db.one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM api_keys WHERE account_id = ? AND pix_out = true AND revoked_at IS NULL AND mode = 'live'",
    accountId,
  );
  return {
    staffEnabled: state.staffEnabled,
    staffEnabledAt: a.pix_out_staff_enabled_at,
    merchantEnabled: state.merchantEnabled,
    merchantEnabledAt: state.merchantEnabled ? a.pix_out_enabled_at : null,
    active: state.active,
    terms: {
      fee: line(a.pix_fee, state.terms.fee),
      maxPerTransfer: line(a.pix_max_transfer, state.terms.maxPerTransfer),
      maxDaily: line(a.pix_max_daily, state.terms.maxDaily),
      maxPerHour: line(a.pix_max_per_hour, state.terms.maxPerHour),
      approvalThreshold: line(a.pix_approval_threshold, state.terms.approvalThreshold),
    },
    keysWithCapability: Number(keys?.n ?? 0),
  };
}

/** Staff: a merchant's own Pix fee and limits, each one or `null` for the platform's. Idempotent; audited with before and after. */
export async function setMerchantPixTerms(
  ctx: Ctx,
  accountId: string,
  update: AdminPixTermsUpdate,
  by: { staffId: string; actor: AuditActor },
): Promise<AdminPixOutMerchant> {
  await ctx.db.tx(async () => {
    const row = await ctx.db.one<OwnRow>(`SELECT ${OWN_COLUMNS} FROM accounts WHERE id = ? FOR UPDATE`, accountId);
    if (!row) throw Errors.notFound('Merchant not found.');
    await ctx.db.run(
      'UPDATE accounts SET pix_fee = ?, pix_max_transfer = ?, pix_max_daily = ?, pix_max_per_hour = ?, pix_approval_threshold = ? WHERE id = ?',
      update.fee,
      update.maxPerTransfer,
      update.maxDaily,
      update.maxPerHour,
      update.approvalThreshold,
      accountId,
    );
    const change = <T>(from: T, to: T) => ({ from, to });
    await ctx.audit.record(
      'admin.merchant.pix_terms_set',
      { ...by.actor, accountId },
      {
        staffId: by.staffId,
        fee: change(num(row.pix_fee), update.fee),
        maxPerTransfer: change(num(row.pix_max_transfer), update.maxPerTransfer),
        maxDaily: change(num(row.pix_max_daily), update.maxDaily),
        maxPerHour: change(num(row.pix_max_per_hour), update.maxPerHour),
        approvalThreshold: change(num(row.pix_approval_threshold), update.approvalThreshold),
      },
    );
  });
  return adminPixOutMerchant(ctx.db, accountId);
}
