import type { Db } from '../../../db/client.js';
import { sha256 } from '../../../lib/crypto.js';
import { clientKey } from '../../../lib/client-key.js';

/**
 * Password-guess budgets of the staff console (AUDIT-HTTP-05, -08).
 *
 * A single counter per e-mail address lets ANYONE who knows a member's address lock that member out (5 wrong passwords, then 15 minutes, doubling up
 * to 24 hours), from anywhere, again and again. So the counters are split:
 *
 *  - one per (address, client network): 5 wrong guesses lock THAT network only. A stranger locks himself out, not the member, who keeps signing in
 *    from the network he usually uses;
 *  - one shared ceiling per address (40 wrong guesses in 15 minutes from anywhere): when it trips, networks the member has NOT signed in from before
 *    are refused for a while, while the networks of his earlier sessions are exempt. This keeps an attacker with many addresses from guessing for ever;
 *  - the authenticator-code failures keep their own address-wide lock (`staffKey`): they need a correct password first, so a stranger cannot cause them.
 *
 * Every counter of one address shares a `subject`, so `npm run admin:reset` clears all of them with one statement.
 */

const normalise = (email: string) => email.trim().toLowerCase();

/** Groups every password counter of an address (what `resetSubject` clears). */
export const staffPasswordSubject = (email: string) => sha256(`staff-pw-subject:${normalise(email)}`);
export const staffBucketKey = (email: string, ip: string) => sha256(`staff-pw:${normalise(email)}:${clientKey(ip)}`);
export const staffSharedKey = (email: string) => sha256(`staff-pw-shared:${normalise(email)}`);
/** The wrong-current-password budget of a signed-in member changing the password. */
export const staffChangeKey = (staffId: string) => sha256(`staff-pw-change:${staffId}`);

/** Wrong passwords tolerated from the shared ceiling before unfamiliar networks are refused. */
export const SHARED_CEILING = 40;
const KNOWN_WINDOW_MS = 30 * 86_400_000;

/** Has this member signed in from this client network during the last 30 days? */
export async function isKnownNetwork(db: Db, staffId: string, ip: string): Promise<boolean> {
  const rows = await db.all<{ ip: string | null }>(
    'SELECT DISTINCT ip FROM staff_sessions WHERE staff_id = ? AND created_at > ? AND ip IS NOT NULL LIMIT 50',
    staffId,
    new Date(Date.now() - KNOWN_WINDOW_MS).toISOString(),
  );
  const mine = clientKey(ip);
  return rows.some((r) => r.ip !== null && clientKey(r.ip) === mine);
}
