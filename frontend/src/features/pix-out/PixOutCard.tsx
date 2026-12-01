import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { PixOutState } from '@cashew/shared';
import { Badge, Banner, Button, Card, CardBody, CardHeader, Dialog, Input, LinkButton, Skeleton, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { formatDateTime, money } from '../../lib/format';
import { useAccess } from '../../lib/access';
import { useAuthedSession } from '../../lib/session';
import { PasswordConfirm } from '../settings/PasswordConfirm';
import { rich, t, tn } from '../../i18n';
import { pixOutStateKey, switchPixOut, usePixOutState } from './api';
import './pix-out.css';

/** Why PIX OUT is not working, in the person's words. `null` = it is working. */
export function inactiveText(reason: PixOutState['inactiveReason'], until: string | null): string | null {
  switch (reason) {
    case null:
      return null;
    case 'staff_off':
      return t('PIX OUT is not enabled for your account. Contact support to ask for it.');
    case 'merchant_off':
      return t('PIX OUT is allowed for your account but switched off. Switch it on to use it.');
    case 'cooling_off':
      return until
        ? t('PIX OUT was switched on recently. For your security it starts working at {date}.', { date: formatDateTime(until) })
        : t('PIX OUT was switched on recently. For your security it starts working after a short waiting period.');
    case 'paused':
      return t('Withdrawals are paused for a while because your password or two-factor authentication changed. This protects your money.');
    case 'blocked':
      return t('Your account is blocked. Contact support.');
    case 'face_check':
      return t('Withdrawals are paused until you finish the face verification we e-mailed you.');
    case 'kyc':
      return t('Complete identity verification to use PIX OUT.');
    case 'two_step':
      return t('PIX OUT needs two-factor authentication on the account owner’s sign-in.');
  }
}

/**
 * Settings > Withdrawals: PIX OUT (ADR-0034). Your own servers can ask for a Pix withdrawal to ANY Pix key with a secret API key. It is off until Cash.ew has
 * allowed it for your account AND you switch it on here; either side can switch it off at any time. Only the account owner switches it.
 */
export function PixOutCard() {
  const q = usePixOutState();
  const { isOwner } = useAccess();
  const { user } = useAuthedSession();
  const [switching, setSwitching] = useState<boolean | null>(null);
  const s = q.data;

  return (
    <Card>
      <CardHeader
        title={t('PIX OUT')}
        subtitle={t('Let your own system send Pix withdrawals to any Pix key, through the API. Off by default.')}
      />
      <CardBody>
        <div className="stack">
          {q.isPending && (
            <div className="stack stack-2" aria-busy="true">
              <Skeleton height={20} />
              <Skeleton height={20} />
            </div>
          )}
          {q.isError && (
            <Banner
              tone="bad"
              title={t('We couldn’t load PIX OUT')}
              actions={
                <Button size="sm" onClick={() => void q.refetch()} aria-label={t('Try loading PIX OUT again')}>
                  {t('Try again')}
                </Button>
              }
            >
              {q.error.message}
            </Banner>
          )}
          {s && (
            <>
              <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                <Badge tone={s.active ? 'good' : s.merchantEnabled ? 'warn' : 'neutral'}>
                  {s.active ? t('On') : s.merchantEnabled ? t('Waiting') : t('Off')}
                </Badge>
                <span className="small">
                  {inactiveText(s.inactiveReason, s.cooloffUntil) ?? t('Your servers can request Pix withdrawals.')}
                </span>
              </div>
              {s.staffEnabled && isOwner && !user.mfaEnabled && (
                <Banner
                  tone="warn"
                  title={t('Turn on two-step verification first')}
                  actions={
                    <LinkButton size="sm" to="/settings?tab=security">
                      {t('Turn on two-step verification')}
                    </LinkButton>
                  }
                >
                  {t('Switching PIX OUT on or off needs a code from your authenticator app.')}
                </Banner>
              )}
              {s.staffEnabled && isOwner && (
                <div className="row" style={{ gap: 8 }}>
                  {s.merchantEnabled ? (
                    <Button size="sm" onClick={() => setSwitching(false)} disabled={!user.mfaEnabled}>
                      {t('Switch off PIX OUT')}
                    </Button>
                  ) : (
                    <Button variant="primary" size="sm" onClick={() => setSwitching(true)} disabled={!user.mfaEnabled}>
                      {t('Switch on PIX OUT')}
                    </Button>
                  )}
                </div>
              )}
              {s.staffEnabled && !isOwner && <p className="muted small">{t('Only the account owner can switch PIX OUT on or off.')}</p>}
              <dl className="pix-terms" aria-label={t('PIX OUT limits')}>
                <div>
                  <dt>{t('Fee per withdrawal')}</dt>
                  <dd>{money(s.terms.fee, 'BRL')}</dd>
                </div>
                <div>
                  <dt>{t('Smallest amount')}</dt>
                  <dd>{money(s.terms.min, 'BRL')}</dd>
                </div>
                <div>
                  <dt>{t('Most per withdrawal')}</dt>
                  <dd>{money(s.terms.maxPerTransfer, 'BRL')}</dd>
                </div>
                <div>
                  <dt>{t('Most every 24 hours')}</dt>
                  <dd>{money(s.terms.maxDaily, 'BRL')}</dd>
                </div>
                <div>
                  <dt>{t('Most per hour')}</dt>
                  <dd>{tn(s.terms.maxPerHour, '{n} withdrawal', '{n} withdrawals')}</dd>
                </div>
                <div>
                  <dt>{t('Needs our approval from')}</dt>
                  <dd>{money(s.terms.approvalThreshold, 'BRL')}</dd>
                </div>
              </dl>
              <p className="muted small" style={{ margin: 0 }}>
                {rich(
                  'Only a live secret key created with the <b>PIX OUT permission</b> can request a Pix withdrawal: create it in <link>Developers</link>. A new key waits for a short period before it works, and large amounts are checked by our team first.',
                  { b: (c) => <b>{c}</b>, link: (c) => <Link to="/developers">{c}</Link> },
                )}
              </p>
            </>
          )}
        </div>
      </CardBody>
      <SwitchDialog target={switching} onClose={() => setSwitching(null)} />
    </Card>
  );
}

function SwitchDialog({ target, onClose }: { target: boolean | null; onClose: () => void }) {
  return target === null ? null : <SwitchFlow enable={target} onClose={onClose} />;
}

/** One authenticator code, and the password again when the server asks for it (403 recent_auth_required): then the same request is sent again. */
function SwitchFlow({ enable, onClose }: { enable: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [askPassword, setAskPassword] = useState(false);

  const run = async () => {
    setFormError(null);
    if (!/^\d{6}$/.test(code)) {
      setError(t('Enter the 6-digit code from your authenticator app'));
      return;
    }
    setError(undefined);
    try {
      const state = await switchPixOut({ enabled: enable, totpCode: code });
      qc.setQueryData(pixOutStateKey, state);
      setCode('');
      toast({ title: enable ? t('PIX OUT switched on') : t('PIX OUT switched off'), tone: 'good' });
      onClose();
    } catch (e) {
      if (isApiError(e) && e.code === 'recent_auth_required') {
        setAskPassword(true);
        return;
      }
      if (isApiError(e) && e.code === 'code_invalid') {
        setError(t('That code is not correct. Wait for a new code in your app and try again.'));
        setCode('');
        return;
      }
      setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
      void qc.invalidateQueries({ queryKey: pixOutStateKey });
    }
  };
  const [submit, pending] = useSubmit(run);

  return (
    <Dialog
      open
      onClose={onClose}
      dismissable={false}
      title={enable ? t('Switch on PIX OUT?') : t('Switch off PIX OUT?')}
      description={
        enable
          ? t('Your servers will be able to request Pix withdrawals to any Pix key with a secret key that has the PIX OUT permission.')
          : t('Your servers will no longer be able to request Pix withdrawals. Withdrawals already requested are not affected.')
      }
      footer={
        askPassword ? undefined : (
          <>
            <Button onClick={onClose}>{t('Cancel')}</Button>
            <Button variant="primary" type="submit" form="pix-out-switch" loading={pending} loadingLabel={t('Confirming')}>
              {enable ? t('Switch on') : t('Switch off')}
            </Button>
          </>
        )
      }
    >
      {askPassword ? (
        <PasswordConfirm
          onCancel={() => setAskPassword(false)}
          onConfirmed={async () => {
            setAskPassword(false);
            await run();
          }}
        />
      ) : (
        <form
          id="pix-out-switch"
          className="stack"
          noValidate
          autoComplete="off"
          aria-label={t('Confirm PIX OUT change')}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void submit();
          }}
        >
          {formError && <Banner tone="bad">{formError}</Banner>}
          <Input
            data-autofocus=""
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
              setError(undefined);
            }}
            error={error}
            hint={t('The 6-digit code your authenticator app shows right now.')}
            required
          />
          {enable && (
            <p className="muted small" style={{ margin: 0 }}>
              {t(
                'After you switch it on there is a short waiting period before the API accepts anything. We will email everyone on your account.',
              )}
            </p>
          )}
        </form>
      )}
    </Dialog>
  );
}
