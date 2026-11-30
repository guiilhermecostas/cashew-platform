import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Env } from '../config/env.js';

/**
 * Serves the BUILT web app (frontend/dist) from the API's own origin: the single-origin deployment. The session cookie is `__Host-` +
 * SameSite=Strict, so the site and `/api`, `/v1`, `/webhooks` must share one origin.
 *
 *  - Every file under the web root is registered as an explicit route at boot (no wildcard lookup): a request can only ever reach a file
 *    that was in the build, so path traversal, dotfiles and directory listings are impossible by construction (and still tested).
 *  - Hashed build output (`/assets/*`) is cached for a year and `immutable`; everything else is revalidated (ETag / Last-Modified).
 *  - Brotli / gzip come from files pre-compressed at build time (`npm run build`), so there is no CPU cost per request and no compression
 *    of API responses (which carry per-session secrets: compressing them next to attacker-controlled input is the BREACH pattern).
 *  - Unknown GET/HEAD paths that are not a file, not an API path and have no extension get `index.html` (client-side routing). Unknown
 *    `/api`, `/v1`, `/webhooks` paths and unknown files (`/assets/gone.js`) get a real 404, never HTML.
 */

const MACHINE_PATH = /^\/(api|v1|webhooks|csp-report)(\/|$)/;
const pathOf = (url: string) => url.split('?')[0]!.split('#')[0]!;
/** Paths that belong to the API surface (JSON everywhere, never the web app). */
export const isMachinePath = (url: string): boolean => MACHINE_PATH.test(pathOf(url));

/** Files that are safe to cache for a day (the logo of the e-mails: its address must stay fixed, clients fetch it from messages already sent); everything else not hashed is revalidated. The app's own logo is hashed under `assets/`. */
const LOGO_FILES = new Set(['email-logo.png']);
const ONE_YEAR = 31_536_000;
const COMPRESSIBLE = /\.(?:html|js|mjs|css|svg|json|txt|xml|map|webmanifest)$/i;

/** Where the built web app is. WEB_DIST (relative to the working directory) wins; in production it defaults to `<repo>/frontend/dist`. */
export function resolveWebRoot(env: Env): string | null {
  if (env.WEB_DIST) return resolve(env.WEB_DIST);
  if (!env.isProd) return null;
  // The backend is bundled into backend/dist/server.js, so the repository root is two levels up from this file at run time.
  return fileURLToPath(new URL('../../frontend/dist', import.meta.url));
}

export const hasBadPath = (url: string): boolean => {
  const p = pathOf(url);
  return /(^|\/)\.\.?(\/|$)/.test(p) || /%2e|%2f|%5c|%00|\\|\0/i.test(p);
};

export async function registerWeb(app: FastifyInstance, env: Env): Promise<{ root: string } | null> {
  const root = resolveWebRoot(env);
  if (!root) return null;
  const indexFile = resolve(root, 'index.html');
  if (!existsSync(indexFile) || !statSync(indexFile).isFile()) {
    if (env.isProd)
      throw new Error(
        `The web app was not found (${root}/index.html). Build it first (npm run build) or set WEB_DIST to the folder of the built app.`,
      );
    app.log.warn({ webDist: root }, 'WEB_DIST does not contain a built web app: only the API is served');
    return null;
  }

  await app.register(fastifyStatic, {
    root,
    wildcard: false,
    index: 'index.html',
    redirect: false,
    list: false,
    dotfiles: 'deny',
    serveDotFiles: false,
    preCompressed: true,
    cacheControl: false, // set per file in setHeaders below
    globIgnore: ['**/*.br', '**/*.gz'],
    logLevel: 'warn', // asset hits are not worth a log line each; errors and warnings still are
    // @fastify/static >= 9 hands over the Fastify REPLY (`reply.header`); 8.x handed over the raw response (`res.setHeader`). Both are served the same way.
    setHeaders(target: { header?: (k: string, v: string) => unknown; setHeader?: (k: string, v: string) => unknown }, filePath: string) {
      const set = (k: string, v: string) => (typeof target.header === 'function' ? target.header(k, v) : target.setHeader!(k, v));
      const rel = relative(root, filePath)
        .split(sep)
        .join('/')
        .replace(/\.(?:br|gz)$/, ''); // the pre-compressed twin is cached like its original
      if (rel.startsWith('assets/')) set('cache-control', `public, max-age=${ONE_YEAR}, immutable`);
      else if (LOGO_FILES.has(rel)) set('cache-control', 'public, max-age=86400');
      else set('cache-control', 'no-cache'); // index.html, llms*.txt, favicon, theme-init.js: always revalidate
      if (COMPRESSIBLE.test(rel)) set('vary', 'Accept-Encoding');
    },
  });

  // Apple Pay: the card processor checks that we control the domain by fetching this fixed file (it is public and identical for everybody; the path is a
  // constant, no part of the request reaches the file system). The static plugin refuses dotfiles, so it has its own route.
  const applePayFile = resolve(root, '.well-known/apple-developer-merchantid-domain-association');
  if (existsSync(applePayFile)) {
    const body = readFileSync(applePayFile);
    app.get('/.well-known/apple-developer-merchantid-domain-association', async (_req, reply) =>
      reply.type('text/plain; charset=utf-8').header('cache-control', 'public, max-age=3600').send(body),
    );
  }

  const serveIndex = (reply: FastifyReply) => reply.type('text/html; charset=utf-8').sendFile('index.html');

  app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
    if (isMachinePath(req.url)) return reply.status(404).send({ error: { code: 'not_found', message: 'Not found.', requestId: req.id } });
    if (hasBadPath(req.url))
      return reply.status(400).send({ error: { code: 'validation_error', message: 'Invalid request.', requestId: req.id } });
    const path = pathOf(req.url);
    // `/.well-known/…` is for machines (domain checks): a file that is not there is a 404, never the web app's page.
    if (/^\/\.well-known(\/|$)/.test(path))
      return reply.status(404).send({ error: { code: 'not_found', message: 'Not found.', requestId: req.id } });
    const last = path.slice(path.lastIndexOf('/') + 1);
    if ((req.method === 'GET' || req.method === 'HEAD') && !last.includes('.')) return serveIndex(reply);
    return reply.status(404).send({ error: { code: 'not_found', message: 'Not found.', requestId: req.id } });
  });
  return { root };
}
