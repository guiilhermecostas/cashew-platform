import { afterEach, describe, expect, it } from 'vitest';
import { CURRENCIES, formatMoney, formatWithdrawalAmount } from '@cashew/shared';
import { activate } from '../i18n/runtime';
import { setActiveLocale } from '../i18n/catalogs';
import { withdrawalAmount } from '../features/balances/payoutFormat';
import { money } from './format';

afterEach(() => activate('en', []));
const plain = (s: string) => s.replace(/\u00a0/g, ' ');

describe('the Brazilian real reads right in both languages', () => {
  it('English keeps its number style: R$1,234.56 (the shared formatter and the app one agree)', () => {
    expect(formatMoney(123_456, 'BRL')).toBe('R$1,234.56');
    expect(money(123_456, 'BRL')).toBe('R$1,234.56');
    expect(money(-50, 'BRL', { signed: true })).toBe('-R$0.50');
    expect(money(0, 'BRL', { signed: true })).toBe('R$0.00');
    expect(money(5, 'BRL')).toBe('R$0.05');
  });

  it('Portuguese uses the Brazilian conventions: R$ 1.234,56, always two decimals', async () => {
    await setActiveLocale('pt-BR');
    expect(plain(money(123_456, 'BRL'))).toBe('R$ 1.234,56');
    expect(plain(money(5, 'BRL'))).toBe('R$ 0,05');
    expect(plain(money(100, 'BRL'))).toBe('R$ 1,00');
    expect(plain(money(123_456_789, 'BRL', { compact: true }))).toMatch(/^R\$ 1,2 mi/); // compact, one decimal
    expect(plain(money(5_000, 'BRL', { compact: true }))).toBe('R$ 50,00'); // small amounts are never compacted
  });

  it('the other currencies are unchanged in either language', async () => {
    expect(money(123_456, 'USD')).toBe('$1,234.56');
    expect(money(123_456, 'EUR')).toBe('€1,234.56');
    await setActiveLocale('pt-BR');
    expect(plain(money(123_456, 'USD'))).toBe('US$ 1.234,56');
    expect(plain(money(123_456, 'EUR'))).toBe('€ 1.234,56');
  });

  it('a withdrawal amount in a message carries the right symbol per currency and language', async () => {
    for (const c of CURRENCIES) expect(formatWithdrawalAmount(10_000, c)).toMatch(/100\.00$/);
    expect(withdrawalAmount(10_000, 'BRL')).toBe('R$100.00');
    expect(withdrawalAmount(10_000, 'EUR')).toBe('€100.00');
    expect(withdrawalAmount(10_000, 'USD')).toBe('US$100.00');
    await setActiveLocale('pt-BR');
    expect(withdrawalAmount(10_000, 'BRL')).toBe('R$ 100,00');
    expect(withdrawalAmount(10_000, 'USD')).toBe('US$ 100,00');
  });
});
