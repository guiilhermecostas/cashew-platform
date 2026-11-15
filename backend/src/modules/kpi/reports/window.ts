import {
  autoBucketSize,
  bucketKeys,
  comparisonWindow,
  dayNumber,
  type KpiBucketSize,
  type KpiReportMeta,
  type KpiReportQuery,
  type KpiReportTopic,
  type KpiWindow,
} from '@cashew/shared';
import type { Db } from '../../../db/client.js';
import { createZoneClock, type ZoneClock } from '../buckets.js';
import { pgZone, type Range } from './sql.js';

export interface ResolvedWindow {
  win: KpiWindow;
  /** The same window as instants: [local midnight of the first day, local midnight after the last day), ISO-8601 UTC. */
  range: Range;
  /** Every bucket key (first local day of the bucket) the series of this window has, oldest first. */
  keys: string[];
}
export interface Windows {
  clock: ZoneClock;
  /** The zone PostgreSQL buckets by (the viewer's when its tz database knows it, UTC otherwise). */
  zone: string;
  bucket: KpiBucketSize;
  current: ResolvedWindow;
  comparison: (ResolvedWindow & { mode: KpiReportQuery['compare'] }) | null;
}

/**
 * Turns the local calendar days of a query into instants (the zone clock knows daylight saving) and picks the bucket size.
 * Pure apart from reading PostgreSQL's zone list once per process.
 */
export async function resolveWindows(db: Db, q: KpiReportQuery): Promise<Windows> {
  const clock = createZoneClock(q.tz);
  const zone = await pgZone(db, clock.timeZone);
  const days = dayNumber(q.to) - dayNumber(q.from) + 1;
  const bucket: KpiBucketSize = q.granularity === 'auto' ? autoBucketSize(days) : q.granularity;
  const resolve = (w: KpiWindow): ResolvedWindow => ({
    win: w,
    range: {
      from: new Date(clock.dayStartUtc(dayNumber(w.from))).toISOString(),
      to: new Date(clock.dayStartUtc(dayNumber(w.to) + 1)).toISOString(),
    },
    keys: bucketKeys(w.from, w.to, bucket),
  });
  const current = resolve({ from: q.from, to: q.to, days });
  const cmp = comparisonWindow({ from: q.from, to: q.to }, q.compare, { from: q.compareFrom, to: q.compareTo });
  return { clock, zone, bucket, current, comparison: cmp ? { ...resolve(cmp), mode: q.compare } : null };
}

type FilterGroup = KpiReportMeta['applied'][number];
const requested = (q: KpiReportQuery): FilterGroup[] => [
  ...(q.method ? (['method'] as const) : []),
  ...(q.brand ? (['brand'] as const) : []),
  ...(q.status ? (['status'] as const) : []),
  ...(q.minAmount !== undefined || q.maxAmount !== undefined ? (['amount'] as const) : []),
];

/** The `meta` block every report starts with: what was asked, what was used, and which filters this topic could not honour. */
export function metaFor(topic: KpiReportTopic, q: KpiReportQuery, w: Windows, honoured: readonly FilterGroup[], now: Date): KpiReportMeta {
  const asked = requested(q);
  return {
    topic,
    mode: q.mode,
    currency: q.currency,
    timeZone: w.clock.timeZone,
    bucket: w.bucket,
    generatedAt: now.toISOString(),
    period: w.current.win,
    comparison: w.comparison ? { mode: w.comparison.mode, period: w.comparison.win } : null,
    applied: asked.filter((f) => honoured.includes(f)),
    ignored: asked.filter((f) => !honoured.includes(f)),
  };
}

/** Zero-fills a series: one point per bucket key of the window, from the rows the database returned (empty buckets are real zeros). */
export function fill<T extends { date: string }>(keys: string[], rows: Map<string, Omit<T, 'date'>>, zero: Omit<T, 'date'>): T[] {
  return keys.map((date) => ({ date, ...(rows.get(date) ?? zero) }) as T);
}
