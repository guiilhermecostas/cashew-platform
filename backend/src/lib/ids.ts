import { randomBytes } from 'node:crypto';
import { SALE_ID_ALPHABET, SALE_ID_PREFIX, SALE_ID_RANDOM_LENGTH } from '@cashew/shared';

/** Prefixed, unguessable identifiers: `usr_3f9c…`. 128 bits of randomness, URL-safe. */
export const newId = (
  prefix:
    | 'acct'
    | 'usr'
    | 'po'
    | 'key'
    | 'whk'
    | 'doc'
    | 'bank'
    | 'mail'
    | 'chal'
    | 'ref'
    | 'evt'
    | 'dlv'
    | 'stf'
    | 'fee'
    | 'ntf'
    | 'cmp'
    | 'mbw'
    | 'inv'
    | 'att'
    | 'cbk'
    | 'cbe'
    | 'rsv'
    | 'rse'
    | 'fv'
    | 'pxc'
    | 'rst'
    | 'psh',
): string => `${prefix}_${randomBytes(16).toString('base64url')}`;

/**
 * The id of a sale: `cashew_id_` + 15 random letters and digits (ADR-0046). Every symbol is equally likely: a byte that would favour the first symbols
 * (248 and above, which does not divide by 62) is thrown away and another is drawn, so the 89 bits are all there.
 */
export function newSaleId(): string {
  const base = SALE_ID_ALPHABET.length;
  const limit = 256 - (256 % base);
  let out = '';
  while (out.length < SALE_ID_RANDOM_LENGTH) {
    for (const b of randomBytes(SALE_ID_RANDOM_LENGTH * 2)) {
      if (b >= limit) continue;
      out += SALE_ID_ALPHABET[b % base];
      if (out.length === SALE_ID_RANDOM_LENGTH) break;
    }
  }
  return `${SALE_ID_PREFIX}${out}`;
}
