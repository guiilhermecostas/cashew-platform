import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILTERS,
  activeChips,
  majorToMinor,
  parseFilters,
  resolveCompare,
  resolvePeriod,
  toApiQuery,
  todayKey,
  writeFilters,
} from './filters';

const TODAY = '2026-03-15';
const p = (s: string) => new URLSearchParams(s);

describe('parseFilters: the URL is never trusted', () => {
  it('reads every filter', () => {
    const f = parseFilters(
      p(
        'range=custom&from=2026-01-01&to=2026-01-31&compare=custom&cfrom=2025-01-01&cto=2025-01-31&gran=week&currency=EUR&method=card&brand=visa&status=refunded&min=10&max=250.50&metric=fees&dim=brand',
      ),
    );
    expect(f).toEqual({
      range: 'custom', from: '2026-01-01', to: '2026-01-31', compare: 'custom', compareFrom: '2025-01-01', compareTo: '2025-01-31',
      granularity: 'week', currency: 'EUR', method: 'card', brand: 'visa', status: 'refunded', min: '10', max: '250.50', metric: 'fees', dimension: 'brand',
    }); // prettier-ignore
  });

  it('falls back to the defaults for anything that is not allowed, and never throws', () => {
    const f = parseFilters(
      p(
        'range=<script>&compare=sometimes&gran=hour&currency=XXX&method=cheque&brand=amex&status=pending&min=abc&max=-5&from=2026-02-30&to=nope&metric=x&dim=y',
      ),
    );
    expect(f).toEqual(DEFAULT_FILTERS);
    expect(parseFilters(p(''))).toEqual(DEFAULT_FILTERS);
    expect(parseFilters(p('min=1e9&max=1,5&from=2026-1-1'))).toEqual(DEFAULT_FILTERS);
  });
});

describe('writeFilters: short, clean addresses', () => {
  it('leaves defaults out, always keeps range and currency, and keeps unrelated parameters', () => {
    const next = writeFilters(p('foo=bar'), { method: 'card' });
    expect(next.get('foo')).toBe('bar');
    expect(next.get('method')).toBe('card');
    expect(next.get('range')).toBe('30d');
    expect(next.get('currency')).toBe('USD');
    expect(next.has('compare')).toBe(false);
    expect(next.has('gran')).toBe(false);
  });
  it('only carries custom dates with a custom range / comparison', () => {
    const custom = writeFilters(p(''), { range: 'custom', from: '2026-01-01', to: '2026-01-31' });
    expect(custom.get('from')).toBe('2026-01-01');
    const back = writeFilters(custom, { range: '7d' });
    expect(back.has('from')).toBe(false);
    expect(back.has('to')).toBe(false);
    const cmp = writeFilters(p(''), { compare: 'custom', compareFrom: '2025-01-01', compareTo: '2025-01-31' });
    expect(cmp.get('cfrom')).toBe('2025-01-01');
    expect(writeFilters(cmp, { compare: 'none' }).has('cfrom')).toBe(false);
  });
  it('removes a filter when it is set to undefined and round-trips through parse', () => {
    const a = writeFilters(p(''), { method: 'card', brand: 'visa', min: '5', max: '9' });
    const b = writeFilters(a, { method: undefined, min: undefined, max: undefined });
    expect(parseFilters(b)).toMatchObject({ brand: 'visa' });
    expect(parseFilters(b).method).toBeUndefined();
    expect(parseFilters(b).min).toBeUndefined();
  });
});

describe('periods', () => {
  it('resolves the presets in local days, today included', () => {
    expect(resolvePeriod({ range: '7d' }, TODAY)).toEqual({ from: '2026-03-09', to: TODAY, valid: true });
    expect(resolvePeriod({ range: '30d' }, TODAY)).toEqual({ from: '2026-02-14', to: TODAY, valid: true });
    expect(resolvePeriod({ range: '90d' }, TODAY).from).toBe('2025-12-16');
    expect(resolvePeriod({ range: '12m' }, TODAY)).toEqual({ from: '2025-03-16', to: TODAY, valid: true }); // 365 days, today included
    expect(resolvePeriod({ range: 'this_month' }, TODAY)).toEqual({ from: '2026-03-01', to: TODAY, valid: true });
    expect(resolvePeriod({ range: 'last_month' }, TODAY)).toEqual({ from: '2026-02-01', to: '2026-02-28', valid: true });
    expect(resolvePeriod({ range: 'last_month' }, '2026-01-10')).toEqual({ from: '2025-12-01', to: '2025-12-31', valid: true }); // across a year
    expect(resolvePeriod({ range: 'last_month' }, '2024-03-10')).toEqual({ from: '2024-02-01', to: '2024-02-29', valid: true }); // leap year
  });
  it('accepts a good custom range and explains a bad one while falling back to 30 days', () => {
    expect(resolvePeriod({ range: 'custom', from: '2026-01-01', to: '2026-01-31' }, TODAY)).toEqual({
      from: '2026-01-01',
      to: '2026-01-31',
      valid: true,
    });
    const missing = resolvePeriod({ range: 'custom' }, TODAY);
    expect(missing).toMatchObject({ valid: false, from: '2026-02-14', to: TODAY });
    expect(missing.error).toMatch(/first and the last day/);
    expect(resolvePeriod({ range: 'custom', from: '2026-02-01', to: '2026-01-01' }, TODAY).error).toMatch(/must not be before/);
    expect(resolvePeriod({ range: 'custom', from: '2024-01-01', to: '2026-01-01' }, TODAY).error).toMatch(/at most 400 days/);
    expect(resolvePeriod({ range: 'custom', from: '2025-02-09', to: TODAY }, TODAY).valid).toBe(true); // exactly 400 days
  });
  it('resolves the comparison, falling back to the previous period when a custom one is unusable', () => {
    expect(resolveCompare({ compare: 'year' })).toEqual({ mode: 'year' });
    expect(resolveCompare({ compare: 'none' })).toEqual({ mode: 'none' });
    expect(resolveCompare({ compare: 'custom', compareFrom: '2025-01-01', compareTo: '2025-01-31' })).toEqual({
      mode: 'custom',
      from: '2025-01-01',
      to: '2025-01-31',
    });
    expect(resolveCompare({ compare: 'custom' })).toMatchObject({ mode: 'previous' });
    expect(resolveCompare({ compare: 'custom' }).error).toBeTruthy();
    expect(resolveCompare({ compare: 'custom', compareFrom: '2025-02-01', compareTo: '2025-01-01' }).mode).toBe('previous');
  });
  it('todayKey is the calendar day of the zone, not of UTC', () => {
    const at = new Date('2026-03-15T23:30:00.000Z');
    expect(todayKey('UTC', at)).toBe('2026-03-15');
    expect(todayKey('Asia/Tokyo', at)).toBe('2026-03-16');
    expect(todayKey('America/Sao_Paulo', at)).toBe('2026-03-15');
    expect(todayKey('Not/AZone', at)).toBe('2026-03-15'); // unknown zone → UTC, never a throw
  });
});

describe('the API query', () => {
  const ctx = { mode: 'test' as const, tz: 'Europe/Berlin', today: TODAY };
  it('has the period, comparison, currency, zone and mode, and nothing for defaults that mean "all"', () => {
    expect(toApiQuery(DEFAULT_FILTERS, ctx)).toEqual({
      mode: 'test',
      currency: 'USD',
      tz: 'Europe/Berlin',
      from: '2026-02-14',
      to: TODAY,
      compare: 'previous',
      granularity: 'auto',
    });
  });
  it('sends filters in minor units, custom dates only for a custom comparison, and the builder choice only when asked', () => {
    const f = parseFilters(
      p('method=card&brand=other&status=approved&min=10.5&max=250&compare=custom&cfrom=2025-01-01&cto=2025-01-31&metric=net&dim=method'),
    );
    const q = toApiQuery(f, ctx, true);
    expect(q).toMatchObject({
      method: 'card',
      brand: 'other',
      status: 'approved',
      minAmount: '1050',
      maxAmount: '25000',
      compare: 'custom',
      compareFrom: '2025-01-01',
      compareTo: '2025-01-31',
      metric: 'net',
      dimension: 'method',
    });
    expect(toApiQuery(f, ctx)).not.toHaveProperty('metric');
  });
  it('drops an upper amount below the lower one and an unusable custom comparison, so the API never gets a request it would refuse', () => {
    const q = toApiQuery(parseFilters(p('min=50&max=10&compare=custom')), ctx);
    expect(q.minAmount).toBe('5000');
    expect(q).not.toHaveProperty('maxAmount');
    expect(q.compare).toBe('previous');
    expect(q).not.toHaveProperty('compareFrom');
  });
  it('follows the header mode and an invalid custom period falls back to 30 days', () => {
    expect(toApiQuery(parseFilters(p('range=custom&from=2026-03-10&to=2026-03-01')), { ...ctx, mode: 'live' })).toMatchObject({
      mode: 'live',
      from: '2026-02-14',
      to: TODAY,
    });
  });
});

describe('amounts', () => {
  it('converts what was typed in major units to integers, without floating point', () => {
    expect(majorToMinor('25')).toBe(2500);
    expect(majorToMinor('25.5')).toBe(2550);
    expect(majorToMinor('25.05')).toBe(2505);
    expect(majorToMinor('0.07')).toBe(7);
    expect(majorToMinor('19.99')).toBe(1999);
    expect(majorToMinor('')).toBeNull();
    expect(majorToMinor('1.234')).toBeNull();
    expect(majorToMinor('-1')).toBeNull();
    expect(majorToMinor('1e3')).toBeNull();
    expect(majorToMinor('99999999999')).toBeNull(); // more than 10 digits
    expect(majorToMinor(undefined)).toBeNull();
  });
});

describe('active filter chips', () => {
  it('one chip per filter that is set, each knowing how to clear itself', () => {
    const chips = activeChips(parseFilters(p('method=apple_pay&brand=mastercard&status=rejected&min=5&max=20&gran=month')));
    expect(chips.map((c) => c.label)).toEqual(['Method: Apple Pay', 'Card: Mastercard', 'Status: Rejected', 'Amount: 5 to 20', 'By month']);
    expect(chips.find((c) => c.id === 'amount')!.clear).toEqual({ min: undefined, max: undefined });
    expect(activeChips(DEFAULT_FILTERS)).toEqual([]);
    expect(activeChips(parseFilters(p('min=5')))[0]!.label).toBe('Amount: from 5');
    expect(activeChips(parseFilters(p('max=9')))[0]!.label).toBe('Amount: up to 9');
  });
});
