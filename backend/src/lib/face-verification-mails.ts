import { BRAND } from '@cashew/shared';
import { esc, shell } from './mail-templates.js';
import type { MailMessage } from './mailer.js';

/**
 * The e-mail of the face verification (ADR-0031), in Brazilian Portuguese: it is sent to Brazilian applicants only. It carries the link (the secret is in
 * its #fragment: the browser never sends it to a server and link scanners do not fetch it as a page parameter) and the first name, nothing else about the
 * account. The text part is complete on its own; the HTML part uses the same branded shell as the other messages.
 */
const sign = '\n\n— Equipe Cash.ew\nSe você não pediu isto, ignore este e-mail: nada foi alterado na sua conta.';
const p = (html: string, extra = '') => `<p style="margin:0 0 ${extra || '12px'};color:#525252;">${html}</p>`;
const h = (t: string) => `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">${esc(t)}</p>`;
const button = (href: string, label: string) =>
  `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 16px;"><tr><td style="background:${BRAND.fill};border-radius:8px;"><a href="${esc(href)}" style="display:inline-block;padding:11px 20px;font:600 15px/1 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#171717;text-decoration:none;">${esc(label)}</a></td></tr></table>`;

export const FACE_MAIL_FOOTER =
  'A Cash.ew nunca pedirá sua senha, o número completo do cartão ou um código por telefone, chat ou e-mail.<br>Você recebeu esta mensagem porque este endereço foi usado em uma verificação de identidade na Cash.ew.';

export const faceVerificationMail = (
  to: string,
  firstName: string,
  url: string,
  expiresInMinutes: number,
  origin: string,
): MailMessage => ({
  kind: 'face_verification',
  to,
  subject: 'Confirme sua identidade no Cash.ew',
  text: `Olá, ${firstName}!\n\nPara concluir a verificação da sua conta, grave um vídeo curto com a câmera do seu celular ou computador: olhe para um lado, depois para o outro e sorria. Leva menos de um minuto.\n\n${url}\n\nO link expira em ${expiresInMinutes} minutos e só pode ser usado uma vez. Não compartilhe este link com ninguém: quem o tiver pode enviar o vídeo no seu lugar.${sign}`,
  links: [url],
  html: shell(
    origin,
    'Confirme sua identidade no Cash.ew',
    `${h('Confirme sua identidade')}
      ${p(`Olá, ${esc(firstName)}! Para concluir a verificação da sua conta, grave um vídeo curto com a câmera do seu celular ou computador: <strong>olhe para um lado, depois para o outro e sorria</strong>. Leva menos de um minuto.`, '18px')}
      ${button(url, 'Gravar o vídeo')}
      <p style="margin:0 0 16px;font-size:12px;color:#737373;word-break:break-all;">${esc(url)}</p>
      ${p(`O link expira em ${expiresInMinutes} minutos e só pode ser usado uma vez. Não compartilhe este link com ninguém.`)}
      ${p('Se você não pediu isto, ignore este e-mail: nada foi alterado na sua conta.', '0')}`,
    { lang: 'pt-BR', footer: FACE_MAIL_FOOTER },
  ),
});
