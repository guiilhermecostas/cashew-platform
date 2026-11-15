import { KPI_DEFAULT_DAYS, KPI_RANGES, KPI_TZ_MAX, KPI_TZ_PATTERN, percentChange, type KpiDays } from '@cashew/shared';

/** Which direction is an improvement for a metric. `none` = neither (shown neutral). */
export type Better = 'up' | 'down' | 'none';

export interface DeltaView {
  /** good / bad follow `better`; flat = unchanged, no previous data, or a metric without a good direction. */
  tone: 'good' | 'bad' | 'flat';
  arrow: '▲' | '▼' | null;
  /** Short text next to the arrow, e.g. "12.5%" or "3.2 pts". */
  text: string;
  /** Full sentence for assistive tech. */
  sr: string;
}

const toneOf = (change: number, better: Better): DeltaView['tone'] =>
  change === 0 || better === 'none' ? 'flat' : change > 0 === (better === 'up') ? 'good' : 'bad';

function view(change: number, text: string, better: Better, unit: string, against = 'the previous period'): DeltaView {
  const dir = change > 0 ? 'Up' : change < 0 ? 'Down' : 'Unchanged';
  const tone = toneOf(change, better);
  const verdict = tone === 'good' ? ', an improvement' : tone === 'bad' ? ', a decline' : '';
  return {
    tone,
    arrow: change > 0 ? '▲' : change < 0 ? '▼' : null,
    text,
    sr: change === 0 ? `Unchanged vs ${against}` : `${dir} ${text} ${unit}vs ${against}${verdict}`,
  };
}

/** Relative change in percent. "New" when there was nothing before, "—" when there is nothing at all (never NaN / Infinity). */
export function percentDelta(current: number, previous: number, better: Better, against = 'the previous period'): DeltaView {
  const pct = percentChange(current, previous);
  if (pct === null)
    return current > 0
      ? { tone: 'flat', arrow: null, text: 'New', sr: `New: nothing in ${against}` }
      : { tone: 'flat', arrow: null, text: '—', sr: 'No change data: nothing in either period' };
  const r = Math.round(pct * 10) / 10;
  return view(r, `${Math.abs(r).toFixed(1)}%`, better, '', against);
}

/** Change of a rate (0..1 fractions) in percentage points. "—" when either period has no rate. */
export function pointsDelta(current: number | null, previous: number | null, better: Better, against = 'the previous period'): DeltaView {
  if (current === null || previous === null) return { tone: 'flat', arrow: null, text: '—', sr: 'No comparison available' };
  const r = Math.round((current - previous) * 1000) / 10;
  return view(r, `${Math.abs(r).toFixed(1)} pts`, better, '', against);
}

/** 0.943 → "94.3%"; null → "—". */
export const formatRate = (r: number | null, digits = 1): string => (r === null ? '—' : `${(r * 100).toFixed(digits)}%`);

/** Hours → "45 s", "12 min", "3.5 h" or "2.1 days"; null → "—". */
export function formatDuration(hours: number | null): string {
  if (hours === null) return '—';
  const min = hours * 60;
  if (min < 2) return `${Math.max(1, Math.round(min * 60))} s`;
  if (hours < 1) return `${Math.round(min)} min`;
  if (hours < 48) return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h`;
  return `${(hours / 24).toFixed(1)} days`;
}

/** Days → "6.0 days"; null → "—". */
export const formatDays = (d: number | null): string => (d === null ? '—' : `${d.toFixed(1)} days`);

/** The viewer's IANA time zone (what the server buckets by), or "UTC" when the browser does not tell. */
export function detectTimeZone(): string {
  try {
    const tz = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.length <= KPI_TZ_MAX && KPI_TZ_PATTERN.test(tz) ? tz : 'UTC';
  } catch {
    return 'UTC';
  }
}

/** URL value of a period preset ("30d") → days; anything unknown → the default. */
export const rangeToDays = (key: string | null): KpiDays => KPI_RANGES.find((r) => r.key === key)?.days ?? KPI_DEFAULT_DAYS;
export const daysToRange = (days: number): string => KPI_RANGES.find((r) => r.days === days)?.key ?? '30d';

const utcDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const utcLong = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** "2026-03-05" is a calendar day in the viewer's zone, not an instant: format it as UTC so it never shifts. */
export const dayShort = (key: string): string => utcDay.format(Date.parse(`${key}T00:00:00Z`));
export const dayLong = (key: string): string => utcLong.format(Date.parse(`${key}T00:00:00Z`));
export const dayMs = (key: string): number => Date.parse(`${key}T00:00:00Z`);

/** Axis label without ".00" noise: "$1,200.00" -> "$1,200". */
export const trimZeros = (s: string): string => s.replace(/[.,]00(?=\D*$)/, '');
