import { msg, t } from '../../i18n';
import '../../layouts/auth-showcase.css';

/**
 * The left panel of the staff sign-in: the same calm, factual panel as the merchant sign-in, in the console's own words. Only claims the
 * console really implements (docs/security.md, ADR-0014): no certification badges, no numbers that are measured nowhere.
 */
const ASSURANCES: Array<{ title: string; text: string }> = [
  {
    title: msg('An authenticator at every sign-in'),
    text: msg('A password is never enough: each sign-in asks for a code from your authenticator app.'),
  },
  { title: msg('A fresh code for decisions'), text: msg('Approvals, blocks and key changes ask for a new code each time.') },
  { title: msg('Access by role'), text: msg('Support, reviewer and administrator roles see and do only what they need.') },
  { title: msg('Everything is recorded'), text: msg('Sign-ins and decisions are written to a tamper-evident audit log.') },
];

const QUEUE: Array<{ what: string; state: string }> = [
  { what: msg('Identity verification'), state: msg('Pending review') },
  { what: msg('Payout wallet'), state: msg('In review') },
  { what: msg('Withdrawal'), state: msg('To send') },
];

/** A static, illustrative preview of the work queue. Purely decorative: hidden from assistive technology. */
function QueuePreview() {
  return (
    <div className="sc-preview" aria-hidden="true">
      <div className="sc-card">
        <div className="sc-card-head">
          <span className="sc-dot" />
          <span>{t('Review queue')}</span>
          <span className="sc-pill">{t('Example')}</span>
        </div>
        <ul className="adm-sc-rows">
          {QUEUE.map((r) => (
            <li key={r.what}>
              <span>{t(r.what)}</span>
              <span className="adm-sc-state">{t(r.state)}</span>
            </li>
          ))}
        </ul>
        <div className="sc-caption">{t('Every decision needs a fresh code')}</div>
      </div>
      <div className="sc-chip sc-chip-a">
        <span>{t('Authenticator code')}</span>
        <code>{t('required')}</code>
      </div>
      <div className="sc-chip sc-chip-b">
        <span>{t('Decision recorded')}</span>
      </div>
    </div>
  );
}

export function StaffShowcase() {
  return (
    <section className="auth-showcase" aria-labelledby="sc-title">
      <div className="sc-top">
        <p className="sc-eyebrow">{t('Staff console')}</p>
        <h2 id="sc-title">{t('Review, approve and operate Cash.ew, with every action on the record.')}</h2>
        <p className="sc-lead">
          {t('Access is limited by role. Sensitive decisions ask for a fresh authenticator code and are written to the audit log.')}
        </p>
      </div>
      <QueuePreview />
      <ul className="sc-list">
        {ASSURANCES.map((a) => (
          <li key={a.title}>
            <div>
              <b>{t(a.title)}</b>
              <span>{t(a.text)}</span>
            </div>
          </li>
        ))}
      </ul>
      <p className="sc-foot">{t('Sessions end after 15 minutes without activity.')}</p>
    </section>
  );
}
