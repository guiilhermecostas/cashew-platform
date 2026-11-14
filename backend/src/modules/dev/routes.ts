import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PayoutAccountRejectSchema, type DevMailDto } from '@cashew/shared';
import { Errors, parse } from '../../lib/errors.js';
import { requireAuth } from '../../plugins/guards.js';
import { approveKyc, buildKycState, loadAccount, rejectKyc } from '../kyc/service.js';
import { listPayoutAccounts } from '../payout-accounts/accounts.js';
import { approvePayoutAccount, rejectPayoutAccount } from '../payout-accounts/review.js';

const RejectSchema = z.object({ reason: z.string().trim().min(1).max(300).optional() }).strict();

/** Development-only helpers. This plugin is never registered when NODE_ENV=production. */
export async function devRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { db } = ctx;
  app.get('/mailbox', async () => {
    const data: DevMailDto[] = (
      await db.all<{ id: string; to_addr: string; subject: string; body: string; html: string | null; links: string; created_at: string }>(
        'SELECT id, to_addr, subject, body, html, links, created_at FROM dev_outbox ORDER BY seq DESC LIMIT 50',
      )
    ).map((r) => ({
      id: r.id,
      to: r.to_addr,
      subject: r.subject,
      text: r.body,
      html: r.html,
      links: JSON.parse(r.links) as string[],
      createdAt: r.created_at,
    }));
    return { data };
  });

  // Skip the manual review: act on the CALLER's own account only.
  app.post('/kyc/approve', { preHandler: requireAuth }, async (req) => {
    const id = req.auth!.account.id;
    await loadAccount(ctx, id);
    await approveKyc(ctx, id, 'dev');
    return buildKycState(ctx, id);
  });
  // Drive the payout-account review without the (future) staff tool. Same service functions; the caller's OWN accounts only (another account's id is a 404).
  const ownBank = async (accountId: string, id: string) => {
    if (
      !/^[A-Za-z0-9_-]{1,64}$/.test(id) ||
      !(await db.one('SELECT 1 FROM bank_accounts WHERE id = ? AND account_id = ? AND deleted_at IS NULL', id, accountId))
    )
      throw Errors.notFound('Payout account not found.');
    return id;
  };
  app.post('/payout-accounts/:id/approve', { preHandler: requireAuth }, async (req) => {
    const accountId = req.auth!.account.id;
    await approvePayoutAccount(ctx, await ownBank(accountId, (req.params as { id: string }).id), 'dev');
    return { data: await listPayoutAccounts(db, accountId) };
  });
  app.post('/payout-accounts/:id/reject', { preHandler: requireAuth }, async (req) => {
    const accountId = req.auth!.account.id;
    const { reason } = parse(PayoutAccountRejectSchema, req.body);
    await rejectPayoutAccount(
      ctx,
      await ownBank(accountId, (req.params as { id: string }).id),
      reason ?? 'Dev tools: rejected for testing.',
      'dev',
    );
    return { data: await listPayoutAccounts(db, accountId) };
  });

  app.post('/kyc/reject', { preHandler: requireAuth }, async (req) => {
    const { reason } = parse(RejectSchema, req.body);
    const id = req.auth!.account.id;
    await rejectKyc(ctx, id, reason ?? 'Dev tools: rejected for testing.', 'dev');
    return buildKycState(ctx, id);
  });
}
