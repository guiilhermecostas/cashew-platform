import { statfs } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { AppError } from './errors.js';
import { clientKey } from './client-key.js';

/**
 * Protects the persistent disk that holds the encrypted identity documents (AUDIT-HTTP-11). The per-account cap (16 files x 5 MB) and the route rate
 * limit leave a gap: about thirteen free, e-mail-verified accounts fill a 1 GB disk, after which EVERY upload fails with a 500 and the disk stays full.
 *
 *  - a byte budget per client network per hour and one for all clients together per hour (in memory, per instance): the 429 / 503 comes BEFORE the
 *    body is read, judged by the declared Content-Length;
 *  - a free-space floor: below it uploads answer 503 `storage_unavailable` (nothing is written), so the disk can never be filled to ENOSPC by uploads.
 */
export interface UploadGuardOptions {
  dir: string;
  /** Free space that must remain, in bytes. 0 switches the check off. */
  minFreeBytes: number;
  perClientBytesPerHour: number;
  globalBytesPerHour: number;
  now?: () => number;
  /** Tests: replaces `statfs`. */
  freeBytes?: (dir: string) => Promise<number | null>;
}

const HOUR = 3_600_000;

/** Free bytes of the file system that holds `dir` (or its nearest existing parent); null when it cannot be read (the guard then fails open). */
export async function freeBytesOf(dir: string): Promise<number | null> {
  let d = resolve(dir);
  for (let i = 0; i < 16; i++) {
    try {
      const s = await statfs(d);
      return Number(s.bavail) * Number(s.bsize);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return null;
      const parent = dirname(d);
      if (parent === d) return null;
      d = parent;
    }
  }
  return null;
}

export class UploadGuard {
  private readonly clients = new Map<string, { start: number; bytes: number }>();
  private global = { start: 0, bytes: 0 };
  constructor(private readonly o: UploadGuardOptions) {}

  private now() {
    return this.o.now?.() ?? Date.now();
  }
  private bucket(b: { start: number; bytes: number }, now: number) {
    if (now - b.start >= HOUR) {
      b.start = now;
      b.bytes = 0;
    }
    return b;
  }

  /** Throws when an upload of about `bytes` must not be accepted right now. Counts nothing: call `record` once the file was stored. */
  async check(ip: string, bytes: number): Promise<void> {
    const now = this.now();
    const c = this.bucket(this.clients.get(clientKey(ip)) ?? { start: now, bytes: 0 }, now);
    if (c.bytes + bytes > this.o.perClientBytesPerHour)
      throw new AppError('rate_limited', 'Too many uploads from your network. Please try again in a while.', 429, undefined, {
        'retry-after': '600',
      });
    const g = this.bucket(this.global, now);
    if (g.bytes + bytes > this.o.globalBytesPerHour)
      throw new AppError('storage_unavailable', 'Uploads are paused for a moment. Please try again shortly.', 503, undefined, {
        'retry-after': '300',
      });
    if (this.o.minFreeBytes > 0) {
      const free = await (this.o.freeBytes ?? freeBytesOf)(this.o.dir);
      if (free !== null && free - bytes < this.o.minFreeBytes)
        throw new AppError('storage_unavailable', 'We cannot store documents right now. Please try again later.', 503, undefined, {
          'retry-after': '600',
        });
    }
  }

  /** Counts a stored file against the budgets. */
  record(ip: string, bytes: number): void {
    const now = this.now();
    const key = clientKey(ip);
    const c = this.bucket(this.clients.get(key) ?? { start: now, bytes: 0 }, now);
    c.bytes += bytes;
    this.clients.set(key, c);
    this.bucket(this.global, now).bytes += bytes;
    if (this.clients.size > 5_000) for (const [k, v] of this.clients) if (now - v.start >= HOUR) this.clients.delete(k); // keep the map bounded
  }
}
