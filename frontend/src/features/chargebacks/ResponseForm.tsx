import { useState } from 'react';
import { CHARGEBACK_LIMITS, type ChargebackDto, type ChargebackResponseKind } from '@cashew/shared';
import { Banner, Button, ConfirmDialog, Textarea, useToast } from '../../components/ui';
import { msg, t } from '../../i18n';
import { isApiError } from '../../lib/api';
import { money } from '../../lib/format';
import { useRespond } from './api';

/** What helps a contest: the things a bank looks for. Shown while the person is contesting. */
const TIPS = [
  msg('Proof of delivery or of the service provided (tracking number, signed receipt, access logs).'),
  msg('Messages with the customer that show they received and accepted the product.'),
  msg('Your terms and refund policy, and where the customer agreed to them.'),
  msg('Proof that the payment was authenticated (for example 3-D Secure) and who made it.'),
  msg('Earlier payments by the same customer that were never disputed.'),
];

export function ResponseForm({
  chargeback,
  onDone,
  onCancel,
}: {
  chargeback: ChargebackDto;
  onDone: () => void;
  /** Present when an answer already exists and the person is editing it. */
  onCancel?: () => void;
}) {
  const existing = chargeback.response;
  const [kind, setKind] = useState<ChargebackResponseKind>(existing?.kind ?? 'contest');
  const [text, setText] = useState(existing?.text ?? '');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  const respond = useRespond(chargeback.id);
  const { toast } = useToast();
  const { contestMinChars, responseMaxChars } = CHARGEBACK_LIMITS;
  const amount = money(chargeback.amount, chargeback.currency);

  const send = () => {
    setFormError(undefined);
    respond.mutate(
      { kind, text },
      {
        onSuccess: () => {
          setConfirming(false);
          toast({ title: existing ? t('Your answer was updated') : t('Your answer was sent'), tone: 'good' });
          onDone();
        },
        onError: (e) => {
          setConfirming(false);
          if (isApiError(e) && e.fields?.text) setError(e.fields.text);
          else setFormError(isApiError(e) ? e.message : t('We could not send your answer. Please try again.'));
        },
      },
    );
  };
  const submit = () => {
    setError(undefined);
    if (kind === 'contest' && text.trim().length < contestMinChars) {
      setError(t('Explain why this chargeback should be reversed (at least {n} characters)', { n: contestMinChars }));
      return;
    }
    if (kind === 'accept') setConfirming(true);
    else send();
  };

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      noValidate
    >
      <fieldset className="cb-choices">
        <legend className="sr-only">{t('Your answer')}</legend>
        <label className={`cb-choice${kind === 'contest' ? ' on' : ''}`}>
          <input type="radio" name="cb-kind" checked={kind === 'contest'} onChange={() => setKind('contest')} />
          <span>
            <b>{t('Contest this chargeback')}</b>
            <span className="muted small">
              {t('You believe it is not valid. Explain why: our team reads your answer and uses it with the bank.')}
            </span>
          </span>
        </label>
        <label className={`cb-choice${kind === 'accept' ? ' on' : ''}`}>
          <input type="radio" name="cb-kind" checked={kind === 'accept'} onChange={() => setKind('accept')} />
          <span>
            <b>{t('Accept this chargeback')}</b>
            <span className="muted small">{t('You agree the customer is right. The amount stays debited from your balance.')}</span>
          </span>
        </label>
      </fieldset>

      {kind === 'contest' && (
        <div className="cb-tips">
          <b className="small">{t('What helps a contest')}</b>
          <ul>
            {TIPS.map((x) => (
              <li key={x} className="small muted">
                {t(x)}
              </li>
            ))}
          </ul>
        </div>
      )}

      <Textarea
        label={kind === 'contest' ? t('Explanation') : t('Reason (optional)')}
        rows={8}
        maxLength={responseMaxChars}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
        error={error}
        hint={
          kind === 'contest'
            ? t('{count} characters. At least {min}, at most {max}.', {
                count: text.trim().length,
                min: contestMinChars,
                max: responseMaxChars,
              })
            : t('At most {max} characters.', { max: responseMaxChars })
        }
      />
      {formError && (
        <Banner tone="bad" title={t('Your answer was not sent')}>
          {formError}
        </Banner>
      )}
      <div className="row">
        <Button type="submit" variant="primary" loading={respond.isPending && !confirming} loadingLabel={t('Sending…')}>
          {existing ? t('Update your answer') : kind === 'contest' ? t('Send answer') : t('Accept chargeback')}
        </Button>
        {onCancel && (
          <Button type="button" onClick={onCancel}>
            {t('Cancel')}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        onClose={() => !respond.isPending && setConfirming(false)}
        onConfirm={send}
        loading={respond.isPending}
        danger
        confirmLabel={t('Accept chargeback')}
        title={t('Accept this chargeback?')}
        description={t('The {amount} stays debited from your balance. You can still change your answer until it is decided.', { amount })}
      />
    </form>
  );
}
