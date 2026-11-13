import { defineConfig } from 'vitest/config';

// Sign-ups hash passwords with Argon2id (deliberately slow, 46 MiB each); test files run in parallel, so allow generous headroom on busy machines/CI.
// globalSetup starts one real PostgreSQL (embedded-postgres) for the whole run; every test file clones its own database from a migrated template.
export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
    globalSetup: ['./test/global-setup.ts'],
    teardownTimeout: 30_000,
  },
});
