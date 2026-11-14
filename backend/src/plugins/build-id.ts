import type { FastifyInstance } from 'fastify';

/**
 * Reports which version is running in `x-build-id` (the first 12 characters of the commit; Render provides RENDER_GIT_COMMIT, locally it is `dev`).
 * The web app compares it with the version it was built from and asks the person to reload after an update (frontend/src/lib/build.ts).
 * It is not a secret: it identifies a build, never a person or a setting.
 */
export function registerBuildId(app: FastifyInstance): void {
  const id = (process.env.RENDER_GIT_COMMIT ?? 'dev').slice(0, 12) || 'dev';
  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-build-id', id);
  });
}
