import { t } from '../../i18n';
import { Highlighted } from './Highlighted';
import { REQUEST_SNIPPET, RESPONSE_SNIPPET } from './snippets';
import { stagger } from './useReveal';
import './Showpiece.css';

/** The payment methods of the hosted checkout, as the chips show them. Names of products, not translated. */
export const WALLET_CHIPS = ['Apple Pay', 'Google Pay', 'MB WAY'] as const;

/**
 * The showpiece under the hero: the real request that creates a payment session (left, as the documentation shows it) next to a MOCK of the hosted checkout
 * it returns (right). The mock is drawn in HTML and CSS only and says "Illustration": it is not a screenshot. To assistive technology it is one image with a
 * description (nothing in it can be focused or pressed).
 */
export function Showpiece() {
  return (
    <section className="lp-show" aria-labelledby="landing-show-title">
      <h2 id="landing-show-title" className="sr-only">
        {t('A payment, from the API call to the hosted checkout')}
      </h2>
      <div className="lp-show-grid">
        <div className="lp-window lp-enter" style={stagger(0)}>
          <div className="lp-window-bar">
            <span className="lp-label">{t('Request')}</span>
            <span className="lp-window-title">application/json</span>
          </div>
          <pre tabIndex={0} role="group" aria-label={t('Request that creates a payment session')}>
            <code>
              <Highlighted code={REQUEST_SNIPPET} />
            </code>
          </pre>
          <div className="lp-window-bar lp-window-bar--response">
            <span className="lp-label">{t('Response')}</span>
            <span className="lp-window-title">
              <span className="lp-status">201</span> Created
            </span>
          </div>
          <pre tabIndex={0} role="group" aria-label={t('Response with the address of the hosted checkout')}>
            <code>
              <Highlighted code={RESPONSE_SNIPPET} />
            </code>
          </pre>
        </div>

        <div className="lp-checkout-wrap lp-enter" style={stagger(2)}>
          <div
            className="lp-checkout"
            role="img"
            aria-label={t(
              'Illustration of the hosted checkout of a shop called Example Shop: an order of €19.99 with the choice of Card, Apple Pay, Google Pay or MB WAY, and a Pay button.',
            )}
          >
            <div className="lp-checkout-top">
              <span className="lp-checkout-shop">Example Shop</span>
              <span className="lp-tag">{t('Illustration')}</span>
            </div>
            <div className="lp-checkout-amount">
              <span>€19.99</span>
              <small>Order #1043</small>
            </div>
            <div className="lp-chips">
              <span className="lp-chip lp-chip--on">{t('Card')}</span>
              {WALLET_CHIPS.map((name) => (
                <span key={name} className="lp-chip">
                  {name}
                </span>
              ))}
            </div>
            <div className="lp-field">
              <span className="lp-field-label">{t('Card number')}</span>
              <span className="lp-field-box">1234 1234 1234 1234</span>
            </div>
            <div className="lp-field-row">
              <div className="lp-field">
                <span className="lp-field-label">{t('Expiry')}</span>
                <span className="lp-field-box">MM / YY</span>
              </div>
              <div className="lp-field">
                <span className="lp-field-label">{t('Security code')}</span>
                <span className="lp-field-box">CVC</span>
              </div>
            </div>
            <span className="lp-pay">{t('Pay {amount}', { amount: '€19.99' })}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
