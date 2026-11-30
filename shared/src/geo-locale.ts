import { z } from 'zod';

/**
 * The language a first-time visitor is shown, chosen by the country of their IP address (ADR-0033). One rule, in one place, used by the server (which answers),
 * the web app (which asks) and the tests: a visitor in BRAZIL gets Brazilian Portuguese; a visitor in ANY OTHER country gets English; a visitor whose country
 * cannot be told (a private or unknown address, a proxy that hides it) gets `null`, and the app falls back to the browser's language. A language the person
 * chose themselves always wins over this (the app stores it): this is only the starting point.
 */
export const GEO_HOME_COUNTRY = 'BR';
export const GEO_LOCALES = ['en', 'pt-BR'] as const;
export type GeoLocale = (typeof GEO_LOCALES)[number];
/** The language of the home country, and of every other country. */
export const GEO_HOME_LOCALE: GeoLocale = 'pt-BR';
export const GEO_OTHER_LOCALE: GeoLocale = 'en';

/** `GET /api/geo/locale`: nothing but the language. No country, no address, nothing that identifies the visitor. */
export const GeoLocaleResponseSchema = z.object({ locale: z.enum(GEO_LOCALES).nullable() }).strict();
export type GeoLocaleResponse = z.infer<typeof GeoLocaleResponseSchema>;

/** The addresses the countries of a proxy header may carry that tell nothing: unknown (`XX`) and Tor (`T1`). */
const NO_COUNTRY = new Set(['XX', 'T1']);

/** A two-letter country code (any case) as an upper-case code, or null for anything else (empty, longer, digits, a placeholder such as `XX`). */
export function normaliseCountry(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) && !NO_COUNTRY.has(code) ? code : null;
}

/** Brazil → Brazilian Portuguese, any other known country → English, no country → null. */
export function localeForCountry(country: unknown): GeoLocale | null {
  const code = normaliseCountry(country);
  if (!code) return null;
  return code === GEO_HOME_COUNTRY ? GEO_HOME_LOCALE : GEO_OTHER_LOCALE;
}
