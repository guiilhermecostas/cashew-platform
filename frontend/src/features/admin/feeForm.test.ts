import { describe, expect, it } from 'vitest';
import { MAX_CHARGE } from '@cashew/shared';
import {
  bpsToText,
  emptyRuleForm,
  installmentsLabel,
  methodLabel,
  minorToText,
  parseChargeAmount,
  parseDecimal,
  rateText,
  validateRuleForm,
} from './feeForm';

describe('parseDecimal', () => {
  it('reads whole numbers, decimals and a decimal comma, exactly (no floating point)', () => {
    expect(parseDecimal('5')).toBe(500);
    expect(parseDecimal('2.9')).toBe(290);
    expect(parseDecimal('0,30')).toBe(30);
    expect(parseDecimal('  1.25 ')).toBe(125);
    expect(parseDecimal('.5')).toBe(50);
    expect(parseDecimal('5.')).toBe(500);
    expect(parseDecimal('0.07')).toBe(7); // 0.07 * 100 is 7.000000000000001 in floating point
    expect(parseDecimal('1.15')).toBe(115);
    expect(parseDecimal('4.35')).toBe(435);
  });
  it('refuses everything else', () => {
    for (const bad of [
      '',
      ' ',
      '-1',
      '+1',
      '1e3',
      'abc',
      '1.234',
      '1..2',
      '1,2,3',
      '0x10',
      '1 000',
      '１２',
      '∞',
      '12.5%',
      '$5',
      '99999999999999999999',
    ])
      expect(parseDecimal(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe('texts', () => {
  it('basis points and minor units as the text of a field', () => {
    expect(bpsToText(290)).toBe('2.9');
    expect(bpsToText(500)).toBe('5');
    expect(bpsToText(125)).toBe('1.25');
    expect(bpsToText(0)).toBe('0');
    expect(minorToText(30)).toBe('0.30');
    expect(minorToText(100_000)).toBe('1000.00');
  });
  it('labels', () => {
    expect(methodLabel('*')).toBe('Any method');
    expect(methodLabel('apple_pay')).toBe('Apple Pay');
    expect(installmentsLabel(0)).toBe('Any');
    expect(installmentsLabel(1)).toBe('Single payment');
    expect(installmentsLabel(12)).toBe('12 installments');
  });
  it('a rate in words: percentage, then the fixed part', () => {
    expect(rateText(500, 100, 'USD')).toBe('5 % + $1.00');
    expect(rateText(150, 25, 'EUR')).toMatch(/^1\.5 % \+ .*0\.25/);
    expect(rateText(500, 0, 'USD')).toBe('5 %');
    expect(rateText(0, 100, 'USD')).toBe('$1.00');
    expect(rateText(0, 0, 'USD')).toBe('No fee');
    expect(rateText(290, 30, '*')).toBe('2.9 % + 0.30');
  });
});

describe('validateRuleForm', () => {
  const form = (over = {}) => emptyRuleForm({ percent: '5', fixed: '1', ...over });
  it('turns what was typed into basis points and minor units (5 % + 1.00 → 500 / 100)', () => {
    expect(validateRuleForm(form()).value).toEqual({ method: '*', currency: 'USD', installments: 0, percentBps: 500, fixedAmount: 100 });
    expect(validateRuleForm(form({ percent: '2,9', fixed: '0.30', method: 'card', currency: 'EUR', installments: '3' })).value).toEqual({
      method: 'card',
      currency: 'EUR',
      installments: 3,
      percentBps: 290,
      fixedAmount: 30,
    });
  });
  it('empty percentage or fixed amount means zero', () => {
    expect(validateRuleForm(form({ percent: '', fixed: '' })).value).toMatchObject({ percentBps: 0, fixedAmount: 0 });
  });
  it('accepts the limits and refuses what the contract refuses', () => {
    expect(validateRuleForm(form({ percent: '50', fixed: '1000', installments: '24' })).value).toBeTruthy();
    expect(validateRuleForm(form({ percent: '50.01' })).errors.percent).toMatch(/cannot be more than 50/);
    expect(validateRuleForm(form({ fixed: '1000.01' })).errors.fixed).toMatch(/cannot be more than 1000/);
    expect(validateRuleForm(form({ installments: '25' })).errors.installments).toBeTruthy();
    expect(validateRuleForm(form({ percent: '-1' })).errors.percent).toBeTruthy();
    expect(validateRuleForm(form({ percent: '2.999' })).errors.percent).toBeTruthy();
    expect(validateRuleForm(form({ fixed: 'one' })).errors.fixed).toBeTruthy();
    expect(validateRuleForm(form({ installments: '1.5' })).errors.installments).toBeTruthy();
    expect(validateRuleForm(form({ installments: '' })).errors.installments).toBeTruthy();
    expect(validateRuleForm(form({ percent: 'x', fixed: 'y', installments: 'z' })).value).toBeUndefined();
  });
});

describe('validateRuleForm: Pix and BRL belong together', () => {
  const form = (over = {}) => emptyRuleForm({ percent: '1.99', fixed: '0', ...over });
  it('accepts Pix in BRL, Pix for any currency, and any method in BRL when it is "any method"', () => {
    expect(validateRuleForm(form({ method: 'pix', currency: 'BRL' })).value).toMatchObject({
      method: 'pix',
      currency: 'BRL',
      percentBps: 199,
    });
    expect(validateRuleForm(form({ method: 'pix', currency: '*' })).value).toBeTruthy();
    expect(validateRuleForm(form({ method: '*', currency: 'BRL' })).value).toBeTruthy();
  });
  it('refuses Pix in USD or EUR, and a card (or any other method) in BRL: such a rule could never apply', () => {
    for (const currency of ['USD', 'EUR'] as const) {
      const r = validateRuleForm(form({ method: 'pix', currency }));
      expect(r.value).toBeUndefined();
      expect(r.errors.currency).toBe('Pix is only charged in BRL');
    }
    for (const method of ['card', 'apple_pay', 'google_pay'] as const) {
      const r = validateRuleForm(form({ method, currency: 'BRL' }));
      expect(r.value).toBeUndefined();
      expect(r.errors.currency).toBe('BRL payments are only made with Pix');
    }
  });
});

describe('parseChargeAmount (the preview calculator)', () => {
  it('accepts an amount a charge can have', () => {
    expect(parseChargeAmount('100')).toBe(10_000);
    expect(parseChargeAmount('0.01')).toBe(1);
    expect(parseChargeAmount(String(MAX_CHARGE / 100))).toBe(MAX_CHARGE);
  });
  it('and nothing else', () => {
    for (const bad of ['', '0', '0.00', '-5', 'abc', String(MAX_CHARGE / 100 + 0.01), '1.234'])
      expect(parseChargeAmount(bad), bad).toBeNull();
  });
});
