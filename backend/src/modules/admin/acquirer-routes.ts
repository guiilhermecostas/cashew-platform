import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  AcquirerKeysRequestSchema,
  AcquirerProviderSchema,
  AcquirerRemoveRequestSchema,
  MbwayAcquirerKeysRequestSchema,
  PixAcquirerKeysRequestSchema,
  type AcquirerProvider,
  type Mode,
} from '@cashew/shared';
import { Errors, parse } from '../../lib/errors.js';
import { mbwayStatus, removeMbwayCredentials, saveMbwayCredentials } from '../acquirer/mbway.js';
import { pixStatus, removePixCredentials, savePixCredentials } from '../acquirer/pix.js';
import { acquirerStatus, removeCredentials, saveCredentials, type Actor } from '../acquirer/service.js';
import { guard, staffActor } from './guards.js';

/**
 * The Acquirer page's API (ADR-0019). Registered INSIDE the admin plugin, so the staff realm (IP allow-list, staff session, Origin, CSRF) already
 * applies. Only administrators: `acquirer:read` to see the masked status, `acquirer:manage` to change anything, and a change needs a fresh single-use
 * authenticator code IN THE REQUEST (checked by the service, which also counts failures against the lockout). That code is itself the step-up: it is
 * stronger than the 5-minute window every other decision uses, so no second code is asked for (ADR-0019).
 * The keys travel only in the body of these three calls, are never echoed back, and are never logged (the logger censors them and the request
 * serializer never prints a body).
 */
export async function acquirerRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });

  /** Unknown providers and modes are the same 404 as an unknown route. */
  const target = (req: FastifyRequest): { provider: AcquirerProvider; mode: Mode } => {
    const p = req.params as { provider?: unknown; mode?: unknown };
    const provider = AcquirerProviderSchema.safeParse(p.provider);
    if (!provider.success || (p.mode !== 'test' && p.mode !== 'live')) throw Errors.notFound();
    return { provider: provider.data, mode: p.mode };
  };
  const actor = (req: FastifyRequest): Actor => ({ staff: req.staff!.staff, ...staffActor(req), requestId: req.id });
  const change = { preHandler: guard('acquirer:manage'), config: lim(10, '1 hour'), bodyLimit: 4 * 1024 };

  app.get('/acquirer', { preHandler: guard('acquirer:read') }, async () => acquirerStatus(ctx));

  // MB WAY (ADR-0022): one set of LIVE credentials (the partner has no test environment: test mode is the simulator). Same protections as the card keys.
  app.get('/acquirer/mbway', { preHandler: guard('acquirer:read') }, async () => mbwayStatus(ctx));
  app.put('/acquirer/mbway', change, async (req) => saveMbwayCredentials(ctx, actor(req), parse(MbwayAcquirerKeysRequestSchema, req.body)));
  app.post('/acquirer/mbway/verify', change, async (req) =>
    saveMbwayCredentials(ctx, actor(req), parse(MbwayAcquirerKeysRequestSchema, req.body), { verifyOnly: true }),
  );
  app.delete('/acquirer/mbway', change, async (req) =>
    removeMbwayCredentials(ctx, actor(req), parse(AcquirerRemoveRequestSchema, req.body)),
  );

  // Pix (ADR-0032): one set of LIVE credentials (the partner has no test environment: test mode is the simulator). Same protections as the card keys.
  app.get('/acquirer/pix', { preHandler: guard('acquirer:read') }, async () => pixStatus(ctx));
  app.put('/acquirer/pix', change, async (req) => savePixCredentials(ctx, actor(req), parse(PixAcquirerKeysRequestSchema, req.body)));
  app.post('/acquirer/pix/verify', change, async (req) =>
    savePixCredentials(ctx, actor(req), parse(PixAcquirerKeysRequestSchema, req.body), { verifyOnly: true }),
  );
  app.delete('/acquirer/pix', change, async (req) => removePixCredentials(ctx, actor(req), parse(AcquirerRemoveRequestSchema, req.body)));

  app.put('/acquirer/:provider/:mode', change, async (req) => {
    const { provider, mode } = target(req);
    return saveCredentials(ctx, actor(req), provider, mode, parse(AcquirerKeysRequestSchema, req.body));
  });

  app.post('/acquirer/:provider/:mode/verify', change, async (req) => {
    const { provider, mode } = target(req);
    return saveCredentials(ctx, actor(req), provider, mode, parse(AcquirerKeysRequestSchema, req.body), { verifyOnly: true });
  });

  app.delete('/acquirer/:provider/:mode', change, async (req) => {
    const { provider, mode } = target(req);
    return removeCredentials(ctx, actor(req), provider, mode, parse(AcquirerRemoveRequestSchema, req.body));
  });
}
