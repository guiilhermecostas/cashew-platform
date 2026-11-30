import { useId, useState } from 'react';
import { CURRENCY_META, MBWAY_VAT_RATE_BPS } from '@cashew/shared';
import { t, rich } from '../../i18n';
import { money, numberFormatter } from '../../lib/format';
import { CALC_METHODS, calculate, parseTypedAmount, type CalcMethodId } from './feeCalc';
import { ArrowRight } from './icons';

const tabLabel = (id: CalcMethodId) => ({ pix: t('Pix'), card_usd: t('Cards · USD'), card_eur: t('Cards · EUR'), mbway: t('MB WAY') })[id];

/** 199 → "1,99%" in Portuguese, "1.99%" in English: basis points as a percentage, the way the page is written. */
const pct = (bps: number) => `${numberFormatter({ maximumFractionDigits: 2 }).format(bps / 100)}%`;

/** "600,00" in Portuguese, "600.00" in English: the amount the field starts with. */
const plain = (minor: number) =>
  numberFormatter({ minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }).format(minor / 100);

/**
 * "Simulate and see how much you really receive". The default rates of the platform and the very same arithmetic as the API (see calculator.ts). A tab per way
 * to pay; the amount can be typed with either decimal mark. It says plainly that it is an estimate: an account may have its own rates.
 */
export function Calculator() {
  const [id, setId] = useState<CalcMethodId>('pix');
  const method = CALC_METHODS.find((m) => m.id === id)!;
  const [typed, setTyped] = useState(() => plain(method.sample));
  const [touched, setTouched] = useState(false);
  const field = useId();
  const parsed = parseTypedAmount(typed);
  const invalid = typed.trim() !== '' && parsed === null;
  const result = calculate(method, parsed ?? 0);
  const { symbol } = CURRENCY_META[method.currency];
  const rate = method.rate.fixedAmount
    ? t('{percent} + {fixed} per payment', { percent: pct(method.rate.percentBps), fixed: money(method.rate.fixedAmount, method.currency) })
    : t('{percent} per payment', { percent: pct(method.rate.percentBps) });

  const pick = (next: CalcMethodId) => {
    setId(next);
    if (!touched) setTyped(plain(CALC_METHODS.find((m) => m.id === next)!.sample));
  };

  return (
    <section className="lp-sim-wrap" id="calculator" aria-labelledby="lp-sim-title">
      <div className="lp-sim" data-reveal>
        <h2 id="lp-sim-title" className="lp-h2 rv">
          {rich('Simulate and see how much you <e>really receive</e>.', { e: (c) => <em>{c}</em> })}
        </h2>
        <p className="lp-sim-sub rv" style={{ ['--i' as string]: 1 }}>
          {t('Choose how your customer pays and type the amount. These are the default rates; your account can have its own.')}{' '}
          <a href="/docs">{t('Read how fees work')}</a>.
        </p>
        <div className="lp-sim-body rv" style={{ ['--i' as string]: 2 }}>
          <div className="lp-tabs" role="tablist" aria-label={t('How your customer pays')}>
            {CALC_METHODS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={m.id === id}
                aria-controls="lp-sim-panel"
                onClick={() => pick(m.id)}
              >
                {tabLabel(m.id)}
              </button>
            ))}
          </div>
          <div id="lp-sim-panel" role="tabpanel" aria-label={tabLabel(id)}>
            <div className="lp-sim-card">
              <label htmlFor={field}>{t('How much do you sell?')}</label>
              <div className="lp-amount">
                <span aria-hidden="true">{symbol}</span>
                <input
                  id={field}
                  inputMode="decimal"
                  autoComplete="off"
                  value={typed}
                  aria-invalid={invalid || undefined}
                  aria-describedby="lp-sim-result"
                  onChange={(e) => {
                    setTyped(e.target.value.slice(0, 16));
                    setTouched(true);
                  }}
                />
              </div>
              {invalid && <p className="small">{t('Type an amount such as 600,00')}</p>}
            </div>
            <div className="lp-sim-card" id="lp-sim-result" aria-live="polite">
              <p className="lead">{t('You receive with Cash.ew')}</p>
              <p className="lp-result">{money(result.net, method.currency)}</p>
              <p className="small">{t('Default rate: {rate}', { rate })}</p>
              <div className="lp-lines">
                <div>
                  <span>{t('Fee')}</span>
                  <span>− {money(result.fee, method.currency)}</span>
                </div>
                <div>
                  <span>{t('Effective rate')}</span>
                  <span>{numberFormatter({ maximumFractionDigits: 2 }).format(result.effectivePercent)}%</span>
                </div>
              </div>
              {id === 'mbway' && (
                <p className="small">
                  {t('The customer also pays {rate} Portuguese VAT on top. It does not change what you receive.', {
                    rate: pct(MBWAY_VAT_RATE_BPS),
                  })}
                </p>
              )}
            </div>
          </div>
        </div>
        <div className="lp-actions rv" style={{ ['--i' as string]: 3 }}>
          <a className="lp-btn lp-btn--primary" href="/signup">
            {t('Create account')} <ArrowRight />
          </a>
        </div>
        <p className="lp-sim-note">
          {t('An estimate with the default rates. Your account may have different rates, and rates can change.')}
        </p>
      </div>
    </section>
  );
}
