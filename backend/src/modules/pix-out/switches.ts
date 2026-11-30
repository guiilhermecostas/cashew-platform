import type { PixOutState } from '@cashew/shared';
import { assertAccountActive } from '../../lib/account-block.js';
import type { AuditActor } from '../../lib/audit.js';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors } from '../../lib/errors.js';
import { pixOutSwitchedMail } from '../../lib/withdrawal-mails.js';
import { claimStaffStep } from '../admin/second-factor.js';
import { notifyOwners } from '../payments/payouts.js';
import { pixOutStateFor } from './terms.js';

/**
 * The two switches of PIX OUT (ADR-0034). Capability = BOTH on:
 *
 *   1. Cash.ew staff allow it for the merchant (an administrator, a fresh authenticator code, audited, e-mail to the account's users);
 *   2. then the merchant's OWNER switches it on in Settings (a fresh authenticator code AND the recent password confirmation, audited, e-mail to the users).
 *
 * Either one can switch it off at any time. Staff switching it off clears BOTH, so the owner has to switch it on again (which starts a new cool-off): "staff off"
 * stops everything at once, and a later "staff on" never silently revives an old consent. Every change takes the account row's lock (the same one a withdrawal
 * takes), so a request in flight either completes before the switch or sees it. The authenticator step is spent inside the transaction, only when something changes.
 */
const notOn = () => new AppError('pix_out_not_enabled', 'PIX OUT is not enabled for this account. Contact support to ask for it.', 403);

interface Row {
  pix_out_staff_enabled_at: string | null;
  pix_out_enabled_at: string | null;
  kyc_status: string;
}

async function lockRow(ctx: Ctx, accountId: string): Promise<Row> {
  await assertAccountActive(ctx.db, accountId, { lock: true });
  const r = await ctx.db.one<Row>('SELECT pix_out_staff_enabled_at, pix_out_enabled_at, kyc_status FROM accounts WHERE id = ?', accountId);
  if (!r) throw Errors.notFound('Merchant not found.');
  return r;
}

/** Staff: allow (or stop) PIX OUT for a merchant. `step` is the staff member's already-checked authenticator time step: it is spent here, only if something changes. */
export async function setStaffSwitch(
  ctx: Ctx,
  accountId: string,
  enabled: boolean,
  by: { staffId: string; actor: AuditActor; step: number },
): Promise<PixOutState> {
  const changed = await ctx.db.tx(async () => {
    // Staff may switch it OFF for a blocked merchant (that is the point of the switch); switching ON needs an account that can use it.
    let r: Row | null | undefined;
    if (enabled) r = await lockRow(ctx, accountId);
    else {
      await ctx.db.run('SELECT id FROM accounts WHERE id = ? FOR UPDATE', accountId);
      r = await ctx.db.one<Row>('SELECT pix_out_staff_enabled_at, pix_out_enabled_at, kyc_status FROM accounts WHERE id = ?', accountId);
      if (!r) throw Errors.notFound('Merchant not found.');
    }
    if (enabled && r.kyc_status !== 'approved')
      throw new AppError('kyc_required', 'The merchant has to complete identity verification before PIX OUT can be allowed.', 409);
    const already = enabled ? !!r.pix_out_staff_enabled_at : !r.pix_out_staff_enabled_at && !r.pix_out_enabled_at;
    if (already) return false;
    if (!(await claimStaffStep(ctx, by.staffId, by.step))) throw new AppError('mfa_invalid', 'That code is not valid. Try again.', 401);
    const now = new Date().toISOString();
    if (enabled) {
      await ctx.db.run(
        'UPDATE accounts SET pix_out_staff_enabled_at = ?, pix_out_staff_enabled_by = ?, pix_out_enabled_at = NULL, pix_out_enabled_by = NULL WHERE id = ?',
        now,
        by.staffId,
        accountId,
      );
    } else {
      await ctx.db.run(
        'UPDATE accounts SET pix_out_staff_enabled_at = NULL, pix_out_staff_enabled_by = NULL, pix_out_enabled_at = NULL, pix_out_enabled_by = NULL WHERE id = ?',
        accountId,
      );
    }
    await ctx.audit.record(
      enabled ? 'admin.pix_out.enabled' : 'admin.pix_out.disabled',
      { ...by.actor, accountId },
      { staffId: by.staffId, wasMerchantOn: !!r.pix_out_enabled_at },
    );
    return true;
  });
  if (changed)
    notifyOwners(ctx, accountId, (to, name, origin) =>
      pixOutSwitchedMail(to, name, origin, { by: 'staff', enabled, at: new Date().toISOString(), ip: null }),
    );
  return pixOutStateFor(ctx.db, accountId);
}

/**
 * The merchant's owner: switch PIX OUT on (only after staff allowed it) or off. The route has already checked the session, the owner role, the verified e-mail, the
 * two-factor authentication, the recent password and the authenticator code; the code's step is spent here, inside the transaction, only if something changes.
 */
export async function setMerchantSwitch(
  ctx: Ctx,
  accountId: string,
  enabled: boolean,
  by: { userId: string; actor: AuditActor; step: number; ip: string | null },
): Promise<PixOutState> {
  const changed = await ctx.db.tx(async () => {
    const r = await lockRow(ctx, accountId);
    if (enabled && !r.pix_out_staff_enabled_at) throw notOn();
    if (enabled && r.kyc_status !== 'approved') throw new AppError('kyc_required', 'Complete identity verification to use PIX OUT.', 403);
    const already = enabled ? !!r.pix_out_enabled_at : !r.pix_out_enabled_at;
    if (already) return false;
    const claim = await ctx.db.run(
      'UPDATE users SET mfa_last_step = ? WHERE id = ? AND (mfa_last_step IS NULL OR mfa_last_step < ?)',
      by.step,
      by.userId,
      by.step,
    );
    if (claim.changes !== 1) throw new AppError('code_invalid', 'That code is not correct.', 400, { totpCode: 'That code is not correct' });
    const now = new Date().toISOString();
    await ctx.db.run(
      'UPDATE accounts SET pix_out_enabled_at = ?, pix_out_enabled_by = ? WHERE id = ?',
      enabled ? now : null,
      enabled ? by.userId : null,
      accountId,
    );
    await ctx.audit.record(enabled ? 'pix_out.enabled' : 'pix_out.disabled', { ...by.actor, accountId }, { userId: by.userId });
    return true;
  });
  if (changed)
    notifyOwners(ctx, accountId, (to, name, origin) =>
      pixOutSwitchedMail(to, name, origin, { by: 'owner', enabled, at: new Date().toISOString(), ip: by.ip }),
    );
  return pixOutStateFor(ctx.db, accountId);
}
