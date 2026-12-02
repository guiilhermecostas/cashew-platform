import type { FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import type { Env } from '../config/env.js';
import { isMachinePath } from './web.js';

/** Strict CSP of the whole app; the hosted checkout (/pay/*) gets Stripe's hosts added and nothing else. */
export const strictDirectives = (isProd: boolean): Record<string, string[]> => ({
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'"],
  // Kept ON PURPOSE: the web app sets React `style={{…}}` attributes in 120+ places (layout values computed at run time); the CSP would block every one
  // of them and break the pages. Inline <style> elements and <script> stay forbidden (style-src / script-src are 'self'), which is what matters.
  'style-src-attr': ["'unsafe-inline'"],
  'img-src': ["'self'", 'data:'],
  'font-src': ["'self'"],
  'connect-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
  // Violations are reported to our own endpoint (plugins/csp-report.ts): `report-uri` for every browser, `report-to` for the Reporting API.
  'report-uri': ['/csp-report'],
  'report-to': ['csp'],
  ...(isProd ? { 'upgrade-insecure-requests': [] } : {}),
});
export const checkoutDirectives = (isProd: boolean): Record<string, string[]> => ({
  ...strictDirectives(isProd),
  'script-src': ["'self'", 'https://js.stripe.com'],
  'frame-src': ['https://js.stripe.com', 'https://hooks.stripe.com'],
  'connect-src': ["'self'", 'https://api.stripe.com', 'https://m.stripe.network'],
  'img-src': ["'self'", 'data:', 'https://*.stripe.com'],
});
/**
 * The face-verification page (`/face`, ADR-0031, ADR-0037) runs a face-landmark model in the browser (WebAssembly, served from our own `/face-assets/`). Compiling
 * WebAssembly needs `'wasm-unsafe-eval'` and NOTHING else is relaxed: scripts and the model still come from this origin only, `eval` stays forbidden, and no
 * other page gets it. The video preview is a camera stream (no URL), so no `media-src` is needed.
 */
export const faceDirectives = (isProd: boolean): Record<string, string[]> => ({
  ...strictDirectives(isProd),
  'script-src': ["'self'", "'wasm-unsafe-eval'"],
});
export const serializeCsp = (d: Record<string, string[]>) =>
  Object.entries(d)
    .map(([k, v]) => (v.length ? `${k} ${v.join(' ')}` : k))
    .join('; ');

/**
 * Everything is denied, except:
 *  - the face-verification page (`/face`, ADR-0031) may use the camera of its own origin (never the microphone);
 *  - the staff console (`/admin`, ADR-0038) may use the camera, the microphone and the screen of its own origin, for Meet. The policy belongs to the DOCUMENT:
 *    the console is one page that changes its address without reloading, so it has to be allowed on every `/admin/…` address, not only on `/admin/meet`.
 *    A page still has to ask the person (the browser's own prompt) every time, and nothing is allowed for an embedded frame.
 * Each match is exact on the path (or `/x/…`), never a prefix of another word.
 */
const FACE_PAGE = /^\/face(\/|$)/;
const ADMIN_PAGE = /^\/admin(\/|$)/;
/**
 * The hosted checkout (`/pay/…`) may use the Payment Request API (Apple Pay, Google Pay): the card form is Stripe's iframe, which needs `payment` for its own
 * origin as well as ours. Nothing else on the site may.
 */
const CHECKOUT_PAGE = /^\/pay(\/|$)/;
export const permissionsPolicy = (path: string): string => {
  const admin = ADMIN_PAGE.test(path) ? '(self)' : '()';
  return `camera=${FACE_PAGE.test(path) || ADMIN_PAGE.test(path) ? '(self)' : '()'}, microphone=${admin}, display-capture=${admin}, geolocation=(), payment=${CHECKOUT_PAGE.test(path) ? '(self "https://js.stripe.com")' : '()'}, usb=()`;
};

const NO_STORE_PATHS = new Set(['/healthz', '/readyz']);

/**
 * Security headers on every response (called once on the root instance, so the hooks apply to the whole app):
 *
 *  - CSP: strict everywhere; only the hosted checkout HTML (`/pay/*`) may load Stripe's scripts and frames.
 *  - HSTS (`max-age=31536000; includeSubDomains`) only on requests that arrived over HTTPS through the trusted proxy: `req.protocol`
 *    honours X-Forwarded-Proto exactly as far as TRUST_PROXY allows, so a client cannot trigger it with a header.
 *  - nosniff, no-referrer, frame denial (X-Frame-Options + frame-ancestors), COOP/CORP same-origin, a restrictive Permissions-Policy.
 *  - `Cache-Control: no-store` on every API / webhook / health response.
 */
export async function registerSecurityHeaders(app: FastifyInstance, env: Env): Promise<void> {
  await app.register(helmet, {
    contentSecurityPolicy: { useDefaults: false, directives: strictDirectives(env.isProd) },
    hsts: false, // set below, only for requests that really arrived over HTTPS
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    xFrameOptions: { action: 'deny' },
  });
  app.addHook('onSend', async (req, reply) => {
    const path = req.url.split('?')[0]!;
    reply.header('permissions-policy', permissionsPolicy(path));
    reply.header('x-request-id', req.id);
    if (env.isProd && req.protocol === 'https')
      reply.header(
        'strict-transport-security',
        env.HSTS_PRELOAD ? 'max-age=63072000; includeSubDomains; preload' : 'max-age=31536000; includeSubDomains',
      );
    reply.header('reporting-endpoints', 'csp="/csp-report"');
    // The logo inside e-mails is loaded by mail clients from other origins: the only response that may be embedded cross-origin.
    if (path === '/email-logo.png') reply.header('cross-origin-resource-policy', 'cross-origin');
    // The staff console is not for search engines (its API answers must not be indexed or cached either).
    // Judged by the matched route as well as by the request line: a percent-escaped spelling (`/%61pi/…`) reaches the same handlers.
    const routeUrl = req.routeOptions?.url ?? '';
    // The face-verification page is reached from a private e-mail link only: never indexed.
    if (FACE_PAGE.test(path) || /^\/(api\/)?admin(\/|$)/.test(path) || /^\/api\/admin(\/|$)/.test(routeUrl))
      reply.header('x-robots-tag', 'noindex, nofollow');
    if (isMachinePath(req.url) || isMachinePath(routeUrl) || NO_STORE_PATHS.has(path)) {
      reply.header('cache-control', 'no-store');
      reply.header('pragma', 'no-cache');
    }
    // The face-verification page (HTML only): the same policy plus WebAssembly, for the movement check's model. Its model files are plain static files.
    if (FACE_PAGE.test(path) && String(reply.getHeader('content-type') ?? '').startsWith('text/html'))
      reply.header('content-security-policy', serializeCsp(faceDirectives(env.isProd)));
    // Hosted checkout (HTML only): the only place that may load Stripe's scripts/frames. Every other response keeps the strict policy.
    if (/^\/pay(\/|$)/.test(path) && String(reply.getHeader('content-type') ?? '').startsWith('text/html'))
      reply.header('content-security-policy', serializeCsp(checkoutDirectives(env.isProd)));
  });
}
