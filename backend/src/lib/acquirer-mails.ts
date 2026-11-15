import { esc, shell } from './mail-templates.js';
import type { MailMessage } from './mailer.js';

/**
 * The notice every active administrator gets when payment-provider keys are changed in the staff console (ADR-0019): who, which provider and
 * mode, what happened, when. It NEVER contains a key (not even a hint): whoever did not expect it must be able to act, not to read secrets.
 */
export type AcquirerChange = 'saved' | 'removed';

const p = (html: string, extra = '') => `<p style="margin:0 0 ${extra || '12px'};color:#525252;">${html}</p>`;
const h = (t: string) => `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">${esc(t)}</p>`;

export const acquirerChangedMail = (
  to: string,
  adminName: string,
  origin: string,
  d: { change: AcquirerChange; providerLabel: string; mode: 'test' | 'live'; byName: string; at: string },
): MailMessage => {
  const what = d.change === 'saved' ? 'were added or replaced' : 'were removed';
  const subject = `${d.providerLabel} ${d.mode} keys ${what} in the Cash.ew staff console`;
  const when = d.at.replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  return {
    kind: 'acquirer_changed',
    to,
    subject,
    text: `Hi ${adminName},\n\nThe ${d.providerLabel} ${d.mode} keys ${what} in the staff console by ${d.byName} at ${when}. The change applies to new payments immediately.\n\nIf you did not expect this, sign in to the staff console now, review the Acquirer page and the audit log, and remove or replace the keys.\n\n— The Cash.ew team`,
    html: shell(
      origin,
      'Payment provider keys changed',
      `${h('Payment provider keys changed')}
      ${p(`Hi ${esc(adminName)}, the <b>${esc(d.providerLabel)} ${esc(d.mode)}</b> keys ${what} in the staff console by <b>${esc(d.byName)}</b> at ${esc(when)}. The change applies to new payments immediately.`, '16px')}
      ${p('If you did not expect this, sign in to the staff console now, review the Acquirer page and the audit log, and remove or replace the keys.', '0')}`,
    ),
  };
};
