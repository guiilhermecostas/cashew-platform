import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ACQUIRER_LIVE_CONFIRMATION, type AcquirerModeStatusDto, type AcquirerProvider, type AcquirerSaveResultDto } from '@cashew/shared';
import { Banner, Button, Dialog, Input, PasswordInput } from '../../components/ui';
import { useSubmit } from '../../lib/hooks';
import { ACQUIRER_KEY, saveAcquirerKeys } from './api';
import { emptyKeysForm, explain, toRequest, validateKeysForm, type KeysErrors, type KeysForm } from './acquirerForm';

/** Password managers and spell checkers must leave a payment key alone. */
const SECRET_PROPS = { autoComplete: 'new-password', 'data-lpignore': 'true', 'data-1p-ignore': '' } as const;

/**
 * Adds or replaces the keys of one provider and mode (ADR-0019). The keys are typed here, sent once in the body of the request together with a FRESH
 * authenticator code, and forgotten: nothing is prefilled, stored in the address, in web storage or in the query cache, and every field is emptied
 * when the dialog closes and after a save. The server checks the keys with the provider before saving and answers with what the provider said.
 */
export function AcquirerKeysDialog({
  provider,
  label,
  status,
  open,
  onClose,
}: {
  provider: AcquirerProvider;
  label: string;
  status: AcquirerModeStatusDto;
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { mode } = status;
  const live = mode === 'live';
  const replacing = status.source === 'admin';
  const [form, setForm] = useState<KeysForm>(emptyKeysForm);
  const [errors, setErrors] = useState<KeysErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<AcquirerSaveResultDto | null>(null);

  useEffect(() => {
    if (!open) {
      setForm(emptyKeysForm());
      setErrors({});
      setFailure(null);
      setResult(null);
    }
  }, [open]);

  const set = (k: keyof KeysForm) => (value: string) => {
    setForm((f) => ({ ...f, [k]: value }));
    setErrors((x) => ({ ...x, [k]: undefined }));
  };

  const [submit, pending] = useSubmit(async () => {
    setFailure(null);
    const found = validateKeysForm(mode, form, { webhookOptional: replacing });
    setErrors(found);
    if (Object.keys(found).length) return;
    try {
      const res = await saveAcquirerKeys(provider, mode, toRequest(mode, form));
      setForm(emptyKeysForm()); // the keys are gone from memory the moment they are saved
      setResult(res);
      void qc.invalidateQueries({ queryKey: ACQUIRER_KEY });
    } catch (e) {
      const x = explain(e);
      setErrors(x.errors);
      setFailure(x.message);
      if (x.clearCode) setForm((f) => ({ ...f, code: '' }));
    }
  });

  const title = `${replacing ? 'Replace' : 'Configure'} ${label} ${live ? 'live' : 'test'} keys`;
  return (
    <Dialog
      open={open}
      onClose={pending ? () => undefined : onClose}
      title={title}
      description={
        result
          ? undefined
          : 'The keys are checked with the provider, then stored encrypted. They are never shown again, only their last characters.'
      }
      dismissable={false}
      footer={
        result ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button
              variant={live ? 'danger' : 'primary'}
              type="submit"
              form="acquirer-keys-form"
              loading={pending}
              loadingLabel="Checking the keys…"
            >
              {replacing ? 'Replace keys' : 'Save keys'}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="stack stack-3" role="status">
          <Banner tone="good" title="Keys saved">
            {label} confirmed these {live ? 'live' : 'test'} keys
            {result.verification.providerAccount ? (
              <>
                {' '}
                for the account <b>{result.verification.providerAccount}</b>
              </>
            ) : (
              ' (the account id is not visible to this key)'
            )}
            . They apply to new payments now.
          </Banner>
          <p className="muted small">
            Register this address as a webhook endpoint in the {label} dashboard, with the signing secret you just saved:
          </p>
          <code className="adm-url">{result.status.webhookUrl}</code>
        </div>
      ) : (
        <form id="acquirer-keys-form" className="stack stack-3" noValidate onSubmit={(e: FormEvent) => void (e.preventDefault(), submit())}>
          {live && (
            <Banner tone="warn" title="Live keys move real money">
              Changes apply to new payments immediately. Payments already made keep working.
            </Banner>
          )}
          {failure && (
            <Banner tone="bad" title="The keys were not saved">
              {failure}
            </Banner>
          )}
          <PasswordInput
            data-autofocus=""
            label="Secret key"
            hint={`Starts with sk_${mode}_ (or rk_${mode}_ for a restricted key that may read the balance).`}
            value={form.secretKey}
            onChange={(e) => set('secretKey')(e.target.value)}
            error={errors.secretKey}
            required
            {...SECRET_PROPS}
          />
          <Input
            label="Publishable key"
            hint={`Starts with pk_${mode}_. It is public: customers' browsers use it at checkout.`}
            value={form.publishableKey}
            onChange={(e) => set('publishableKey')(e.target.value)}
            error={errors.publishableKey}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
          <PasswordInput
            label="Webhook signing secret"
            hint={
              replacing
                ? 'Starts with whsec_. Leave it empty to keep the current one when these keys belong to the same account.'
                : 'Starts with whsec_. From the webhook endpoint you register in the provider dashboard.'
            }
            value={form.webhookSecret}
            onChange={(e) => set('webhookSecret')(e.target.value)}
            error={errors.webhookSecret}
            required={!replacing}
            {...SECRET_PROPS}
          />
          {live && (
            <Input
              label={`Type ${ACQUIRER_LIVE_CONFIRMATION} to confirm`}
              value={form.confirm}
              onChange={(e) => set('confirm')(e.target.value)}
              error={errors.confirm}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
            />
          )}
          <Input
            label="Authenticator code"
            hint="A fresh code from your authenticator app confirms this change. A code cannot be used twice: wait for the next one if you just used one."
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            className="control-code"
            value={form.code}
            onChange={(e) => set('code')(e.target.value.replace(/\D/g, '').slice(0, 6))}
            error={errors.code}
            required
          />
        </form>
      )}
    </Dialog>
  );
}
