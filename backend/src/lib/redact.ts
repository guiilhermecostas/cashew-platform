/** Safe-to-log form of a credential: the (non-secret) prefix and the last 4 characters, e.g. `sk_live_…a1b2`. Never log the key itself. */
export function maskKey(key: string | undefined | null): string {
  if (!key) return '(not set)';
  const m = /^((?:sk|pk|rk|whsec)(?:_(?:test|live))?_)/.exec(key);
  return `${m?.[1] ?? ''}…${key.slice(-4)}`;
}

/**
 * Request URL as it may be written to logs: the value of the payment search (`q=`) is replaced, because people search by customer e-mail
 * address. Everything else in the URL is kept, so requests stay traceable.
 */
export const redactSearchUrl = (url: string): string => url.replace(/([?&]q=)[^&#]*/g, '$1[redacted]');

/** Query parameters that are harmless to log. Every other value is replaced: tokens, codes and e-mail addresses travel in query strings too. */
const SAFE_QUERY_KEYS = new Set([
  'limit',
  'mode',
  'currency',
  'status',
  'from',
  'to',
  'page',
  'range',
  'days',
  'type',
  'sort',
  'order',
  'method',
]);

/**
 * The request URL as it may be written to logs. Path and parameter names are kept (requests stay traceable); the VALUE of every query
 * parameter is replaced unless the name is on a short allow-list. This matters for the web app's own links: `/reset-password?token=...`
 * and `/verify-email?token=...` are requests to this server too.
 */
export function redactUrl(url: string): string {
  const hash = url.indexOf('#');
  const noHash = hash === -1 ? url : url.slice(0, hash);
  const q = noHash.indexOf('?');
  if (q === -1) return noHash;
  const params = noHash
    .slice(q + 1)
    .split('&')
    .filter(Boolean)
    .map((pair) => {
      const eq = pair.indexOf('=');
      if (eq === -1) return pair;
      const key = pair.slice(0, eq);
      return SAFE_QUERY_KEYS.has(key.toLowerCase()) ? pair : `${key}=[redacted]`;
    });
  return params.length ? `${noHash.slice(0, q)}?${params.join('&')}` : noHash.slice(0, q);
}

/**
 * A log-safe description of an error: name, code and a shortened message with connection strings (user:password@host) and e-mail
 * addresses removed. The stack is kept (file names and line numbers only). Never pass an error to a logger as-is where its message could
 * carry request data.
 */
export function describeError(err: unknown): { name: string; code?: string; message: string; stack?: string } {
  const e = (err instanceof Error ? err : new Error(String(err))) as Error & { code?: unknown };
  const clean = (s: string) =>
    s
      .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s/@]*@/gi, (m) => `${m.slice(0, m.indexOf('://') + 3)}[redacted]@`)
      .replace(/[^\s<>"',;()]+@[^\s<>"',;()]+/g, '[address]')
      .slice(0, 500);
  return {
    name: e.name,
    ...(typeof e.code === 'string' ? { code: e.code } : {}),
    message: clean(e.message),
    ...(e.stack ? { stack: e.stack.split('\n').slice(0, 12).map(clean).join('\n') } : {}),
  };
}
