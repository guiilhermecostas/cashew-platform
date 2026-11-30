import {
  ACQUIRER_LIVE_CONFIRMATION,
  PIX_ACQUIRER_LABEL,
  PIX_ACQUIRER_PROVIDER,
  maskToken,
  pixKeyProblems,
  type AcquirerRemoveRequest,
  type PixAcquirerKeysRequest,
  type PixAcquirerSaveResultDto,
  type PixAcquirerStatusDto,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { acquirerChangedMail, type AcquirerChange } from '../../lib/acquirer-mails.js';
import { AppError, Errors } from '../../lib/errors.js';
import { claimStaffStep, clearStaffCodeFailures, requireStaffCode, wrongStaffCode } from '../admin/second-factor.js';
import { checkPixCredentials } from '../gateway/pix/partner.js';
import { AcquirerStore, type AcquirerFields } from './store.js';
import type { Actor } from './service.js';

/**
 * Pix credentials in the staff console (ADR-0032). Same protections as MB WAY's and the card provider's keys (ADR-0019, ADR-0022): administrators only, a
 * fresh single-use authenticator code in the request, the word LIVE, a check with the payment partner BEFORE anything is saved (it creates nothing there),
 * encrypted at rest, masked everywhere, audited without any key, and an e-mail to every administrator. The partner has no test environment: there is only a
 * LIVE set of credentials. The provider key is the neutral `pix`.
 */
const PROVIDER = PIX_ACQUIRER_PROVIDER;
const MODE = 'live' as const;
const storeOf = (ctx: Ctx) => new AcquirerStore(ctx.db, ctx.env.encryptionKey);
const auditActor = (a: Actor) => ({ ip: a.ip, userAgent: a.userAgent });
const requireLiveWord = (confirm: string | undefined) => {
  if (confirm !== ACQUIRER_LIVE_CONFIRMATION)
    throw Errors.validation(`Type ${ACQUIRER_LIVE_CONFIRMATION} to confirm a change of the Pix credentials.`, {
      confirm: `Type ${ACQUIRER_LIVE_CONFIRMATION} to confirm`,
    });
};

export async function pixStatus(ctx: Ctx): Promise<PixAcquirerStatusDto> {
  const row = await storeOf(ctx).get(PROVIDER, MODE);
  if (!row)
    return {
      source: 'none',
      configured: false,
      state: 'ok',
      authorizationHint: null,
      storeCodeHint: null,
      verifiedAt: null,
      updatedAt: null,
      updatedBy: null,
    };
  const name = (await ctx.db.one<{ name: string }>('SELECT name FROM staff_users WHERE id = ?', row.updated_by))?.name ?? null;
  const hints = JSON.parse(row.secret_hints) as Record<string, string>;
  const unreadable = ctx.gateways.isPixUnreadable();
  return {
    source: 'admin',
    configured: !unreadable,
    state: unreadable ? 'unreadable' : 'ok',
    authorizationHint: hints.authorization ?? null,
    storeCodeHint: hints.storeCode ?? null,
    verifiedAt: row.verified_at,
    updatedAt: row.updated_at,
    updatedBy: name,
  };
}

/** The partner's answer to the credentials becomes a message that is safe to show: never the partner's own text. */
async function verifyWithPartner(ctx: Ctx, a: Actor, body: PixAcquirerKeysRequest): Promise<void> {
  const verdict = await checkPixCredentials({ authorization: body.authorization, storeCode: body.storeCode }, ctx.gateways.pixOptions);
  if (verdict === 'valid') return;
  await ctx.audit.record('admin.acquirer.verify_failed', auditActor(a), {
    provider: PROVIDER,
    mode: MODE,
    staffId: a.staff.id,
    reason: verdict,
  });
  if (verdict === 'invalid')
    throw Errors.validation(
      'The payment partner did not accept these credentials. Check the authorization key and the store code, and that this server’s address is allowed there.',
      {
        authorization: 'The partner did not accept these credentials',
        storeCode: 'The partner did not accept these credentials',
      },
    );
  throw new AppError(
    'processor_unavailable',
    'The payment partner could not be reached to verify the credentials. Nothing was saved. Try again.',
    503,
  );
}

/** The administrators to tell about a change (active ones only). Fire and forget: a mail problem never blocks or fails the change. */
function notifyAdmins(ctx: Ctx, change: AcquirerChange, byName: string, at: string): void {
  void (async () => {
    try {
      const admins = await ctx.db.all<{ email: string; name: string }>(
        "SELECT email, name FROM staff_users WHERE role = 'admin' AND disabled_at IS NULL",
      );
      for (const m of admins)
        void ctx.mailer
          .send(
            acquirerChangedMail(m.email, m.name, ctx.env.origins[0]!, {
              change,
              providerLabel: PIX_ACQUIRER_LABEL,
              mode: MODE,
              byName,
              at,
            }),
          )
          .catch(() => undefined);
    } catch {
      /* never blocks the change */
    }
  })();
}

async function applyNow(ctx: Ctx): Promise<void> {
  try {
    await ctx.gateways.reload();
  } catch (e) {
    ctx.log.warn({ err: (e as Error)?.name }, 'Pix credentials saved but not reloaded yet: the poll will apply them');
  }
}

/** Adds or replaces the credentials, or only checks them (`verifyOnly`: nothing is saved). Same order as the card keys: well-formed → code CHECKED → partner verifies → one transaction spends the code and writes. */
export async function savePixCredentials(
  ctx: Ctx,
  a: Actor,
  body: PixAcquirerKeysRequest,
  opts: { verifyOnly?: boolean } = {},
): Promise<PixAcquirerSaveResultDto> {
  requireLiveWord(body.confirm);
  const problems = pixKeyProblems({ authorization: body.authorization, storeCode: body.storeCode });
  if (Object.keys(problems).length) throw Errors.validation('Please check the highlighted fields.', problems);
  const step = await requireStaffCode(ctx, a.staff, body.totpCode, () =>
    ctx.audit.record('admin.acquirer.totp_failed', auditActor(a), {
      provider: PROVIDER,
      mode: MODE,
      staffId: a.staff.id,
      requestId: a.requestId,
    }),
  );
  const store = storeOf(ctx);
  if (opts.verifyOnly) {
    // Nothing is saved, but the partner is called with a secret: the code is spent so one code cannot be used for unlimited checks.
    if (!(await claimStaffStep(ctx, a.staff.id, step))) throw wrongStaffCode();
    await clearStaffCodeFailures(ctx, a.staff);
    await verifyWithPartner(ctx, a, body);
    await ctx.audit.record('admin.acquirer.verified', auditActor(a), {
      provider: PROVIDER,
      mode: MODE,
      staffId: a.staff.id,
      requestId: a.requestId,
    });
    return { status: await pixStatus(ctx), saved: false };
  }
  await verifyWithPartner(ctx, a, body);
  const now = new Date().toISOString();
  await ctx.db.tx(async () => {
    const row = await store.get(PROVIDER, MODE, { lock: true });
    if (!(await claimStaffStep(ctx, a.staff.id, step))) throw wrongStaffCode(); // spent by a parallel request: only one wins
    const fields: AcquirerFields = {
      secrets: { authorization: body.authorization, storeCode: body.storeCode },
      publicFields: {},
      hints: { authorization: maskToken(body.authorization), storeCode: maskToken(body.storeCode) },
    };
    const version = await store.put(PROVIDER, MODE, fields, { providerAccount: null, verifiedAt: now, staffId: a.staff.id, now });
    await ctx.audit.record('admin.acquirer.updated', auditActor(a), {
      provider: PROVIDER,
      mode: MODE,
      staffId: a.staff.id,
      requestId: a.requestId,
      replaced: !!row,
      version,
      fields: ['authorization', 'storeCode'],
      hints: fields.hints,
    });
  });
  await clearStaffCodeFailures(ctx, a.staff);
  await applyNow(ctx);
  notifyAdmins(ctx, 'saved', a.staff.name, now);
  return { status: await pixStatus(ctx), saved: true };
}

/** Removes the credentials: live Pix then answers `payments_unavailable` (never the simulator); charges already started wait and are checked again once credentials exist. */
export async function removePixCredentials(ctx: Ctx, a: Actor, body: AcquirerRemoveRequest): Promise<PixAcquirerStatusDto> {
  requireLiveWord(body.confirm);
  const store = storeOf(ctx);
  if (!(await store.get(PROVIDER, MODE))) throw Errors.notFound('There are no Pix credentials saved in the console.');
  const step = await requireStaffCode(ctx, a.staff, body.totpCode, () =>
    ctx.audit.record('admin.acquirer.totp_failed', auditActor(a), {
      provider: PROVIDER,
      mode: MODE,
      staffId: a.staff.id,
      requestId: a.requestId,
    }),
  );
  const now = new Date().toISOString();
  await ctx.db.tx(async () => {
    const row = await store.get(PROVIDER, MODE, { lock: true });
    if (!row) throw Errors.notFound('There are no Pix credentials saved in the console.');
    if (!(await claimStaffStep(ctx, a.staff.id, step))) throw wrongStaffCode();
    await store.remove(PROVIDER, MODE);
    await ctx.audit.record('admin.acquirer.removed', auditActor(a), {
      provider: PROVIDER,
      mode: MODE,
      staffId: a.staff.id,
      requestId: a.requestId,
      hints: JSON.parse(row.secret_hints) as Record<string, string>,
    });
  });
  await clearStaffCodeFailures(ctx, a.staff);
  await applyNow(ctx);
  notifyAdmins(ctx, 'removed', a.staff.name, now);
  return pixStatus(ctx);
}
