/**
 * Country flags as SVG files served from OUR origin (the `flag-icons` package, MIT) — no CDN, no emoji (Windows does not
 * draw flag emoji) and nothing to allow in the CSP beyond `img-src 'self'`. Each flag is its own asset (never inlined, see
 * vite.config.ts) and is requested lazily, only when its row scrolls into view.
 */
const files = import.meta.glob('../../../node_modules/flag-icons/flags/4x3/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const byCode = new Map<string, string>(
  Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -4).toUpperCase(), url]),
);

/** URL of the flag for an ISO-3166-1 alpha-2 code, or null when we have none. */
export const flagUrl = (code: string): string | null => byCode.get(code.toUpperCase()) ?? null;
