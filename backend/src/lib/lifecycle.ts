import type { FastifyInstance } from 'fastify';
import { describeError } from './redact.js';

export interface LifecycleOptions {
  /** How long in-flight requests get to finish after SIGTERM/SIGINT before the process exits anyway. Default 10 s. */
  drainMs?: number;
  /** Test seam. */
  exit?: (code: number) => void;
}

/**
 * Process-level safety net for a long-running server on a platform that restarts crashed processes.
 *
 *  - SIGTERM / SIGINT: stop accepting connections, let in-flight requests finish (bounded by `drainMs`), run the app's close hooks
 *    (webhook timers, mail queue, database pool) and exit 0. A second signal, or the deadline, exits 1 immediately.
 *  - uncaughtException / unhandledRejection: log a sanitised description and exit non-zero without trying to carry on. After one of these
 *    the process state is unknown, so the platform's restart is the safe recovery. (A rejected promise that nobody awaited is treated the
 *    same way: Node's own default since v15.)
 */
export function installLifecycle(app: FastifyInstance, opts: LifecycleOptions = {}): void {
  const exit = opts.exit ?? ((code: number) => process.exit(code));
  const drainMs = opts.drainMs ?? 10_000;
  let closing = false;

  const shutdown = async (signal: string) => {
    if (closing) {
      app.log.warn({ signal }, 'second signal while shutting down: exiting now');
      return exit(1);
    }
    closing = true;
    app.log.info({ signal, drainMs }, 'shutting down: no new connections, draining in-flight requests');
    const deadline = setTimeout(() => {
      app.log.error({ drainMs }, 'drain deadline reached: exiting with requests still open');
      exit(1);
    }, drainMs);
    deadline.unref();
    try {
      await app.close();
      app.log.info('shutdown complete');
      clearTimeout(deadline);
      exit(0);
    } catch (e) {
      app.log.error({ err: describeError(e) }, 'error while shutting down');
      exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  const crash = (kind: string) => (reason: unknown) => {
    app.log.fatal({ kind, err: describeError(reason) }, 'fatal error: exiting so the platform restarts the process');
    // Give the log line a moment to reach stdout, then leave. No graceful close: the state of the process is unknown.
    process.exitCode = 1;
    setTimeout(() => exit(1), 100);
  };
  process.on('uncaughtException', crash('uncaughtException'));
  process.on('unhandledRejection', crash('unhandledRejection'));
}
