import { KPI_CSV_ROW_CAP, KPI_METRIC_KIND, type KpiCompareReport } from '@cashew/shared';

/**
 * Server-side CSV of a report, in LONG form (one row per figure: section, period, key, metric, unit, value) so that every topic shares one
 * shape that pivots well in a spreadsheet. Amounts are written in major units ("12.50"), rates as fractions, durations in hours.
 * A text cell that a spreadsheet could read as a formula (= + - @ tab, CR) is prefixed with an apostrophe; numbers are written as numbers.
 */
type Cell = string | number | null;
export const CSV_COLUMNS = ['section', 'period', 'key', 'metric', 'unit', 'value'] as const;

const MONEY = new Set([
  'gross', 'fees', 'amount', 'fee', 'usdt', 'paidUsdt', 'pendingGross', 'revenue', 'available', 'pending', 'percentagePart', 'fixedPart', 'untracked', 'previousFee',
]); // prettier-ignore
const HOURS = new Set(['averageHoursToRefund', 'averageHoursToPaid']);
const RATES = new Set(['top10', 'topTenPercent']);
const IDENTITY = ['date', 'key', 'reason', 'status', 'network', 'weekday', 'hour', 'upToHours', 'from'] as const;

type Unit = 'money' | 'count' | 'hours' | 'rate';
const unitOf = (field: string): Unit => (MONEY.has(field) ? 'money' : HOURS.has(field) ? 'hours' : RATES.has(field) ? 'rate' : 'count');
const format = (v: number, u: Unit): string =>
  u === 'money' ? (v / 100).toFixed(2) : u === 'rate' ? v.toFixed(4) : u === 'hours' ? v.toFixed(2) : String(v);

/** One cell of the file: quotes when needed, and neutralises a formula start in TEXT. */
export function csvCell(v: Cell): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

type Entry = [section: string, period: 'current' | 'comparison', key: string, metric: string, unit: Unit, value: string];

/** Flattens a report (everything except `meta`) into long-form entries. Only numbers are emitted: no free text from the data reaches a cell. */
function entries(report: { meta: unknown } & Record<string, unknown>): Entry[] {
  const out: Entry[] = [];
  const emit = (section: string, period: Entry[1], key: string, field: string, value: unknown, unit: Unit = unitOf(field)) => {
    if (typeof value === 'number' && Number.isFinite(value)) out.push([section, period, key, field, unit, format(value, unit)]);
  };
  const object = (section: string, period: Entry[1], key: string, o: Record<string, unknown>, skip: readonly string[] = []) => {
    for (const [field, value] of Object.entries(o)) {
      if (skip.includes(field)) continue;
      if (field === 'previous' && value && typeof value === 'object') object(section, 'comparison', key, value as Record<string, unknown>);
      else if (value && typeof value === 'object' && !Array.isArray(value))
        object(`${section}.${field}`, period, key, value as Record<string, unknown>);
      else if (Array.isArray(value)) rows(`${section}.${field}`, period, value);
      else emit(section, period, key, field, value);
    }
  };
  const rows = (section: string, period: Entry[1], list: unknown[]) => {
    list.forEach((item, i) => {
      if (!item || typeof item !== 'object') return;
      const o = item as Record<string, unknown>;
      const idField = IDENTITY.find((f) => o[f] !== undefined && o[f] !== null);
      const key = idField ? String(o[idField]) : o.upToHours === null ? 'longer' : String(i);
      object(section, period, key, o, IDENTITY);
    });
  };
  for (const [name, value] of Object.entries(report)) {
    if (name === 'meta' || name === 'metric' || name === 'dimension') continue;
    if (name === 'compareSeries') rows('series', 'comparison', (value as unknown[] | null) ?? []);
    else if (name === 'totals') {
      const t = value as Record<string, Record<string, unknown> | null>;
      for (const [who, o] of Object.entries(t))
        if (o) object('totals', who === 'current' || who === 'a' ? 'current' : 'comparison', 'all', o);
    } else if (Array.isArray(value)) rows(name, 'current', value);
    else if (value && typeof value === 'object') object(name, 'current', 'all', value as Record<string, unknown>);
  }
  return out;
}

/** The CSV text of a report, header first, CRLF line endings, at most KPI_CSV_ROW_CAP data rows. */
export function reportToCsv(report: { meta: unknown } & Record<string, unknown>): { text: string; truncated: boolean } {
  let list = entries(report);
  const cmp = report as unknown as Partial<KpiCompareReport>;
  if (cmp.metric && cmp.rows) {
    // the compare builder: one unit for the whole table, taken from the chosen metric
    const unit = KPI_METRIC_KIND[cmp.metric];
    list = [];
    for (const row of cmp.rows) {
      if (typeof row.a === 'number') list.push(['rows', 'current', row.key, cmp.metric, unit, format(row.a, unit)]);
      if (typeof row.b === 'number') list.push(['rows', 'comparison', row.keyB ?? row.key, cmp.metric, unit, format(row.b, unit)]);
    }
    if (typeof cmp.totals?.a === 'number') list.push(['totals', 'current', 'all', cmp.metric, unit, format(cmp.totals.a, unit)]);
    if (typeof cmp.totals?.b === 'number') list.push(['totals', 'comparison', 'all', cmp.metric, unit, format(cmp.totals.b, unit)]);
  }
  const truncated = list.length > KPI_CSV_ROW_CAP;
  const lines = [CSV_COLUMNS.join(','), ...list.slice(0, KPI_CSV_ROW_CAP).map((e) => e.map(csvCell).join(','))];
  return { text: `${lines.join('\r\n')}\r\n`, truncated };
}
