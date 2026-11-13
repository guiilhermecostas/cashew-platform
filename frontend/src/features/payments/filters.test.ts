import { afterEach, describe, expect, it } from 'vitest';
import {
  activePreset,
  describeRange,
  filterChips,
  filtersKey,
  filtersToQuery,
  hasActiveFilters,
  parseYmd,
  presetRange,
  rangeToInstants,
  readFilters,
  resultsSummary,
  toYmd,
  validateRange,
  writeFilters,
} from './filters';
import { normalizeSearch } from './PaymentFilterBar';

const NOW = new Date(2026, 10, 12, 15, 30); // 12 Nov 2026, local time

describe('local calendar days', () => {
  it('parseYmd accepts real days only', () => {
    expect(toYmd(parseYmd('2026-02-28')!)).toBe('2026-02-28');
    expect(toYmd(parseYmd('2028-02-29')!)).toBe('2028-02-29');
    for (const bad of [
      '2026-02-31',
      '2026-13-01',
      '2026-00-10',
      '26-01-01',
      '2026-1-1',
      '',
      null,
      undefined,
      'today',
      '1999-12-31',
      '2101-01-01',
      '2026-01-01T00:00',
    ])
      expect(parseYmd(bad), String(bad)).toBeNull();
  });

  it('validateRange: either end may be empty; reversed and wider than 366 days are refused', () => {
    expect(validateRange(undefined, undefined)).toBeNull();
    expect(validateRange('2026-01-01', undefined)).toBeNull();
    expect(validateRange(undefined, '2026-01-01')).toBeNull();
    expect(validateRange('2026-01-01', '2026-01-01')).toBeNull();
    expect(validateRange('2026-01-02', '2026-01-01')).toMatch(/start date must be on or before/);
    expect(validateRange('2026-01-01', '2026-12-31')).toBeNull(); // 365 days
    expect(validateRange('2028-01-01', '2028-12-31')).toBeNull(); // 366 days (leap year)
    expect(validateRange('2026-01-01', '2027-01-02')).toMatch(/at most 366 days/); // 367 days
    expect(validateRange('2026-02-31', undefined)).toMatch(/valid date/);
  });

  describe('time zones', () => {
    const original = process.env.TZ;
    afterEach(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });
    it("a local day becomes [start of the day, start of the next day) in the viewer's zone", () => {
      process.env.TZ = 'America/Sao_Paulo'; // UTC-3, no daylight saving in 2026
      expect(rangeToInstants('2026-01-15', '2026-01-15')).toEqual({
        createdFrom: '2026-01-15T03:00:00.000Z',
        createdTo: '2026-01-16T03:00:00.000Z',
      });
      process.env.TZ = 'Asia/Tokyo'; // UTC+9
      expect(rangeToInstants('2026-01-15', '2026-01-17')).toEqual({
        createdFrom: '2026-01-14T15:00:00.000Z',
        createdTo: '2026-01-17T15:00:00.000Z',
      });
    });
    it('follows daylight saving: the day the clocks go forward is 23 hours long', () => {
      process.env.TZ = 'America/New_York';
      const r = rangeToInstants('2026-03-08', '2026-03-08');
      expect(r).toEqual({ createdFrom: '2026-03-08T05:00:00.000Z', createdTo: '2026-03-09T04:00:00.000Z' });
      expect(Date.parse(r.createdTo!) - Date.parse(r.createdFrom!)).toBe(23 * 3_600_000);
    });
    it('a 366-day range stays within what the API accepts, even across a clock change', () => {
      process.env.TZ = 'Europe/Berlin';
      const r = rangeToInstants('2026-01-01', '2027-01-01'); // 366 inclusive days
      expect(validateRange('2026-01-01', '2027-01-01')).toBeNull();
      expect(Date.parse(r.createdTo!) - Date.parse(r.createdFrom!)).toBeLessThanOrEqual(367 * 86_400_000);
    });
    it('open ends produce one bound only', () => {
      process.env.TZ = 'UTC';
      expect(rangeToInstants('2026-05-01', undefined)).toEqual({ createdFrom: '2026-05-01T00:00:00.000Z' });
      expect(rangeToInstants(undefined, '2026-05-01')).toEqual({ createdTo: '2026-05-02T00:00:00.000Z' });
      expect(rangeToInstants(undefined, undefined)).toEqual({});
    });
  });
});

describe('presets', () => {
  it('count back from today, today included', () => {
    expect(presetRange('today', NOW)).toEqual({ from: '2026-11-12', to: '2026-11-12' });
    expect(presetRange('7d', NOW)).toEqual({ from: '2026-11-06', to: '2026-11-12' });
    expect(presetRange('30d', NOW)).toEqual({ from: '2026-10-14', to: '2026-11-12' });
    expect(presetRange('90d', NOW)).toEqual({ from: '2026-08-15', to: '2026-11-12' });
    expect(presetRange('month', NOW)).toEqual({ from: '2026-11-01', to: '2026-11-12' });
    expect(presetRange('7d', new Date(2026, 0, 3))).toEqual({ from: '2025-12-28', to: '2026-01-03' }); // across a year
  });
  it('knows which preset a range is', () => {
    expect(activePreset('2026-11-06', '2026-11-12', NOW)).toBe('7d');
    expect(activePreset('2026-11-12', '2026-11-12', NOW)).toBe('today');
    expect(activePreset('2026-11-05', '2026-11-12', NOW)).toBeNull();
    expect(activePreset('2026-11-06', undefined, NOW)).toBeNull();
  });
});

describe('URL ⇄ filters', () => {
  const read = (qs: string) => readFilters(new URLSearchParams(qs));
  it('reads every filter', () => {
    expect(read('q=maria%20workshop&status=failed&currency=EUR&method=visa&from=2026-11-01&to=2026-11-12&payment=pay_1')).toEqual({
      q: 'maria workshop',
      status: 'failed',
      currency: 'EUR',
      method: 'visa',
      from: '2026-11-01',
      to: '2026-11-12',
    });
  });
  it('ignores invalid values and never throws', () => {
    expect(read(`q=${'x'.repeat(101)}&status=pending&currency=GBP&method=card&from=2026-02-31&to=soon`)).toEqual({
      q: undefined,
      status: undefined,
      currency: undefined,
      method: undefined,
      from: undefined,
      to: undefined,
    });
    expect(read('q=%20%20').q).toBeUndefined();
    expect(read('q=a%00b').q).toBeUndefined();
    expect(read('q=a+b+c+d+e+f+g').q).toBeUndefined(); // 7 words
    expect(read('from=2026-11-12&to=2026-11-01')).toMatchObject({ from: undefined, to: undefined }); // reversed: the pair is dropped
    expect(read('from=2024-01-01&to=2026-11-01')).toMatchObject({ from: undefined, to: undefined }); // too wide
    expect(read('from=2026-11-01')).toMatchObject({ from: '2026-11-01', to: undefined });
    expect(read('status=failed&status=succeeded').status).toBe('failed'); // first wins
    expect(read('q=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E').q).toBe('<img src=x onerror=alert(1)>'); // plain text, handled as such
  });
  it('writes filters, removes empty ones and keeps the rest of the URL', () => {
    const next = writeFilters(new URLSearchParams('payment=pay_1&status=failed'), { q: 'maria', status: '', from: '2026-11-01' });
    expect(next.toString()).toBe('payment=pay_1&q=maria&from=2026-11-01');
  });
  it('builds the API query: UTC instants, no empty values, and a stable cache key', () => {
    const q = filtersToQuery({ q: 'maria', status: 'failed', from: '2026-11-01', to: '2026-11-02' });
    expect(q).toMatchObject({ q: 'maria', status: 'failed', currency: undefined, method: undefined });
    expect(q.createdFrom).toBe(new Date(2026, 10, 1).toISOString());
    expect(q.createdTo).toBe(new Date(2026, 10, 3).toISOString());
    expect(filtersKey({ q: 'a' })).toBe(filtersKey({ q: 'a', status: undefined }));
    expect(filtersKey({ q: 'a' })).not.toBe(filtersKey({ q: 'b' }));
  });
  it('says what is applied', () => {
    expect(hasActiveFilters({})).toBe(false);
    expect(hasActiveFilters({ method: 'visa' })).toBe(true);
    expect(describeRange({ from: '2026-11-01', to: '2026-11-12' })).toBe('1 Nov 2026 – 12 Nov 2026');
    expect(describeRange({ from: '2026-11-01', to: '2026-11-01' })).toBe('1 Nov 2026');
    expect(describeRange({ to: '2026-11-12' })).toBe('until 12 Nov 2026');
    expect(describeRange({})).toBeNull();
    expect(
      filterChips({ q: 'maria', status: 'failed', currency: 'EUR', method: 'google_pay', from: '2026-11-01' }).map((c) => c.label),
    ).toEqual(['Search: “maria”', 'Status: Failed', 'Currency: EUR', 'Method: Google Pay', 'Created: from 1 Nov 2026']);
  });
});

describe('results summary', () => {
  it('is truthful with and without filters, a total and more pages', () => {
    expect(resultsSummary({ shown: 31, hasMore: false, filtered: false })).toBe('Showing 31 payments (all)');
    expect(resultsSummary({ shown: 1, hasMore: false, filtered: false })).toBe('Showing 1 payment (all)');
    expect(resultsSummary({ shown: 3, hasMore: false, filtered: true })).toBe('Showing 3 payments matching your filters');
    expect(resultsSummary({ shown: 25, total: 143, hasMore: true, filtered: true })).toBe(
      'Showing 25 of 143 payments matching your filters',
    );
    expect(resultsSummary({ shown: 25, total: 1000, capped: true, hasMore: true, filtered: false })).toBe('Showing 25 of 1,000+ payments');
    expect(resultsSummary({ shown: 25, hasMore: true, filtered: true })).toBe('Showing 25 payments matching your filters'); // no total (older API)
    expect(resultsSummary({ shown: 25, hasMore: true, filtered: false })).toBe('Showing 25 payments');
  });
});

describe('search text', () => {
  it('is trimmed, stripped of control characters and validated', () => {
    expect(normalizeSearch('  maria  ')).toEqual({ value: 'maria' });
    expect(normalizeSearch('a\u0000b\u0007')).toEqual({ value: 'ab' });
    expect(normalizeSearch('   ')).toEqual({});
    expect(normalizeSearch('')).toEqual({});
    expect(normalizeSearch('a b c d e f g').error).toMatch(/at most 6 words/);
    expect(normalizeSearch('a b c d e f')).toEqual({ value: 'a b c d e f' });
    expect(normalizeSearch('<img src=x onerror=alert(1)>')).toEqual({ value: '<img src=x onerror=alert(1)>' });
  });
});
