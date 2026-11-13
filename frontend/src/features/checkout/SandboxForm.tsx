import { useState } from 'react';
import { SANDBOX_SCENARIOS, TEST_CARDS, formatMoney, type Currency } from '@cashew/shared';
import { Banner, Button } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSandboxConfirm, type SandboxScenario } from './api';

const LABEL: Record<SandboxScenario, { title: string; hint: string }> = {
  success: { title: 'Successful payment', hint: 'The payment succeeds.' },
  requires_authentication: { title: 'Requires 3-D Secure', hint: 'Simulates a 3-D Secure challenge that is completed successfully.' },
  declined_funds: { title: 'Declined: insufficient funds', hint: 'The card is declined for insufficient funds.' },
  declined: { title: 'Declined', hint: 'The card is declined (generic decline).' },
};
const cardFor = (s: SandboxScenario) => TEST_CARDS.find((c) => c.scenario === s)?.number;

/**
 * Used instead of the card form when the server has no card-processing test keys (internal gateway "sandbox"). There is NO card field here:
 * the customer picks a scenario and the API decides the outcome, exactly as a gateway webhook would.
 */
export function SandboxForm({ id, amount, currency, onDone }: { id: string; amount: number; currency: Currency; onDone: () => void }) {
  const [scenario, setScenario] = useState<SandboxScenario>('success');
  const confirm = useSandboxConfirm(id);
  const [error, setError] = useState<string>();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (confirm.isPending) return;
    setError(undefined);
    confirm.mutate(scenario, {
      onSuccess: onDone,
      onError: (err) => setError(isApiError(err) ? err.message : 'Could not complete the simulated payment.'),
    });
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <Banner tone="warn" title="Simulated checkout (card processing is not configured)">
        No card is used and no real money moves. Choose how the payment should end.
      </Banner>
      <fieldset className="scenarios">
        <legend className="field-label">Simulated outcome</legend>
        {SANDBOX_SCENARIOS.map((s) => {
          const card = cardFor(s);
          return (
            <label key={s} className="scenario">
              <input type="radio" name="scenario" value={s} checked={scenario === s} onChange={() => setScenario(s)} />
              <span>
                <b>{LABEL[s].title}</b>
                <span className="muted small">
                  {LABEL[s].hint}
                  {card ? ` Mirrors test card ${card}.` : ''}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>
      <div aria-live="polite">
        {error && (
          <Banner tone="bad" title="Payment not completed">
            {error}
          </Banner>
        )}
      </div>
      <Button variant="primary" size="lg" block type="submit" loading={confirm.isPending} loadingLabel="Processing payment">
        Pay {formatMoney(amount, currency)}
      </Button>
    </form>
  );
}
