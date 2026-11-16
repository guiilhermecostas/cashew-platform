import { TEAM_AREAS, TEAM_PERMISSIONS, TEAM_PERMISSION_META, TEAM_PRESETS, type TeamPermission } from '@cashew/shared';
import { msg, t } from '../../i18n';

/**
 * The texts that live in `@cashew/shared` (the permission catalogue, the areas, the presets) and the labels the server sends for a person's access.
 * They are English DATA shared with the server, so they are listed here, once, to be translated at the moment they are shown (`t(text)`).
 * `sharedTexts.test.ts` fails when shared gains a label or description that is not in this list: add it here and to pt-BR/team.ts.
 */
export const SHARED_TEXTS: readonly string[] = [
  // permissions: label and description
  msg('View payments'),
  msg('See payments, the home overview and each customer’s details.'),
  msg('Create payments'),
  msg('Create payment links and test payments.'),
  msg('Refund payments'),
  msg('Send a customer’s money back.'),
  msg('View chargebacks'),
  msg('See the payments customers disputed, their deadlines and the answers given.'),
  msg('Answer chargebacks'),
  msg('Contest or accept a chargeback, with the explanation that staff will read. Every chargeback must be answered before its deadline.'),
  msg('View balances'),
  msg('See the balances and the history of withdrawals.'),
  msg('Request withdrawals'),
  msg('Withdraw money to an approved wallet and cancel a withdrawal. Always asks for their own authenticator code.'),
  msg('View payout wallets'),
  msg('See the wallets money can be withdrawn to.'),
  msg('Manage payout wallets'),
  msg('Add and remove the wallets money is withdrawn to.'),
  msg('View reports'),
  msg('Open the sales and customer reports.'),
  msg('Manage API keys'),
  msg('See, create and revoke the keys that let software create payments.'),
  msg('View webhooks'),
  msg('See the webhook endpoints and what was delivered to them.'),
  msg('Manage webhooks'),
  msg('Add, change and remove webhook endpoints, send tests and re-send deliveries.'),
  msg('Manage verification'),
  msg('Fill in and send the business’s identity verification, including its documents.'),
  msg('Manage the team'),
  msg('Invite people, change their access and remove them. Only ever within the access they have themselves.'),
  // areas
  msg('Payments'),
  msg('Seeing, creating and refunding payments, and answering chargebacks.'),
  msg('Balances and withdrawals'),
  msg('The money in the account and how it leaves.'),
  msg('Reports'),
  msg('Analytics about sales and customers.'),
  msg('Developers'),
  msg('API keys and webhooks.'),
  msg('Verification'),
  msg('The identity verification of the business.'),
  msg('Team'),
  msg('Who else has access to this account.'),
  // presets
  msg('Analyst'),
  msg('Look at payments, chargebacks, balances and reports; change nothing.'),
  msg('Support'),
  msg('Look up payments and chargebacks, and refund payments.'),
  msg('Developer'),
  msg('API keys and webhooks, and creating payments.'),
  msg('Finance'),
  msg('Payments, refunds, chargebacks, balances, wallets, withdrawals and reports.'),
  msg('Full access'),
  msg('Everything on the account except being its owner.'),
  // the label of a person or an invitation, as the server sends it
  msg('Owner'),
  msg('Custom'),
];

export const permissionLabel = (p: TeamPermission): string => t(TEAM_PERMISSION_META[p].label);
export const permissionDescription = (p: TeamPermission): string => t(TEAM_PERMISSION_META[p].description);
export const areaText = (a: (typeof TEAM_AREAS)[number]) => ({ label: t(a.label), description: t(a.description) });
export const presetText = (p: (typeof TEAM_PRESETS)[number]) => ({ label: t(p.label), description: t(p.description) });
/** `Owner`, `Full access`, a preset's name or `Custom`, as the server labels a person's or an invitation's access. */
export const accessLabel = (label: string): string => t(label);

/** Every English text of the catalogue that is shown to people (used by the drift test). */
export const catalogueTexts = (): string[] => [
  ...TEAM_PERMISSIONS.flatMap((p) => [TEAM_PERMISSION_META[p].label, TEAM_PERMISSION_META[p].description]),
  ...TEAM_AREAS.flatMap((a) => [a.label, a.description]),
  ...TEAM_PRESETS.flatMap((p) => [p.label, p.description]),
];
