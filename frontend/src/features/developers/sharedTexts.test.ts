import { describe, expect, it } from 'vitest';
import {
  WEBHOOK_DELIVERY_STATUSES,
  WEBHOOK_ERROR_CODES,
  WEBHOOK_EVENTS,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_LIMITS,
  type WebhookErrorCode,
} from '@cashew/shared';
import { activate, hasTranslation, t } from '../../i18n/runtime';
import ptApp from '../../i18n/pt-BR/index';
import { ERROR_TEXT, EVENT_LABELS, TEST_EVENT_TEXT, deliveryStateText } from './sharedTexts';
import { waitText } from './retry';

/**
 * What `shared` defines (event names, error codes, delivery states) is API vocabulary that never changes; what is SAID about each one is English text that
 * is translated where it is shown. These tests fail when `shared` gains a code, an event or a state that has no text here, or when a text has no translation.
 */
describe('the texts about what `shared` defines', () => {
  it('every error code, subscribable event, event type and delivery state has its text, and nothing else does', () => {
    expect(Object.keys(ERROR_TEXT).sort()).toEqual([...WEBHOOK_ERROR_CODES].sort());
    expect(Object.keys(EVENT_LABELS).sort()).toEqual([...WEBHOOK_EVENTS].sort());
    expect(Object.keys(TEST_EVENT_TEXT).sort()).toEqual([...WEBHOOK_EVENT_TYPES].sort());
    for (const s of [...WEBHOOK_DELIVERY_STATUSES, 'retrying'] as const) expect(deliveryStateText(s), s).toBeTruthy();
  });

  it('every one of them is translated into Portuguese, and the API terms inside them are untouched', () => {
    activate('pt-BR', [ptApp]);
    for (const [code, text] of Object.entries(ERROR_TEXT)) {
      expect(hasTranslation(text), `error ${code}`).toBe(true);
      expect(t(text), code).not.toBe(text);
    }
    for (const [ev, text] of Object.entries(EVENT_LABELS)) expect(hasTranslation(text), `event ${ev}`).toBe(true);
    for (const [type, { label, description }] of Object.entries(TEST_EVENT_TEXT)) {
      expect(hasTranslation(description), `description of ${type}`).toBe(true);
      if (type === 'webhook.test') {
        expect(hasTranslation(label)).toBe(true);
        expect(t(description)).toContain('webhook.test'); // the event name is an API term: it stays inside the sentence
      } else expect(label).toBe(type); // the label of a sample IS the event name
    }
    for (const s of WEBHOOK_DELIVERY_STATUSES) expect(deliveryStateText(s), s).not.toBe(s);
    expect(deliveryStateText('delivered')).toBe('Entregue');
    expect(deliveryStateText('retrying')).toBe('Em nova tentativa');
  });

  it('the codes of the errors are never translated (only the sentence about them)', () => {
    activate('pt-BR', [ptApp]);
    const codes: WebhookErrorCode[] = [...WEBHOOK_ERROR_CODES];
    for (const c of codes) expect(Object.keys(ERROR_TEXT)).toContain(c);
  });

  it('the waits follow the plural rules of each language', () => {
    expect(waitText(30)).toBe('30 seconds');
    activate('pt-BR', [ptApp]);
    expect(waitText(30)).toBe('30 segundos');
    expect(waitText(60)).toBe('1 minuto');
    expect(waitText(WEBHOOK_LIMITS.retry.maxDelaySeconds)).toBe('24 horas');
  });
});
