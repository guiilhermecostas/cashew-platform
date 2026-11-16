import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Card, CardBody, CardHeader, Skeleton, useToast } from '../../components/ui';
import { SecretDialog } from '../../components/ui/SecretDialog';
import { useSession } from '../../lib/session';
import { getMfaStatus, mfaDisable, mfaRegenerate, mfaStatusKey } from './api';
import { EnableMfaDialog } from './EnableMfaDialog';
import { StepUpCodeDialog } from './StepUpCodeDialog';
import './settings.css';
import { t, tn } from '../../i18n';

type Flow = 'enable' | 'disable' | 'regenerate' | null;

export function TwoFactorCard() {
  const { refresh } = useSession();
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery({ queryKey: mfaStatusKey, queryFn: getMfaStatus });
  const [flow, setFlow] = useState<Flow>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const enabled = q.data?.enabled ?? false;
  const close = () => setFlow(null);
  const sync = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: mfaStatusKey }),
      qc.invalidateQueries({ queryKey: ['account', 'activity'] }),
      refresh(),
    ]);
  };

  return (
    <Card>
      <CardHeader
        title={t('Two-factor authentication')}
        subtitle={t('Add a second step when you sign in, using an authenticator app.')}
        actions={
          q.data ? (
            <Badge tone={enabled ? 'good' : 'neutral'} dot>
              {enabled ? t('On') : t('Off')}
            </Badge>
          ) : undefined
        }
      />
      <CardBody>
        {q.isPending && (
          <div className="stack stack-2">
            <Skeleton height={16} width="50%" />
            <Skeleton height={36} width={160} />
          </div>
        )}
        {q.isError && (
          <Banner
            tone="bad"
            title={t('We couldn’t load your two-factor status')}
            actions={
              <Button size="sm" onClick={() => void q.refetch()}>
                {t('Try again')}
              </Button>
            }
          >
            {q.error.message}
          </Banner>
        )}
        {q.data && !enabled && (
          <div className="set-row">
            <div>
              <b>{t('Protect your account and unlock live payouts')}</b>
              <p>
                {t('You’ll enter a 6-digit code from your phone each time you sign in. Live payouts require two-factor authentication.')}
              </p>
            </div>
            <Button variant="primary" onClick={() => setFlow('enable')}>
              {t('Turn on')}
            </Button>
          </div>
        )}
        {q.data && enabled && (
          <div className="stack">
            <div className="set-row">
              <div>
                <b>{t('Backup codes')}</b>
                <p>
                  {tn(q.data.backupCodesRemaining, '{n} unused code left.', '{n} unused codes left.')}{' '}
                  {t('Use one if you lose your phone.')}
                </p>
              </div>
              <Button onClick={() => setFlow('regenerate')}>{t('Generate new codes')}</Button>
            </div>
            {q.data.backupCodesRemaining <= 2 && (
              <Banner tone="warn" title={t('You’re running low on backup codes')}>
                {t('Generate a new set so you can always get back in.')}
              </Banner>
            )}
            <div className="set-row">
              <div>
                <b>{t('Turn off two-factor authentication')}</b>
                <p>{t('Your account will be protected by your password only.')}</p>
              </div>
              <Button variant="danger" onClick={() => setFlow('disable')}>
                {t('Turn off')}
              </Button>
            </div>
          </div>
        )}
      </CardBody>

      <EnableMfaDialog
        open={flow === 'enable'}
        onClose={close}
        onEnabled={async (c) => {
          close();
          setCodes(c);
          await sync();
        }}
      />
      <StepUpCodeDialog
        open={flow === 'disable'}
        onClose={close}
        danger
        title={t('Turn off two-factor authentication?')}
        description={t('Confirm your password and enter a code to turn it off.')}
        confirmLabel={t('Turn off')}
        run={async (code) => {
          await mfaDisable(code);
          close();
          toast({ title: t('Two-factor authentication turned off'), tone: 'good' });
          await sync();
        }}
      />
      <StepUpCodeDialog
        open={flow === 'regenerate'}
        onClose={close}
        title={t('Generate new backup codes')}
        description={t('Your old codes stop working as soon as you generate new ones.')}
        confirmLabel={t('Generate codes')}
        run={async (code) => {
          const r = await mfaRegenerate(code);
          close();
          setCodes(r.backupCodes);
          await sync();
        }}
      />
      <SecretDialog
        open={!!codes}
        onClose={() => setCodes(null)}
        title={t('Save your backup codes')}
        description={t('Each code works once if you can’t use your authenticator app.')}
        warning={t('Save these codes now — you won’t see them again')}
        warningDetail={t('Store them somewhere safe, like a password manager. Anyone with these codes can sign in as you.')}
        values={codes ?? undefined}
        valueLabel={t('Backup codes')}
        downloadName="cashew-backup-codes.txt"
        ackLabel={t('I saved my backup codes')}
        doneLabel={t('Done')}
      />
    </Card>
  );
}
