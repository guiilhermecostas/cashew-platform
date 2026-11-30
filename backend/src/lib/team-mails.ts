import { BRAND, TEAM_INVITE_TTL_HOURS, TEAM_PERMISSION_META, isFullTeamAccess, type TeamPermission } from '@cashew/shared';
import { esc, shell } from './mail-templates.js';
import type { MailMessage } from './mailer.js';

/**
 * The e-mails of a merchant account's team (ADR-0026). Plain and factual. The invitation carries the link (the secret lives in its #fragment: the
 * browser never sends it to a server); every other message carries who did what and with what access, never a link or a secret.
 */
const p = (html: string, extra = '') => `<p style="margin:0 0 ${extra || '12px'};color:#525252;">${html}</p>`;
const h = (t: string) => `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">${esc(t)}</p>`;
const list = (lines: string[]) =>
  `<ul style="margin:0 0 16px;padding-left:20px;color:#525252;">${lines.map((l) => `<li style="margin:0 0 4px;">${esc(l)}</li>`).join('')}</ul>`;
const when = (iso: string) => iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
const button = (href: string, label: string) =>
  `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 16px;"><tr><td style="background:${BRAND.fill};border-radius:8px;"><a href="${esc(href)}" style="display:inline-block;padding:11px 20px;font:600 15px/1 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#171717;text-decoration:none;">${esc(label)}</a></td></tr></table>`;

/** "Full access", or the labels of what the person can do. */
export const teamAccessLines = (permissions: readonly TeamPermission[]): string[] =>
  isFullTeamAccess(permissions)
    ? ['Full access: everything on the account except being its owner']
    : permissions.map((x) => TEAM_PERMISSION_META[x].label);

export const teamInviteMail = (
  to: string,
  origin: string,
  d: { link: string; inviterName: string; permissions: readonly TeamPermission[]; expiresAt: string },
): MailMessage => {
  const lines = teamAccessLines(d.permissions);
  const at = when(d.expiresAt);
  return {
    kind: 'team_invite',
    to,
    subject: `${d.inviterName} invited you to a Cash.ew account`,
    text: `Hello,\n\n${d.inviterName} invited you to work on their Cash.ew account.\n\nWhat you will be able to do:\n${lines.map((l) => `- ${l}`).join('\n')}\n\nAccept the invitation (it needs a phone with an authenticator app):\n${d.link}\n\nThe link works once and expires in ${TEAM_INVITE_TTL_HOURS} hours (${at}). If you did not expect this invitation, ignore this message: nothing happens until the link is used.\n\n— The Cash.ew team`,
    html: shell(
      origin,
      'Account invitation',
      `${h('You are invited to a Cash.ew account')}
      ${p(`<b>${esc(d.inviterName)}</b> invited you to work on their Cash.ew account. You will be able to:`, '8px')}
      ${list(lines)}
      ${p('Accepting takes two minutes: you choose a password and set up an authenticator app on your phone. Everything you do is recorded under your own name.', '16px')}
      ${button(d.link, 'Accept the invitation')}
      ${p(`The link works once and expires in ${TEAM_INVITE_TTL_HOURS} hours (${esc(at)}). If you did not expect this invitation, ignore this message: nothing happens until the link is used.`, '0')}`,
    ),
    links: [d.link],
  };
};

/** To an address that already has its own Cash.ew account: it cannot join another one, and nobody who invited it is told so (no way to probe addresses). */
export const teamInviteExistingMail = (to: string, origin: string, d: { inviterName: string }): MailMessage => ({
  kind: 'team_invite_existing',
  to,
  subject: 'About an invitation to a Cash.ew account',
  text: `Hello,\n\n${d.inviterName} tried to invite you to their Cash.ew account, but this e-mail address already has its own Cash.ew account, and an address can belong to only one account.\n\nTo work on their account, ask them to invite a different address of yours.\n\nNothing was changed on your account. If you did not expect this message, you can ignore it.\n\n— The Cash.ew team`,
  html: shell(
    origin,
    'About an invitation',
    `${h('About an invitation')}
    ${p(`<b>${esc(d.inviterName)}</b> tried to invite you to their Cash.ew account, but this e-mail address already has its own Cash.ew account, and an address can belong to only one account.`)}
    ${p('To work on their account, ask them to invite a different address of yours. Nothing was changed on your account. If you did not expect this message, you can ignore it.', '0')}`,
  ),
});

export const teamJoinedMail = (
  to: string,
  name: string,
  origin: string,
  d: { memberName: string; memberEmail: string; invitedByName: string; permissions: readonly TeamPermission[]; at: string },
): MailMessage => {
  const lines = teamAccessLines(d.permissions);
  const at = when(d.at);
  return {
    kind: 'team_joined',
    to,
    subject: `${d.memberName} joined your Cash.ew account`,
    text: `Hi ${name},\n\n${d.memberName} (${d.memberEmail}) accepted the invitation from ${d.invitedByName} at ${at}.\n\nAccess:\n${lines.map((l) => `- ${l}`).join('\n')}\n\nIf you did not expect this, sign in now, open Settings > Team and remove them, then review your account activity.\n\n— The Cash.ew team`,
    html: shell(
      origin,
      'A new team member joined',
      `${h('A new team member joined your account')}
      ${p(`Hi ${esc(name)}, <b>${esc(d.memberName)}</b> (${esc(d.memberEmail)}) accepted the invitation from <b>${esc(d.invitedByName)}</b> at ${esc(at)}. Access:`, '8px')}
      ${list(lines)}
      ${p('If you did not expect this, sign in now, open Settings > Team and remove them, then review your account activity.', '0')}`,
    ),
  };
};

export const teamAccessChangedMail = (
  to: string,
  name: string,
  origin: string,
  d: { byName: string; permissions: readonly TeamPermission[]; at: string },
): MailMessage => {
  const lines = teamAccessLines(d.permissions);
  return {
    kind: 'team_access_changed',
    to,
    subject: 'Your access to a Cash.ew account changed',
    text: `Hi ${name},\n\n${d.byName} changed what you can do on their Cash.ew account (${when(d.at)}). You can now:\n${lines.map((l) => `- ${l}`).join('\n')}\n\n— The Cash.ew team`,
    html: shell(
      origin,
      'Your access changed',
      `${h('Your access changed')}
      ${p(`Hi ${esc(name)}, <b>${esc(d.byName)}</b> changed what you can do on their Cash.ew account (${esc(when(d.at))}). You can now:`, '8px')}
      ${list(lines)}`,
    ),
  };
};

export const teamRemovedMail = (to: string, name: string, origin: string, d: { byName: string; at: string }): MailMessage => ({
  kind: 'team_removed',
  to,
  subject: 'You were removed from a Cash.ew account',
  text: `Hi ${name},\n\n${d.byName} removed you from their Cash.ew account (${when(d.at)}). You can no longer sign in with this address.\n\n— The Cash.ew team`,
  html: shell(
    origin,
    'You were removed',
    `${h('You were removed from an account')}
    ${p(`Hi ${esc(name)}, <b>${esc(d.byName)}</b> removed you from their Cash.ew account (${esc(when(d.at))}). You can no longer sign in with this address.`, '0')}`,
  ),
});
