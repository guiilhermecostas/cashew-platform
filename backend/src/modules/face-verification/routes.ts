import type { FastifyInstance, FastifyRequest } from 'fastify';
import { FACE_LIMITS, FACE_META_HEADER, FACE_TOKEN_HEADER } from '@cashew/shared';
import { AppError } from '../../lib/errors.js';
import { UploadGuard } from '../../lib/upload-guard.js';
import { baseVideoType } from './video.js';
import { linkFor, openLink, recordVideo } from './service.js';

const MB = 1024 * 1024;
const header = (req: FastifyRequest, name: string): string | undefined => {
  const v = req.headers[name];
  return typeof v === 'string' ? v : undefined;
};

/**
 * The public side of the face verification (`/api/face`, ADR-0031). The page opened from the e-mail has no session: the token in the `x-face-token` header
 * IS the credential. So these routes are outside the team-access table (a public prefix), skip the CSRF token (`csrf: 'origin-only'`: a dashboard session
 * in the same browser must not demand one) but still enforce the Origin check, so only our own page can post. Unknown, malformed, replaced and expired
 * links all get the same 404.
 */
export async function faceRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { env } = ctx;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  // The disk that holds the recordings has the same free-space floor as the one of the identity documents; budgets are the recordings' own.
  const uploads = new UploadGuard({
    dir: env.UPLOAD_DIR,
    minFreeBytes: env.UPLOAD_MIN_FREE_MB * MB,
    perClientBytesPerHour: env.UPLOAD_IP_BUDGET_MB * MB,
    globalBytesPerHour: env.UPLOAD_GLOBAL_BUDGET_MB * MB,
  });
  const actor = (req: FastifyRequest) => ({ ip: req.ip, userAgent: header(req, 'user-agent') ?? null });

  // The recording arrives as the raw video (the page does not wrap it). Only these two types, only on this plugin: no other route parses them.
  const bodyLimit = FACE_LIMITS.maxVideoBytes + 64 * 1024;
  app.addContentTypeParser(/^video\/(webm|mp4)(\s*;.*)?$/i, { parseAs: 'buffer', bodyLimit }, (_req, body, done) => done(null, body));

  app.post('/open', { config: { ...lim(60, '1 minute'), csrf: 'origin-only' } }, async (req) =>
    openLink(ctx, req.headers[FACE_TOKEN_HEADER], actor(req)),
  );

  app.post(
    '/video',
    {
      config: { ...lim(20, '1 minute'), csrf: 'origin-only' },
      bodyLimit,
      // Before the body is read: a link that is not valid, a recording that is too big, a network over its budget and a full disk cost nothing.
      preParsing: async (req, _reply, payload) => {
        await linkFor(ctx, req.headers[FACE_TOKEN_HEADER], Date.now(), { allowRecorded: true });
        const declared = Number(req.headers['content-length']);
        await uploads.check(req.ip, Number.isFinite(declared) && declared > 0 ? Math.min(declared, bodyLimit) : bodyLimit);
        return payload;
      },
    },
    async (req) => {
      const declaredMime = baseVideoType(header(req, 'content-type'));
      if (!declaredMime || !Buffer.isBuffer(req.body))
        throw new AppError('file_rejected', 'Send the recording as video/webm or video/mp4.', 415);
      const raw = header(req, FACE_META_HEADER);
      let meta: unknown;
      try {
        if (!raw || raw.length > 600) throw new Error('size');
        meta = JSON.parse(raw);
      } catch {
        throw new AppError('validation_error', 'The recording details are not valid.', 400);
      }
      await recordVideo(ctx, {
        token: req.headers[FACE_TOKEN_HEADER],
        meta,
        declaredMime,
        data: req.body,
        userAgent: header(req, 'user-agent') ?? null,
        actor: actor(req),
      });
      uploads.record(req.ip, req.body.length);
      return { recorded: true as const };
    },
  );
}
