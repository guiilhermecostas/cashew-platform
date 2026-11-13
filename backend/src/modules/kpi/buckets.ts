/**
 * Time-zone aware day / weekday / hour bucketing for the KPI report. Pure functions, no I/O.
 *
 * A "local day number" is the number of whole days since 1970-01-01 on the viewer's wall clock. Working with it (instead of
 * Date objects) keeps bucketing to integer arithmetic once the UTC offset of an instant is known, and makes DST changes correct:
 * the offset is looked up per instant, so a 23-hour or 25-hour local day simply holds the payments that really happened in it.
 */
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
const QUARTER_MS = 900_000;

/** Resolves the zone to use: the requested IANA zone when the runtime knows it, otherwise "UTC". Never throws. */
export function resolveTimeZone(tz: string | undefined | null): string {
  if (!tz) return 'UTC';
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export interface ZoneClock {
  readonly timeZone: string;
  /** UTC offset of the zone at this instant, in milliseconds (positive east of Greenwich). */
  offsetMs(ms: number): number;
  /** Local calendar day of the instant, as days since 1970-01-01. */
  localDay(ms: number): number;
  /** Hour of the local day, 0-23. */
  localHour(ms: number): number;
  /** UTC instant at which the local day starts (local midnight). */
  dayStartUtc(day: number): number;
}

/** 0 = Monday … 6 = Sunday for a local day number (1970-01-01 was a Thursday). */
export const weekdayOf = (day: number): number => (((day + 3) % 7) + 7) % 7;
/** "YYYY-MM-DD" of a local day number. */
export const dayKey = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** Builds a clock for a zone. Offsets are memoised per UTC day (and per quarter hour on the rare days that contain a transition). */
export function createZoneClock(timeZone: string): ZoneClock {
  const tz = resolveTimeZone(timeZone);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  const raw = (ms: number): number => {
    const p: Record<string, number> = {};
    for (const part of fmt.formatToParts(new Date(ms))) if (part.type !== 'literal') p[part.type] = Number(part.value);
    const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, (p.hour ?? 0) % 24, p.minute ?? 0, p.second ?? 0);
    return asUtc - Math.floor(ms / 1000) * 1000;
  };
  const perDay = new Map<number, number | null>();
  const perQuarter = new Map<number, number>();
  const offsetMs = (ms: number): number => {
    const d = Math.floor(ms / DAY_MS);
    let steady = perDay.get(d);
    if (steady === undefined) {
      const a = raw(d * DAY_MS);
      steady = a === raw(d * DAY_MS + DAY_MS - 1) ? a : null;
      perDay.set(d, steady);
    }
    if (steady !== null) return steady;
    const q = Math.floor(ms / QUARTER_MS);
    let o = perQuarter.get(q);
    if (o === undefined) perQuarter.set(q, (o = raw(q * QUARTER_MS)));
    return o;
  };
  return {
    timeZone: tz,
    offsetMs,
    localDay: (ms) => Math.floor((ms + offsetMs(ms)) / DAY_MS),
    localHour: (ms) => Math.floor(((((ms + offsetMs(ms)) % DAY_MS) + DAY_MS) % DAY_MS) / HOUR_MS),
    dayStartUtc(day) {
      const wall = day * DAY_MS; // the wall-clock time we are looking for, read as if it were UTC
      const o1 = offsetMs(wall);
      const guess = wall - o1;
      const o2 = offsetMs(guess);
      return o2 === o1 ? guess : wall - o2;
    },
  };
}

export type Granularity = 'day' | 'week';

/** Daily buckets up to 90 days, 7-day blocks for the 12-month view (the oldest block is the short one, the newest is always full). */
export const granularityFor = (days: number): Granularity => (days > 90 ? 'week' : 'day');

export interface BucketPlan {
  granularity: Granularity;
  count: number;
  /** Bucket index of the n-th day of the window (0 = first day). */
  of(dayIndex: number): number;
  /** Local day number of the first day of bucket b. */
  startDay(b: number): number;
}
export function planBuckets(firstDay: number, days: number, granularity: Granularity): BucketPlan {
  if (granularity === 'day') return { granularity, count: days, of: (i) => i, startDay: (b) => firstDay + b };
  const pad = (7 - (days % 7)) % 7;
  return {
    granularity,
    count: Math.ceil((days + pad) / 7),
    of: (i) => Math.floor((i + pad) / 7),
    startDay: (b) => firstDay + Math.max(0, b * 7 - pad),
  };
}
