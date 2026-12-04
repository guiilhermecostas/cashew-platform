import { randomBytes } from 'node:crypto';

/** Prefixed, unguessable identifiers: `usr_3f9c…`. 128 bits of randomness, URL-safe. */
export const newId = (
  prefix:
    | 'acct'
    | 'usr'
    | 'pay'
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
