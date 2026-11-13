import {
  daysToRange,
  detectTimeZone,
  formatDays,
  formatDuration,
  formatRate,
  pointsDelta,
  percentDelta,
  rangeToDays,
  trimZeros,
} from './format';

describe('percentDelta', () => {
  it('good/bad follow what an improvement means', () => {
    expect(percentDelta(150, 100, 'up')).toMatchObject({ tone: 'good', arrow: '▲', text: '50.0%' });
    expect(percentDelta(50, 100, 'up')).toMatchObject({ tone: 'bad', arrow: '▼', text: '50.0%' });
    // fewer rejections is GOOD
    expect(percentDelta(5, 10, 'down')).toMatchObject({ tone: 'good', arrow: '▼' });
    expect(percentDelta(15, 10, 'down')).toMatchObject({ tone: 'bad', arrow: '▲' });
    // no good direction (fees): arrow without colour
    expect(percentDelta(15, 10, 'none')).toMatchObject({ tone: 'flat', arrow: '▲' });
  });
  it('never shows NaN or Infinity when the previous period is empty', () => {
    expect(percentDelta(10, 0, 'up')).toMatchObject({ tone: 'flat', arrow: null, text: 'New' });
    expect(percentDelta(0, 0, 'up')).toMatchObject({ tone: 'flat', arrow: null, text: '—' });
  });
  it('an unchanged value is flat', () => {
    const d = percentDelta(100, 100, 'up');
    expect(d).toMatchObject({ tone: 'flat', arrow: null });
    expect(d.sr).toBe('Unchanged vs the previous period');
  });
  it('spells the verdict out for screen readers', () => {
    expect(percentDelta(150, 100, 'up').sr).toBe('Up 50.0% vs the previous period, an improvement');
    expect(percentDelta(15, 10, 'down').sr).toBe('Up 50.0% vs the previous period, a decline');
  });
});

describe('pointsDelta', () => {
  it('is measured in percentage points', () => {
    expect(pointsDelta(0.94, 0.97, 'up')).toMatchObject({ tone: 'bad', arrow: '▼', text: '3.0 pts' });
    expect(pointsDelta(0.05, 0.09, 'down')).toMatchObject({ tone: 'good', text: '4.0 pts' });
  });
  it('shows a dash when either rate is unknown', () => {
    expect(pointsDelta(null, 0.9, 'up').text).toBe('—');
    expect(pointsDelta(0.9, null, 'up').text).toBe('—');
  });
});

describe('formatters', () => {
  it('rates, durations and days', () => {
    expect(formatRate(0.9432)).toBe('94.3%');
    expect(formatRate(0.05, 0)).toBe('5%');
    expect(formatRate(null)).toBe('—');
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(0.025)).toBe('90 s');
    expect(formatDuration(0.5)).toBe('30 min');
    expect(formatDuration(3.46)).toBe('3.5 h');
    expect(formatDuration(30)).toBe('30 h');
    expect(formatDuration(72)).toBe('3.0 days');
    expect(formatDays(null)).toBe('—');
    expect(formatDays(6.04)).toBe('6.0 days');
    expect(trimZeros('$1,200.00')).toBe('$1,200');
  });
  it('period presets map to days and back; unknown values fall back to 30 days', () => {
    expect(rangeToDays('7d')).toBe(7);
    expect(rangeToDays('12m')).toBe(365);
    expect(rangeToDays('999d')).toBe(30);
    expect(rangeToDays(null)).toBe(30);
    expect(daysToRange(90)).toBe('90d');
  });
  it('detects a valid zone for the server (or UTC)', () => {
    expect(detectTimeZone()).toMatch(/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/);
  });
});
