// FIRST: sets the size of libuv's worker pool before anything uses it (see lib/threadpool.ts).
import './lib/threadpool.js';
import { loadEnv, type Env } from './config/env.js';
import { buildApp } from './app.js';
import { installLifecycle } from './lib/lifecycle.js';
import { describeError } from './lib/redact.js';

// Boot problems are printed as one readable block (never a secret value) and end the process with a non-zero code.
let env: Env;
try {
  env = loadEnv();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}

try {
  const app = await buildApp(env);
  installLifecycle(app);
  await app.listen({ host: env.HOST, port: env.PORT });
} catch (e) {
  console.error('Cash.ew could not start:', JSON.stringify(describeError(e)));
  process.exit(1);
}
