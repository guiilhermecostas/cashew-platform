import type { FastifyInstance } from 'fastify';
import {
  AdminListAuditQuerySchema,
  AdminListMerchantsQuerySchema,
  AdminListPayoutAccountsQuerySchema,
  AdminListPaymentsQuerySchema,
  AdminListVerificationsQuerySchema,
  AdminRejectSchema,
} from '@cashew/shared';
import { parse } from '../../lib/errors.js';
import { readDocument } from '../kyc/documents.js';
import { staffAuthRoutes } from './auth/routes.js';
import { listAudit } from './audit.js';
import { guard, registerStaffRealm, staffActor, staffId } from './guards.js';
import { listMerchants, merchantDetail } from './merchants.js';
import { overview } from './overview.js';
import { listAdminPayments } from './payments.js';
import { approveAccount, listPayoutAccounts, rejectAccount } from './payout-accounts.js';
import { ACCOUNT_ID, BANK_ID, DOC_ID, idParam, STAFF_ID } from './query.js';
import { type StaffSessionService } from './session.js';
import { listStaff, setStaffDisabled } from './staff.js';
import { approveVerification, listVerifications, rejectVerification, verificationDetail } from './verifications.js';

/**
 * The staff console API (`/api/admin`, ADR-0014). A separate realm: its own cookie, session table and CSRF secret; merchant sessions never work here.
 * Every route names the permission it needs (the table of roles lives in @cashew/shared); decisions also need a fresh authenticator code (step-up).
 */
export async function adminRoutes(app: FastifyInstance, opts: { sessions: StaffSessionService }) {
  const { ctx } = app;
  const { audit, env } = ctx;
  const { sessions } = opts;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  registerStaffRealm(app, ctx, sessions);

  await app.register(staffAuthRoutes, { prefix: '/auth', sessions });

  app.get('/overview', { preHandler: guard('merchants:read') }, async () => overview(ctx));

  // ── merchants ───────────────────────────────────────────────────────────
  app.get('/merchants', { preHandler: guard('merchants:read') }, async (req) =>
    listMerchants(ctx, parse(AdminListMerchantsQuerySchema, req.query)),
  );
  app.get('/merchants/:accountId', { preHandler: guard('merchants:read') }, async (req) =>
    merchantDetail(ctx, idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Merchant not found.')),
  );

  // ── payments (sales) ────────────────────────────────────────────────────
  app.get('/payments', { preHandler: guard('payments:read') }, async (req) =>
    listAdminPayments(ctx, parse(AdminListPaymentsQuerySchema, req.query)),
  );

  // ── identity verifications ──────────────────────────────────────────────
  app.get('/verifications', { preHandler: guard('kyc:review') }, async (req) =>
    listVerifications(ctx, parse(AdminListVerificationsQuerySchema, req.query)),
  );
  app.get('/verifications/:accountId', { preHandler: guard('kyc:review'), config: lim(60, '1 minute') }, async (req) => {
    const accountId = idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Application not found.');
    const detail = await verificationDetail(ctx, accountId);
    await audit.record('admin.kyc.details_viewed', { ...staffActor(req), accountId }, { staffId: staffId(req) }); // reading the application is itself an event
    return detail;
  });
  app.get(
    '/verifications/:accountId/documents/:docId/download',
    { preHandler: guard('kyc:review'), config: lim(30, '1 minute') },
    async (req, reply) => {
      const p = req.params as { accountId?: string; docId?: string };
      const accountId = idParam(p.accountId, ACCOUNT_ID, 'Document not found.');
      const docId = idParam(p.docId, DOC_ID, 'Document not found.');
      const doc = await readDocument(ctx, accountId, docId); // scoped by account: a document of another account is a 404
      await audit.record('admin.kyc.document_viewed', { ...staffActor(req), accountId }, { staffId: staffId(req), documentId: docId });
      return reply
        .header('content-type', doc.mime)
        .header('content-disposition', `attachment; filename="${doc.name}"; filename*=UTF-8''${encodeURIComponent(doc.name)}`)
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cache-control', 'no-store')
        .send(doc.data);
    },
  );
  app.post(
    '/verifications/:accountId/approve',
    { preHandler: guard('kyc:review', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) =>
      approveVerification(
        ctx,
        idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Application not found.'),
        staffId(req),
      ),
  );
  app.post(
    '/verifications/:accountId/reject',
    { preHandler: guard('kyc:review', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) => {
      const { reason } = parse(AdminRejectSchema, req.body);
      return rejectVerification(
        ctx,
        idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Application not found.'),
        reason,
        staffId(req),
      );
    },
  );

  // ── payout accounts ─────────────────────────────────────────────────────
  app.get('/payout-accounts', { preHandler: guard('payout_accounts:read') }, async (req) =>
    listPayoutAccounts(ctx, parse(AdminListPayoutAccountsQuerySchema, req.query)),
  );
  app.post(
    '/payout-accounts/:id/approve',
    { preHandler: guard('payout_accounts:review', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) => approveAccount(ctx, idParam((req.params as { id?: string }).id, BANK_ID, 'Payout account not found.'), staffId(req)),
  );
  app.post(
    '/payout-accounts/:id/reject',
    { preHandler: guard('payout_accounts:review', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) => {
      const { reason } = parse(AdminRejectSchema, req.body);
      return rejectAccount(ctx, idParam((req.params as { id?: string }).id, BANK_ID, 'Payout account not found.'), reason, staffId(req));
    },
  );

  // ── audit trail & team (admins) ─────────────────────────────────────────
  app.get('/audit', { preHandler: guard('audit:read') }, async (req) => listAudit(ctx, parse(AdminListAuditQuerySchema, req.query)));

  app.get('/staff', { preHandler: guard('staff:manage') }, async () => ({ data: await listStaff(ctx) }));
  for (const [action, disabled] of [
    ['disable', true],
    ['enable', false],
  ] as const)
    app.post(`/staff/:id/${action}`, { preHandler: guard('staff:manage', { stepUp: true }), config: lim(20, '1 minute') }, async (req) =>
      setStaffDisabled(
        ctx,
        sessions,
        { id: staffId(req), ...staffActor(req) },
        idParam((req.params as { id?: string }).id, STAFF_ID, 'Staff member not found.'),
        disabled,
      ),
    );
}
