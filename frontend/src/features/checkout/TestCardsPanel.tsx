import { TEST_CARDS, TEST_CARD_HELP, type TestCard } from '@cashew/shared';
import { CopyButton } from '../../components/ui';
import { t } from '../../i18n';

/** "4242 4242 4242 4242" → "4242424242424242" (what you paste into the card field). */
export const digitsOnly = (n: string) => n.replace(/\s+/g, '');

export interface TestCardsPanelProps {
  /** Defaults to the shared TEST_CARDS list. */
  cards?: TestCard[] | null | undefined;
  /** Heading level of the title (it sits inside different page structures). */
  headingLevel?: 2 | 3 | 4;
  /** Show only the first N cards, e.g. the dialog quick reference. */
  limit?: number;
}

/**
 * Stripe test card numbers with copy buttons and the expiry/CVC/ZIP guidance. These are public, documented numbers that only work
 * with test keys; render this ONLY in test mode. It is reference text, not an input: no card number is ever typed into Cash.ew.
 */
export function TestCardsPanel({ cards, headingLevel = 3, limit }: TestCardsPanelProps) {
  const list = (cards && cards.length > 0 ? cards : TEST_CARDS).slice(0, limit);
  const H = `h${headingLevel}` as 'h3';
  return (
    <section className="testcards" aria-label={t('Test cards')}>
      <H className="testcards-title">{t('Test cards')}</H>
      <ul className="testcards-list">
        {list.map((c) => (
          <li key={c.number} className="testcard">
            <div className="testcard-main">
              <code className="mono testcard-num">{c.number}</code>
              <span className="muted testcard-brand">{c.brand}</span>
            </div>
            <span className="testcard-outcome">{t(c.outcome)}</span>
            <CopyButton value={digitsOnly(c.number)} label={t('Copy test card {number}', { number: c.number })} />
          </li>
        ))}
      </ul>
      <dl className="testcards-help">
        <div>
          <dt>{t('Expiry')}</dt>
          <dd>{t(TEST_CARD_HELP.expiry)}</dd>
        </div>
        <div>
          <dt>{t('CVC')}</dt>
          <dd>{t(TEST_CARD_HELP.cvc)}</dd>
        </div>
        <div>
          <dt>{t('ZIP / postal code')}</dt>
          <dd>{t(TEST_CARD_HELP.postalCode)}</dd>
        </div>
      </dl>
    </section>
  );
}
