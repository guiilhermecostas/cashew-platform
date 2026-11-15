import type { FastifyInstance } from 'fastify';
import { MarketingPreferenceSchema, UnsubscribeRequestSchema } from '@cashew/shared';
import { AppError, parse } from '../../lib/errors.js';
import { actorOf, requireAuth } from '../../plugins/guards.js';
import { userOfUnsubscribeToken } from './tokens.js';

/** Opted in = an opt-in that is newer than any opt-out. */
const OPTED_IN = 'marketing_opt_in_at IS NOT NULL AND (marketing_opt_out_at IS NULL OR marketing_opt_out_at < marketing_opt_in_at)';

/**
 * Consent to marketing e-mail (ADR-0021): the signed-in preference (Settings) and the unsubscribe that works WITHOUT signing in.
 * Full paths are declared here (like the payments routes): two live under /api, one-click lives outside it because a mail provider POSTs it with
 * no cookies and no Origin header.
 */
export async function consentRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { db, audit, env } = ctx;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  const optOut = async (userId: string, via: 'link' | 'one_click', req: Parameters<typeof actorOf>[0]) => {
    const r = await db.run(`UPDATE users SET marketing_opt_out_at = ? WHERE id = ? AND ${OPTED_IN}`, new Date().toISOString(), userId);
    // The same answer whether or not anything changed (and whether or not the user still exists): the page leaks nothing about the address.
    if (r.changes === 1) await audit.record('user.marketing_unsubscribed', { ...actorOf(req), userId }, { via });
  };

  app.get('/api/account/marketing', { preHandler: requireAuth, config: lim(60, '1 minute') }, async (req) => {
    const u = await db.one<{ opted: boolean }>(`SELECT (${OPTED_IN}) AS opted FROM users WHERE id = ?`, req.auth!.user.id);
    return { optIn: !!u?.opted };
  });

  app.put('/api/account/marketing', { preHandler: requireAuth, bodyLimit: 1024, config: lim(20, '1 hour') }, async (req) => {
    const { optIn } = parse(MarketingPreferenceSchema, req.body);
    const now = new Date().toISOString();
    if (optIn) await db.run('UPDATE users SET marketing_opt_in_at = ? WHERE id = ?', now, req.auth!.user.id);
    else await db.run(`UPDATE users SET marketing_opt_out_at = ? WHERE id = ? AND ${OPTED_IN}`, now, req.auth!.user.id);
    await audit.record('user.marketing_preference', actorOf(req), { optIn });
    return { optIn };
  });

  // The page behind the link in the e-mail (the web app's /unsubscribe) confirms with this call.
  app.post('/api/marketing/unsubscribe', { config: { csrf: 'origin-only', ...lim(30, '1 hour') }, bodyLimit: 1024 }, async (req) => {
    const { token } = parse(UnsubscribeRequestSchema, req.body);
    const userId = userOfUnsubscribeToken(env, token);
    if (!userId) throw new AppError('token_invalid', 'This unsubscribe link is not valid.', 400);
    await optOut(userId, 'link', req);
    return { ok: true };
  });

  // RFC 8058 one-click: the mail provider POSTs `List-Unsubscribe=One-Click` to the URL of the List-Unsubscribe header.
  await app.register(async (scope) => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 1024 }, (_req, body, done) =>
      done(null, body),
    );
    scope.post('/unsubscribe/one-click', { config: lim(120, '1 hour'), bodyLimit: 1024 }, async (req, reply) => {
      const token = (req.query as { token?: unknown }).token;
      const userId = typeof token === 'string' ? userOfUnsubscribeToken(env, token) : null;
      if (!userId) return reply.status(400).type('text/plain').send('Invalid link');
      await optOut(userId, 'one_click', req);
      return reply.status(200).type('text/plain').send('Unsubscribed');
    });
  });
}
