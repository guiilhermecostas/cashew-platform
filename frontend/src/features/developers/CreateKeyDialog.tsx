import { useEffect, useState, type FormEvent } from 'react';
import { CreateApiKeyRequestSchema, type ApiKeyDto, type Mode } from '@cashew/shared';
import { Banner, Button, Checkbox, Dialog, Input } from '../../components/ui';
import { ReauthDialog } from '../../components/ui/ReauthDialog';
import { t } from '../../i18n';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { useAccess } from '../../lib/access';
import { usePixOutState } from '../pix-out/api';
import { validate } from '../auth/useZodForm';
import { createKey } from './api';
import { modeInSentence } from './modeText';
import './developers.css';

export interface CreatedKey {
  key: ApiKeyDto;
  secret: string;
}

/**
 * Creates an API key in the mode currently selected in the header (Test / Live) — there is deliberately no mode picker here,
 * so a live key can never be created by accident. The server still enforces KYC + a fresh password for live keys.
 */
export function CreateKeyDialog({
  open,
  mode,
  onClose,
  onCreated,
}: {
  open: boolean;
  /** The header's current mode. */
  mode: Mode;
  onClose: () => void;
  onCreated: (k: CreatedKey) => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [reauth, setReauth] = useState(false);
  const [pixOut, setPixOut] = useState(false);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>();
  // The PIX OUT permission can only be given by the owner, to a live key, while PIX OUT is on (staff allowed it and the owner switched it on).
  const { isOwner } = useAccess();
  const pixState = usePixOutState(open && mode === 'live' && isOwner);
  const canPixOut = mode === 'live' && isOwner && !!pixState.data?.staffEnabled && !!pixState.data?.merchantEnabled;

  useEffect(() => {
    if (open) {
      setName('');
      setPixOut(false);
      setCode('');
      setCodeError(undefined);
      setError(undefined);
      setFormError(null);
      setReauth(false);
    }
  }, [open]);

  const attempt = async () => {
    setFormError(null);
    const wantsPixOut = canPixOut && pixOut;
    if (wantsPixOut && !/^\d{6}$/.test(code)) {
      setCodeError(t('Enter the 6-digit code from your authenticator app'));
      return;
    }
    setCodeError(undefined);
    const parsed = validate(CreateApiKeyRequestSchema, { name, mode, ...(wantsPixOut ? { pixOut: true, totpCode: code } : {}) });
    if (parsed.errors) {
      setError(name.trim().length > 60 ? t('Use at most 60 characters') : t('Give your key a name so you can recognise it later'));
      return;
    }
    setError(undefined);
    try {
      onCreated(await createKey(parsed.data));
    } catch (e) {
      if (isApiError(e) && e.code === 'recent_auth_required') {
        setReauth(true);
        return;
      }
      if (isApiError(e) && e.fields?.name) setError(e.fields.name);
      if (isApiError(e) && e.code === 'code_invalid') {
        setCodeError(t('That code is not correct. Wait for a new code in your app and try again.'));
        setCode('');
        return;
      }
      setFormError(
        isApiError(e)
          ? e.code === 'kyc_required'
            ? t('Verify your identity before creating a live key.')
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
        title={t('Create API key')}
        description={t('Keys let your server talk to Cash.ew. This key will be created in {mode} mode.', { mode: modeInSentence(mode) })}
        dismissable={false}
        footer={
          <>
            <Button onClick={onClose}>{t('Cancel')}</Button>
            <Button variant="primary" type="submit" form="create-key-form" loading={pending} loadingLabel={t('Creating…')}>
              {t('Create key')}
            </Button>
          </>
        }
      >
        <form
          id="create-key-form"
          className="stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void submit();
          }}
          noValidate
        >
          {formError && <Banner tone="bad">{formError}</Banner>}
          <Input
            data-autofocus=""
            label={t('Key name')}
            name="key-name"
            autoComplete="off"
            maxLength={60}
            placeholder={t('e.g. Production server')}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(undefined);
            }}
            error={error}
            required
          />
          {canPixOut && (
            <Checkbox
              label={t('Allow this key to request Pix withdrawals (PIX OUT)')}
              hint={t(
                'Anyone holding this key can send your balance to any Pix key. Give it only to the server that must do it. Keys created before cannot be given this permission.',
              )}
              checked={pixOut}
              onChange={(e) => {
                setPixOut(e.target.checked);
                setCodeError(undefined);
              }}
            />
          )}
          {canPixOut && pixOut && (
            <Input
              label={t('Authenticator code')}
              name="totpCode"
              className="control-code mono"
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, ''));
                setCodeError(undefined);
              }}
              error={codeError}
              hint={t('The 6-digit code your authenticator app shows right now.')}
              required
            />
          )}
          <p className="mode-note">
            {mode === 'live'
              ? t('Live keys move real money. We’ll ask you to confirm your password.')
              : t('Test keys never touch real money. To create a live key, switch to Live in the header.')}
          </p>
        </form>
      </Dialog>
      <ReauthDialog
        open={open && reauth}
        onClose={() => setReauth(false)}
        description={t('Creating a live key is a sensitive action. Confirm your password to continue.')}
        onSuccess={async () => {
          setReauth(false);
          await attempt();
        }}
      />
    </>
  );
}
