import type { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { z } from 'zod';
import {
  DocumentSideSchema,
  DocumentTypeSchema,
  KYC_MAX_FILE_BYTES,
  KycBusinessStepSchema,
  KycDetailsRequestSchema,
  PayoutAccountRequestBodySchema,
} from '@cashew/shared';
import { AppError, Errors, parse } from '../../lib/errors.js';
import { UploadGuard } from '../../lib/upload-guard.js';
import { actorOf, requireAuth, requireNoFaceHold, requireNotBlocked, requireVerifiedEmail } from '../../plugins/guards.js';
import { faceRequiredFor } from '../face-verification/state.js';
import { sendFaceLink } from '../face-verification/service.js';
import { readDocument, removeDocument, storeDocument } from './documents.js';
import {
  addPayoutAccount,
  assertEditable,
  buildKycState,
  loadAccount,
  removePayoutAccount,
  saveBusiness,
  saveDetails,
  scheduleAutoApprove,
  submitKyc,
  touchDraft,
} from './service.js';

/** The three form fields of an upload (besides the file). `kind` is checked against the account's country rules by storeDocument. */
const UploadFieldsSchema = z
  .object({
    type: DocumentTypeSchema,
    kind: z.string().regex(/^[a-z0-9_]{1,40}$/, 'Unknown document kind'),
    side: DocumentSideSchema,
  })
  .strict();
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** The identity-verification wizard (business, details, documents, payout wallet, review). Every query is scoped by the caller's account id taken from the session — never from the request. */
export async function kycRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { env, audit } = ctx;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  const timers = new Set<NodeJS.Timeout>();
  // Upload budgets and the free-space floor of the disk that holds the documents (AUDIT-HTTP-11).
  const MB = 1024 * 1024;
  const uploads = new UploadGuard({
    dir: env.UPLOAD_DIR,
    minFreeBytes: env.UPLOAD_MIN_FREE_MB * MB,
    perClientBytesPerHour: env.UPLOAD_IP_BUDGET_MB * MB,
    globalBytesPerHour: env.UPLOAD_GLOBAL_BUDGET_MB * MB,
  });
  const state = (accountId: string) => buildKycState(ctx, accountId);
  /** A malformed id can never belong to anybody, so it is reported exactly like an unknown one. */
  const idParam = (req: { params: unknown }): string => {
    const id = (req.params as { id?: unknown }).id;
    if (typeof id !== 'string' || !ID_RE.test(id)) throw Errors.notFound();
    return id;
  };

  // Strict limits: one file, 5 MB, only the two expected form fields. Registered here so no other route accepts multipart.
  await app.register(multipart, {
    limits: { fileSize: KYC_MAX_FILE_BYTES, files: 1, fields: 3, parts: 4, fieldSize: 64, fieldNameSize: 32, headerPairs: 40 },
  });
  app.addHook('preHandler', requireAuth);
  app.addHook('onClose', async () => {
    for (const t of timers) clearTimeout(t);
  });

  app.get('/', async (req) => state(req.auth!.account.id));

  app.put('/business', async (req) => {
    const body = parse(KycBusinessStepSchema, req.body);
    await saveBusiness(ctx, req.auth!.account.id, body);
    await audit.record('kyc.business_saved', actorOf(req));
    return state(req.auth!.account.id);
  });

  app.put('/details', async (req) => {
    const body = parse(KycDetailsRequestSchema, req.body);
    await saveDetails(ctx, req.auth!.account.id, body);
    await audit.record('kyc.details_saved', actorOf(req)); // never include the details themselves
    return state(req.auth!.account.id);
  });

  // ── documents ───────────────────────────────────────────────────────────
  app.post('/documents', { config: lim(20, '1 minute'), bodyLimit: KYC_MAX_FILE_BYTES + 64 * 1024 }, async (req, reply) => {
    const accountId = req.auth!.account.id;
    assertEditable(await loadAccount(ctx, accountId));
    if (!req.isMultipart()) throw new AppError('file_rejected', 'Send the document as multipart/form-data.', 415);
    // Before the body is read: the declared size against the byte budgets and the free space of the disk.
    const declared = Number(req.headers['content-length']);
    await uploads.check(
      req.ip,
      Number.isFinite(declared) && declared > 0 ? Math.min(declared, KYC_MAX_FILE_BYTES + 64 * 1024) : KYC_MAX_FILE_BYTES,
    );

    const fields: Record<string, string> = {};
    let file: { data: Buffer; mime: string; name: string | undefined } | undefined;
    try {
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (part.fieldname !== 'file' || file) throw new AppError('file_rejected', 'Upload exactly one file in the "file" field.', 400);
          file = { data: await part.toBuffer(), mime: part.mimetype, name: part.filename };
        } else {
          if (!['type', 'kind', 'side'].includes(part.fieldname) || part.fieldname in fields)
            throw new AppError('file_rejected', 'Unexpected form field.', 400);
          fields[part.fieldname] = String(part.value);
        }
      }
    } catch (e) {
      if (e instanceof AppError) throw e;
      const code = (e as { code?: string }).code ?? '';
      if (code === 'FST_REQ_FILE_TOO_LARGE') throw new AppError('file_rejected', 'The file is larger than 5 MB.', 413);
      if (code.startsWith('FST_')) throw new AppError('file_rejected', 'The upload was rejected.', 400);
      throw e;
    }
    const choice = parse(UploadFieldsSchema, fields);
    if (!file) throw new AppError('file_rejected', 'Attach a file in the "file" field.', 400);

    const id = await storeDocument(ctx, accountId, {
      type: choice.type,
      kind: choice.kind,
      side: choice.side,
      fileName: file.name,
      declaredMime: file.mime,
      data: file.data,
    });
    uploads.record(req.ip, file.data.length);
    // slot / kind / side only: never the file name (it is the person's own text)
    await audit.record('kyc.document_uploaded', actorOf(req), { documentId: id, type: choice.type, kind: choice.kind, side: choice.side });
    return reply.status(201).send(await state(accountId));
  });

  app.get('/documents/:id/download', { config: lim(30, '1 minute') }, async (req, reply) => {
    const doc = await readDocument(ctx, req.auth!.account.id, idParam(req));
    await audit.record('kyc.document_downloaded', actorOf(req), { documentId: idParam(req) });
    return reply
      .header('content-type', doc.mime)
      .header('content-disposition', `attachment; filename="${doc.name}"; filename*=UTF-8''${encodeURIComponent(doc.name)}`)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .send(doc.data);
  });

  app.delete('/documents/:id', async (req) => {
    const id = idParam(req);
    await removeDocument(ctx, req.auth!.account.id, id);
    await audit.record('kyc.document_deleted', actorOf(req), { documentId: id });
    return state(req.auth!.account.id);
  });

  // ── payout wallets (verification wizard) ─────────────────────────────────
  // Only BEFORE approval. Rows are created `in_review` (at most MAX_ACTIVE_PAYOUT_ACCOUNTS active) and are approved together with the business. Once the
  // business is approved, payout accounts are managed in Settings > Payouts (`/api/payout-accounts`: authenticator code + e-mail code + review),
  // so these routes refuse: the stronger protections cannot be bypassed through the old path.
  app.post('/payout-accounts', { preHandler: [requireNotBlocked, requireNoFaceHold], config: lim(20, '1 hour') }, async (req, reply) => {
    const body = parse(PayoutAccountRequestBodySchema, req.body);
    const accountId = req.auth!.account.id;
    await guardPayoutChange(accountId);
    const dto = await addPayoutAccount(ctx, accountId, body);
    await touchDraft(ctx, accountId);
    await audit.record('kyc.payout_account_added', actorOf(req), { payoutAccountId: dto.id, network: dto.network });
    return reply.status(201).send(await state(accountId));
  });

  app.delete('/payout-accounts/:id', { preHandler: [requireNotBlocked, requireNoFaceHold], config: lim(30, '1 hour') }, async (req) => {
    const id = idParam(req);
    const accountId = req.auth!.account.id;
    await guardPayoutChange(accountId);
    await removePayoutAccount(ctx, accountId, id);
    await audit.record('kyc.payout_account_removed', actorOf(req), { payoutAccountId: id });
    return state(accountId);
  });

  async function guardPayoutChange(accountId: string) {
    const s = (await loadAccount(ctx, accountId)).kyc_status;
    if (s === 'pending_review')
      throw new AppError('kyc_invalid_state', 'Your verification is under review and cannot be changed right now.', 409);
    if (s === 'approved')
      throw new AppError('kyc_invalid_state', 'Your account is already verified. Manage payout accounts in Settings > Payouts.', 409);
  }

  // ── submit ──────────────────────────────────────────────────────────────
  app.post('/submit', { preHandler: requireVerifiedEmail, config: lim(10, '1 hour') }, async (req) => {
    const accountId = req.auth!.account.id;
    await submitKyc(ctx, accountId);
    await audit.record('kyc.submitted', actorOf(req));
    if (env.KYC_AUTO_APPROVE && !env.isProd) scheduleAutoApprove(ctx, accountId, timers);
    // Brazilian applications also need the face recording (ADR-0031): the e-mail goes to the person who submits. The application is already
    // submitted, so a provider problem never undoes it: the failure is logged and audited by the service and the person can ask for another e-mail.
    if (faceRequiredFor(ctx, await loadAccount(ctx, accountId))) {
      try {
        await sendFaceLink(ctx, { accountId, via: 'submit', userId: req.auth!.user.id, actor: actorOf(req) });
      } catch (e) {
        if (!(e instanceof AppError)) req.log.error({ err: e }, 'face verification could not be started');
      }
    }
    return state(accountId);
  });

  // A new e-mail (the previous link stops working). The service enforces the cooldown and the hourly limit.
  app.post('/face/resend', { preHandler: requireNotBlocked, config: lim(20, '1 hour') }, async (req) => {
    const accountId = req.auth!.account.id;
    await sendFaceLink(ctx, { accountId, via: 'merchant', actor: actorOf(req) });
    return state(accountId);
  });
}
