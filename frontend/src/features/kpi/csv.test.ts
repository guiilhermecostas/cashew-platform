import { escapeCsvCell, seriesToCsv } from './csv';
import { makeReport } from './kpi.fixture';

describe('escapeCsvCell (formula-injection safe)', () => {
  it('prefixes cells that a spreadsheet would run as formulas', () => {
    for (const bad of ['=SUM(A1)', '+1', '-2', '@cmd', '\tx', '\rx']) expect(escapeCsvCell(bad).replace(/^"/, '')).toMatch(/^'/);
    expect(escapeCsvCell('=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`);
  });
  it('quotes commas, quotes and line breaks (RFC 4180) and leaves plain cells alone', () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('a\nb')).toBe('"a\nb"');
    expect(escapeCsvCell('plain')).toBe('plain');
    expect(escapeCsvCell(12.5)).toBe('12.5');
    expect(escapeCsvCell(null)).toBe('');
  });
});

describe('seriesToCsv', () => {
  it('has a header, one row per bucket and exact decimal amounts', () => {
    const r = makeReport({ days: 7 });
    const lines = seriesToCsv(r).trimEnd().split('\r\n');
    expect(lines[0]).toBe(
      'period_start,currency,gross,fees,net,approved_payments,rejected_payments,approval_rate_percent,refunds,refunded,payouts_requested,payouts_amount',
    );
    expect(lines).toHaveLength(1 + 7);
    const first = r.series[0]!;
    expect(lines[1]).toBe(`${first.date},USD,100.00,3.50,96.50,2,1,66.7,0,0.00,0,0.00`);
  });
  it('leaves the approval rate empty when nothing was attempted, and never emits NaN', () => {
    const r = makeReport({ days: 7 });
    r.series[1] = { ...r.series[1]!, approved: 0, rejected: 0, gross: 0, fees: 0 };
    const csv = seriesToCsv(r);
    expect(csv.split('\r\n')[2]).toMatch(/,0\.00,0\.00,0\.00,0,0,,0,/);
    expect(csv).not.toMatch(/NaN|Infinity|undefined|null/);
  });
  it('contains aggregates only: no e-mail addresses or ids', () => {
    expect(seriesToCsv(makeReport())).not.toMatch(/@|pay_|po_/);
  });
});
