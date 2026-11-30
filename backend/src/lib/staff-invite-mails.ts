import { BRAND, INVITE_TTL_HOURS, PERMISSION_META, isFullAccess, type StaffPermission } from '@cashew/shared';
import { esc, shell } from './mail-templates.js';
import type { MailMessage } from './mailer.js';

/**
 * The e-mails of the staff invitations (ADR-0023). Plain and factual. The invitation carries the link (the secret lives in its #fragment: it is never
 * sent to a server by the browser); the notice to administrators carries who joined and with what access, never a link or a secret.
 */
const p = (html: string, extra = '') => `<p style="margin:0 0 ${extra || '12px'};color:#525252;">${html}</p>`;
const h = (t: string) => `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">${esc(t)}</p>`;

/** "Full access", or the labels of what the member can do. */
export const accessLines = (permissions: readonly StaffPermission[]): string[] =>
  isFullAccess(permissions) ? ['Full access: everything an administrator can do'] : permissions.map((p) => PERMISSION_META[p].label);

const list = (lines: string[]) =>
  `<ul style="margin:0 0 16px;padding-left:20px;color:#525252;">${lines.map((l) => `<li style="margin:0 0 4px;">${esc(l)}</li>`).join('')}</ul>`;

export const staffInviteMail = (
  to: string,
  origin: string,
  d: { link: string; inviterName: string; permissions: readonly StaffPermission[]; expiresAt: string },
): MailMessage => {
  const lines = accessLines(d.permissions);
  const when = d.expiresAt.replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  return {
    kind: 'staff_invite',
    to,
    subject: 'You have been invited to the Cash.ew staff console',
    text: `Hello,\n\n${d.inviterName} invited you to the Cash.ew staff console.\n\nWhat you will be able to do:\n${lines.map((l) => `- ${l}`).join('\n')}\n\nAccept the invitation (it needs a phone with an authenticator app):\n${d.link}\n\nThe link works once and expires in ${INVITE_TTL_HOURS} hours (${when}). If you did not expect this invitation, ignore this message: nothing happens until the link is used.\n\n— The Cash.ew team`,
    html: shell(
      origin,
      'Staff console invitation',
      `${h('You are invited to the staff console')}
      ${p(`<b>${esc(d.inviterName)}</b> invited you to the Cash.ew staff console. You will be able to:`, '8px')}
      ${list(lines)}
      ${p('Accepting takes two minutes: you choose a password and set up an authenticator app on your phone.', '16px')}
      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 16px;"><tr><td style="background:${BRAND.fill};border-radius:8px;"><a href="${esc(d.link)}" style="display:inline-block;padding:11px 20px;font:600 15px/1 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#171717;text-decoration:none;">Accept the invitation</a></td></tr></table>
      ${p(`The link works once and expires in ${INVITE_TTL_HOURS} hours (${esc(when)}). If you did not expect this invitation, ignore this message: nothing happens until the link is used.`, '0')}`,
    ),
    links: [d.link],
  };
};

export const staffJoinedMail = (
  to: string,
  adminName: string,
  origin: string,
  d: { memberName: string; memberEmail: string; invitedByName: string; permissions: readonly StaffPermission[]; at: string },
): MailMessage => {
  const lines = accessLines(d.permissions);
  const when = d.at.replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  return {
    kind: 'staff_joined',
    to,
    subject: `${d.memberName} joined the Cash.ew staff console`,
    text: `Hi ${adminName},\n\n${d.memberName} (${d.memberEmail}) accepted the invitation from ${d.invitedByName} at ${when}.\n\nAccess:\n${lines.map((l) => `- ${l}`).join('\n')}\n\nIf you did not expect this, sign in to the staff console now, open Team and disable the account, then review the audit log.\n\n— The Cash.ew team`,
    html: shell(
      origin,
      'A new staff member joined',
      `${h('A new staff member joined')}
      ${p(`Hi ${esc(adminName)}, <b>${esc(d.memberName)}</b> (${esc(d.memberEmail)}) accepted the invitation from <b>${esc(d.invitedByName)}</b> at ${esc(when)}. Access:`, '8px')}
      ${list(lines)}
      ${p('If you did not expect this, sign in to the staff console now, open Team and disable the account, then review the audit log.', '0')}`,
    ),
  };
};
