import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminMerchantDetailDto } from '@cashew/shared';
import { Badge, Banner, Button, Card, CardBody, CardHeader, ConfirmDialog, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { t } from '../../i18n';
import { ADMIN_KEY, cancelFaceRecheck, requestFaceRecheck, resendFaceRecheck } from './api';
import { KeyValues, StaffActionDialog } from './components';
import { FaceVideo } from './FaceVideo';
import { shownStatus } from './FaceVerificationCard';
import { useStaff } from './session';

type Props = {
  merchant: Pick<AdminMerchantDetailDto, 'accountId' | 'kycStatus' | 'face' | 'faceHold'> & { owner: { name: string; email: string } };
};

/**
 * "Face verification" of an APPROVED merchant (ADR-0036). Staff can ask for a new recording at any time. From that moment the account's money cannot leave
 * (withdrawals, Pix withdrawals, PIX OUT, changes of payout accounts) until the person records the video from the link in their e-mail, or staff cancel the
 * request. Receiving payments and signing in are not affected. Asking and cancelling need `kyc:review` and a fresh authenticator code; a new e-mail only the
 * permission. The recording, once made, is played here with the same player as the application's.
 */
export function FaceRecheckCard({ merchant: m }: Props) {
  const { can } = useStaff();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [dialog, setDialog] = useState<'ask' | 'cancel' | 'resend' | null>(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: [ADMIN_KEY] });

  // Nothing to ask for: the account is not approved, not Brazilian, or the feature is off (the server answers 409 for all of these).
  if (m.kycStatus !== 'approved' || !m.face.required) return null;

  const owed = !!m.faceHold;
  const shown = shownStatus(m.face);
  const mayManage = can('kyc:review');
  // The recording is behind `kyc:review` on the server too: a role that only reads merchants sees the state, not the video.
  const recorded = mayManage && m.face.status === 'recorded' && m.face.video !== null;

  const resend = async () => {
    setSending(true);
    setFailure(null);
    try {
      await resendFaceRecheck(m.accountId);
      toast({ title: t('A new e-mail was sent'), tone: 'good' });
      await refresh();
    } catch (e) {
      setFailure(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    } finally {
      setSending(false);
      setDialog(null);
    }
  };

  return (
    <>
      <Card as="section" aria-label={t('Face verification')}>
        <CardHeader
          title={t('Face verification')}
          subtitle={t('Ask this merchant for a new short video. Until it is recorded, money cannot leave the account.')}
          level={2}
          actions={
            mayManage ? (
              owed ? (
                <div className="row">
                  <Button onClick={() => setDialog('resend')}>{t('Send a new e-mail')}</Button>
                  <Button variant="danger" onClick={() => setDialog('cancel')}>
                    {t('Cancel request')}
                  </Button>
                </div>
              ) : (
                <Button onClick={() => setDialog('ask')}>{t('Request face verification')}</Button>
              )
            ) : undefined
          }
        />
        <CardBody>
          <div className="stack stack-3">
            {failure && (
              <Banner tone="bad" title={t('The e-mail was not sent')} onDismiss={() => setFailure(null)}>
                {failure}
              </Banner>
            )}
            <KeyValues
              items={[
                {
                  label: t('Withdrawals'),
                  value: <Badge tone={owed ? 'warn' : 'good'}>{owed ? t('Paused') : t('Not paused')}</Badge>,
                },
                ...(m.faceHold
                  ? [
                      { label: t('Requested by'), value: m.faceHold.by },
                      { label: t('Requested on'), value: formatDateTime(m.faceHold.since) },
                      ...(m.face.emailMasked ? [{ label: t('E-mail'), value: <span className="mono">{m.face.emailMasked}</span> }] : []),
                      { label: t('Link'), value: <Badge tone={shown === 'expired' ? 'warn' : 'info'}>{linkLabel(shown)}</Badge> },
                      ...((shown === 'sent' || shown === 'opened') && m.face.expiresAt
                        ? [{ label: t('Link expires'), value: formatDateTime(m.face.expiresAt) }]
                        : []),
                    ]
                  : m.face.status === 'recorded' && m.face.recordedAt
                    ? [{ label: t('Last recording'), value: formatDateTime(m.face.recordedAt) }]
                    : []),
              ]}
            />
            {owed && (
              <p className="muted small">
                {t(
                  'The merchant is e-mailed a link that works for 5 minutes. If it expires, send a new e-mail, or cancel the request to release the money.',
                )}
              </p>
            )}
            {recorded && m.face.video && <FaceVideo accountId={m.accountId} video={m.face.video} />}
          </div>
        </CardBody>
      </Card>

      <StaffActionDialog
        open={dialog === 'ask'}
        onClose={() => setDialog(null)}
        title={t('Ask for a new face verification?')}
        description={t(
          '{name} is e-mailed a link, valid for 5 minutes, to record a short video. Until it is recorded, withdrawals, Pix withdrawals, PIX OUT and changes to payout accounts stop for this account. Receiving payments is not affected. You can cancel the request at any time.',
          { name: m.owner.name },
        )}
        confirmLabel={t('Request verification')}
        successTitle={t('Face verification requested')}
        run={async () => {
          await requestFaceRecheck(m.accountId);
          await refresh();
        }}
      />
      <StaffActionDialog
        open={dialog === 'cancel'}
        onClose={() => setDialog(null)}
        title={t('Cancel the face verification request?')}
        description={t(
          'Withdrawals are released at once, without a new recording, and the link in the e-mail stops working. The merchant keeps the earlier recording on file.',
        )}
        confirmLabel={t('Cancel request')}
        danger
        successTitle={t('Request canceled')}
        run={async () => {
          await cancelFaceRecheck(m.accountId);
          await refresh();
        }}
      />
      <ConfirmDialog
        open={dialog === 'resend'}
        onClose={() => (sending ? undefined : setDialog(null))}
        onConfirm={resend}
        loading={sending}
        title={t('Send a new e-mail?')}
        description={t(
          'The link in the earlier e-mail stops working. The new link lasts 5 minutes. Limits apply to how often an e-mail can be sent.',
        )}
        confirmLabel={t('Send e-mail')}
      />
    </>
  );
}

function linkLabel(shown: ReturnType<typeof shownStatus>): string {
  switch (shown) {
    case 'opened':
      return t('Link opened');
    case 'expired':
      return t('Link expired');
    case 'recorded':
      return t('Recorded');
    default:
      return t('Waiting for the e-mail link');
  }
}
