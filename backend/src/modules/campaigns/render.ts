import { BRAND, escapeHtml, parseCampaignMarkup, renderCampaignBodyHtml, renderCampaignBodyText, type CampaignType } from '@cashew/shared';
import type { MailMessage } from '../../lib/mailer.js';

export interface RenderableCampaign {
  subject: string;
  preheader: string;
  body: string;
  type: CampaignType;
}
export interface Recipient {
  to: string;
  firstName: string | null;
  /** The unsubscribe link (marketing only). */
  unsubscribeUrl: string | null;
}

const FONT = "-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";

/** The campaign's e-mail: the platform's look, an honest footer (why you got it, how to stop it), and ONLY escaped text from the author. */
export function campaignMail(origin: string, c: RenderableCampaign, r: Recipient, footerAddress: string): MailMessage {
  const { blocks } = parseCampaignMarkup(c.body);
  const vars = { firstName: r.firstName };
  const bodyHtml = renderCampaignBodyHtml(blocks, vars);
  const bodyText = renderCampaignBodyText(blocks, vars);
  const why =
    c.type === 'marketing'
      ? 'You are receiving this because you chose to get product updates from Cash.ew.'
      : 'This is a service message about your Cash.ew account. It is sent to every customer, whatever their marketing preferences.';
  const stopHtml =
    c.type === 'marketing' && r.unsubscribeUrl
      ? ` <a href="${escapeHtml(r.unsubscribeUrl)}" style="color:#737373;text-decoration:underline;">Unsubscribe</a>.`
      : '';
  const addressHtml = footerAddress ? `<br>${escapeHtml(footerAddress)}` : '';
  const pre = c.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(c.preheader)}</div>`
    : '';
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(c.subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f5;-webkit-text-size-adjust:100%;">${pre}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f4f5;"><tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="520" cellspacing="0" cellpadding="0" style="width:100%;max-width:520px;">
    <tr><td style="padding:0 0 20px 4px;">
      <table role="presentation" cellspacing="0" cellpadding="0"><tr>
        <td style="vertical-align:middle;"><img src="${escapeHtml(`${origin}/email-logo.png`)}" width="32" height="32" alt="" style="display:block;border:0;"></td>
        <td style="vertical-align:middle;padding-left:10px;font:700 20px/1 ${FONT};color:#171717;letter-spacing:-0.02em;">Cash<span style="color:${BRAND.fill};">.</span>ew</td>
      </tr></table>
    </td></tr>
    <tr><td style="background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;padding:28px 28px 12px;font:400 15px/1.55 ${FONT};color:#262626;">
      ${bodyHtml}
    </td></tr>
    <tr><td style="padding:16px 4px 0;font:400 12px/1.5 ${FONT};color:#737373;">
      ${escapeHtml(why)}${stopHtml}${addressHtml}
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
  const stopText = c.type === 'marketing' && r.unsubscribeUrl ? `\nUnsubscribe: ${r.unsubscribeUrl}` : '';
  const text = `${bodyText}\n\n—\n${why}${stopText}${footerAddress ? `\n${footerAddress}` : ''}`;
  return {
    kind: c.type === 'marketing' ? 'campaign_marketing' : 'campaign_service',
    to: r.to,
    subject: c.subject,
    text,
    html,
    ...(c.type === 'marketing' && r.unsubscribeUrl
      ? {
          headers: {
            'List-Unsubscribe': `<${r.unsubscribeUrl.replace('/unsubscribe?token=', '/unsubscribe/one-click?token=')}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            Precedence: 'bulk',
          },
        }
      : { headers: { Precedence: 'bulk' } }),
  };
}
