import { BRAND, SIGNUP_CODE_TTL_MINUTES } from '@cashew/shared';
import type { MailMessage } from './mailer.js';

const sign = '\n\n— The Cash.ew team\nIf you did not expect this email, you can ignore it.';

export const verifyEmailMail = (to: string, name: string, link: string): MailMessage => ({
  kind: 'verify_email',
  to,
  subject: 'Confirm your email address',
  text: `Hi ${name},\n\nConfirm your email address to finish setting up your Cash.ew account:\n\n${link}\n\nThis link expires in 24 hours.${sign}`,
  links: [link],
});
export const resetPasswordMail = (to: string, name: string, link: string): MailMessage => ({
  kind: 'reset_password',
  to,
  subject: 'Reset your Cash.ew password',
  text: `Hi ${name},\n\nWe received a request to reset your password. Choose a new one here:\n\n${link}\n\nThis link expires in 30 minutes and can be used once. If you did not request it, your password has NOT changed.${sign}`,
  links: [link],
});
export const securityNoticeMail = (to: string, name: string, what: string): MailMessage => ({
  kind: 'security_notice',
  to,
  subject: `Security alert: ${what}`,
  text: `Hi ${name},\n\nThis is a confirmation that ${what} on your Cash.ew account. If this was not you, reset your password immediately and contact support.${sign}`,
});

export const kycDecisionMail = (to: string, name: string, approved: boolean, reason?: string | null): MailMessage => ({
  kind: 'kyc_decision',
  to,
  subject: approved ? 'Your Cash.ew account is verified' : 'We could not verify your Cash.ew account',
  text: approved
    ? `Hi ${name},\n\nGood news: your identity verification is approved. Live mode, live API keys and live payouts are now unlocked.${sign}`
    : `Hi ${name},\n\nWe could not approve your identity verification${reason ? `: ${reason}` : '.'}\n\nYou can update your details and documents and submit again from the Verification page.${sign}`,
});

// ── HTML e-mail (sign-up code) ─────────────────────────────────────────────────────────────────────────────────────
export const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * Shared shell: Caju logo + "Cash.ew" wordmark, one card, a footer. Inline styles + tables so every mail client renders it. `opts.lang` and `opts.footer` are
 * for the messages written in another language (the footer is trusted markup, never user input).
 */
export function shell(origin: string, title: string, body: string, opts: { lang?: string; footer?: string } = {}): string {
  const logo = `${origin}/email-logo.png`;
  return `<!doctype html>
<html lang="${esc(opts.lang ?? 'en')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f5;-webkit-text-size-adjust:100%;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f4f5;"><tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="480" cellspacing="0" cellpadding="0" style="width:100%;max-width:480px;">
    <tr><td style="padding:0 0 20px 4px;">
      <table role="presentation" cellspacing="0" cellpadding="0"><tr>
        <td style="vertical-align:middle;"><img src="${esc(logo)}" width="32" height="32" alt="" style="display:block;border:0;"></td>
        <td style="vertical-align:middle;padding-left:10px;font:700 20px/1 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#171717;letter-spacing:-0.02em;">Cash<span style="color:${BRAND.fill};">.</span>ew</td>
      </tr></table>
    </td></tr>
    <tr><td style="background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;padding:28px 28px 24px;font:400 15px/1.55 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#262626;">
      ${body}
    </td></tr>
    <tr><td style="padding:16px 4px 0;font:400 12px/1.5 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#737373;">
      ${opts.footer ?? 'Cash.ew will never ask you for your password, a full card number or a code by phone, chat or e-mail.<br>You received this message because someone used this address on Cash.ew.'}
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

/**
 * The 6-digit sign-up code. The code is in the subject line too, so it is readable from a notification.
 * The greeting never repeats the name typed into the form: nothing is verified yet, so anyone could make Cash.ew e-mail a stranger a message that
 * says whatever they typed in that field ("Hi <80 characters of text>", AUDIT-HTTP-13). `_name` stays in the signature for the callers.
 */
export const signupCodeMail = (to: string, _name: string, code: string, origin: string): MailMessage => ({
  kind: 'signup_code',
  to,
  subject: `${code} is your Cash.ew verification code`,
  text: `Hi,\n\nYour Cash.ew verification code is:\n\n${code}\n\nEnter it in the sign-up window to create your account. It expires in ${SIGNUP_CODE_TTL_MINUTES} minutes and can only be used once.\n\nDo not share this code with anyone — Cash.ew staff will never ask for it. If you did not try to create an account, ignore this email: nothing was created.${sign}`,
  html: shell(
    origin,
    'Your Cash.ew verification code',
    `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">Verify your email</p>
      <p style="margin:0 0 20px;">Hi, enter this code in the sign-up window to create your Cash.ew account.</p>
      <p style="margin:0 0 20px;text-align:center;"><span style="display:inline-block;background:${BRAND.soft};border:1px solid #fed7aa;border-radius:10px;padding:14px 22px;font:700 32px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:0.28em;color:#171717;">${esc(code)}</span></p>
      <p style="margin:0 0 12px;color:#525252;">The code expires in ${SIGNUP_CODE_TTL_MINUTES} minutes and works once.</p>
      <p style="margin:0;color:#525252;">Never share this code. If you did not try to sign up, you can safely ignore this email — no account was created.</p>`,
  ),
});

/** Sent instead of a code when someone starts a sign-up with an address that already has an account (the sign-up screen itself answers identically). */
export const accountExistsMail = (to: string, name: string, origin: string): MailMessage => {
  const login = `${origin}/login`,
    reset = `${origin}/forgot-password`;
  return {
    kind: 'account_exists',
    to,
    subject: 'Someone tried to create a Cash.ew account with your email',
    text: `Hi ${name},\n\nSomeone tried to sign up for Cash.ew with this email address, but you already have an account.\n\nIf it was you: sign in at ${login}, or reset your password at ${reset}.\nIf it was not you: nothing changed and no action is needed.${sign}`,
    links: [login, reset],
    html: shell(
      origin,
      'You already have a Cash.ew account',
      `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">You already have an account</p>
      <p style="margin:0 0 16px;">Hi ${esc(name)}, someone tried to sign up for Cash.ew with this email address.</p>
      <p style="margin:0 0 20px;"><a href="${esc(login)}" style="display:inline-block;background:${BRAND.fill};color:${BRAND.onFill};text-decoration:none;font-weight:600;border-radius:8px;padding:10px 18px;">Sign in</a></p>
      <p style="margin:0;color:#525252;">Forgot your password? <a href="${esc(reset)}" style="color:${BRAND.textOnLight};">Reset it here</a>. If this was not you, nothing changed and no action is needed.</p>`,
    ),
  };
};

/**
 * Branded HTML for a message that only has a plain-text body (verification link, password reset, security notice, KYC decision).
 * Paragraphs come from blank lines; a paragraph that is exactly one of `links` becomes a button. Everything is escaped.
 */
export function htmlFromText(origin: string, title: string, text: string, links: string[] = []): string {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((x) => x.trim())
    .filter(Boolean);
  const body = paragraphs
    .map((para) => {
      if (links.includes(para) && /^https?:\/\//.test(para))
        return `<p style="margin:0 0 20px;"><a href="${esc(para)}" style="display:inline-block;background:${BRAND.fill};color:${BRAND.onFill};text-decoration:none;font-weight:600;border-radius:8px;padding:10px 18px;">Open Cash.ew</a></p><p style="margin:0 0 16px;font-size:12px;color:#737373;word-break:break-all;">${esc(para)}</p>`;
      return `<p style="margin:0 0 16px;color:#262626;">${esc(para).replace(/\n/g, '<br>')}</p>`;
    })
    .join('\n      ');
  return shell(origin, title, body);
}
