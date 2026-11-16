import { WEBHOOK_LIMITS } from '@cashew/shared';

/**
 * What is kept of the answer of a receiving server (ADR-0027). It is a THIRD PARTY's text: whatever it says is stored and shown to the merchant as plain
 * text, so it is cut, cleaned and never interpreted.
 *  - at most `WEBHOOK_LIMITS.responseBodyMaxChars` characters (counted in characters, so a multi-byte character is never split);
 *  - only TEXT: a declared type that is not text (an image, a compressed stream, a PDF) or a body with NUL bytes is not stored, only its type;
 *  - NUL and other control characters, and the bidirectional overrides that can make text read differently from how it is stored, are removed;
 *  - the headers kept are the content type and, for a redirect, where it points (cut), nothing else: no cookies, no tokens, no server banners.
 */
export interface StoredResponse {
  contentType: string | null;
  location: string | null;
  body: string | null;
  truncated: boolean;
}

/** How many bytes of the answer are read at most before the connection is dropped. */
export const MAX_RESPONSE_READ_BYTES = 4096;

const TEXT_TYPE = /^(text\/|application\/(json|xml|x-www-form-urlencoded|javascript|problem\+json)|application\/[\w.+-]*\+(json|xml))/i;
// C0 controls except tab, line feed and carriage return; DEL; C1 controls; line/paragraph separators; bidirectional embeddings, overrides and isolates.
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u{2028}\u{2029}\u{202A}-\u{202E}\u{2066}-\u{2069}\u{FEFF}]/gu;

const oneLine = (v: string | string[] | undefined, max: number): string | null => {
  const first = Array.isArray(v) ? v[0] : v;
  if (!first) return null;
  const clean = first
    .replace(UNSAFE, '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  return clean ? [...clean].slice(0, max).join('') : null;
};

/** `received` = the first bytes of the body (at most `MAX_RESPONSE_READ_BYTES`); `moreExists` = the server had more than that. */
export function summariseResponse(
  headers: { 'content-type'?: string | string[] | undefined; location?: string | string[] | undefined },
  received: Buffer,
  moreExists: boolean,
): StoredResponse {
  const contentType = oneLine(headers['content-type'], 200);
  const location = oneLine(headers.location, 500);
  const textual = contentType ? TEXT_TYPE.test(contentType) : !received.includes(0);
  if (received.length === 0 || !textual || received.includes(0)) return { contentType, location, body: null, truncated: false };
  const text = received.toString('utf8').replace(UNSAFE, '');
  const chars = [...text];
  const cut = chars.length > WEBHOOK_LIMITS.responseBodyMaxChars;
  const body = (cut ? chars.slice(0, WEBHOOK_LIMITS.responseBodyMaxChars).join('') : text).replace(/�+$/u, '');
  return { contentType, location, body: body.length > 0 ? body : null, truncated: cut || moreExists };
}
