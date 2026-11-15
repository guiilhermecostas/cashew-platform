/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

/**
 * Vendor libraries get their own, rarely changing chunks: after a deploy a returning visitor re-downloads the application code only, not React,
 * the router, React Query and Zod again (long-term caching; docs/performance.md). Everything else (libphonenumber, Stripe's wrapper, flags…)
 * stays with the lazy pages that use it, so it is never part of the first screen. Keep the list short: every group is one more request.
 */
const VENDOR_CHUNKS: Array<[string, RegExp]> = [
  ['vendor-react', /node_modules\/(?:react|react-dom|scheduler)\//],
  ['vendor-router', /node_modules\/(?:react-router|react-router-dom)\//],
  ['vendor-query', /node_modules\/@tanstack\//],
  ['vendor-zod', /node_modules\/zod\//],
];
const manualChunks = (id: string): string | undefined => VENDOR_CHUNKS.find(([, re]) => re.test(id))?.[0];

/**
 * Preloads the one font file every first screen needs (the Latin subset of Inter), so text does not wait for the stylesheet to be parsed and the
 * font request to start. Same-origin and `crossorigin` (fonts always are), so the strict CSP (`font-src 'self'`) is untouched.
 */
function preloadLatinFont(): Plugin {
  return {
    name: 'cw-preload-latin-font',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const file = Object.keys(ctx.bundle ?? {}).find((f) => /inter-latin-wght-normal-[\w-]+\.woff2$/.test(f));
        if (!file) return [];
        return [
          { tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href: `/${file}` }, injectTo: 'head' },
        ];
      },
    },
  };
}

// changeOrigin stays false so the browser's Origin header (http://localhost:5173) reaches the API untouched.
// /v1 = public merchant API (Bearer keys), /webhooks = Stripe webhooks: both reachable through the dev server for docs examples.
// API_TARGET overrides where the proxy points (e.g. a second API instance for end-to-end checks): shell variable first, then
// frontend/.env(.local); the default is unchanged. It is a dev-server setting, never shipped to the browser (see .env.example).
export default defineConfig(({ mode }) => {
  const API_TARGET = process.env.API_TARGET ?? loadEnv(mode, process.cwd(), 'API_TARGET').API_TARGET ?? 'http://localhost:4000';
  const API_PROXY = {
    '/api': { target: API_TARGET, changeOrigin: false },
    '/v1': { target: API_TARGET, changeOrigin: false },
    '/webhooks': { target: API_TARGET, changeOrigin: false },
  };
  return {
    // The commit this bundle was built from (Render sets RENDER_GIT_COMMIT); the server reports its own in `x-build-id` (lib/build.ts).
    define: { __BUILD_ID__: JSON.stringify((process.env.RENDER_GIT_COMMIT ?? 'dev').slice(0, 12)) },
    plugins: [react(), preloadLatinFont()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: API_PROXY,
    },
    preview: { port: 5173, strictPort: true, proxy: API_PROXY },
    build: {
      sourcemap: false,
      target: 'es2022',
      rollupOptions: { output: { manualChunks } },
      // Country flags must stay separate, lazily-requested files: inlining ~270 SVGs as data URIs would bloat the JS bundle.
      assetsInlineLimit: (file) => (file.includes('/flag-icons/') ? false : undefined),
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      // Styles are not processed in tests, except when imported as raw text (the example project ships its CSS file as plain text).
      css: { include: [/\?raw$/] },
      include: ['src/**/*.test.{ts,tsx}'],
    },
  };
});
