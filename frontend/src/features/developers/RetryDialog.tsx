import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { WebhookDto, WebhookRetry } from '@cashew/shared';
import { Banner, Button, Dialog, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { t } from '../../i18n';
import { setWebhookRetry, webhooksKey } from './api';
import { RetryFields } from './RetryFields';
import { isDefaultRetry } from './retry';

/** Changes how ONE endpoint retries a failed delivery. Saved with PATCH { retry }. */
export function RetryDialog({ hook, open, onClose }: { hook: WebhookDto; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [value, setValue] = useState<WebhookRetry>(hook.retry);
  useEffect(() => {
    if (open) setValue(hook.retry);
  }, [open, hook.retry]);
  const save = useMutation({
    mutationFn: () => setWebhookRetry(hook.id, value),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: webhooksKey });
      toast({ title: t('Retry settings saved'), tone: 'good' });
      onClose();
    },
  });
  const unchanged = value.maxAttempts === hook.retry.maxAttempts && value.delaySeconds === hook.retry.delaySeconds;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('Retry settings')}
      description={t('What happens when your endpoint does not answer with a 2xx.')}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" loading={save.isPending} loadingLabel={t('Saving…')} disabled={unchanged} onClick={() => save.mutate()}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <div className="stack">
        {save.isError && (
          <Banner tone="bad">{isApiError(save.error) ? save.error.message : t('Could not save the retry settings.')}</Banner>
        )}
        <RetryFields value={value} onChange={setValue} />
        <p className="small muted" style={{ margin: 0 }}>
          {t('Changes apply to events sent from now on. Lowering the attempts also applies to deliveries that are still waiting.')}
          {!isDefaultRetry(value) && ` ${t('A fixed wait is never shorter than 30 seconds.')}`}
        </p>
      </div>
    </Dialog>
  );
}
