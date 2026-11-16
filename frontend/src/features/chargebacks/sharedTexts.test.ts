import { describe, expect, it } from 'vitest';
import { CHARGEBACK_EVENT_TYPES, CHARGEBACK_REASONS, CHARGEBACK_SOURCES, CHARGEBACK_STATUSES } from '@cashew/shared';
import { setActiveLocale, t } from '../../i18n';
import {
  EVENT_TYPES,
  NOTICE_TEXTS,
  REASON_HELP,
  REASON_TEXT,
  SOURCE_TEXT,
  STATUS_TEXT,
  eventText,
  reasonLabel,
  statusLabel,
} from './sharedTexts';

/** The words that come from codes in `shared`: when `shared` gains a reason, a status, a source or an entry of the history, this fails until it is translated here. */
describe('the chargeback words that come from shared', () => {
  it('has a text and a plain explanation for every reason, a text for every status and source, and handles every kind of history entry', () => {
    expect(Object.keys(REASON_TEXT).sort()).toEqual([...CHARGEBACK_REASONS].sort());
    expect(Object.keys(REASON_HELP).sort()).toEqual([...CHARGEBACK_REASONS].sort());
    expect(Object.keys(STATUS_TEXT).sort()).toEqual([...CHARGEBACK_STATUSES].sort());
    expect(Object.keys(SOURCE_TEXT).sort()).toEqual([...CHARGEBACK_SOURCES].sort());
    expect([...EVENT_TYPES].sort()).toEqual([...CHARGEBACK_EVENT_TYPES].sort());
    for (const type of CHARGEBACK_EVENT_TYPES)
      expect(
        eventText({ type, data: { reason: 'general', source: 'provider', amount: 100, kind: 'contest', to: 'won' } }, { currency: 'USD' }),
        type,
      ).not.toBe('');
  });

  it('writes each history entry as a sentence from its type and data (never from free text)', () => {
    const c = { currency: 'USD' as const };
    expect(eventText({ type: 'opened', data: { reason: 'fraudulent', source: 'provider' } }, c)).toBe(
      'The cardholder’s bank opened a chargeback: Fraudulent.',
    );
    expect(eventText({ type: 'opened', data: { reason: 'duplicate', source: 'simulation' } }, c)).toBe(
      'A test chargeback was simulated: Duplicate charge.',
    );
    expect(eventText({ type: 'opened', data: { reason: 'general', source: 'staff' } }, c)).toBe(
      'Our team registered a chargeback: General.',
    );
    expect(eventText({ type: 'funds_debited', data: { amount: 4000 } }, c)).toBe('$40.00 was taken from your balance.');
    expect(eventText({ type: 'responded', data: { kind: 'contest', late: 0 } }, c)).toBe('The chargeback was contested.');
    expect(eventText({ type: 'responded', data: { kind: 'accept', late: 1 } }, c)).toBe('The chargeback was accepted after the deadline.');
    expect(eventText({ type: 'status_changed', data: { from: 'under_review', to: 'won' } }, c)).toBe('Decided in your favour.');
    expect(eventText({ type: 'status_changed', data: { from: 'under_review', to: 'lost' } }, c)).toBe('Decided against you.');
    expect(eventText({ type: 'funds_returned', data: { amount: 4000 } }, c)).toBe('$40.00 was returned to your balance.');
    // hostile or missing data never breaks it and never injects text
    expect(eventText({ type: 'opened', data: { reason: '<script>', source: 5 as never } }, c)).toBe(
      'The cardholder’s bank opened a chargeback: General.',
    );
    expect(eventText({ type: 'funds_debited', data: {} }, c)).toBe('$0.00 was taken from your balance.');
  });

  it('is translated: reasons, statuses and the notices the platform raises', async () => {
    await setActiveLocale('pt-BR');
    expect(reasonLabel('product_not_received')).toBe('Produto não recebido');
    expect(statusLabel('needs_response')).toBe('Precisa da sua resposta');
    for (const text of NOTICE_TEXTS) expect(t(text), text).not.toBe(text);
    expect(eventText({ type: 'status_changed', data: { to: 'won' } }, { currency: 'USD' })).toBe('Decidido a seu favor.');
    expect(eventText({ type: 'funds_debited', data: { amount: 123456 } }, { currency: 'USD' })).toMatch(
      /^US\$\s1\.234,56 foi retirado do seu saldo\.$/,
    );
  });
});
