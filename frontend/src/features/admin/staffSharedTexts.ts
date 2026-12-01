import { ACCESS_PRESETS, PERMISSION_AREAS, PERMISSION_META, STAFF_PERMISSIONS, type StaffPermission } from '@cashew/shared';
import { msg, t } from '../../i18n';

/**
 * The texts that live in `@cashew/shared` (the staff permission catalogue, the areas, the presets). They are English DATA shared with the server, so
 * they are listed here, once, to be translated at the moment they are shown (`t(text)`), the same way as the merchant team (`features/team/sharedTexts.ts`).
 * `people.i18n.test.tsx` fails when shared gains a label or description that is not in this list: add it here and to pt-BR/admin/people.ts.
 */
export const STAFF_SHARED_TEXTS: readonly string[] = [
  // areas
  msg('Merchants'),
  msg('Merchant accounts and their status.'),
  msg('Payments'),
  msg('Payments across all merchants.'),
  msg('Verifications'),
  msg('Identity reviews of new merchants.'),
  msg('Payout wallets'),
  msg('The wallets merchants withdraw to.'),
  msg('Withdrawals'),
  msg('Withdrawal requests and what they cost.'),
  msg('Fees'),
  msg('What merchants are charged on payments.'),
  msg('Acquirer'),
  msg('The payment providers’ keys.'),
  msg('Notifications and marketing'),
  msg('Messages to merchants.'),
  msg('Chargebacks'),
  msg('Disputes opened by cardholders and the merchants’ answers.'),
  msg('Reserves'),
  msg('The share of each sale held back from a merchant.'),
  msg('Audit log'),
  msg('The record of everything done in the console.'),
  msg('Team'),
  msg('Who has access to this console.'),
  // permissions: label and description
  msg('View merchants'),
  msg('See merchant accounts, their owners, balances, payments and activity.'),
  msg('View payments'),
  msg('See every payment of every merchant.'),
  msg('View payout wallets'),
  msg('See the wallets merchants asked to be paid to.'),
  msg('Review verifications'),
  msg('Open identity applications and their documents, then approve or reject them.'),
  msg('Approve payout wallets'),
  msg('Approve or reject a merchant’s payout wallet.'),
  msg('Read the audit log'),
  msg('See who did what, and when, in the console.'),
  msg('Manage the team'),
  msg('Invite members, change their access and disable accounts. Only ever within the access they have themselves.'),
  msg('View fees'),
  msg('See the platform’s fees and each merchant’s pricing.'),
  msg('Change fees'),
  msg('Add, change or remove fee rules for the platform or a merchant.'),
  msg('Block and unblock merchants'),
  msg('Stop a merchant from withdrawing and from using the payments API, and lift it again.'),
  msg('Send password resets'),
  msg('E-mail a merchant’s user a link to choose a new password. The link goes to the address on file; you never see it.'),
  msg('View withdrawals'),
  msg('See the withdrawal queue and each withdrawal.'),
  msg('Process withdrawals'),
  msg('Start, complete or fail a withdrawal, and see the wallet address to send the funds to.'),
  msg('Change withdrawal settings'),
  msg('Set the withdrawal fee, the minimum, the limits, the EUR to USD rate and a merchant’s own terms.'),
  msg('Manage PIX OUT'),
  msg('Allow or stop PIX OUT for a merchant, set its Pix terms and approve a large Pix withdrawal.'),
  msg('View provider keys'),
  msg('See which payment-provider keys are configured (always masked).'),
  msg('Change provider keys'),
  msg('Add, replace or remove the payment-provider keys. Always asks for an authenticator code.'),
  msg('Send notifications'),
  msg('Write and send in-app notifications to merchants.'),
  msg('Run e-mail campaigns'),
  msg('Write and send e-mail campaigns, and set their sending limits.'),
  msg('View chargebacks'),
  msg(
    'See every chargeback, who it belongs to, the merchant’s answer and the signals around it (the customer’s history, the merchant’s rate).',
  ),
  msg('Manage chargebacks'),
  msg(
    'Register a chargeback, record the provider’s decision (it returns or keeps the money) and write internal notes. Always asks for an authenticator code.',
  ),
  msg('View reserves'),
  msg('See every merchant’s reserve: which sale it was held from, when, how much is still held, and the terms of each merchant.'),
  msg('Manage reserves'),
  msg(
    'Set a merchant’s reserve terms, release held money by hand and lock a reserve permanently. Releasing and locking always ask for an authenticator code.',
  ),
  // presets
  msg('Support'),
  msg('Look things up; change nothing.'),
  msg('Reviewer'),
  msg('Review verifications and wallets, process withdrawals, block merchants.'),
  msg('Finance'),
  msg('Payments, withdrawals and their settings.'),
  msg('Marketing'),
  msg('Notifications and e-mail campaigns.'),
  msg('Full access'),
  msg('Everything an administrator can do.'),
];

export const permissionLabel = (p: StaffPermission): string => t(PERMISSION_META[p].label);
export const permissionDescription = (p: StaffPermission): string => t(PERMISSION_META[p].description);
export const areaText = (a: (typeof PERMISSION_AREAS)[number]) => ({ label: t(a.label), description: t(a.description) });
export const presetText = (p: (typeof ACCESS_PRESETS)[number]) => ({ label: t(p.label), description: t(p.description) });

/** Every English text of the catalogue that is shown to people (used by the drift test). */
export const staffCatalogueTexts = (): string[] => [
  ...PERMISSION_AREAS.flatMap((a) => [a.label, a.description]),
  ...STAFF_PERMISSIONS.flatMap((p) => [PERMISSION_META[p].label, PERMISSION_META[p].description]),
  ...ACCESS_PRESETS.flatMap((p) => [p.label, p.description]),
];
