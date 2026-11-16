import { useEffect, useState, type FormEvent } from 'react';
import {
  CreateWebhookRequestSchema,
  DEFAULT_WEBHOOK_RETRY,
  WEBHOOK_EVENTS,
  type Mode,
  type WebhookDto,
  type WebhookEventName,
  type WebhookRetry,
} from '@cashew/shared';
import { Banner, Button, Dialog, Input } from '../../components/ui';
import { t } from '../../i18n';
import { ReauthDialog } from '../../components/ui/ReauthDialog';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { validate } from '../auth/useZodForm';
import { createWebhook } from './api';
import { EventChips } from './EventChips';
import { RetryFields } from './RetryFields';
import { modeInSentence } from './modeText';
import { isDefaultRetry } from './retry';
import './developers.css';

export function urlProblem(raw: string): string {
  const v = raw.trim();
  if (!v) return t('Enter your endpoint URL');
  if (v.toLowerCase().startsWith('http://')) return t('The URL must start with https://');
  return t('Enter a full URL starting with https://, e.g. https://example.com/webhooks');
}

/**
 * Adds an endpoint in the mode selected in the header (Test / Live), like API keys: no mode picker, so a live endpoint can never be
 * created by accident. The server still enforces KYC + a fresh password confirmation for live endpoints.
 */
export function CreateWebhookDialog({
  open,
  mode,
  onClose,
  onCreated,
}: {
  open: boolean;
  mode: Mode;
  onClose: () => void;
  onCreated: (w: WebhookDto, secret: string) => void;
}) {
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<WebhookEventName[]>([...WEBHOOK_EVENTS]);
  const [retry, setRetry] = useState<WebhookRetry>(DEFAULT_WEBHOOK_RETRY);
  const [errors, setErrors] = useState<{ url?: string; events?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [reauth, setReauth] = useState(false);
  useEffect(() => {
    if (open) {
      setUrl('');
      setEvents([...WEBHOOK_EVENTS]);
      setRetry(DEFAULT_WEBHOOK_RETRY);
      setErrors({});
      setFormError(null);
      setReauth(false);
    }
  }, [open]);

  const attempt = async () => {
    setFormError(null);
    const parsed = validate(CreateWebhookRequestSchema, { url, events, mode, ...(isDefaultRetry(retry) ? {} : { retry }) });
    if (parsed.errors) {
      setErrors({
        ...(parsed.errors.url ? { url: urlProblem(url) } : {}),
        ...(parsed.errors.events ? { events: t('Select at least one event') } : {}),
      });
      return;
    }
    setErrors({});
    try {
      const r = await createWebhook(parsed.data);
      onCreated(r.webhook, r.signingSecret);
    } catch (e) {
      if (isApiError(e) && e.code === 'recent_auth_required') {
        setReauth(true);
        return;
      }
      if (isApiError(e) && e.fields)
        setErrors({ ...(e.fields.url ? { url: e.fields.url } : {}), ...(e.fields.events ? { events: e.fields.events } : {}) });
      setFormError(
        isApiError(e)
          ? e.code === 'kyc_required'
            ? t('Verify your identity before adding a live endpoint.')
            : e.message
          : t('Something went wrong. Please try again.'),
      );
    }
  };
  const [submit, pending] = useSubmit(attempt);

  return (
    <>
      <Dialog
        open={open && !reauth}
        onClose={onClose}
        dismissable={false}
        title={t('Add webhook endpoint')}
        description={t('We’ll send {mode} mode events to this HTTPS URL as they happen.', { mode: modeInSentence(mode) })}
        footer={
          <>
            <Button onClick={onClose}>{t('Cancel')}</Button>
            <Button variant="primary" type="submit" form="create-webhook-form" loading={pending} loadingLabel={t('Adding…')}>
              {t('Add endpoint')}
            </Button>
          </>
        }
      >
        <form
          id="create-webhook-form"
          className="stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void submit();
          }}
          noValidate
        >
          {formError && !errors.url && !errors.events && <Banner tone="bad">{formError}</Banner>}
          <Input
            data-autofocus=""
            label={t('Endpoint URL')}
            name="webhook-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://example.com/webhooks/cashew"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setErrors((x) => ({ ...x, url: undefined }));
            }}
            error={errors.url}
            hint={t(
              'Must be a public https:// address. Private network addresses are blocked. Building locally? See Documentation → Webhooks.',
            )}
            required
          />
          <EventChips
            value={events}
            onChange={(next) => {
              setEvents(next);
              setErrors((x) => ({ ...x, events: undefined }));
            }}
            error={errors.events}
          />
          <details className="advanced">
            <summary>{t('Advanced: retries')}</summary>
            <RetryFields value={retry} onChange={setRetry} />
          </details>
          <p className="mode-note">
            {mode === 'live'
              ? t('This is a Live endpoint: it receives real events. We’ll ask you to confirm your password.')
              : t('This is a Test endpoint. To add a Live endpoint, switch to Live in the header.')}
          </p>
        </form>
      </Dialog>
      <ReauthDialog
        open={open && reauth}
        onClose={() => setReauth(false)}
        description={t('Adding a live endpoint is a sensitive action. Confirm your password to continue.')}
        onSuccess={async () => {
          setReauth(false);
          await attempt();
        }}
      />
    </>
  );
}
