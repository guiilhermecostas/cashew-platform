import { AppError } from './errors.js';

/**
 * A global concurrency limit for password hashing (AUDIT-HTTP-10). Argon2id here costs about 46 MiB and ~100 ms of a libuv worker thread per hash;
 * unknown e-mail addresses burn the same CPU as real ones (that is what keeps the answers equal), so a stream of sign-in, sign-up or password-change
 * attempts from many addresses could occupy every worker and starve everything else that needs one (file reads, zlib, DNS, uploads).
 *
 * At most `concurrency` hashes run at once; the rest wait in a bounded queue for at most `maxWaitMs`; when the queue is full or the wait is over the
 * caller gets a 503 with Retry-After instead of making everybody wait. Nothing here blocks the event loop: it only decides WHEN a hash may start.
 */
export interface ArgonGateOptions {
  /** Hashes that may run at the same time. */
  concurrency: number;
  /** Callers that may wait for a slot. */
  maxQueue: number;
  /** How long a caller may wait for a slot. */
  maxWaitMs: number;
}

const isTest = process.env.NODE_ENV === 'test';
const fromEnv = (name: string, fallback: number): number => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};
const DEFAULTS: ArgonGateOptions = {
  concurrency: fromEnv('ARGON2_MAX_CONCURRENT', isTest ? 8 : 2),
  maxQueue: fromEnv('ARGON2_MAX_QUEUE', isTest ? 5_000 : 64),
  maxWaitMs: fromEnv('ARGON2_MAX_WAIT_MS', isTest ? 120_000 : 5_000),
};

export const serviceBusy = (): AppError =>
  new AppError('service_busy', 'The service is busy right now. Please try again in a moment.', 503, undefined, { 'retry-after': '3' });

interface Waiter {
  start: () => void;
  timer: NodeJS.Timeout;
}

class Gate {
  private active = 0;
  private readonly queue: Waiter[] = [];
  constructor(private opts: ArgonGateOptions) {}

  configure(opts: Partial<ArgonGateOptions>): void {
    this.opts = { ...this.opts, ...opts };
  }
  stats(): { active: number; queued: number } {
    return { active: this.active, queued: this.queue.length };
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.opts.concurrency) {
      if (this.queue.length >= this.opts.maxQueue) throw serviceBusy();
      await new Promise<void>((resolve, reject) => {
        const w: Waiter = {
          start: () => {
            clearTimeout(w.timer);
            resolve();
          },
          timer: setTimeout(() => {
            const i = this.queue.indexOf(w);
            if (i >= 0) this.queue.splice(i, 1);
            reject(serviceBusy());
          }, this.opts.maxWaitMs),
        };
        w.timer.unref();
        this.queue.push(w);
      });
      // the slot was handed over by `release` (active was not decremented)
    } else this.active++;
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private release(): void {
    const next = this.queue.shift();
    if (next)
      next.start(); // hand the slot straight to the oldest waiter
    else this.active--;
  }
}

const gate = new Gate(DEFAULTS);

/** Runs one Argon2 hash or verification under the global limit. */
export const runArgon = <T>(fn: () => Promise<T>): Promise<T> => gate.run(fn);
/** Tests only: change the limits. */
export const configureArgonGate = (opts: Partial<ArgonGateOptions>): void => gate.configure(opts);
export const argonGateStats = (): { active: number; queued: number } => gate.stats();
export const ARGON_GATE_DEFAULTS: Readonly<ArgonGateOptions> = DEFAULTS;
