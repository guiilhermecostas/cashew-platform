import type {
  AdminListVerificationsQuery,
  AdminVerificationDetailDto,
  AdminVerificationItemDto,
  BusinessType,
  KycStatus,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { decryptField } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { checklistOf, DOC_COLUMNS, documentName, kindLabelOf, rulesOf, toDocumentDto, type DocRow } from '../kyc/requirements.js';
import { adminFaceOf, assertFaceRecorded, supersedeLiveLinks } from '../face-verification/state.js';
import { approveKyc, rejectKyc } from '../kyc/service.js';
import { listPayoutAccountsOf } from './payout-accounts.js';
import { ACCOUNT_ID, fullName, keyset, likeContains, OWNER_COLUMNS, OWNER_JOIN, pageBy, toOwnerDto, type OwnerRow } from './query.js';

interface Row extends OwnerRow {
  id: string;
  kyc_status: KycStatus;
  kyc_business_type: BusinessType | null;
  kyc_country: string | null;
  kyc_submitted_at: string | null;
  kyc_reviewed_at: string | null;
  kyc_rejection_reason: string | null;
  kyc_details_enc: string | null;
  created_at: string;
}

const COLUMNS = `a.id, a.kyc_status, a.kyc_business_type, a.kyc_country, a.kyc_submitted_at, a.kyc_reviewed_at, a.kyc_rejection_reason,
       a.kyc_details_enc, a.created_at, COALESCE(a.kyc_submitted_at, a.created_at) AS submitted_sort,
       COALESCE(a.kyc_reviewed_at, a.kyc_submitted_at, a.created_at) AS reviewed_sort, ${OWNER_COLUMNS}`;

const toItem = (r: Row): AdminVerificationItemDto => ({
  accountId: r.id,
  status: r.kyc_status,
  businessType: r.kyc_business_type,
  country: r.kyc_country,
  submittedAt: r.kyc_submitted_at,
  reviewedAt: r.kyc_reviewed_at,
  owner: { name: fullName(r), email: r.email },
});

/** `pending_review` is the queue (oldest submission first); every other status is history (latest decision first). */
export async function listVerifications(ctx: Ctx, q: AdminListVerificationsQuery) {
  const queue = q.status === 'pending_review';
  const sortExpr = queue ? 'COALESCE(a.kyc_submitted_at, a.created_at)' : 'COALESCE(a.kyc_reviewed_at, a.kyc_submitted_at, a.created_at)';
  const params: (string | number)[] = [q.status];
  let where = 'a.kyc_status = ?';
  if (q.q) {
    const like = likeContains(q.q);
    where += ` AND (a.id = ? OR lower(o.email) LIKE ? ESCAPE '\\' OR lower(o.first_name || ' ' || o.last_name) LIKE ? ESCAPE '\\')`;
    params.push(q.q, like, like);
  }
  const k = keyset(q.cursor, sortExpr, 'a.id', queue ? 'asc' : 'desc');
  where += k.clause;
  params.push(...k.params, q.limit + 1);
  const dir = queue ? 'ASC' : 'DESC';
  const rows = await ctx.db.all<Row & { submitted_sort: string; reviewed_sort: string }>(
    `SELECT ${COLUMNS} FROM accounts a ${OWNER_JOIN} WHERE ${where} ORDER BY ${sortExpr} ${dir}, a.id ${dir} LIMIT ?`,
    ...params,
  );
  const { page, nextCursor } = pageBy(rows, q.limit, (r) => ({ at: queue ? r.submitted_sort : r.reviewed_sort, id: r.id }));
  return { data: page.map(toItem), nextCursor };
}

async function loadRow(ctx: Ctx, accountId: string): Promise<Row> {
  if (!ACCOUNT_ID.test(accountId)) throw Errors.notFound('Application not found.');
  const r = await ctx.db.one<Row>(`SELECT ${COLUMNS} FROM accounts a ${OWNER_JOIN} WHERE a.id = ?`, accountId);
  if (!r) throw Errors.notFound('Application not found.');
  return r;
}

export const getVerificationItem = async (ctx: Ctx, accountId: string) => toItem(await loadRow(ctx, accountId));

/** The decrypted application. Calling this IS the sensitive read: the route audits it. Only plain values are passed on. */
export async function verificationDetail(ctx: Ctx, accountId: string): Promise<AdminVerificationDetailDto> {
  const r = await loadRow(ctx, accountId);
  let details: Record<string, string> | null = null;
  if (r.kyc_details_enc) {
    const full = JSON.parse(decryptField(ctx.env.encryptionKey, r.kyc_details_enc, `account:${r.id}:kyc`)) as Record<string, unknown>;
    details = {};
    for (const [k, v] of Object.entries(full)) if (typeof v === 'string' || typeof v === 'number') details[k] = String(v);
  }
  const documents = await ctx.db.all<DocRow & { mime: string }>(
    `SELECT ${DOC_COLUMNS}, mime FROM kyc_documents WHERE account_id = ? ORDER BY uploaded_at, id`,
    accountId,
  );
  const rules = rulesOf(r);
  return {
    ...toItem(r),
    rejectionReason: r.kyc_status === 'rejected' ? r.kyc_rejection_reason : null,
    details,
    documentChecklist: checklistOf(r, documents),
    documents: documents.map((d) => ({
      id: d.id,
      type: d.type,
      kind: d.kind,
      kindLabel: kindLabelOf(r, d.type, d.kind),
      side: d.side,
      counts: toDocumentDto(rules, d, ctx.env.encryptionKey).counts, // false: uploaded under other rules (the country or business type changed since)
      originalName: documentName(ctx.env.encryptionKey, d),
      mime: d.mime,
      sizeBytes: Number(d.size_bytes),
      uploadedAt: d.uploaded_at,
    })),
    payoutAccounts: await listPayoutAccountsOf(ctx, accountId),
    ownerDetail: toOwnerDto(r),
    face: await adminFaceOf(ctx, { id: r.id, kyc_country: r.kyc_country, kyc_status: r.kyc_status, kyc_submitted_at: r.kyc_submitted_at }),
  };
}

/** Approve. Already approved: nothing changes (no second e-mail). Anything that is not waiting for review: 409. */
export async function approveVerification(
  ctx: Ctx,
  accountId: string,
  staffId: string,
  /** Set when staff approve WITHOUT the face recording: the reason goes to the audit log (internal), and the open face link is ended. */
  withoutFace?: { reason: string },
): Promise<AdminVerificationItemDto> {
  const before = await loadRow(ctx, accountId);
  if (before.kyc_status !== 'approved' && before.kyc_status !== 'pending_review')
    throw new AppError('kyc_invalid_state', 'Only an application that is under review can be approved.', 409);
  // A Brazilian application also needs its face recording (ADR-0031). An approved one stays as it is (idempotent); rejecting never needs the recording.
  if (before.kyc_status === 'pending_review' && !withoutFace) await assertFaceRecorded(ctx, before);
  const changed = await approveKyc(
    ctx,
    accountId,
    'review',
    staffId,
    withoutFace ? { faceSkipped: true, faceSkipReason: withoutFace.reason } : {},
  );
  if (changed && withoutFace) await supersedeLiveLinks(ctx, accountId); // the e-mailed link must not outlive the decision
  const now = await loadRow(ctx, accountId);
  // Not changed AND not approved: a rejection was decided between the check and the update. Report it, never override it.
  if (!changed && now.kyc_status !== 'approved')
    throw new AppError('kyc_invalid_state', 'Only an application that is under review can be approved.', 409);
  return toItem(now);
}

export async function rejectVerification(ctx: Ctx, accountId: string, reason: string, staffId: string): Promise<AdminVerificationItemDto> {
  await loadRow(ctx, accountId);
  await rejectKyc(ctx, accountId, reason, 'review', staffId); // 409 unless it is waiting for review
  return toItem(await loadRow(ctx, accountId));
}
