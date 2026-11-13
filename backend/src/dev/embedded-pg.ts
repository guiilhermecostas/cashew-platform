import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import EmbeddedPostgres from 'embedded-postgres';

/**
 * A real PostgreSQL (the binaries come with the `embedded-postgres` npm package) managed from Node: no Docker, no system install.
 * Used by `npm run dev:db`, by the test suite (one cluster per run) and by the end-to-end checks. DEV TOOLING ONLY: never imported by the server.
 */
export interface Cluster {
  host: string;
  port: number;
  adminUser: string;
  adminPassword: string;
  dir: string;
  url(user: string, password: string, database: string): string;
  adminUrl(database?: string): string;
  stop(): Promise<void>;
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

export const randomSecret = (bytes = 24) => randomBytes(bytes).toString('base64url');

export async function startCluster(o: {
  /** Data directory. Omit for a throw-away one in the OS temp folder (removed again by `stop`). */
  dir?: string;
  port?: number;
  adminPassword?: string;
  /** Throw-away mode for tests: no fsync, lots of connections. */
  fast?: boolean;
  quiet?: boolean;
}): Promise<Cluster> {
  const temporary = !o.dir;
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), 'cashew-pg-'));
  const port = o.port ?? (await freePort());
  const adminPassword = o.adminPassword ?? randomSecret();
  const log = o.quiet === false ? console.log : () => undefined;
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    port,
    user: 'postgres',
    password: adminPassword,
    authMethod: 'scram-sha-256',
    persistent: true, // we remove throw-away directories ourselves
    autoRehydrateSymlinks: true, // also works when npm skipped the package's install script (npm >= 11 asks before running them)
    initdbFlags: ['--encoding=UTF8', '--locale=C', ...(o.fast ? ['--no-sync'] : [])],
    postgresFlags: [
      '-c',
      'listen_addresses=127.0.0.1', // never reachable from the network
      '-c',
      'unix_socket_directories=',
      '-c',
      'max_connections=400',
      '-c',
      'log_min_messages=warning',
      ...(o.fast ? ['-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'] : []),
    ],
    onLog: log,
    onError: log,
  });
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, 'PG_VERSION'))) await pg.initialise();
  await pg.start();
  let stopped = false;
  const url = (user: string, password: string, database: string) =>
    `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}@127.0.0.1:${port}/${encodeURIComponent(database)}`;
  return {
    host: '127.0.0.1',
    port,
    adminUser: 'postgres',
    adminPassword,
    dir,
    url,
    adminUrl: (database = 'postgres') => url('postgres', adminPassword, database),
    async stop() {
      if (stopped) return;
      stopped = true;
      await pg.stop();
      if (temporary) rmSync(dir, { recursive: true, force: true });
    },
  };
}
