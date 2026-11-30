import { SUPPORT_EMAIL, WEBHOOK_HEADERS } from '@cashew/shared';
import { t, rich } from '../../i18n';
import { ArrowRight } from './icons';

const em = (c: string) => <em>{c}</em>;
const strong = (c: string) => <strong>{c}</strong>;
const delay = (n: number) => ({ ['--i' as string]: n });

/** The pattern of the QR picture (decorative, not a real code): which of the 9×9 cells are filled. */
const QR = '111010111100101001101111010010110101000111011010111000010101111010101011100010111110011010101';

/** Four portrait cards that show real parts of the product (not testimonials: there are none to show). */
function Features() {
  const cards = [
    {
      key: 'webhooks',
      chip: t('Webhooks'),
      title: t('Signed webhooks'),
      text: t('Every event is signed, so you can trust what you receive.'),
      art: (
        <>
          <div className="box">
            <b>{t('A payment was received')}</b>
            <span className="mono">{`${WEBHOOK_HEADERS.signature}: t=…,v1=…\n{ "type": "payment.succeeded",\n  "currency": "BRL",\n  "method": "pix" }`}</span>
          </div>
          <div className="row">
            <span className="tag" data-good="true">
              {t('Signature valid')}
            </span>
          </div>
        </>
      ),
    },
    {
      key: 'test',
      chip: t('Test mode'),
      title: t('Test before you charge'),
      text: t('Simulators for cards, MB WAY and Pix. No real money moves.'),
      art: (
        <>
          <div className="row">
            <span className="tag" data-warn="true">
              {t('Test')}
            </span>
            <span className="tag">{t('Live')}</span>
          </div>
          <div className="box">
            <b>{t('Pix · test document')}</b>
            <span className="mono">529.982.247-25</span>
            <div className="row" style={{ marginTop: 8 }}>
              <span className="tag" data-good="true">
                {t('Paid in about 5 seconds')}
              </span>
            </div>
          </div>
          <div className="box">
            <b>{t('Card · test number')}</b>
            <span className="mono">4242 4242 4242 4242</span>
          </div>
        </>
      ),
    },
    {
      key: 'checkout',
      chip: t('Checkout'),
      title: t('A checkout that is ready'),
      text: t('Cards, Apple Pay, Google Pay, MB WAY and Pix on one page.'),
      art: (
        <div className="box">
          <b>{t('Pay with Pix')}</b>
          <span className="big">R$ 149,90</span>
          <div className="qr" aria-hidden="true" style={{ margin: '12px auto' }}>
            {[...QR].map((v, i) => (
              <i key={i} data-off={v === '0'} />
            ))}
          </div>
          <div className="row" style={{ justifyContent: 'center' }}>
            <span className="tag">{t('Copy the code')}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'states',
      chip: t('Dashboard'),
      title: t('Every state, in one place'),
      text: t('Payments, refunds and chargebacks, by currency and method.'),
      art: (
        <>
          {[
            ['R$ 25,00 · Pix', t('Paid'), 'good'],
            ['R$ 80,00 · Pix', t('Pending'), 'warn'],
            ['R$ 25,00 · Pix', t('Refunded'), ''],
            [`€ 49,00 · ${t('Card')}`, t('Paid'), 'good'],
          ].map(([what, state, tone], i) => (
            <div className="box row" key={i} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span>{what}</span>
              <span className="tag" data-good={tone === 'good' || undefined} data-warn={tone === 'warn' || undefined}>
                {state}
              </span>
            </div>
          ))}
        </>
      ),
    },
  ];
  return (
    <section className="lp-section lp-section--tight" aria-labelledby="lp-feat-title">
      <div className="lp-wrap" data-reveal>
        <h2 id="lp-feat-title" className="lp-h2 lp-feat-head rv">
          {rich('Everything you need <e>to go live</e>.', { e: em })}
        </h2>
        <ul className="lp-feat">
          {cards.map((c, n) => (
            <li key={c.key} className="rv" style={delay(n + 1)}>
              <div className="lp-feat-card" aria-hidden="true">
                <span className="lp-chip">{c.chip}</span>
                <div className="lp-feat-art">{c.art}</div>
              </div>
              <div className="lp-feat-cap">
                <b>{c.title}</b>
                <span>{c.text}</span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Support() {
  return (
    <section className="lp-support" aria-labelledby="lp-support-title">
      <div className="lp-wrap lp-split lp-split--reverse" data-reveal>
        <div className="lp-split-copy">
          <h2 id="lp-support-title" className="lp-h2 rv">
            {rich('And support that <e>does not leave you hanging</e>.', { e: em })}
          </h2>
          <p className="lp-body rv" style={delay(1)}>
            {t('Questions about an integration or a payment? Write to us, read the documentation or ask your AI assistant.')}
          </p>
          <div className="lp-actions rv" style={delay(2)}>
            <a className="lp-btn lp-btn--primary" href={`mailto:${SUPPORT_EMAIL}`}>
              {t('Contact us')} <ArrowRight />
            </a>
          </div>
        </div>
        <div className="lp-support-art rv" style={delay(1)}>
          <ul className="lp-contact">
            <li>
              <a href={`mailto:${SUPPORT_EMAIL}`}>
                <b>{t('E-mail')}</b>
                <span>{SUPPORT_EMAIL}</span>
              </a>
            </li>
            <li>
              <a href="/docs">
                <b>{t('Documentation')}</b>
                <span>{t('Guides, API reference and examples.')}</span>
              </a>
            </li>
            <li>
              <a href="/docs?doc=use-with-ai">
                <b>{t('Use it with AI')}</b>
                <span>{t('Give your assistant our llms.txt.')}</span>
              </a>
            </li>
          </ul>
        </div>
      </div>
    </section>
  );
}

function Faq() {
  const items = [
    {
      q: t('Which payment methods can I accept?'),
      a: t(
        'Cards (Visa and Mastercard) with Apple Pay and Google Pay in USD and EUR, MB WAY in EUR for customers in Portugal, and Pix in BRL for customers in Brazil.',
      ),
    },
    {
      q: t('Can I try it before going live?'),
      a: t('Yes. Test mode works right away, with simulators for cards, MB WAY and Pix. No real money moves in test mode.'),
    },
    {
      q: t('Can I receive in BRL?'),
      a: t(
        'Yes, with Pix. BRL is paid with Pix only, and Pix is only available in BRL. Your BRL balance appears in the dashboard next to your other currencies.',
      ),
    },
    {
      q: t('How do I withdraw my money?'),
      a: t('Withdrawals are sent in USDT. Balances in EUR and BRL are converted at the rate shown when you request the withdrawal.'),
    },
    {
      q: t('What do I need to go live?'),
      a: t('You verify your account as an individual or as a company. Test mode needs nothing.'),
    },
  ];
  return (
    <section className="lp-wrap lp-faq" aria-labelledby="lp-faq-title" data-reveal>
      <div>
        <h2 id="lp-faq-title" className="lp-h2 rv">
          {rich('<e>Questions?</e> Relax, we have the answers.', { e: em })}
        </h2>
        <p className="lp-body rv" style={delay(1)}>
          {t('We picked the questions we get most often. They may help you too.')}
        </p>
        <div className="lp-actions rv" style={delay(2)}>
          <a className="lp-btn lp-btn--primary" href={`mailto:${SUPPORT_EMAIL}`}>
            {t('Talk to us')}
          </a>
        </div>
      </div>
      <div className="lp-faq-list">
        {items.map((i, n) => (
          <details className="lp-q rv" key={i.q} style={delay(n + 1)}>
            <summary>{i.q}</summary>
            <p>{i.a}</p>
          </details>
        ))}
        <a className="lp-more" href="/docs">
          {t('See the documentation')} →
        </a>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="lp-cta" aria-labelledby="lp-cta-title">
      <div className="lp-wrap" data-reveal>
        <h2 id="lp-cta-title" className="lp-h2 rv">
          {rich('Ready to accept your <e>first payment</e>?', { e: em })}
        </h2>
        <p className="lp-lead rv" style={delay(1)}>
          {t('Create an account, make a test payment and go live when you are ready.')}
        </p>
        <div className="lp-actions rv" style={delay(2)}>
          <a className="lp-btn lp-btn--primary" href="/signup">
            {t('Create account')} <ArrowRight />
          </a>
        </div>
        <p className="lp-micro rv" style={delay(3)}>
          {rich('<b>Test mode included.</b> No real money moves until you go live.', { b: strong })}
        </p>
      </div>
      <div className="lp-cta-art" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
    </section>
  );
}

export function Closing() {
  return (
    <>
      <Features />
      <Support />
      <Faq />
      <FinalCta />
    </>
  );
}
