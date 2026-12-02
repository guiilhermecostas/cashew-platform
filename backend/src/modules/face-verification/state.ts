import {
  ADMIN_FACE_NONE,
  FACE_COUNTRY,
  FACE_LIMITS,
  FACE_NOT_REQUIRED,
  FaceMetaStoredSchema,
  type AdminFaceDto,
  type FaceMetaStored,
  type FaceState,
  type FaceStatus,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError } from '../../lib/errors.js';
import type { AccountRow } from '../../lib/session.js';

/**
 * What a face verification IS, as the merchant's and the staff's screens read it (ADR-0031). Kept apart from the sending and the recording (./service.ts)
 * because the KYC service and the staff console need only this much, and must not pull the file code in with it.
 */
export const iso = (ms: number) => new Date(ms).toISOString();
export const at = (s: string) => Date.parse(s);

export interface FaceRow {
  id: string;
  account_id: string;
  user_id: string;
  /** `kyc`: the application's own verification (ADR-0031). `recheck`: asked for by staff on an approved account (ADR-0036). */
  purpose: 'kyc' | 'recheck';
  email_masked: string;
  token_hash: string;
  status: 'sent' | 'opened' | 'recorded' | 'superseded';
  created_at: string;
  expires_at: string;
  opened_at: string | null;
  recorded_at: string | null;
  consent_at: string | null;
  video_mime: string | null;
  video_size: number | null;
  video_storage_key: string | null;
  video_dek_enc: string | null;
  meta_json: string | null;
  erased_at: string | null;
}
export const COLUMNS =
  'id, account_id, user_id, purpose, email_masked, token_hash, status, created_at, expires_at, opened_at, recorded_at, consent_at, video_mime, video_size, video_storage_key, video_dek_enc, meta_json, erased_at';

export type FaceAccount = Pick<AccountRow, 'id' | 'kyc_country' | 'kyc_status' | 'kyc_submitted_at'>;

/** The feature exists only when it is switched on (FACE_VERIFICATION) and only for Brazilian applications. Anything else behaves exactly as before. */
export const faceRequiredFor = (ctx: Ctx, a: Pick<AccountRow, 'kyc_country'>): boolean =>
  ctx.env.faceVerification && a.kyc_country === FACE_COUNTRY;

/** The rows of the CURRENT application (sent since it was submitted), newest first. A rejection and a new submission start over. */
export async function rowsOfApplication(ctx: Ctx, a: FaceAccount): Promise<FaceRow[]> {
  return a.kyc_submitted_at
    ? ctx.db.all<FaceRow>(
        `SELECT ${COLUMNS} FROM face_verifications WHERE account_id = ? AND created_at >= ? ORDER BY created_at DESC, id DESC`,
        a.id,
        a.kyc_submitted_at,
      )
    : [];
}

/** What a link is, right now. A superseded link behaves like an expired one: a new e-mail is needed. */
export const effectiveStatus = (r: Pick<FaceRow, 'status' | 'expires_at'>, now: number): Exclude<FaceStatus, 'none'> =>
  r.status === 'recorded' ? 'recorded' : r.status === 'superseded' || at(r.expires_at) <= now ? 'expired' : r.status;

// ── what the merchant sees ──────────────────────────────────────────────────────────────────────────────────────────
export async function faceStateOf(ctx: Ctx, a: FaceAccount, now = Date.now()): Promise<FaceState> {
  if (!faceRequiredFor(ctx, a)) return FACE_NOT_REQUIRED;
  const none: FaceState = { ...FACE_NOT_REQUIRED, required: true };
  if (a.kyc_status === 'not_started' || a.kyc_status === 'in_progress') return none; // nothing is sent before the application is submitted
  const r = (await rowsOfApplication(ctx, a))[0];
  if (!r) return none;
  const status = effectiveStatus(r, now);
  const next = at(r.created_at) + FACE_LIMITS.resendCooldownSeconds * 1000;
  return {
    required: true,
    status,
    emailMasked: r.email_masked,
    sentAt: r.created_at,
    expiresAt: r.expires_at,
    recordedAt: r.recorded_at,
    resendAvailableAt: status !== 'recorded' && next > now ? iso(next) : null,
  };
}

// ── what staff see ──────────────────────────────────────────────────────────────────────────────────────────────────
const NOT_REQUIRED_ADMIN: AdminFaceDto = ADMIN_FACE_NONE;

/** The timings the page sent; null when the row has none or they are unreadable. */
function metaOf(r: Pick<FaceRow, 'meta_json'>): FaceMetaStored | null {
  if (!r.meta_json) return null;
  try {
    const m = FaceMetaStoredSchema.safeParse(JSON.parse(r.meta_json));
    return m.success ? m.data : null;
  } catch {
    return null;
  }
}

export async function adminFaceOf(ctx: Ctx, a: FaceAccount, now = Date.now()): Promise<AdminFaceDto> {
  if (a.kyc_country !== FACE_COUNTRY) return NOT_REQUIRED_ADMIN;
  const required = ctx.env.faceVerification;
  const rows = await rowsOfApplication(ctx, a);
  const r = rows[0];
  if (!r) return { ...NOT_REQUIRED_ADMIN, required };
  const meta = r.status === 'recorded' && !r.erased_at ? metaOf(r) : null;
  return {
    required,
    status: effectiveStatus(r, now),
    emailMasked: r.email_masked,
    sentAt: r.created_at,
    openedAt: r.opened_at,
    recordedAt: r.recorded_at,
    expiresAt: r.expires_at,
    sends: rows.length,
    video:
      meta && r.video_mime && r.video_size !== null
        ? {
            mime: r.video_mime,
            sizeBytes: Number(r.video_size),
            durationMs: meta.durationMs,
            steps: meta.steps.map(({ step, startMs, endMs }) => ({ step, startMs, endMs })),
          }
        : null,
  };
}

/** The recording staff can watch for this application: the latest one that was recorded and not erased. */
export async function recordedVideoOf(
  ctx: Ctx,
  accountId: string,
): Promise<(FaceRow & { video_storage_key: string; video_dek_enc: string }) | null> {
  const r = await ctx.db.one<FaceRow>(
    `SELECT ${COLUMNS} FROM face_verifications WHERE account_id = ? AND status = 'recorded' AND erased_at IS NULL ORDER BY created_at DESC LIMIT 1`,
    accountId,
  );
  return r && r.video_storage_key && r.video_dek_enc ? (r as FaceRow & { video_storage_key: string; video_dek_enc: string }) : null;
}

/** Approving a Brazilian application needs the recording (when the feature is on). Rejecting never does. */
export async function assertFaceRecorded(ctx: Ctx, a: FaceAccount): Promise<void> {
  if (!faceRequiredFor(ctx, a)) return;
  const r = (await rowsOfApplication(ctx, a))[0];
  if (!r || r.status !== 'recorded') throw new AppError('face_required', 'The face verification has not been recorded yet.', 409);
}

/** Ends every live link of the account (a rejection: a link must not outlive the decision). Runs inside the caller's transaction. */
export async function supersedeLiveLinks(ctx: Ctx, accountId: string): Promise<void> {
  await ctx.db.run("UPDATE face_verifications SET status = 'superseded' WHERE account_id = ? AND status IN ('sent','opened')", accountId);
}
