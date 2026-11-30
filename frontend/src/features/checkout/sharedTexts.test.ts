import { describe, expect, it } from 'vitest';
import { MBWAY_FAILURE_TEXT, MBWAY_TEST_NUMBERS, PIX_FAILURE_TEXT, PIX_TEST_DOCUMENTS, TEST_CARDS, TEST_CARD_HELP } from '@cashew/shared';
import pt from '../../i18n/pt-BR/index';
import { SHARED_CHECKOUT_TEXTS } from './sharedTexts';

/** The test cards, the MB WAY and Pix simulators and the failure reasons are English data in `@cashew/shared`: each text must be listed (and translated) here. */
describe('texts that come from @cashew/shared (checkout)', () => {
  it('every text of the test cards, the MB WAY simulator and the failure reasons is listed for translation, and has a Portuguese entry', () => {
    const all = [
      ...TEST_CARDS.map((c) => c.outcome),
      ...Object.values(TEST_CARD_HELP).map(String),
      ...MBWAY_TEST_NUMBERS.flatMap((n) => [n.timing, n.outcome]),
      ...Object.values(MBWAY_FAILURE_TEXT),
      ...PIX_TEST_DOCUMENTS.flatMap((d) => [d.timing, d.outcome]),
      ...Object.values(PIX_FAILURE_TEXT),
    ];
    const listed = new Set(SHARED_CHECKOUT_TEXTS);
    expect(
      all.filter((x) => !listed.has(x)),
      'add these to features/checkout/sharedTexts.ts and pt-BR/checkout.ts',
    ).toEqual([]);
    expect([...listed].filter((x) => !pt[x])).toEqual([]);
  });
});
