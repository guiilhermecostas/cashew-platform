import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  AudienceSchema,
  CampaignComposeSchema,
  CampaignSendSchema,
  CampaignTypeSchema,
  ListCampaignsQuerySchema,
  MarketingSettingsUpdateSchema,
} from '@cashew/shared';
import { parse } from '../../lib/errors.js';
import {
  audienceUsers,
  cancelCampaign,
  createCampaign,
  deleteCampaign,
  listCampaigns,
  loadCampaign,
  marketingSettings,
  pauseCampaign,
  previewCampaign,
  resumeCampaign,
  sendTest,
  startCampaign,
  updateCampaign,
  updateMarketingSettings,
} from '../campaigns/service.js';
import { guard, staffActor, staffId } from './guards.js';
import { CAMPAIGN_ID, idParam } from './query.js';

const AudienceCountSchema = z.object({ type: CampaignTypeSchema.default('marketing'), audience: AudienceSchema.default({}) }).strict();

/**
 * Marketing > Campaigns (`/api/admin/marketing`, ADR-0021). `marketing:manage` (admin). Everything that sends or changes a running campaign needs the
 * step-up; STARTING one also needs a fresh single-use authenticator code, the typed confirmation word and the exact recipient count.
 */
export async function campaignAdminRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const read = guard('marketing:manage');
  const act = guard('marketing:manage', { stepUp: true });
  const id = (req: { params: unknown }) => idParam((req.params as { id?: string }).id, CAMPAIGN_ID, 'Campaign not found.');

  app.get('/campaigns', { preHandler: read }, async (req) => listCampaigns(ctx, parse(ListCampaignsQuerySchema, req.query)));
  app.post('/campaigns', { preHandler: read, config: lim(60, '1 hour') }, async (req, reply) =>
    reply.status(201).send(await createCampaign(ctx, staffId(req), parse(CampaignComposeSchema, req.body))),
  );
  app.get('/campaigns/:id', { preHandler: read }, async (req) => loadCampaign(ctx, id(req)));
  app.put('/campaigns/:id', { preHandler: read, config: lim(300, '1 hour') }, async (req) =>
    updateCampaign(ctx, staffId(req), id(req), parse(CampaignComposeSchema, req.body)),
  );
  app.delete('/campaigns/:id', { preHandler: act, config: lim(60, '1 hour') }, async (req, reply) => {
    await deleteCampaign(ctx, staffId(req), id(req));
    return reply.status(204).send();
  });

  app.get('/campaigns/:id/preview', { preHandler: read, config: lim(120, '1 minute') }, async (req) => previewCampaign(ctx, id(req)));
  app.post('/audience-count', { preHandler: read, config: lim(120, '1 minute') }, async (req) => {
    const b = parse(AudienceCountSchema, req.body);
    return { count: await audienceUsers(ctx, b.audience, b.type) };
  });
  app.post('/campaigns/:id/test', { preHandler: act, config: lim(10, '1 hour') }, async (req, reply) => {
    await sendTest(ctx, req.staff!.staff, id(req));
    return reply.status(202).send({ ok: true });
  });
  app.post('/campaigns/:id/send', { preHandler: act, bodyLimit: 4 * 1024, config: lim(10, '1 hour') }, async (req) =>
    startCampaign(ctx, req.staff!.staff, id(req), parse(CampaignSendSchema, req.body), staffActor(req)),
  );
  app.post('/campaigns/:id/pause', { preHandler: act, config: lim(60, '1 hour') }, async (req) =>
    pauseCampaign(ctx, staffId(req), id(req)),
  );
  app.post('/campaigns/:id/resume', { preHandler: act, config: lim(60, '1 hour') }, async (req) =>
    resumeCampaign(ctx, staffId(req), id(req)),
  );
  app.post('/campaigns/:id/cancel', { preHandler: act, config: lim(60, '1 hour') }, async (req) =>
    cancelCampaign(ctx, staffId(req), id(req)),
  );

  app.get('/settings', { preHandler: read }, async () => marketingSettings(ctx));
  app.put('/settings', { preHandler: act, config: lim(30, '1 hour') }, async (req) =>
    updateMarketingSettings(ctx, staffId(req), parse(MarketingSettingsUpdateSchema, req.body)),
  );
}
