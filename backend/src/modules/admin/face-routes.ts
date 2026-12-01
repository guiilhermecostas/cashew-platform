import type { FastifyInstance } from 'fastify';
import type { AdminFaceRecheckDto } from '@cashew/shared';
import { AppError, Errors } from '../../lib/errors.js';
import { adminFaceOf, recordedVideoOf, type FaceAccount } from '../face-verification/state.js';
import { cancelFaceRecheck, sendFaceLink } from '../face-verification/service.js';
import { parseRange, readVideo } from '../face-verification/video.js';
import { guard, staffActor, staffId } from './guards.js';
import { ACCOUNT_ID, idParam } from './query.js';

/**
 * The face verification in the staff console (ADR-0031). Registered INSIDE the admin plugin: the staff realm (IP allow-list, staff session, Origin, CSRF)
 * already applies. Both routes need `kyc:review`, like the documents next to it. The detail of an application (`GET /verifications/:accountId`) carries
 * the verification's state; here are the recording itself and a new e-mail.
 */
export async function faceVideoRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { audit } = ctx;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const accountOf = async (raw: unknown): Promise<FaceAccount> => {
    const id = idParam((raw as { accountId?: string }).accountId, ACCOUNT_ID, 'Application not found.');
    const a = await ctx.db.one<FaceAccount>('SELECT id, kyc_country, kyc_status, kyc_submitted_at FROM accounts WHERE id = ?', id);
    if (!a) throw Errors.notFound('Application not found.');
    return a;
  };

  // The recording, decrypted and streamed INLINE (a <video> element plays it) with byte ranges: Safari will not play a video it cannot seek.
  // Reading it is itself an event: audited once per viewing (a player asks for several ranges; only the one that starts at the beginning counts).
  app.get('/verifications/:accountId/face/video', { preHandler: guard('kyc:review'), config: lim(120, '1 minute') }, async (req, reply) => {
    const a = await accountOf(req.params);
    const row = await recordedVideoOf(ctx, a.id);
    if (!row) throw Errors.notFound('There is no recording for this application.');
    const data = await readVideo(ctx, row);
    const range = parseRange(req.headers.range, data.length);
    if (range === null || (range !== 'unsatisfiable' && range.start === 0))
      await audit.record(
        'admin.kyc.face_video_viewed',
        { ...staffActor(req), accountId: a.id },
        { staffId: staffId(req), verificationId: row.id },
      );
    reply
      .header('content-type', row.video_mime)
      .header('content-disposition', 'inline; filename="face-verification"')
      .header('accept-ranges', 'bytes')
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'no-store');
    if (range === 'unsatisfiable') return reply.status(416).header('content-range', `bytes */${data.length}`).send();
    if (range === null) return reply.header('content-length', data.length).send(data);
    const part = data.subarray(range.start, range.end + 1);
    return reply
      .status(206)
      .header('content-range', `bytes ${range.start}-${range.end}/${data.length}`)
      .header('content-length', part.length)
      .send(part);
  });

  // ── re-verification of an APPROVED account (ADR-0036) ─────────────────────────────────────────────────────────────────────────────────────
  // Staff ask for a new recording; until it is made (or staff cancel) money cannot leave the account. Each action needs `kyc:review` AND a fresh
  // authenticator code: it stops a merchant's withdrawals, like a block does.
  const recheckState = async (accountId: string): Promise<AdminFaceRecheckDto> => {
    const a = await ctx.db.one<FaceAccount & { face_hold_at: string | null; by: string | null }>(
      `SELECT id, kyc_country, kyc_status, kyc_submitted_at, face_hold_at, (SELECT s.name FROM staff_users s WHERE s.id = accounts.face_hold_by) AS by
         FROM accounts WHERE id = ?`,
      accountId,
    );
    if (!a) throw Errors.notFound('Merchant not found.');
    return { hold: a.face_hold_at ? { since: a.face_hold_at, by: a.by ?? 'Staff' } : null, face: await adminFaceOf(ctx, a) };
  };
  const merchantId = (raw: unknown) => idParam((raw as { accountId?: string }).accountId, ACCOUNT_ID, 'Merchant not found.');

  app.post(
    '/merchants/:accountId/face-recheck',
    { preHandler: guard('kyc:review', { stepUp: true }), config: lim(10, '1 minute') },
    async (req) => {
      const accountId = merchantId(req.params);
      await sendFaceLink(ctx, { accountId, via: 'recheck', actor: staffActor(req), staffId: staffId(req) });
      return recheckState(accountId);
    },
  );

  // A new e-mail while the re-verification is under way (the old link stops working). Same limits as the application's: cooldown and hourly.
  app.post('/merchants/:accountId/face-recheck/resend', { preHandler: guard('kyc:review'), config: lim(30, '1 minute') }, async (req) => {
    const accountId = merchantId(req.params);
    const state = await recheckState(accountId);
    if (!state.hold) throw new AppError('conflict', 'This account is not waiting for a face verification.', 409);
    await sendFaceLink(ctx, { accountId, via: 'staff', actor: staffActor(req), staffId: staffId(req) });
    return recheckState(accountId);
  });

  // Lifts the hold and ends the live link. For a person who cannot be reached, a request made by mistake, a case settled another way.
  app.post(
    '/merchants/:accountId/face-recheck/cancel',
    { preHandler: guard('kyc:review', { stepUp: true }), config: lim(10, '1 minute') },
    async (req) => {
      const accountId = merchantId(req.params);
      await cancelFaceRecheck(ctx, staffActor(req), staffId(req), accountId);
      return recheckState(accountId);
    },
  );

  // A new e-mail to the person who submitted (the old link stops working). The same limits as the merchant's own button.
  app.post('/verifications/:accountId/face/resend', { preHandler: guard('kyc:review'), config: lim(30, '1 minute') }, async (req) => {
    const a = await accountOf(req.params);
    if (a.kyc_status !== 'pending_review')
      throw new AppError('kyc_invalid_state', 'Only an application that is under review can get a new e-mail.', 409);
    await sendFaceLink(ctx, { accountId: a.id, via: 'staff', actor: staffActor(req), staffId: staffId(req) });
    return adminFaceOf(ctx, a);
  });
}
