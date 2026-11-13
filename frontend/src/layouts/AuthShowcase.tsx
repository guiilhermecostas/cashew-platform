import './auth-showcase.css';

/**
 * Only claims the platform really implements (see docs/security.md). No certification badges, no customer logos, no numbers
 * that are not measured: a payments company earns trust by being precise.
 */
const ASSURANCES: Array<{ title: string; text: string }> = [
  { title: 'Card data stays off your servers', text: 'Customers pay in Cash.ew’s hosted, encrypted card fields.' },
  { title: 'Two-step verification', text: 'Authenticator-app codes protect sign-in and every payout change.' },
  { title: 'Signed webhooks', text: 'Every event carries an HMAC-SHA256 signature you can verify.' },
  { title: 'Complete audit trail', text: 'Sensitive actions are recorded in a tamper-evident log.' },
];

/** A static, illustrative product preview. Purely decorative: hidden from assistive technology. */
function ProductPreview() {
  return (
    <div className="sc-preview" aria-hidden="true">
      <div className="sc-card">
        <div className="sc-card-head">
          <span className="sc-dot" />
          <span>Payment succeeded</span>
          <span className="sc-pill">Test mode</span>
        </div>
        <div className="sc-amount">
          $2,500.00 <small>USD</small>
        </div>
        <div className="sc-meta">Visa •••• 4821 · Order #1042</div>
        <svg className="sc-chart" viewBox="0 0 260 64" preserveAspectRatio="none" focusable="false">
          <defs>
            <linearGradient id="sc-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#f59a23" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#f59a23" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M0 52 L22 46 L44 50 L66 38 L88 42 L110 30 L132 34 L154 22 L176 28 L198 16 L220 20 L260 8 L260 64 L0 64 Z"
            fill="url(#sc-fill)"
          />
          <path
            d="M0 52 L22 46 L44 50 L66 38 L88 42 L110 30 L132 34 L154 22 L176 28 L198 16 L220 20 L260 8"
            fill="none"
            stroke="#f59a23"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="sc-caption">Volume, last 30 days</div>
      </div>
      <div className="sc-chip sc-chip-a">
        <span>Signature verified</span>
        <code>HMAC-SHA256</code>
      </div>
      <div className="sc-chip sc-chip-b">
        <span>Two-step verification on</span>
      </div>
    </div>
  );
}

/** The left panel of the sign-in and sign-up screens: what Cash.ew stands for, in a calm and factual way. */
export function AuthShowcase() {
  return (
    <section className="auth-showcase" aria-labelledby="sc-title">
      <div className="sc-top">
        <p className="sc-eyebrow">Secure payments infrastructure</p>
        <h2 id="sc-title">Accept card payments with the controls your finance team expects.</h2>
        <p className="sc-lead">
          Verified accounts, encrypted data and a complete audit trail, from your first test payment to live payouts.
        </p>
      </div>
      <ProductPreview />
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
      <p className="sc-foot">Sensitive data is encrypted in transit and at rest.</p>
    </section>
  );
}
