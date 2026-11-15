import { defineConfig } from 'tsup';

/**
 * `server` is the application. `admin-create` and `admin-reset` are the staff-account tools (docs/admin.md): they are compiled too because the
 * production image and the Render service have no `tsx` (npm prune --omit=dev removes it), so `npm run admin:create` cannot run there;
 * `node backend/dist/admin-create.js --email … --name … --role …` can (AUDIT-OPS-13).
 */
export default defineConfig({
  entry: { server: 'src/server.ts', 'admin-create': 'src/scripts/admin-create.ts', 'admin-reset': 'src/scripts/admin-reset.ts' },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: ['@cashew/shared'],
});
