import type { CheckoutPublicDto } from '@cashew/shared';
import { CopyButton } from '../../components/ui';
import { t } from '../../i18n';

/**
 * The simulator's phone numbers (TEST mode only). Reference text with copy buttons, like the test cards: nothing here is a real phone, and the
 * real MB WAY never sees any of it. Any other valid Portuguese mobile number also approves after a few seconds.
 */
export function MbwayTestNumbers({ numbers }: { numbers: CheckoutPublicDto['mbwayTestNumbers'] }) {
  if (!numbers?.length) return null;
  return (
    <section className="testcards" aria-label={t('MB WAY test numbers')}>
      <h3 className="testcards-title">{t('MB WAY test numbers')}</h3>
      <ul className="testcards-list">
        {numbers.map((n) => (
          <li key={n.phone} className="testcard">
            <div className="testcard-main">
              <code className="mono testcard-num">{n.phone}</code>
              <span className="muted testcard-brand">{t(n.timing)}</span>
            </div>
            <span className="testcard-outcome">{t(n.outcome)}</span>
            <CopyButton value={n.phone} label={t('Copy test number {phone}', { phone: n.phone })} />
          </li>
        ))}
      </ul>
      <p className="muted small">{t('Use any valid NIF, for example 123456789.')}</p>
    </section>
  );
}
