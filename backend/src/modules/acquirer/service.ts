import {
  ACQUIRER_LABEL,
  ACQUIRER_LIVE_CONFIRMATION,
  ACQUIRER_PROVIDERS,
  maskSecret,
  stripeKeyProblems,
  type AcquirerKeysRequest,
  type AcquirerModeStatusDto,
  type AcquirerProvider,
  type AcquirerRemoveRequest,
  type AcquirerSaveResultDto,
  type AcquirerStatusDto,
  type Mode,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors } from '../../lib/errors.js';
import { acquirerChangedMail, type AcquirerChange } from '../../lib/acquirer-mails.js';
import { claimStaffStep, clearStaffCodeFailures, requireStaffCode, wrongStaffCode } from '../admin/second-factor.js';
import type { StaffRow } from '../admin/session.js';
import { GatewayError } from '../gateway/types.js';
import { verifyStripeKey } from '../gateway/stripe.js';
import { AcquirerStore, type AcquirerFields, type AcquirerRow } from './store.js';

/** Who is acting, for the audit trail. */
export interface Actor {
  staff: StaffRow;
  ip: string | null;
  userAgent: string | null;
  requestId: string;
}

const storeOf = (ctx: Ctx) => new AcquirerStore(ctx.db, ctx.env.encryptionKey);
const webhookUrl = (ctx: Ctx, provider: AcquirerProvider, mode: Mode) => `${ctx.env.origins[0]}/webhooks/${provider}/${mode}`;
const auditActor = (a: Actor) => ({ ip: a.ip, userAgent: a.userAgent });

// ── status ──────────────────────────────────────────────────────────────────
/** What the console shows: where each provider's keys come from and masked hints. Never a secret; the publishable key is public by design. */
export async function acquirerStatus(ctx: Ctx): Promise<AcquirerStatusDto> {
  const rows = await storeOf(ctx).all();
  const names = new Map(
    (await ctx.db.all<{ id: string; name: string }>('SELECT id, name FROM staff_users')).map((s) => [s.id, s.name] as const),
  );
  const sources = ctx.gateways.sources();
  const modes = (provider: AcquirerProvider) =>
    (['test', 'live'] as const).map((mode): AcquirerModeStatusDto => {
      const row = rows.find((r) => r.provider === provider && r.mode === mode);
      const base = { mode, webhookUrl: webhookUrl(ctx, provider, mode) };
      if (row) {
        const hints = JSON.parse(row.secret_hints) as Record<string, string>;
        const pub = JSON.parse(row.public_fields) as Record<string, string>;
        const unreadable = ctx.gateways.isUnreadable(mode);
        return {
          ...base,
          source: 'admin',
          configured: !unreadable,
          state: unreadable ? 'unreadable' : 'ok',
          secretKeyHint: hints.secretKey ?? null,
          publishableKey: pub.publishableKey ?? null,
          webhookSecretHint: hints.webhookSecret ?? null,
          providerAccount: row.provider_account,
          verifiedAt: row.verified_at,
          updatedAt: row.updated_at,
          updatedBy: names.get(row.updated_by) ?? null,
        };
      }
      const env = ctx.env.stripe[mode];
      const fromEnv = sources[mode] === 'environment';
      return {
        ...base,
        source: fromEnv ? 'environment' : 'none',
        configured: fromEnv,
        state: 'ok',
        secretKeyHint: fromEnv && env.secretKey ? maskSecret(env.secretKey) : null,
        publishableKey: fromEnv ? (env.publishableKey ?? null) : null,
        webhookSecretHint: fromEnv && env.webhookSecret ? maskSecret(env.webhookSecret) : null,
        providerAccount: null,
        verifiedAt: null,
        updatedAt: null,
        updatedBy: null,
      };
    });
  return { providers: ACQUIRER_PROVIDERS.map((provider) => ({ provider, label: ACQUIRER_LABEL[provider], modes: modes(provider) })) };
}

const statusOf = async (ctx: Ctx, provider: AcquirerProvider, mode: Mode): Promise<AcquirerModeStatusDto> =>
  (await acquirerStatus(ctx)).providers.find((p) => p.provider === provider)!.modes.find((m) => m.mode === mode)!;

// ── changing the keys ───────────────────────────────────────────────────────
const requireLiveWord = (mode: Mode, confirm: string | undefined) => {
  if (mode === 'live' && confirm !== ACQUIRER_LIVE_CONFIRMATION)
    throw Errors.validation(`Type ${ACQUIRER_LIVE_CONFIRMATION} to confirm a change of live keys.`, {
      confirm: `Type ${ACQUIRER_LIVE_CONFIRMATION} to confirm`,
    });
};

/** Stripe's answer to a key becomes a message that is safe to show: never Stripe's own text (it can echo part of the key). */
async function verifyWithProvider(ctx: Ctx, a: Actor, mode: Mode, secretKey: string) {
  try {
    return await verifyStripeKey(ctx.gateways.factory, secretKey, mode);
  } catch (e) {
    const detail = e instanceof GatewayError ? e.detail : undefined;
    const rejected = e instanceof GatewayError && e.kind === 'rejected';
    await ctx.audit.record(
      'admin.acquirer.verify_failed',
      { ...auditActor(a) },
      { provider: 'stripe', mode, staffId: a.staff.id, reason: detail ?? 'unknown' },
    );
    if (!rejected)
      throw new AppError('processor_unavailable', 'Stripe could not be reached to verify the keys. Nothing was saved. Try again.', 503);
    throw Errors.validation(
      detail === 'livemode_mismatch'
        ? `Stripe says this key belongs to ${mode === 'live' ? 'test' : 'live'} mode.`
        : 'Stripe did not accept this secret key. Check it, and that a restricted key may read the balance.',
      { secretKey: detail === 'livemode_mismatch' ? 'Belongs to the other mode' : 'Stripe did not accept this key' },
    );
  }
}

/** The administrators to tell about a change (active ones only). Fire and forget: a mail problem never blocks or fails the change. */
function notifyAdmins(ctx: Ctx, change: AcquirerChange, provider: AcquirerProvider, mode: Mode, byName: string, at: string): void {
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
              providerLabel: ACQUIRER_LABEL[provider],
              mode,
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

/** Re-reads the credentials into this instance's gateways right away; the other instances follow through the poll. A failure is not the change's failure. */
async function applyNow(ctx: Ctx): Promise<void> {
  try {
    await ctx.gateways.reload();
  } catch (e) {
    ctx.log.warn({ err: (e as Error)?.name }, 'acquirer credentials saved but not reloaded yet: the poll will apply them');
  }
}

/**
 * Adds or replaces the keys of a provider and mode, or only checks them (`verifyOnly`: nothing is saved).
 * Order: well-formed keys (no code spent on a typo) → the administrator's authenticator code is CHECKED (and the lockout counted) → the provider
 * verifies the secret key (a key it refuses is never saved, a live key never becomes a test key) → ONE transaction spends the code, re-reads the
 * stored row under its lock, and writes the encrypted credentials and the audit entry.
 */
export async function saveCredentials(
  ctx: Ctx,
  a: Actor,
  provider: AcquirerProvider,
  mode: Mode,
  body: AcquirerKeysRequest,
  opts: { verifyOnly?: boolean } = {},
): Promise<AcquirerSaveResultDto> {
  requireLiveWord(mode, body.confirm);
  const store = storeOf(ctx);
  const existing = await store.get(provider, mode);
  const given = (v: string | undefined) => (v === undefined || v === '' ? undefined : v);
  const keys = { secretKey: body.secretKey, publishableKey: body.publishableKey, webhookSecret: given(body.webhookSecret) };
  const problems = stripeKeyProblems(mode, keys);
  if (!keys.webhookSecret && !existing && !problems.webhookSecret && !opts.verifyOnly)
    problems.webhookSecret = 'Enter the webhook signing secret';
  if (Object.keys(problems).length) throw Errors.validation('Please check the highlighted fields.', problems);

  const step = await requireStaffCode(ctx, a.staff, body.totpCode, () =>
    ctx.audit.record('admin.acquirer.totp_failed', auditActor(a), { provider, mode, staffId: a.staff.id, requestId: a.requestId }),
  );

  if (opts.verifyOnly) {
    // Nothing is saved, but the provider is called with a secret: the code is spent so one code cannot be used for unlimited checks.
    if (!(await claimStaffStep(ctx, a.staff.id, step))) throw wrongStaffCode();
    await clearStaffCodeFailures(ctx, a.staff);
    const v = await verifyWithProvider(ctx, a, mode, keys.secretKey);
    await ctx.audit.record('admin.acquirer.verified', auditActor(a), {
      provider,
      mode,
      staffId: a.staff.id,
      providerAccount: v.providerAccount,
      requestId: a.requestId,
    });
    return {
      status: await statusOf(ctx, provider, mode),
      verification: { mode, providerAccount: v.providerAccount, livemode: v.livemode },
      saved: false,
    };
  }

  const verification = await verifyWithProvider(ctx, a, mode, keys.secretKey);
  const now = new Date().toISOString();
  await ctx.db.tx(async () => {
    const row = await store.get(provider, mode, { lock: true });
    let webhookSecret = keys.webhookSecret;
    if (!webhookSecret) {
      // Replacing keys of the SAME Stripe account keeps its webhook signing secret; keys of another account need that account's own secret.
      if (row && row.provider_account && row.provider_account === verification.providerAccount)
        webhookSecret = store.open(row).secrets.webhookSecret;
      if (!webhookSecret)
        throw Errors.validation('Please check the highlighted fields.', {
          webhookSecret: row
            ? 'These keys belong to another Stripe account: enter its webhook signing secret'
            : 'Enter the webhook signing secret',
        });
    }
    if (!(await claimStaffStep(ctx, a.staff.id, step))) throw wrongStaffCode(); // spent by a parallel request: only one wins
    const fields: AcquirerFields = {
      secrets: { secretKey: keys.secretKey, webhookSecret },
      publicFields: { publishableKey: keys.publishableKey },
      hints: { secretKey: maskSecret(keys.secretKey), webhookSecret: maskSecret(webhookSecret) },
    };
    const version = await store.put(provider, mode, fields, {
      providerAccount: verification.providerAccount,
      verifiedAt: now,
      staffId: a.staff.id,
      now,
    });
    await ctx.audit.record('admin.acquirer.updated', auditActor(a), {
      provider,
      mode,
      staffId: a.staff.id,
      requestId: a.requestId,
      replaced: !!row,
      version,
      fields: ['secretKey', 'publishableKey', 'webhookSecret'],
      hints: fields.hints,
      providerAccount: verification.providerAccount,
    });
  });
  await clearStaffCodeFailures(ctx, a.staff);
  await applyNow(ctx);
  notifyAdmins(ctx, 'saved', provider, mode, a.staff.name, now);
  return {
    status: await statusOf(ctx, provider, mode),
    verification: { mode, providerAccount: verification.providerAccount, livemode: verification.livemode },
    saved: true,
  };
}

/** Removes the keys saved in the console for a provider and mode (the legacy environment keys, if any, take over; otherwise test uses the sandbox and live refuses payments). */
export async function removeCredentials(ctx: Ctx, a: Actor, provider: AcquirerProvider, mode: Mode, body: AcquirerRemoveRequest) {
  requireLiveWord(mode, body.confirm);
  const store = storeOf(ctx);
  if (!(await store.get(provider, mode))) throw Errors.notFound('There are no keys saved in the console for this mode.');
  const step = await requireStaffCode(ctx, a.staff, body.totpCode, () =>
    ctx.audit.record('admin.acquirer.totp_failed', auditActor(a), { provider, mode, staffId: a.staff.id, requestId: a.requestId }),
  );
  const now = new Date().toISOString();
  await ctx.db.tx(async () => {
    const row: AcquirerRow | null = await store.get(provider, mode, { lock: true });
    if (!row) throw Errors.notFound('There are no keys saved in the console for this mode.');
    if (!(await claimStaffStep(ctx, a.staff.id, step))) throw wrongStaffCode();
    await store.remove(provider, mode);
    await ctx.audit.record('admin.acquirer.removed', auditActor(a), {
      provider,
      mode,
      staffId: a.staff.id,
      requestId: a.requestId,
      hints: JSON.parse(row.secret_hints) as Record<string, string>,
      providerAccount: row.provider_account,
    });
  });
  await clearStaffCodeFailures(ctx, a.staff);
  await applyNow(ctx);
  notifyAdmins(ctx, 'removed', provider, mode, a.staff.name, now);
  return statusOf(ctx, provider, mode);
}
