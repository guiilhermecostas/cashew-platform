import { GEO_HOME_LOCALE, GEO_OTHER_LOCALE, localeForCountry, normaliseCountry, type GeoLocale } from '@cashew/shared';
import { guessCountry } from '../../lib/geo/brazil.js';

/**
 * The language to start a first-time visitor in, by the country of their connection (ADR-0033). Two sources, in this order:
 *  1. the country header the platform in front of the app adds (`GEO_COUNTRY_HEADER`, `CF-IPCountry` by default), when it carries a real country;
 *  2. the server's own table of Brazilian address blocks, for the client address Fastify derived from TRUST_PROXY.
 * Brazil → `pt-BR`, any other country → `en`, nothing to go on → null (the web app then uses the browser's language). The address is read here and nowhere kept:
 * it is not stored, not logged and not returned.
 */
export interface LocaleDecision {
  locale: GeoLocale | null;
  /** Where the answer came from, for the debug log only (never in the response). */
  source: 'header' | 'table' | 'none';
}

export function visitorLocale(input: {
  headers: Readonly<Record<string, string | string[] | undefined>>;
  ip: string;
  countryHeader: string | null;
}): LocaleDecision {
  if (input.countryHeader) {
    const raw = input.headers[input.countryHeader];
    const country = normaliseCountry(Array.isArray(raw) ? raw[0] : raw);
    if (country) return { locale: localeForCountry(country), source: 'header' };
  }
  const guess = guessCountry(input.ip);
  if (guess === 'UNKNOWN') return { locale: null, source: 'none' };
  return { locale: guess === 'BR' ? GEO_HOME_LOCALE : GEO_OTHER_LOCALE, source: 'table' };
}
