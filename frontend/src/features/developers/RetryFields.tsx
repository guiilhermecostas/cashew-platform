import { useId } from 'react';
import type { WebhookRetry } from '@cashew/shared';
import { Select } from '../../components/ui';
import { t } from '../../i18n';
import { attemptOptions, retryFromForm, retrySummary, waitOptions, waitValue } from './retry';

/** "Attempts" and "Wait between attempts", with the policy written out in words underneath. Controlled; the caller decides when to save. */
export function RetryFields({ value, onChange }: { value: WebhookRetry; onChange: (next: WebhookRetry) => void }) {
  const summaryId = useId();
  return (
    <div className="retry-fields">
      <div className="retry-grid">
        <Select
          label={t('Attempts')}
          name="retry-attempts"
          options={attemptOptions()}
          value={String(value.maxAttempts)}
          onChange={(e) => onChange(retryFromForm(e.target.value, waitValue(value)))}
          aria-describedby={summaryId}
        />
        <Select
          label={t('Wait between attempts')}
          name="retry-wait"
          options={waitOptions()}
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
