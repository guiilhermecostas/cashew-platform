import { GeoLocaleResponseSchema } from '@cashew/shared';
import { geoLocale, isLocale, saveGeoLocale, storedLocale } from './locales';

/**
 * The language a FIRST-TIME visitor starts in, by the country of their connection (ADR-0033): Brazil → Brazilian Portuguese, any other country → English.
 * The country is worked out by OUR server (`GET /api/geo/locale`, same origin: no third party ever sees the visitor's address, nothing is added to the CSP).
 *
 * It only runs on the front door of the site, and only when nothing else has already decided the language:
 *  - the person chose a language themselves (saved by the language menu): that always wins, no request is made;
 *  - this tab already asked: the answer is reused (`sessionStorage`), so moving between pages never asks again.
 * It never throws and never makes the page wait for long: if the server is slow, answers something unexpected or cannot tell the country (a private address, a
 * proxy that hides it), the app simply starts in the browser's language, as it always did.
 */
export const GEO_ENTRY_PATHS: readonly string[] = ['/', '/welcome'];
export const GEO_TIMEOUT_MS = 1200;
const GEO_URL = '/api/geo/locale';

export async function primeGeoLocale(path: string, fetchFn: typeof fetch = (...a) => fetch(...a)): Promise<void> {
  if (!GEO_ENTRY_PATHS.includes(path) || storedLocale() || geoLocale()) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEO_TIMEOUT_MS);
  try {
    const res = await fetchFn(GEO_URL, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return;
    const parsed = GeoLocaleResponseSchema.safeParse(await res.json());
    if (parsed.success && parsed.data.locale && isLocale(parsed.data.locale)) saveGeoLocale(parsed.data.locale);
  } catch {
    /* offline, too slow, blocked: the browser's language it is */
  } finally {
    clearTimeout(timer);
  }
}
