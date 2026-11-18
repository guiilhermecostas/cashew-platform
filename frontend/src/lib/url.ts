/** Absolute http(s) link for a checkout page; relative paths are resolved against this origin. Anything else (javascript:, data:…) is rejected. */
export function checkoutHref(url: string): string | null {
  try {
    const u = new URL(url, window.location.origin);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}
