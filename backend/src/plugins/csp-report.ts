import type { FastifyInstance } from 'fastify';
import type { Env } from '../config/env.js';

/**
 * Receives Content-Security-Policy violation reports from browsers (`report-uri` / `report-to` in the CSP header) at POST /csp-report.
 *
 * It lives outside `/api` on purpose: browsers send reports without the cookies or the Origin / CSRF token the API requires, and it needs none of
 * them: it authenticates nothing and changes nothing. In return it is as small as it can be:
 *  - the body is capped at 8 KB and only parsed for the two report content types; an invalid body is ignored (still 204);
 *  - rate limited per client network (30 a minute): a flood of fake reports costs the log, never the application;
 *  - what is logged is the DIRECTIVE and the origin of the blocked resource: no query strings, paths, fragments, referrers or user agents (they can
 *    carry tokens or personal data), and every value is cut to a short length.
 * The answer is always 204 with no body.
 */
const MAX_BODY = 8 * 1024;

/** Keeps an origin (or a scheme such as `inline` / `eval`): the path, query and fragment of a URL are dropped. */
export function originOnly(v: unknown): string {
  if (typeof v !== 'string' || !v) return '';
  try {
    const u = new URL(v);
    return u.origin === 'null' ? u.protocol.slice(0, 16) : u.origin.slice(0, 120);
  } catch {
    return v.replace(/[^A-Za-z0-9:_.-]/g, '').slice(0, 24); // 'inline', 'eval', 'data', …
  }
}
const word = (v: unknown) => (typeof v === 'string' ? v.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) : '');

export async function cspReportRoutes(app: FastifyInstance, opts: { env: Env }): Promise<void> {
  const { env } = opts;
  for (const type of ['application/csp-report', 'application/reports+json'])
    app.addContentTypeParser(type, { parseAs: 'buffer', bodyLimit: MAX_BODY }, (_req, body, done) => {
      try {
        done(null, JSON.parse((body as Buffer).toString('utf8')));
      } catch {
        done(null, null); // a malformed report is ignored, not an error
      }
    });

  app.post(
    '/csp-report',
    { bodyLimit: MAX_BODY, config: { rateLimit: { max: env.isTest ? 30_000 : 30, timeWindow: '1 minute' } }, logLevel: 'silent' },
    async (req, reply) => {
      const b = req.body as unknown;
      // legacy `report-uri`: { "csp-report": {...} }; Reporting API: [ { type: 'csp-violation', body: {...} } ]
      const items: unknown[] = Array.isArray(b) ? b.slice(0, 5) : [b];
      for (const it of items) {
        const r = (it as { 'csp-report'?: Record<string, unknown>; body?: Record<string, unknown> } | null) ?? {};
        const body = r['csp-report'] ?? r.body;
        if (!body || typeof body !== 'object') continue;
        app.log.warn(
          {
            csp: {
              directive: word(
                body['effective-directive'] ?? body['violated-directive'] ?? body.effectiveDirective ?? body.violatedDirective,
              ),
              blocked: originOnly(body['blocked-uri'] ?? body.blockedURL ?? body.blockedUri),
              document: originOnly(body['document-uri'] ?? body.documentURL ?? body.documentUri),
            },
          },
          'content security policy violation',
        );
      }
      return reply.status(204).send();
    },
  );
}
