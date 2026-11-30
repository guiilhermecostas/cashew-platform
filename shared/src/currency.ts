/** Supported settlement currencies. Amounts are ALWAYS integers in minor units (cents). */
export const CURRENCIES = ['USD', 'EUR', 'BRL'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const CURRENCY_META: Record<Currency, { symbol: string; name: string; decimals: 2; locale: string }> = {
  USD: { symbol: '$', name: 'US Dollar', decimals: 2, locale: 'en-US' },
  EUR: { symbol: '€', name: 'Euro', decimals: 2, locale: 'en-IE' },
  // English-speaking readers get the English number style (R$1,234.56); the app's own `money()` uses Brazilian conventions (R$ 1.234,56) when the screen is in Portuguese.
  BRL: { symbol: 'R$', name: 'Brazilian Real', decimals: 2, locale: 'en-US' },
};

export const isCurrency = (v: unknown): v is Currency => typeof v === 'string' && (CURRENCIES as readonly string[]).includes(v);

/** 12345 + 'USD' → "$123.45". */
export function formatMoney(minor: number, currency: Currency, opts: { compact?: boolean; signed?: boolean } = {}): string {
  const meta = CURRENCY_META[currency];
  const major = minor / 100;
  const nf = new Intl.NumberFormat(meta.locale, {
    style: 'currency',
    currency,
    ...(opts.compact && Math.abs(major) >= 10_000 ? { notation: 'compact', maximumFractionDigits: 1 } : {}),
    ...(opts.signed ? { signDisplay: 'exceptZero' } : {}),
  });
  return nf.format(major);
}

/** "123.45" → 12345. Returns null for anything that is not a plain non-negative decimal with ≤2 places. */
export function parseMajorToMinor(input: string): number | null {
  const s = input.trim().replace(/,/g, '');
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) return null;
  const [whole = '0', frac = ''] = s.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}
