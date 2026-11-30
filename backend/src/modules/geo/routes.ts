import type { FastifyInstance } from 'fastify';
import type { GeoLocaleResponse } from '@cashew/shared';
import { visitorLocale } from './locale.js';

/**
 * `GET /api/geo/locale` (public, no session, no cookie): which language to start a first-time visitor in, by the country of their connection (ADR-0033).
 * Answers `{ "locale": "pt-BR" | "en" | null }` and nothing else. Never cached (every API answer is `no-store`), rate limited per address, and the address itself
 * is neither stored nor logged (only the source of the answer, at debug level).
 */
export async function geoRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { env } = ctx;
  app.get(
    '/locale',
    { config: { rateLimit: { max: env.isTest ? 600_000 : 120, timeWindow: '1 minute' } } },
    async (req): Promise<GeoLocaleResponse> => {
      const decision = visitorLocale({ headers: req.headers, ip: req.ip, countryHeader: env.geoCountryHeader });
      req.log.debug({ source: decision.source, locale: decision.locale }, 'visitor locale');
      return { locale: decision.locale };
    },
  );
}
