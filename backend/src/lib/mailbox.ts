import { z } from 'zod';

/**
 * Parsing and masking of e-mail addresses used by the mailer and by env validation.
 * Everything that ends up in a mail header goes through `assertHeaderSafe`: a CR or LF (or any other control character) in a
 * subject or an address is the classic way to inject extra headers or recipients, so it is rejected, never "cleaned".
 */

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;
const emailSchema = z.string().email().max(254);

export class HeaderInjectionError extends Error {
  constructor(what: string) {
    super(`${what} contains a control character (CR/LF are not allowed in mail headers)`);
    this.name = 'HeaderInjectionError';
  }
}

/** Throws when `value` could break out of its header (any control character, including CR, LF, NUL and Unicode line separators). */
export function assertHeaderSafe(what: string, value: string): void {
  if (CONTROL.test(value)) throw new HeaderInjectionError(what);
}

export interface Mailbox {
  /** Display name, if any (never contains control characters or angle brackets). */
  name?: string;
  address: string;
}

/** Accepts `user@host` or `Display Name <user@host>`. Returns null for anything else (including header-injection attempts). */
export function parseMailbox(input: string): Mailbox | null {
  const raw = input.trim();
  if (!raw || CONTROL.test(raw)) return null;
  const m = /^(?:(.*?)\s*<([^<>]+)>)$/.exec(raw);
  const address = (m ? m[2]! : raw).trim();
  const name = m ? m[1]!.trim().replace(/^"(.*)"$/, '$1') : undefined;
  if (!emailSchema.safeParse(address).success) return null;
  if (name && /[<>"\\]/.test(name)) return null;
  return { ...(name ? { name } : {}), address };
}

/** `a***@example.com`: enough to recognise a mailbox in a support case, never enough to write to it. */
export function maskEmail(address: string): string {
  const at = address.lastIndexOf('@');
  if (at < 1) return '***';
  return `${address[0]}***${address.slice(at)}`;
}

/** Domain part of an address (used for the Message-ID so it matches the sender domain). */
export const domainOf = (address: string): string => address.slice(address.lastIndexOf('@') + 1).toLowerCase();

/** Removes anything that looks like an e-mail address from a string (provider error texts often echo the recipient). */
export const stripEmails = (s: string): string => s.replace(/[^\s<>"',;()]+@[^\s<>"',;()]+/g, '[address]');
