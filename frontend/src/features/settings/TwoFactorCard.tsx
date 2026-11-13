import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Card, CardBody, CardHeader, Skeleton, useToast } from '../../components/ui';
import { SecretDialog } from '../../components/ui/SecretDialog';
import { useSession } from '../../lib/session';
import { getMfaStatus, mfaDisable, mfaRegenerate, mfaStatusKey } from './api';
import { EnableMfaDialog } from './EnableMfaDialog';
import { StepUpCodeDialog } from './StepUpCodeDialog';
import './settings.css';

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
        title="Two-factor authentication"
        subtitle="Add a second step when you sign in, using an authenticator app."
        actions={
          q.data ? (
            <Badge tone={enabled ? 'good' : 'neutral'} dot>
              {enabled ? 'On' : 'Off'}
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
            title="We couldn’t load your two-factor status"
            actions={
              <Button size="sm" onClick={() => void q.refetch()}>
                Try again
              </Button>
            }
          >
            {q.error.message}
          </Banner>
        )}
        {q.data && !enabled && (
          <div className="set-row">
            <div>
              <b>Protect your account and unlock live payouts</b>
              <p>You’ll enter a 6-digit code from your phone each time you sign in. Live payouts require two-factor authentication.</p>
            </div>
            <Button variant="primary" onClick={() => setFlow('enable')}>
              Turn on
            </Button>
          </div>
        )}
        {q.data && enabled && (
          <div className="stack">
            <div className="set-row">
              <div>
                <b>Backup codes</b>
                <p>
                  <span className="num">{q.data.backupCodesRemaining}</span> unused code{q.data.backupCodesRemaining === 1 ? '' : 's'} left.
                  Use one if you lose your phone.
                </p>
              </div>
              <Button onClick={() => setFlow('regenerate')}>Generate new codes</Button>
            </div>
            {q.data.backupCodesRemaining <= 2 && (
              <Banner tone="warn" title="You’re running low on backup codes">
                Generate a new set so you can always get back in.
              </Banner>
            )}
            <div className="set-row">
              <div>
                <b>Turn off two-factor authentication</b>
                <p>Your account will be protected by your password only.</p>
              </div>
              <Button variant="danger" onClick={() => setFlow('disable')}>
                Turn off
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
        title="Turn off two-factor authentication?"
        description="Confirm your password and enter a code to turn it off."
        confirmLabel="Turn off"
        run={async (code) => {
          await mfaDisable(code);
          close();
          toast({ title: 'Two-factor authentication turned off', tone: 'good' });
          await sync();
        }}
      />
      <StepUpCodeDialog
        open={flow === 'regenerate'}
        onClose={close}
        title="Generate new backup codes"
        description="Your old codes stop working as soon as you generate new ones."
        confirmLabel="Generate codes"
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
        title="Save your backup codes"
        description="Each code works once if you can’t use your authenticator app."
        warning="Save these codes now — you won’t see them again"
        warningDetail="Store them somewhere safe, like a password manager. Anyone with these codes can sign in as you."
        values={codes ?? undefined}
        valueLabel="Backup codes"
        downloadName="cashew-backup-codes.txt"
        ackLabel="I saved my backup codes"
        doneLabel="Done"
      />
    </Card>
  );
}
