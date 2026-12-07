import type { FastifyInstance } from 'fastify';
import {
  AdminBlockSchema,
  AdminFeePreviewQuerySchema,
  AdminFeeRuleUpsertSchema,
  AdminListAuditQuerySchema,
  AdminListMerchantsQuerySchema,
  AdminListPayoutAccountsQuerySchema,
  AdminListPaymentsQuerySchema,
  AdminListPixChargesQuerySchema,
  AdminListVerificationsQuerySchema,
  AdminApproveSchema,
  AdminRejectSchema,
} from '@cashew/shared';
import { parse } from '../../lib/errors.js';
import { deleteRule, listDefaults, merchantFees, previewFee, upsertRule } from '../fees/rules.js';
import { readDocument } from '../kyc/documents.js';
import { staffAuthRoutes } from './auth/routes.js';
import { setAccountBlocked } from './blocking.js';
import { sendPasswordReset } from './password-reset.js';
import { listAudit } from './audit.js';
import { guard, registerStaffRealm, staffActor, staffId } from './guards.js';
import { listMerchants, merchantDetail } from './merchants.js';
import { overview } from './overview.js';
import { listAdminPayments } from './payments.js';
import { listAdminPixCharges } from './pix-charges.js';
import { approveAccount, listPayoutAccounts, rejectAccount, revealPayoutAccountAddress } from './payout-accounts.js';
import { ACCOUNT_ID, BANK_ID, DOC_ID, FEE_ID, idParam, STAFF_ID, USER_ID } from './query.js';
import { type StaffSessionService } from './session.js';
import { staffPermissions } from './access.js';
import { inviteRoutes } from './invites/routes.js';
import { resetRoutes } from './resets/routes.js';
import { listStaff, setStaffDisabled } from './staff.js';
import { approveVerification, listVerifications, rejectVerification, verificationDetail } from './verifications.js';
import { faceVideoRoutes } from './face-routes.js';
import { pushAdminRoutes } from './push-routes.js';
import { pixOutAdminRoutes } from './pix-out-routes.js';
import { withdrawalRoutes } from './withdrawals-routes.js';
import { chargebackAdminRoutes } from './chargebacks-routes.js';
import { reserveAdminRoutes } from './reserves-routes.js';
import { acquirerRoutes } from './acquirer-routes.js';
import { campaignAdminRoutes } from './campaigns-routes.js';
import { notificationAdminRoutes } from './notifications-routes.js';
import { meetRoutes } from '../meet/routes.js';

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
  await app.register(meetRoutes, { prefix: '/meet', sessions }); // video meetings between members of the team: ADR-0038

  app.get('/overview', { preHandler: guard('merchants:read') }, async () => overview(ctx));

  // ── merchants ───────────────────────────────────────────────────────────
  app.get('/merchants', { preHandler: guard('merchants:read') }, async (req) =>
    listMerchants(ctx, parse(AdminListMerchantsQuerySchema, req.query)),
  );
  app.get('/merchants/:accountId', { preHandler: guard('merchants:read') }, async (req) =>
    merchantDetail(ctx, idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Merchant not found.')),
  );

  // ── blocking (ADR-0016): no payouts, no payments API, a notice in the merchant's dashboard. `merchants:block` + a fresh authenticator code. ─
  app.post(
    '/merchants/:accountId/block',
    { preHandler: guard('merchants:block', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) =>
      setAccountBlocked(
        ctx,
        { id: staffId(req), ...staffActor(req) },
        idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Merchant not found.'),
        { reason: parse(AdminBlockSchema, req.body).reason },
      ),
  );
  app.post(
    '/merchants/:accountId/unblock',
    { preHandler: guard('merchants:block', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) =>
      setAccountBlocked(
        ctx,
        { id: staffId(req), ...staffActor(req) },
        idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Merchant not found.'),
        null,
      ),
  );

  // ── password reset (ADR-0035): e-mails the person a link, to the address on file. `merchants:reset_password` + a fresh authenticator code. ─
  app.post(
    '/merchants/:accountId/users/:userId/password-reset',
    { preHandler: guard('merchants:reset_password', { stepUp: true }), config: lim(20, '1 minute') },
    async (req) => {
      const params = req.params as { accountId?: string; userId?: string };
      return sendPasswordReset(
        ctx,
        { id: staffId(req), ...staffActor(req) },
        idParam(params.accountId, ACCOUNT_ID, 'Person not found.'),
        idParam(params.userId, USER_ID, 'Person not found.'),
      );
    },
  );

  // ── fees (ADR-0015): platform defaults, each merchant's own rules, a calculator ─
  app.get('/merchants/:accountId/fees', { preHandler: guard('fees:read') }, async (req) =>
    merchantFees(ctx, idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Merchant not found.')),
  );
  app.get('/fees/defaults', { preHandler: guard('fees:read') }, async () => listDefaults(ctx));
  app.get('/fees/preview', { preHandler: guard('fees:read'), config: lim(120, '1 minute') }, async (req) =>
    previewFee(ctx, parse(AdminFeePreviewQuerySchema, req.query)),
  );
  // Writes: `fees:manage` (admins) AND a fresh authenticator code. A rule changes what merchants are charged from the next payment on.
  app.put('/fees/rules', { preHandler: guard('fees:manage', { stepUp: true }), config: lim(30, '1 minute') }, async (req) =>
    upsertRule(ctx, { id: staffId(req), ...staffActor(req) }, parse(AdminFeeRuleUpsertSchema, req.body)),
  );
  app.delete('/fees/rules/:id', { preHandler: guard('fees:manage', { stepUp: true }), config: lim(30, '1 minute') }, async (req, reply) => {
    await deleteRule(
      ctx,
      { id: staffId(req), ...staffActor(req) },
      idParam((req.params as { id?: string }).id, FEE_ID, 'Fee rule not found.'),
    );
    return reply.send({ ok: true });
  });

  // ── payments (sales) ────────────────────────────────────────────────────
  app.get('/payments', { preHandler: guard('payments:read') }, async (req) =>
    listAdminPayments(ctx, parse(AdminListPaymentsQuerySchema, req.query)),
  );
  // Pix codes that are not payments (yet): waiting for the payer, or expired. Same permission as the payments themselves.
  app.get('/pix-charges', { preHandler: guard('payments:read') }, async (req) =>
    listAdminPixCharges(ctx, parse(AdminListPixChargesQuerySchema, req.query)),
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
  await app.register(faceVideoRoutes); // the recording and a new e-mail: ADR-0031
  app.post(
    '/verifications/:accountId/approve',
    { preHandler: guard('kyc:review', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) => {
      const body = parse(AdminApproveSchema, req.body ?? {});
      return approveVerification(
        ctx,
        idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Application not found.'),
        staffId(req),
        body.withoutFace && body.reason ? { reason: body.reason } : undefined,
      );
    },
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
  // The full address of an approved wallet, for sending by hand. POST (an action with a record, never a link a prefetch can trigger): `payouts:process` + a fresh code.
  app.post(
    '/payout-accounts/:id/address',
    { preHandler: guard('payouts:process', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) =>
      revealPayoutAccountAddress(ctx, idParam((req.params as { id?: string }).id, BANK_ID, 'Payout wallet not found.'), {
        staffId: staffId(req),
        actor: staffActor(req),
      }),
  );
  app.post(
    '/payout-accounts/:id/reject',
    { preHandler: guard('payout_accounts:review', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) => {
      const { reason } = parse(AdminRejectSchema, req.body);
      return rejectAccount(ctx, idParam((req.params as { id?: string }).id, BANK_ID, 'Payout account not found.'), reason, staffId(req));
    },
  );

  // ── withdrawals (USDT payouts) and their terms: ADR-0017 ─────────────────
  await app.register(withdrawalRoutes);
  await app.register(pixOutAdminRoutes);
  await app.register(chargebackAdminRoutes);
  await app.register(reserveAdminRoutes);

  // ── the payment provider's keys (Stripe first): ADR-0019 ─────────────────
  await app.register(acquirerRoutes);

  // ── in-app notifications and e-mail campaigns: ADR-0020 / ADR-0021 ─────────
  await app.register(notificationAdminRoutes, { prefix: '/notifications' });
  await app.register(pushAdminRoutes); // sale notifications on the phone: ADR-0045
  await app.register(campaignAdminRoutes, { prefix: '/marketing' });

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
        staffPermissions(req.staff!.staff),
      ),
    );

  // ── invitations and each member's access (ADR-0023) ─────────────────────
  await app.register(inviteRoutes);
  // ── resetting a member's sign-in (ADR-0041) ─────────────────────────────
  await app.register(resetRoutes, { sessions });
}
