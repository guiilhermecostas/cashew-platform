import { BRAND } from '@cashew/shared';
import { esc, shell } from './mail-templates.js';
import type { MailMessage } from './mailer.js';

/**
 * The invitation to a meeting (ADR-0039), to a platform user someone from the team named. In Portuguese and English together: the person's language is not
 * stored with the address. It carries the link (the code lives after the `#`: the browser never sends it to a server) and who invited them, nothing else.
 * What the person can do with it is joining THAT meeting: it opens no part of the console and nothing else of their account.
 */
const p = (html: string, extra = '') => `<p style="margin:0 0 ${extra || '12px'};color:#525252;">${html}</p>`;
const h = (t: string) => `<p style="margin:0 0 6px;font-size:18px;font-weight:600;color:#171717;">${esc(t)}</p>`;
const button = (href: string, label: string) =>
  `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 16px;"><tr><td style="background:${BRAND.fill};border-radius:8px;"><a href="${esc(href)}" style="display:inline-block;padding:11px 20px;font:600 15px/1 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#171717;text-decoration:none;">${esc(label)}</a></td></tr></table>`;

export const meetInviteMail = (to: string, origin: string, d: { hostName: string; title: string; link: string }): MailMessage => {
  const what = d.title ? `“${d.title}”` : '';
  const ptWhat = what ? ` ${what}` : '';
  const subject = 'Convite para uma reunião na Cash.ew · Invitation to a Cash.ew meeting';
  return {
    kind: 'meet_invite',
    to,
    subject,
    text: `Olá!\n\n${d.hostName} convidou você para uma reunião por vídeo na Cash.ew${ptWhat}.\n\nEntrar na reunião (use o seu login da Cash.ew):\n${d.link}\n\nO link só abre esta reunião: não dá acesso a mais nada na sua conta. Se você não esperava este convite, ignore esta mensagem.\n\n— Equipe Cash.ew\n\n---\n\nHello!\n\n${d.hostName} invited you to a video meeting on Cash.ew${what ? ` ${what}` : ''}.\n\nJoin the meeting (sign in with your Cash.ew login):\n${d.link}\n\nThe link only opens this meeting: it gives access to nothing else on your account. If you did not expect this invitation, ignore this message.\n\n— The Cash.ew team`,
    links: [d.link],
    html: shell(
      origin,
      'Convite para uma reunião',
      `${h('Você foi convidado para uma reunião')}
      ${p(`<b>${esc(d.hostName)}</b> convidou você para uma reunião por vídeo na Cash.ew${esc(ptWhat)}. Entre com o seu login da Cash.ew.`, '16px')}
      ${button(d.link, 'Entrar na reunião')}
      ${p('O link só abre esta reunião: não dá acesso a mais nada na sua conta. Se você não esperava este convite, ignore esta mensagem.', '20px')}
      <hr style="border:0;border-top:1px solid #e5e5e5;margin:0 0 16px;">
      ${h('You are invited to a meeting')}
      ${p(`<b>${esc(d.hostName)}</b> invited you to a video meeting on Cash.ew${what ? ` ${esc(what)}` : ''}. Sign in with your Cash.ew login.`, '16px')}
      ${button(d.link, 'Join the meeting')}
      ${p('The link only opens this meeting: it gives access to nothing else on your account. If you did not expect this invitation, ignore this message.', '0')}`,
      { lang: 'pt-BR' },
    ),
  };
};
