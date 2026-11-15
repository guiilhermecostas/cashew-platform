import type { FastifyInstance } from 'fastify';
import { SUPPORT_EMAIL } from '@cashew/shared';
import type { Env } from '../config/env.js';

/**
 * `GET /.well-known/security.txt` (RFC 9116): where a researcher reports a vulnerability. It is an explicit route because the static server refuses
 * dotfiles and dot-directories by design. The contact is SECURITY_CONTACT (an e-mail address or an https URL), the support address until the
 * owner sets one. `Expires` is always one year ahead of the request (rounded to the day): the file never goes stale on its own, so keeping the
 * contact correct is the owner's job, which docs/runbooks/hardening-checklist.md lists.
 */
export function securityTxt(env: Pick<Env, 'SECURITY_CONTACT' | 'origins'>, now: Date = new Date()): string {
  const raw = (env.SECURITY_CONTACT ?? SUPPORT_EMAIL).trim();
  const contact = /^https:\/\//i.test(raw) ? raw : `mailto:${raw.replace(/^mailto:/i, '')}`;
  const expires = new Date(Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate())).toISOString();
  const canonical = `${env.origins[0] ?? ''}/.well-known/security.txt`;
  return [
    `Contact: ${contact}`,
    `Expires: ${expires}`,
    'Preferred-Languages: en, pt',
    ...(canonical.startsWith('https://') ? [`Canonical: ${canonical}`] : []),
    '',
  ].join('\n');
}

export async function securityTxtRoutes(app: FastifyInstance, opts: { env: Env }): Promise<void> {
  const route = { config: { rateLimit: { max: opts.env.isTest ? 30_000 : 60, timeWindow: '1 minute' } }, logLevel: 'silent' as const };
  const send = async (_req: unknown, reply: import('fastify').FastifyReply) =>
    reply.type('text/plain; charset=utf-8').header('cache-control', 'public, max-age=3600').send(securityTxt(opts.env));
  app.get('/.well-known/security.txt', route, send);
  app.get('/security.txt', route, send); // the legacy location some scanners still ask for
}
