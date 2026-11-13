import { describe, expect, it } from 'vitest';
import { KpiQuerySchema, argMax, formatHour, hourWindow, kpiRatios, percentChange, safeRatio, type KpiTotals } from '@cashew/shared';
import {
  createZoneClock,
  dayKey,
  granularityFor,
  planBuckets,
  resolveTimeZone,
  weekdayOf,
  DAY_MS,
  HOUR_MS,
} from '../src/modules/kpi/buckets.js';
import { declineReason } from '../src/modules/kpi/reasons.js';
import { buildInsights, type InsightInput } from '../src/modules/kpi/insights.js';
import { aggregatePayments, emptySeries, emptyTotals, type Win } from '../src/modules/kpi/aggregate.js';

const iso = (s: string) => Date.parse(s);
const dayOf = (tz: string, at: string) => dayKey(createZoneClock(tz).localDay(iso(at)));
const hourOf = (tz: string, at: string) => createZoneClock(tz).localHour(iso(at));

describe('time zone bucketing', () => {
  it('UTC: day, hour and weekday of an instant', () => {
    expect(dayOf('UTC', '2026-03-15T23:59:59.999Z')).toBe('2026-03-15');
    expect(hourOf('UTC', '2026-03-15T23:59:59.999Z')).toBe(23);
    expect(hourOf('UTC', '2026-03-16T00:00:00.000Z')).toBe(0);
    expect(weekdayOf(createZoneClock('UTC').localDay(iso('2026-03-15T12:00:00Z')))).toBe(6); // Sunday
    expect(weekdayOf(createZoneClock('UTC').localDay(iso('2026-03-16T12:00:00Z')))).toBe(0); // Monday
  });

  it('America/Sao_Paulo (UTC-3): late evening local time is still the previous UTC-less day', () => {
    expect(dayOf('America/Sao_Paulo', '2026-03-15T02:30:00Z')).toBe('2026-03-14');
    expect(hourOf('America/Sao_Paulo', '2026-03-15T02:30:00Z')).toBe(23);
    expect(dayOf('America/Sao_Paulo', '2026-03-15T03:00:00Z')).toBe('2026-03-15');
    expect(hourOf('America/Sao_Paulo', '2026-03-15T03:00:00Z')).toBe(0);
  });

  it('Europe/Berlin across the spring-forward change: a 23-hour local day, no hour 2 on that day', () => {
    const c = createZoneClock('Europe/Berlin');
    const start = c.dayStartUtc(c.localDay(iso('2026-03-29T12:00:00Z')));
    const next = c.dayStartUtc(c.localDay(iso('2026-03-29T12:00:00Z')) + 1);
    expect(new Date(start).toISOString()).toBe('2026-03-28T23:00:00.000Z'); // CET, UTC+1
    expect(new Date(next).toISOString()).toBe('2026-03-29T22:00:00.000Z'); // CEST, UTC+2
    expect((next - start) / HOUR_MS).toBe(23);
    expect(hourOf('Europe/Berlin', '2026-03-29T00:59:00Z')).toBe(1);
    expect(hourOf('Europe/Berlin', '2026-03-29T01:00:00Z')).toBe(3); // 02:00 does not exist
    expect(dayOf('Europe/Berlin', '2026-03-29T22:00:00Z')).toBe('2026-03-30');
  });

  it('Europe/Berlin across the fall-back change: a 25-hour local day', () => {
    const c = createZoneClock('Europe/Berlin');
    const d = c.localDay(iso('2026-10-25T12:00:00Z'));
    expect((c.dayStartUtc(d + 1) - c.dayStartUtc(d)) / HOUR_MS).toBe(25);
    expect(hourOf('Europe/Berlin', '2026-10-25T00:30:00Z')).toBe(2); // 02:30 CEST
    expect(hourOf('Europe/Berlin', '2026-10-25T01:30:00Z')).toBe(2); // 02:30 CET (the repeated hour)
  });

  it('Pacific/Kiritimati (UTC+14) is a day ahead of UTC for most of the UTC day', () => {
    expect(dayOf('Pacific/Kiritimati', '2026-06-01T10:30:00Z')).toBe('2026-06-02');
    expect(hourOf('Pacific/Kiritimati', '2026-06-01T10:30:00Z')).toBe(0);
    expect(createZoneClock('Pacific/Kiritimati').offsetMs(iso('2026-06-01T00:00:00Z'))).toBe(14 * HOUR_MS);
  });

  it('half-hour zones (Asia/Kolkata, UTC+5:30) bucket by local wall time', () => {
    expect(hourOf('Asia/Kolkata', '2026-03-15T18:29:00Z')).toBe(23);
    expect(hourOf('Asia/Kolkata', '2026-03-15T18:30:00Z')).toBe(0);
    expect(dayOf('Asia/Kolkata', '2026-03-15T18:30:00Z')).toBe('2026-03-16');
  });

  it('an unknown or malformed zone falls back to UTC instead of failing', () => {
    expect(resolveTimeZone('Nope/Not_A_Zone')).toBe('UTC');
    expect(resolveTimeZone('')).toBe('UTC');
    expect(resolveTimeZone(undefined)).toBe('UTC');
    expect(resolveTimeZone('<script>')).toBe('UTC');
    expect(createZoneClock('Nope/Not_A_Zone').timeZone).toBe('UTC');
    expect(dayOf('Nope/Not_A_Zone', '2026-03-15T23:30:00Z')).toBe('2026-03-15');
    expect(resolveTimeZone('Europe/Berlin')).toBe('Europe/Berlin');
  });

  it('dayStartUtc is the inverse of localDay for every day of a DST year', () => {
    for (const tz of ['Europe/Berlin', 'America/New_York', 'Australia/Lord_Howe', 'America/Sao_Paulo']) {
      const c = createZoneClock(tz);
      const first = Math.floor(iso('2026-01-01T00:00:00Z') / DAY_MS);
      for (let d = first; d < first + 365; d++) {
        const s = c.dayStartUtc(d);
        expect(c.localDay(s), `${tz} ${dayKey(d)}`).toBe(d);
        expect(c.localDay(s - 1), `${tz} ${dayKey(d)} - 1ms`).toBe(d - 1);
      }
    }
  });
});

describe('bucket plans', () => {
  it('daily up to 90 days, weekly for 12 months', () => {
    expect([7, 30, 90].map(granularityFor)).toEqual(['day', 'day', 'day']);
    expect(granularityFor(365)).toBe('week');
  });
  it('weekly buckets: the newest bucket is full, every day maps into range, starts are increasing', () => {
    const p = planBuckets(1000, 365, 'week');
    expect(p.count).toBe(53);
    const sizes = new Array<number>(p.count).fill(0);
    for (let i = 0; i < 365; i++) sizes[p.of(i)]!++;
    expect(sizes.at(-1)).toBe(7);
    expect(sizes[0]).toBe(1);
    expect(sizes.reduce((a, b) => a + b)).toBe(365);
    expect(p.startDay(0)).toBe(1000);
    for (let b = 1; b < p.count; b++) expect(p.startDay(b)).toBeGreaterThan(p.startDay(b - 1));
  });
});

describe('decline reasons are neutral', () => {
  it('maps known codes and sends anything else to "other"', () => {
    expect(declineReason('card_declined')).toBe('declined');
    expect(declineReason('generic_decline')).toBe('declined');
    expect(declineReason('insufficient_funds')).toBe('insufficient_funds');
    expect(declineReason('expired_card')).toBe('expired_card');
    expect(declineReason('expired')).toBe('expired_card');
    expect(declineReason('incorrect_cvc')).toBe('incorrect_cvc');
    expect(declineReason('incorrect_number')).toBe('incorrect_number');
    expect(declineReason('stolen_card')).toBe('suspected_fraud');
    expect(declineReason('processing_error')).toBe('processing_error');
    expect(declineReason('pi_3Abc_secret_x')).toBe('other');
    expect(declineReason(null)).toBe('other');
    expect(declineReason('')).toBe('other');
  });
});

describe('shared formulas', () => {
  const t = (over: Partial<KpiTotals> = {}): KpiTotals => ({ ...emptyTotals(), ...over });
  it('ratios are null, never NaN or Infinity, with nothing to divide by', () => {
    expect(kpiRatios(t())).toEqual({ net: 0, approvalRate: null, averageTicket: null, refundRate: null });
    expect(safeRatio(5, 0)).toBeNull();
    expect(percentChange(10, 0)).toBeNull();
    expect(percentChange(0, 0)).toBeNull();
  });
  it('approval rate = approved / (approved + rejected); average ticket = gross / approved; refund rate = refunded / gross', () => {
    const r = kpiRatios(t({ gross: 100_000, fees: 3_500, approved: 8, rejected: 2, refundAmount: 5_000, refundCount: 1 }));
    expect(r.net).toBe(96_500);
    expect(r.approvalRate).toBeCloseTo(0.8, 10);
    expect(r.averageTicket).toBe(12_500);
    expect(r.refundRate).toBeCloseTo(0.05, 10);
    expect(kpiRatios(t({ gross: 100, approved: 3 })).averageTicket).toBe(33); // rounded to whole minor units
  });
  it('percent change is signed and relative to the previous value', () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(50, 100)).toBe(-50);
    expect(percentChange(0, 100)).toBe(-100);
  });
  it('hour windows and argMax', () => {
    const v = new Array<number>(24).fill(1);
    v[14] = 5;
    v[15] = 9;
    v[16] = 4;
    expect(hourWindow(v, 3, 'max')).toEqual({ start: 14, end: 17, total: 18 });
    expect(hourWindow(new Array<number>(24).fill(0), 3, 'max')).toBeNull();
    expect(hourWindow([3, 3, 3, 0, 0, 0, 5], 3, 'min')).toEqual({ start: 3, end: 6, total: 0 });
    expect(argMax([0, 0, 0])).toBe(-1);
    expect(argMax([1, 7, 7, 2])).toBe(1);
    expect(formatHour(9)).toBe('09:00');
    expect(formatHour(24)).toBe('24:00');
  });
});

describe('query schema', () => {
  it('applies defaults and accepts the documented values', () => {
    expect(KpiQuerySchema.parse({})).toEqual({ mode: 'test', days: 30, currency: 'USD', tz: 'UTC' });
    expect(KpiQuerySchema.parse({ days: '365', currency: 'EUR', tz: 'America/Argentina/Buenos_Aires', mode: 'live' })).toMatchObject({
      days: 365,
      currency: 'EUR',
      mode: 'live',
    });
    expect(KpiQuerySchema.safeParse({ tz: 'Etc/GMT+3' }).success).toBe(true);
  });
  it('rejects unknown keys, bad days, bad currency and bad or oversized time zones', () => {
    for (const bad of [
      { accountId: 'acct_1' },
      { days: '45' },
      { days: '0' },
      { days: '' },
      { days: 'abc' },
      { currency: 'GBP' },
      { mode: 'prod' },
      { tz: 'x'.repeat(65) },
      { tz: 'Europe/Berlin; DROP TABLE payments' },
      { tz: '../../etc/passwd' },
      { tz: '<img src=x>' },
      { tz: 'A/B/C/D' },
    ])
      expect(KpiQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});

describe('aggregatePayments', () => {
  const win = (tz: string, firstIso: string, days: number): Win => {
    const clock = createZoneClock(tz);
    const firstDay = clock.localDay(iso(firstIso));
    return { clock, firstDay, days, plan: planBuckets(firstDay, days, 'day') };
  };
  it('puts every approved payment in exactly one weekday x hour cell and ignores rows outside the window', () => {
    const w = win('UTC', '2026-03-09T00:00:00Z', 7); // Mon 9 .. Sun 15
    const totals = emptyTotals();
    const series = emptySeries(w);
    const rows = [
      { created_at: '2026-03-09T09:15:00.000Z', amount: 1000, fee: 59, status: 'succeeded' }, // Mon 09
      { created_at: '2026-03-09T09:45:00.000Z', amount: 2000, fee: 88, status: 'refunded' }, // Mon 09 (refunded = was approved)
      { created_at: '2026-03-15T23:59:00.000Z', amount: 500, fee: 45, status: 'succeeded' }, // Sun 23
      { created_at: '2026-03-12T10:00:00.000Z', amount: 700, fee: 50, status: 'failed' },
      { created_at: '2026-03-16T00:00:00.000Z', amount: 900, fee: 0, status: 'succeeded' }, // outside
      { created_at: '2026-03-08T23:59:59.000Z', amount: 900, fee: 0, status: 'succeeded' }, // outside
    ];
    const d = aggregatePayments(rows, w, totals, series);
    expect(totals).toMatchObject({ gross: 3500, fees: 192, approved: 3, rejected: 1 });
    expect(d.heatmap[0]![9]).toBe(2);
    expect(d.heatmap[6]![23]).toBe(1);
    expect(d.heatmap.flat().reduce((a, b) => a + b, 0)).toBe(totals.approved);
    expect(d.weekdays.reduce((a, x) => a + x.approved, 0)).toBe(totals.approved);
    expect(d.hours.reduce((a, x) => a + x.approved, 0)).toBe(totals.approved);
    expect(d.weekdays.reduce((a, x) => a + x.gross, 0)).toBe(totals.gross);
    expect(d.weekdays.every((x) => x.days === 1)).toBe(true);
    expect(series.reduce((a, s) => a + s.gross, 0)).toBe(totals.gross);
    expect(series[0]).toMatchObject({ date: '2026-03-09', approved: 2, gross: 3000 });
    expect(series[3]).toMatchObject({ rejected: 1 });
    expect(d.topDays[0]).toEqual({ date: '2026-03-09', gross: 3000, approved: 2 });
    expect(d.topDays).toHaveLength(2);
  });

  it('counts weekday occurrences in the window (for per-weekday averages)', () => {
    const w = win('UTC', '2026-03-01T00:00:00Z', 30);
    const d = aggregatePayments([], w, emptyTotals(), emptySeries(w));
    expect(d.weekdays.reduce((a, x) => a + x.days, 0)).toBe(30);
    expect(Math.max(...d.weekdays.map((x) => x.days))).toBe(5);
  });

  it('the same instant lands on different weekdays and hours in different zones', () => {
    const rows = [{ created_at: '2026-03-14T23:30:00.000Z', amount: 100, fee: 1, status: 'succeeded' }]; // Sat 23:30 UTC
    const utc = win('UTC', '2026-03-09T00:00:00Z', 7);
    const berlin = win('Europe/Berlin', '2026-03-09T00:00:00Z', 7);
    const a = aggregatePayments(rows, utc, emptyTotals(), emptySeries(utc));
    const b = aggregatePayments(rows, berlin, emptyTotals(), emptySeries(berlin));
    expect(a.heatmap[5]![23]).toBe(1); // Saturday 23:00
    expect(b.heatmap[6]![0]).toBe(1); // Sunday 00:00 in Berlin (UTC+1)
  });
});

describe('insights', () => {
  const zero = emptyTotals();
  const base = (over: Partial<InsightInput> = {}): InsightInput => ({
    totals: { current: { ...zero }, previous: { ...zero } },
    weekdays: Array.from({ length: 7 }, (_, weekday) => ({ weekday, gross: 0, approved: 0, days: 4 })),
    hours: Array.from({ length: 24 }, (_, hour) => ({ hour, gross: 0, approved: 0 })),
    declines: { reasons: [], brands: [] },
    customers: { unique: 0, repeat: 0, payments: 0 },
    ...over,
  });

  it('says nothing about an empty account', () => {
    expect(buildInsights(base())).toEqual([]);
  });

  it('describes best day, peak hours, approval movement, volume and refunds in plain words', () => {
    const gross = [0, 10_000, 0, 0, 27_000, 0, 0]; // Tuesday and Friday
    const hours = base().hours.map((h) => ({ ...h }));
    hours[14]!.approved = 20;
    hours[15]!.approved = 25;
    hours[16]!.approved = 15;
    hours[3]!.approved = 40;
    const cur = { ...zero, gross: 100_000, approved: 100, rejected: 10, refundCount: 2, refundAmount: 3_000 };
    const prev = { ...zero, gross: 80_000, approved: 80, rejected: 2 };
    const r = buildInsights(
      base({
        totals: { current: cur, previous: prev },
        weekdays: base().weekdays.map((d) => ({ ...d, gross: gross[d.weekday]! })),
        hours,
        declines: { reasons: [{ reason: 'insufficient_funds', count: 6, amount: 1 }], brands: [] },
        customers: { unique: 20, repeat: 8, payments: 40 },
      }),
    );
    const text = r.map((i) => i.text);
    expect(text).toContain('Sales volume is up 25.0% vs the previous period.');
    expect(text.some((x) => /^Approval rate fell \d+\.\d pts vs the previous period \(90\.9% now\)\.$/.test(x))).toBe(true);
    expect(text).toContain('Your best day is Friday (27% of volume).');
    expect(text.some((x) => x.startsWith('Insufficient funds is the most common reason for rejected payments (60%)'))).toBe(true);
    expect(text).toContain('Refunds are 3.0% of sales volume (2 refunds).');
    expect(r.length).toBe(6); // the seventh rule (repeat customers) is cut: at most six sentences
    expect(r.find((i) => i.id === 'approval-change')?.tone).toBe('negative');
    expect(r.find((i) => i.id === 'volume-change')?.tone).toBe('positive');
  });

  it('mentions repeat customers once there are enough of them', () => {
    const r = buildInsights(base({ customers: { unique: 20, repeat: 8, payments: 40 } }));
    expect(r.map((i) => i.text)).toEqual(['40% of your customers paid more than once in this period.']);
    expect(buildInsights(base({ customers: { unique: 4, repeat: 4, payments: 9 } }))).toEqual([]);
  });

  it('names the busiest three hours when they carry a real share of sales', () => {
    const hours = base().hours.map((h) => ({ ...h }));
    hours[14]!.approved = 20;
    hours[15]!.approved = 25;
    hours[16]!.approved = 15;
    hours[9]!.approved = 20;
    const r = buildInsights(base({ hours, totals: { current: { ...zero, approved: 80, gross: 8_000 }, previous: { ...zero } } }));
    expect(r.map((i) => i.text)).toContain('Most sales happen between 14:00 and 17:00 (75% of approved payments).');
  });

  it('stays silent about patterns when the sample is tiny or evenly spread', () => {
    const hours = base().hours.map((h) => ({ ...h, approved: 1 }));
    const few = buildInsights(base({ hours, totals: { current: { ...zero, approved: 24, gross: 2_400 }, previous: { ...zero } } }));
    expect(few.some((i) => i.id === 'peak-hours')).toBe(false);
    const tiny = buildInsights(base({ totals: { current: { ...zero, approved: 3, gross: 300 }, previous: { ...zero } } }));
    expect(tiny.some((i) => i.id === 'best-day')).toBe(false);
  });

  it('reports a steady approval rate and never divides by a zero previous period', () => {
    const cur = { ...zero, approved: 90, rejected: 10, gross: 9_000 };
    const r = buildInsights(base({ totals: { current: cur, previous: { ...cur } } }));
    expect(r.map((i) => i.text)).toContain('Approval rate is steady at 90.0%.');
    const noPrev = buildInsights(base({ totals: { current: cur, previous: { ...zero } } }));
    expect(noPrev.map((i) => i.text)).toContain('90.0% of payment attempts were approved.');
    expect(noPrev.some((i) => i.id === 'volume-change')).toBe(false);
    for (const i of [...r, ...noPrev]) expect(i.text).not.toMatch(/NaN|Infinity|undefined/);
  });
});
