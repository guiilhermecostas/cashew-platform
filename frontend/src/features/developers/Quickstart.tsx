import { Link } from 'react-router-dom';
import { Card, CardBody, CardHeader, CodeBlock } from '../../components/ui';
import { rich, t } from '../../i18n';

export const quickstartSnippet = (origin: string) => `# Your API base URL
export CASHEW_API=${origin}

# 1. Keep your secret key in an environment variable (never in client-side code)
export CASHEW_SECRET_KEY=YOUR_SECRET_KEY

# 2. Create a payment session (amounts are in minor units: 2500 = 25.00)
curl -X POST "$CASHEW_API/v1/payment-sessions" \\
  -H "Authorization: Bearer $CASHEW_SECRET_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "amount": 2500, "currency": "usd", "description": "Order #1042" }'

# 3. Send the customer to the "checkoutUrl" in the response`;

export function Quickstart() {
  return (
    <Card>
      <CardHeader title={t('Quickstart')} subtitle={t('Create your first payment in under a minute.')} />
      <CardBody>
        <div className="stack">
          <CodeBlock code={quickstartSnippet(window.location.origin)} label={t('Copy quickstart')} />
          <p className="muted small" style={{ margin: 0 }}>
            {rich(
              'Create a key above and use a <b>test</b> key while you build: no real money moves. Key authentication works on the <code>/v1</code> endpoints. See the <docs>Documentation tab</docs> for every endpoint, test cards and the going-live checklist.',
              {
                b: (c) => <b>{c}</b>,
                code: (c) => <code className="mono">{c}</code>,
                docs: (c) => <Link to="/developers?tab=docs">{c}</Link>,
              },
            )}
          </p>
        </div>
      </CardBody>
    </Card>
  );
}
