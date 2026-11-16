import { useEffect, useRef, useState, type FormEvent } from 'react';
import { mfaCodeSchema } from '@cashew/shared';
import { AuthCard } from '../../layouts/AuthLayout';
import { Banner, Button, Input } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { mmss } from '../../lib/format';
import { useCountdown, useSubmit } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { rich, t } from '../../i18n';

/** Second step of sign-in: 6-digit authenticator code, or a backup code. */
export function MfaStep({ challenge, onBack }: { challenge: { id: string; expiresAt: string }; onBack: (message?: string) => void }) {
  const { loginMfa } = useSession();
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const lock = useCountdown(0);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, [backup]);
  // The challenge is only valid for a few minutes.
  useEffect(() => {
    const ms = Date.parse(challenge.expiresAt) - Date.now();
    const timer = setTimeout(() => onBack(t('That sign-in attempt expired. Please start again.')), Math.max(0, ms));
    return () => clearTimeout(timer);
  }, [challenge.expiresAt, onBack]);

  const [submit, pending] = useSubmit(async () => {
    setError(null);
    const parsed = mfaCodeSchema.safeParse(backup ? code : code.replace(/\s/g, ''));
    if (!parsed.success || (!backup && !/^\d{6}$/.test(parsed.data))) {
      setError(backup ? t('Enter a valid backup code.') : t('Enter the 6-digit code.'));
      return;
    }
    try {
      await loginMfa({ challengeId: challenge.id, code: parsed.data });
    } catch (err) {
      if (!isApiError(err)) {
        setError(t('Something went wrong. Please try again.'));
        return;
      }
      if (err.code === 'token_invalid') {
        onBack(err.message);
        return;
      }
      if (err.code === 'account_locked') {
        lock.start(err.retryAfter ?? 60);
        return;
      }
      setError(err.message);
      setCode('');
      ref.current?.focus();
    }
  });
  const locked = lock.left > 0;

  return (
    <AuthCard
      icon="shield"
      title={t('Two-step verification')}
      subtitle={backup ? t('Enter one of your single-use backup codes.') : t('Open your authenticator app and enter the 6-digit code.')}
      footer={
        <button type="button" className="link-btn" onClick={() => onBack()}>
          {t('← Back to sign in')}
        </button>
      }
    >
      {locked && (
        <Banner tone="warn" title={t('Too many failed attempts')}>
          {rich('Try again in <b>{time}</b>.', { b: (c) => <b className="num">{c}</b> }, { time: mmss(lock.left) })}
        </Banner>
      )}
      <form
        className="auth-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        {backup ? (
          <Input
            ref={ref}
            label={t('Backup code')}
            name="backup-code"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={24}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            error={error ?? undefined}
            hint={t('Looks like a1b2c-d3e4f. Each code works once.')}
          />
        ) : (
          <Input
            ref={ref}
            label={t('Authentication code')}
            name="otp"
            className="control-code"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={7}
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ''))}
            error={error ?? undefined}
          />
        )}
        <Button type="submit" variant="primary" size="lg" block loading={pending} loadingLabel={t('Verifying…')} disabled={locked}>
          {t('Verify and sign in')}
        </Button>
        <button
          type="button"
          className="link-btn"
          style={{ justifySelf: 'center' }}
          onClick={() => {
            setBackup((b) => !b);
            setCode('');
            setError(null);
          }}
        >
          {backup ? t('Use your authenticator app instead') : t('Use a backup code')}
        </button>
      </form>
    </AuthCard>
  );
}
