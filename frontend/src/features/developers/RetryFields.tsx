import { useId } from 'react';
import type { WebhookRetry } from '@cashew/shared';
import { Select } from '../../components/ui';
import { ATTEMPT_OPTIONS, WAIT_OPTIONS, retryFromForm, retrySummary, waitValue } from './retry';

/** "Attempts" and "Wait between attempts", with the policy written out in words underneath. Controlled; the caller decides when to save. */
export function RetryFields({ value, onChange }: { value: WebhookRetry; onChange: (next: WebhookRetry) => void }) {
  const summaryId = useId();
  return (
    <div className="retry-fields">
      <div className="retry-grid">
        <Select
          label="Attempts"
          name="retry-attempts"
          options={ATTEMPT_OPTIONS}
          value={String(value.maxAttempts)}
          onChange={(e) => onChange(retryFromForm(e.target.value, waitValue(value)))}
          aria-describedby={summaryId}
        />
        <Select
          label="Wait between attempts"
          name="retry-wait"
          options={WAIT_OPTIONS}
          value={waitValue(value)}
          disabled={value.maxAttempts <= 1}
          onChange={(e) => onChange(retryFromForm(String(value.maxAttempts), e.target.value))}
          aria-describedby={summaryId}
        />
      </div>
      <p id={summaryId} className="retry-summary" data-testid="retry-summary">
        {retrySummary(value)}
      </p>
    </div>
  );
}
