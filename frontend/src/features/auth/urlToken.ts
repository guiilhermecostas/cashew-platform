/**
 * The one-time token of a link in an e-mail (password reset, e-mail verification).
 *
 * New links carry it in the URL FRAGMENT (`/reset-password#token=…`): a fragment is never sent to a server, so it cannot end up in an edge, proxy or
 * CDN access log, in a Referer header or in a monitoring tool (AUDIT-HTTP-16). Links sent before this change used `?token=…`; they keep working for
 * one release. The page reads the token into memory and removes it from the address bar right away.
 */
export function tokenFromLocation(hash: string, search: URLSearchParams): string | null {
  const fromHash = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return fromHash || search.get('token') || null;
}
