import { useEffect, useState, type FormEvent } from 'react';
import { CreateApiKeyRequestSchema, type ApiKeyDto, type Mode } from '@cashew/shared';
import { Banner, Button, Dialog, Input } from '../../components/ui';
import { ReauthDialog } from '../../components/ui/ReauthDialog';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { validate } from '../auth/useZodForm';
import { createKey } from './api';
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

  useEffect(() => {
    if (open) {
      setName('');
      setError(undefined);
      setFormError(null);
      setReauth(false);
    }
  }, [open]);

  const attempt = async () => {
    setFormError(null);
    const parsed = validate(CreateApiKeyRequestSchema, { name, mode });
    if (parsed.errors) {
      setError(name.trim().length > 60 ? 'Use at most 60 characters' : 'Give your key a name so you can recognise it later');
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
      setFormError(
        isApiError(e)
          ? e.code === 'kyc_required'
            ? 'Verify your identity before creating a live key.'
            : e.message
          : 'Something went wrong. Please try again.',
      );
    }
  };
  const [submit, pending] = useSubmit(attempt);

  return (
    <>
      <Dialog
        open={open && !reauth}
        onClose={onClose}
        title="Create API key"
        description={`Keys let your server talk to Cash.ew. This key will be created in ${mode === 'live' ? 'Live' : 'Test'} mode.`}
        dismissable={false}
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" type="submit" form="create-key-form" loading={pending} loadingLabel="Creating…">
              Create key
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
            label="Key name"
            name="key-name"
            autoComplete="off"
            maxLength={60}
            placeholder="e.g. Production server"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(undefined);
            }}
            error={error}
            required
          />
          <p className="mode-note">
            {mode === 'live'
              ? 'Live keys move real money. We’ll ask you to confirm your password.'
              : 'Test keys never touch real money. To create a live key, switch to Live in the header.'}
          </p>
        </form>
      </Dialog>
      <ReauthDialog
        open={open && reauth}
        onClose={() => setReauth(false)}
        description="Creating a live key is a sensitive action. Confirm your password to continue."
        onSuccess={async () => {
          setReauth(false);
          await attempt();
        }}
      />
    </>
  );
}
