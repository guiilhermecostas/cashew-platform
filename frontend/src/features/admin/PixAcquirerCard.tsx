import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ACQUIRER_LIVE_CONFIRMATION,
  PIX_ACQUIRER_LABEL,
  pixKeyProblems,
  type PixAcquirerKeysRequest,
  type PixAcquirerSaveResultDto,
  type PixAcquirerStatusDto,
} from '@cashew/shared';
import { Badge, Banner, Button, Card, CardBody, CardHeader, Dialog, Input, PasswordInput, Skeleton, useToast } from '../../components/ui';
import { msg, t } from '../../i18n';
import { isApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useSubmit } from '../../lib/hooks';
import { PIX_ACQUIRER_KEY, removePixCredentials, savePixCredentials, usePixAcquirer, verifyPixCredentials } from './api';
import { KeyValues } from './components';

/** Password managers and spell checkers must leave a payment key alone. */
const SECRET_PROPS = { autoComplete: 'new-password', 'data-lpignore': 'true', 'data-1p-ignore': '' } as const;

interface Form {
  authorization: string;
  storeCode: string;
  confirm: string;
  code: string;
}
const empty = (): Form => ({ authorization: '', storeCode: '', confirm: '', code: '' });
type Errors = Partial<Record<keyof Form, string>>;

function validate(f: Form): Errors {
  const e: Errors = pixKeyProblems({ authorization: f.authorization.trim(), storeCode: f.storeCode.trim() });
  if (f.confirm.trim() !== ACQUIRER_LIVE_CONFIRMATION)
    e.confirm = t('Type {ACQUIRER_LIVE_CONFIRMATION} to confirm', { ACQUIRER_LIVE_CONFIRMATION });
  if (!/^\d{6}$/.test(f.code.trim())) e.code = t('Enter the 6-digit code from your authenticator app');
  return e;
}
const toRequest = (f: Form): PixAcquirerKeysRequest => ({
  authorization: f.authorization.trim(),
  storeCode: f.storeCode.trim(),
  totpCode: f.code.trim(),
  confirm: f.confirm.trim(),
});

function explain(e: unknown): { errors: Errors; message: string | null } {
  if (!isApiError(e)) return { errors: {}, message: t('Something went wrong. Please try again.') };
  if (e.code === 'mfa_invalid')
    return { errors: { code: t('That code is not valid. Wait for the next one and try again.') }, message: null };
  if (e.code === 'validation_error' && e.fields) {
    const errors: Errors = {};
    for (const k of ['authorization', 'storeCode', 'confirm'] as const) if (e.fields[k]) errors[k] = e.fields[k];
    return { errors, message: Object.keys(errors).length ? null : e.message };
  }
  return { errors: {}, message: e.message };
}

/**
 * Adds or replaces the Pix credentials (ADR-0032). Typed here, sent once with a FRESH authenticator code and the word LIVE, checked with the payment
 * partner by the server before anything is saved, and forgotten: nothing is prefilled or stored in the browser, and every field is emptied on close and
 * after a save. "Check only" asks the partner and saves nothing.
 */
function PixKeysDialog({ status, open, onClose }: { status: PixAcquirerStatusDto; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const replacing = status.source === 'admin';
  const [form, setForm] = useState<Form>(empty);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<PixAcquirerSaveResultDto | null>(null);

  useEffect(() => {
    if (!open) {
      setForm(empty());
      setErrors({});
      setFailure(null);
      setResult(null);
    }
  }, [open]);
  const set = (k: keyof Form) => (value: string) => {
    setForm((f) => ({ ...f, [k]: value }));
    setErrors((x) => ({ ...x, [k]: undefined }));
  };

  const run = async (call: (b: PixAcquirerKeysRequest) => Promise<PixAcquirerSaveResultDto>) => {
    setFailure(null);
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    try {
      const res = await call(toRequest(form));
      setForm(empty()); // the secrets are gone from memory the moment they are sent
      setResult(res);
      void qc.invalidateQueries({ queryKey: PIX_ACQUIRER_KEY });
    } catch (e) {
      const x = explain(e);
      setErrors(x.errors);
      setFailure(x.message);
      setForm((f) => ({ ...f, code: '' }));
    }
  };
  const [save, saving] = useSubmit(() => run(savePixCredentials));
  const [check, checking] = useSubmit(() => run(verifyPixCredentials));
  const pending = saving || checking;

  return (
    <Dialog
      open={open}
      onClose={pending ? () => undefined : onClose}
      title={replacing ? t('Replace Pix credentials') : t('Configure Pix credentials')}
      description={
        result
          ? undefined
          : t('They are checked with the payment partner, then stored encrypted. They are never shown again, only their last characters.')
      }
      dismissable={false}
      footer={
        result ? (
          <Button variant="primary" onClick={onClose}>
            {t('Done')}
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={pending}>
              {t('Cancel')}
            </Button>
            <Button onClick={() => void check()} loading={checking} loadingLabel={t('Checking…')} disabled={pending}>
              {t('Check only')}
            </Button>
            <Button
              variant="danger"
              type="submit"
              form="pix-keys-form"
              loading={saving}
              loadingLabel={t('Checking and saving…')}
              disabled={pending}
            >
              {replacing ? t('Replace credentials') : t('Save credentials')}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="stack stack-3" role="status">
          <Banner tone="good" title={result.saved ? t('Credentials saved') : t('Credentials accepted')}>
            {result.saved
              ? t('The payment partner accepted them. They apply to new live Pix payments now.')
              : t('The payment partner accepted them. Nothing was saved.')}
          </Banner>
          {result.saved && (
            <p className="muted small">
              {t('Nothing else to register: the address that reports each payment is generated for every charge.')}
            </p>
          )}
        </div>
      ) : (
        <form id="pix-keys-form" className="stack stack-3" noValidate onSubmit={(e: FormEvent) => void (e.preventDefault(), save())}>
          <Banner tone="warn" title={t('These credentials move real money')}>
            {t(
              'Pix has no test environment at the partner: test mode uses Cash.ew’s built-in simulator. Changes apply to new live payments immediately.',
            )}
          </Banner>
          {failure && (
            <Banner tone="bad" title={t('Nothing was saved')}>
              {failure}
            </Banner>
          )}
          <PasswordInput
            data-autofocus=""
            label={t('Authorization key')}
            value={form.authorization}
            onChange={(e) => set('authorization')(e.target.value)}
            error={errors.authorization}
            required
            {...SECRET_PROPS}
          />
          <PasswordInput
            label={t('Store code')}
            value={form.storeCode}
            onChange={(e) => set('storeCode')(e.target.value)}
            error={errors.storeCode}
            required
            {...SECRET_PROPS}
          />
          <Input
            label={t('Type {ACQUIRER_LIVE_CONFIRMATION} to confirm', { ACQUIRER_LIVE_CONFIRMATION })}
            value={form.confirm}
            onChange={(e) => set('confirm')(e.target.value)}
            error={errors.confirm}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            required
          />
          <Input
            label={t('Authenticator code')}
            hint={t('A fresh code from your authenticator app. A code cannot be used twice: wait for the next one if you just used one.')}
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

function PixRemoveDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [code, setCode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ code?: string; confirm?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    if (!open) {
      setCode('');
      setConfirm('');
      setErrors({});
      setFailure(null);
    }
  }, [open]);

  const [submit, pending] = useSubmit(async () => {
    setFailure(null);
    const next: typeof errors = {};
    if (!/^\d{6}$/.test(code)) next.code = t('Enter the 6-digit code from your authenticator app');
    if (confirm.trim() !== ACQUIRER_LIVE_CONFIRMATION)
      next.confirm = t('Type {ACQUIRER_LIVE_CONFIRMATION} to confirm', { ACQUIRER_LIVE_CONFIRMATION });
    setErrors(next);
    if (next.code || next.confirm) return;
    try {
      await removePixCredentials({ totpCode: code, confirm: confirm.trim() });
      void qc.invalidateQueries({ queryKey: PIX_ACQUIRER_KEY });
      toast({ title: t('Pix credentials removed'), tone: 'good' });
      onClose();
    } catch (e) {
      setCode('');
      if (isApiError(e) && e.code === 'mfa_invalid') setErrors({ code: t('That code is not valid. Wait for the next one and try again.') });
      else setFailure(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });

  return (
    <Dialog
      open={open}
      onClose={pending ? () => undefined : onClose}
      title={t('Remove the Pix credentials?')}
      description={t(
        'Live Pix payments are refused until credentials are added again. Payments already made are not changed; charges already started are checked again once credentials exist. Test mode keeps working.',
      )}
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button variant="danger" type="submit" form="pix-remove-form" loading={pending} loadingLabel={t('Removing…')}>
            {t('Remove credentials')}
          </Button>
        </>
      }
    >
      <form id="pix-remove-form" className="stack stack-3" noValidate onSubmit={(e: FormEvent) => void (e.preventDefault(), submit())}>
        {failure && (
          <Banner tone="bad" title={t('The credentials were not removed')}>
            {failure}
          </Banner>
        )}
        <Input
          data-autofocus=""
          label={`Type ${ACQUIRER_LIVE_CONFIRMATION} to confirm`}
          value={confirm}
          onChange={(e) => {
            setConfirm(e.target.value);
            setErrors((x) => ({ ...x, confirm: undefined }));
          }}
          error={errors.confirm}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          required
        />
        <Input
          label={t('Authenticator code')}
          hint={t('A fresh code confirms this change. A code cannot be used twice.')}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          className="control-code"
          value={code}
          onChange={(e) => {
            setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
            setErrors((x) => ({ ...x, code: undefined }));
          }}
          error={errors.code}
          required
        />
      </form>
    </Dialog>
  );
}

/** The Pix card of the Acquirer page (ADR-0032): where the live credentials are kept. Nothing is registered at the partner: the address that reports a charge is generated per charge. */
export function PixAcquirerCard({ manage }: { manage: boolean }) {
  const q = usePixAcquirer();
  const [dialog, setDialog] = useState<'keys' | 'remove' | null>(null);
  const s = q.data;
  const badge = !s
    ? null
    : s.state === 'unreadable'
      ? (['bad', msg('Cannot be read')] as const)
      : s.source === 'admin'
        ? (['good', msg('Configured')] as const)
        : (['neutral', msg('Not configured')] as const);

  return (
    <Card>
      <CardHeader
        title={PIX_ACQUIRER_LABEL}
        subtitle={t('Pix payments in Brazil (BRL). Test mode uses the built-in simulator; only live needs credentials.')}
      />
      <CardBody>
        {q.isError ? (
          <Banner tone="bad" title={t('We could not load the Pix settings')}>
            <Button onClick={() => void q.refetch()}>{t('Try again')}</Button>
          </Banner>
        ) : !s ? (
          <Skeleton height={160} />
        ) : (
          <section aria-label={t('Pix live credentials')} className="adm-acq">
            <div className="row adm-acq-head">
              <h3>{t('Live')}</h3>
              {badge && <Badge tone={badge[0]}>{t(badge[1])}</Badge>}
            </div>
            {s.state === 'unreadable' && (
              <Banner tone="bad" title={t('These credentials cannot be read')}>
                {t('They were stored with another encryption key. Live Pix is refused until they are entered again.')}
              </Banner>
            )}
            {s.source === 'none' && (
              <Banner tone="warn" title={t('Live Pix is off')}>
                {t(
                  'Add the credentials to accept real Pix payments. Until then, live requests answer “payments unavailable”; test mode is not affected.',
                )}
              </Banner>
            )}
            {s.source === 'admin' && (
              <KeyValues
                items={[
                  { label: t('Authorization key'), value: s.authorizationHint ? <code>{s.authorizationHint}</code> : null },
                  { label: t('Store code'), value: s.storeCodeHint ? <code>{s.storeCodeHint}</code> : null },
                  { label: t('Verified'), value: s.verifiedAt ? formatDateTime(s.verifiedAt) : null },
                  {
                    label: t('Last changed'),
                    value: s.updatedAt
                      ? s.updatedBy
                        ? t('{date} by {name}', { date: formatDateTime(s.updatedAt), name: s.updatedBy })
                        : formatDateTime(s.updatedAt)
                      : null,
                  },
                ]}
              />
            )}
            <Banner tone="info" title={t('Before the first live payment')}>
              {t(
                'The payment partner may only accept requests from allowed IP addresses: ask it to allow this server’s outbound address. There is nothing to register for notifications: the address that reports each payment is generated for every charge.',
              )}
            </Banner>
            {manage && (
              <div className="row">
                <Button variant={s.source === 'admin' ? 'secondary' : 'primary'} onClick={() => setDialog('keys')}>
                  {s.source === 'admin' ? t('Replace credentials') : t('Configure credentials')}
                </Button>
                {s.source === 'admin' && (
                  <Button variant="danger" onClick={() => setDialog('remove')}>
                    {t('Remove credentials')}
                  </Button>
                )}
              </div>
            )}
          </section>
        )}
      </CardBody>
      {s && <PixKeysDialog status={s} open={dialog === 'keys'} onClose={() => setDialog(null)} />}
      <PixRemoveDialog open={dialog === 'remove'} onClose={() => setDialog(null)} />
    </Card>
  );
}
