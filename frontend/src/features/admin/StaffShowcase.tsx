import '../../layouts/auth-showcase.css';

/**
 * The left panel of the staff sign-in: the same calm, factual panel as the merchant sign-in, in the console's own words. Only claims the
 * console really implements (docs/security.md, ADR-0014): no certification badges, no numbers that are measured nowhere.
 */
const ASSURANCES: Array<{ title: string; text: string }> = [
  {
    title: 'An authenticator at every sign-in',
    text: 'A password is never enough: each sign-in asks for a code from your authenticator app.',
  },
  { title: 'A fresh code for decisions', text: 'Approvals, blocks and key changes ask for a new code each time.' },
  { title: 'Access by role', text: 'Support, reviewer and administrator roles see and do only what they need.' },
  { title: 'Everything is recorded', text: 'Sign-ins and decisions are written to a tamper-evident audit log.' },
];

const QUEUE: Array<{ what: string; state: string }> = [
  { what: 'Identity verification', state: 'Pending review' },
  { what: 'Payout wallet', state: 'In review' },
  { what: 'Withdrawal', state: 'To send' },
];

/** A static, illustrative preview of the work queue. Purely decorative: hidden from assistive technology. */
function QueuePreview() {
  return (
    <div className="sc-preview" aria-hidden="true">
      <div className="sc-card">
        <div className="sc-card-head">
          <span className="sc-dot" />
          <span>Review queue</span>
          <span className="sc-pill">Example</span>
        </div>
        <ul className="adm-sc-rows">
          {QUEUE.map((r) => (
            <li key={r.what}>
              <span>{r.what}</span>
              <span className="adm-sc-state">{r.state}</span>
            </li>
          ))}
        </ul>
        <div className="sc-caption">Every decision needs a fresh code</div>
      </div>
      <div className="sc-chip sc-chip-a">
        <span>Authenticator code</span>
        <code>required</code>
      </div>
      <div className="sc-chip sc-chip-b">
        <span>Decision recorded</span>
      </div>
    </div>
  );
}

export function StaffShowcase() {
  return (
    <section className="auth-showcase" aria-labelledby="sc-title">
      <div className="sc-top">
        <p className="sc-eyebrow">Staff console</p>
        <h2 id="sc-title">Review, approve and operate Cash.ew, with every action on the record.</h2>
        <p className="sc-lead">
          Access is limited by role. Sensitive decisions ask for a fresh authenticator code and are written to the audit log.
        </p>
      </div>
      <QueuePreview />
      <ul className="sc-list">
        {ASSURANCES.map((a) => (
          <li key={a.title}>
            <div>
              <b>{a.title}</b>
              <span>{a.text}</span>
            </div>
          </li>
        ))}
      </ul>
      <p className="sc-foot">Sessions end after 15 minutes without activity.</p>
    </section>
  );
}
