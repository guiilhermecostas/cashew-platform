import { SUPPORT_EMAIL, type NotificationKind } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { newId } from '../../lib/ids.js';

/**
 * Notifications the PLATFORM raises for an account when something happens to it (ADR-0020). The wording of all of them lives here, in one place:
 * plain, short, white-label, no internal detail (a rejection reason, an internal note and a wallet address never appear). The e-mails that already
 * exist are unchanged; this is the in-app copy of the same news.
 */
export const SYSTEM_NOTICES = {
  'kyc.approved': {
    kind: 'success',
    title: 'Your account is verified',
    body: 'Live mode, live API keys and withdrawals are now unlocked.',
    link: '/home',
  },
  'kyc.rejected': {
    kind: 'warning',
    title: 'We could not verify your account',
    body: 'Open Verification to see what to update, then submit again.',
    link: '/onboarding',
  },
  'wallet.approved': {
    kind: 'success',
    title: 'Withdrawal wallet approved',
    body: 'Your wallet can receive withdrawals once its waiting period has passed.',
    link: '/settings?tab=payouts',
  },
  'wallet.rejected': {
    kind: 'warning',
    title: 'Withdrawal wallet not approved',
    body: 'Check the wallet in Settings and add it again if needed.',
    link: '/settings?tab=payouts',
  },
  'payout.paid': {
    kind: 'success',
    title: 'Withdrawal sent',
    body: 'Your USDT withdrawal was sent. Open Balances for the details.',
    link: '/balances',
  },
  'payout.failed': {
    kind: 'warning',
    title: 'Withdrawal could not be sent',
    body: 'The amount is back in your balance. Open Balances for the details.',
    link: '/balances',
  },
  'pix_payout.paid': {
    kind: 'success',
    title: 'Pix withdrawal sent',
    body: 'Your Pix withdrawal was sent. Open Balances for the details.',
    link: '/balances',
  },
  'pix_payout.failed': {
    kind: 'warning',
    title: 'Pix withdrawal could not be sent',
    body: 'The amount, fee included, is back in your balance. Open Balances for the details.',
    link: '/balances',
  },
  'chargeback.opened': {
    kind: 'important',
    title: 'A payment was disputed',
    body: 'A customer opened a chargeback. Open Chargebacks and answer it before the deadline.',
    link: '/chargebacks',
  },
  'chargeback.won': {
    kind: 'success',
    title: 'Chargeback won',
    body: 'The decision was in your favour and the amount is back in your balance.',
    link: '/chargebacks',
  },
  'chargeback.lost': {
    kind: 'warning',
    title: 'Chargeback lost',
    body: 'The decision was against you and the amount stays debited. Open Chargebacks for the details.',
    link: '/chargebacks',
  },
  'account.blocked': {
    kind: 'important',
    title: 'Your account is blocked',
    body: `You cannot create payments or request withdrawals. Contact ${SUPPORT_EMAIL} for help.`,
    link: null,
  },
  'account.unblocked': { kind: 'success', title: 'Your account is active again', body: 'Payments and withdrawals work again.', link: null },
} as const satisfies Record<string, { kind: NotificationKind; title: string; body: string; link: string | null }>;
export type SystemNoticeKey = keyof typeof SYSTEM_NOTICES;

/**
 * Raises one of the notices above for one account. Call it INSIDE the transaction of the change that caused it: it commits with it, so the notice
 * exists if and only if the change does, and it fires once (the change itself is guarded by its own state checks). A failure here never reaches
 * the caller's money logic when used after the change (use `tryNotify`).
 */
export async function systemNotify(ctx: Ctx, accountId: string, key: SystemNoticeKey): Promise<void> {
  const n = SYSTEM_NOTICES[key];
  const id = newId('ntf');
  const now = new Date().toISOString();
  await ctx.db.run(
    "INSERT INTO notifications (id, title, body, kind, link, status, audience, expires_at, created_by, created_at, sent_at, recipients) VALUES (?,?,?,?,?,'sent','{}',NULL,NULL,?,?,1)",
    id,
    n.title,
    n.body,
    n.kind,
    n.link,
    now,
    now,
  );
  await ctx.db.run('INSERT INTO notification_recipients (notification_id, account_id, created_at) VALUES (?,?,?)', id, accountId, now);
}

/** For callers that are already past their own commit (or must never fail because of a notice): logs a fixed code, never throws. */
export async function tryNotify(ctx: Ctx, accountId: string, key: SystemNoticeKey): Promise<void> {
  try {
    await systemNotify(ctx, accountId, key);
  } catch (e) {
    ctx.log.warn({ key, err: e instanceof Error ? e.name : 'unknown' }, 'system notification failed');
  }
}
