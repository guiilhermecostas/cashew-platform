import { FACE_COUNTRY, type AdminPendingDto, type AdminPendingFilter } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';

/**
 * What a Brazilian account still owes (face verification, authenticator), as SQL, so the merchants list can filter on it in the database and the keyset
 * pagination stays exact (no post-filtering). The meaning of "face pending" is the one in ../face-verification/state.ts (`faceStateOf`/`effectiveStatus`),
 * written once more here because it must run for many accounts in one query:
 *   (the application is under review, or an approved account owes a re-verification, ADR-0036) AND the latest verification of THIS submission (created since `kyc_submitted_at`) is not recorded.
 * Accounts approved before the feature existed, other countries and applications that are not under review are never pending; nor is anything when the
 * feature is off (nothing was asked of anybody). Joins alias `a` (accounts) and `o` (the owner, OWNER_JOIN in ./query.ts).
 *
 * Cost: one LATERAL lookup per BRAZILIAN account under review (index `idx_face_account (account_id, created_at DESC)`, a handful of rows per account); every
 * other row skips it. The 2FA test is a column of the owner row the list already reads. No migration needed for the filter itself.
 */
/** Owes a verification: the application is under review, or an approved account was asked for a new recording and has not made it yet (ADR-0036). */
const OWES = `(a.kyc_status = 'pending_review' OR (a.kyc_status = 'approved' AND a.face_hold_at IS NOT NULL))`;

export interface PendingRow {
  face_state: AdminPendingDto['face'];
  /** The owner has no authenticator AND the account is Brazilian. */
  mfa_pending: boolean;
}
/** Selected columns (after `FACE_JOIN`). */
export const PENDING_COLUMNS = `fs.state AS face_state, (a.kyc_country = '${FACE_COUNTRY}' AND o.mfa_enabled_at IS NULL) AS mfa_pending`;

/**
 * The join, and its (single) parameter: the instant "expired" is read against (ISO text compares like time: the columns are checked to a fixed format).
 * With the feature off nothing is joined: the state is NULL for everybody.
 */
export function faceJoin(ctx: Ctx, now = new Date()): { sql: string; params: string[] } {
  if (!ctx.env.faceVerification) return { sql: 'CROSS JOIN LATERAL (SELECT NULL::text AS state) fs', params: [] };
  return {
    sql: `LEFT JOIN LATERAL (
    SELECT v.status, v.expires_at FROM face_verifications v
     WHERE a.kyc_country = '${FACE_COUNTRY}' AND ${OWES} AND a.kyc_submitted_at IS NOT NULL
       AND v.account_id = a.id AND v.created_at >= a.kyc_submitted_at
     ORDER BY v.created_at DESC, v.id DESC LIMIT 1
  ) f ON true
  CROSS JOIN LATERAL (SELECT CASE WHEN a.kyc_country = '${FACE_COUNTRY}' AND ${OWES} THEN
      CASE WHEN f.status IS NULL THEN 'not_sent'
           WHEN f.status = 'recorded' THEN NULL
           WHEN f.status = 'superseded' OR f.expires_at <= ? THEN 'expired'
           ELSE f.status END
    END AS state) fs`,
    params: [now.toISOString()],
  };
}

/** The condition of the list's `pending` filter (no parameters). */
export const pendingCondition = (filter: AdminPendingFilter): string => {
  const face = 'fs.state IS NOT NULL';
  const mfa = `(a.kyc_country = '${FACE_COUNTRY}' AND o.mfa_enabled_at IS NULL)`;
  return filter === 'face' ? face : filter === 'mfa' ? mfa : `(${face} OR ${mfa})`;
};

export const toPendingDto = (r: PendingRow): AdminPendingDto => ({ face: r.face_state, mfa: !!r.mfa_pending });
