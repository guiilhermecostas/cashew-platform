import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSession } from '../../lib/session';
import { t } from '../../i18n';
import { getKyc, kycKey, resendFaceEmail } from '../onboarding/api';
import { faceView, secondsUntil, useNow } from '../onboarding/faceState';

/**
 * Shown on every page while staff wait for a new face verification of this (approved) account (ADR-0036): withdrawals, Pix withdrawals, PIX OUT and changes
 * of payout accounts are paused until the person records the video from the link in their e-mail. It is NOT dismissible: it goes away by itself, as soon as
 * the server says the recording arrived (the same KYC state the verification page polls). The server is the authority; this only explains what it refuses and
 * how to continue. Lazy: it is fetched only for an account that is on hold.
 */
export default function FaceCheckNotice() {
  const { account, refresh } = useSession();
  const qc = useQueryClient();
  const { toast } = useToast();
  const pending = !!account?.faceCheckPending;
  const q = useQuery({ queryKey: kycKey, queryFn: getKyc, staleTime: 0, refetchInterval: pending ? 4000 : false, enabled: pending });
  const face = q.data?.face;
  const now = useNow(pending && !!face);
  const view = face ? faceView(face, now) : 'none';
  const cooldown = face ? secondsUntil(face.resendAvailableAt, now) : 0;

  // The recording arrived: the hold is gone on the server, so bring the session (and with it every button and banner) up to date.
  useEffect(() => {
    if (pending && face?.status === 'recorded') void refresh();
  }, [pending, face?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const resend = useMutation({
    mutationFn: resendFaceEmail,
    onSuccess: async () => {
      toast({ title: t('E-mail sent'), description: t('Open the link in it to continue.'), tone: 'good' });
      await qc.invalidateQueries({ queryKey: kycKey });
    },
    onError: (e) =>
      toast({
        title: t('Could not send the e-mail. Please try again.'),
        description: isApiError(e) ? e.message : undefined,
        tone: 'bad',
      }),
  });

  if (!pending) return null;
  const email = face?.emailMasked;
  return (
    <Banner
      tone="warn"
      title={t('Confirm your identity to release withdrawals')}
      actions={
        <Button size="sm" loading={resend.isPending} disabled={cooldown > 0} onClick={() => resend.mutate()}>
          {cooldown > 0 ? t('Send again in {seconds}s', { seconds: cooldown }) : t('Send the e-mail again')}
        </Button>
      }
    >
      {view === 'expired'
        ? email
          ? t('The link we e-mailed {email} has expired. Ask for a new e-mail to continue.', { email })
          : t('The link we e-mailed you has expired. Ask for a new e-mail to continue.')
        : email
          ? t(
              'Withdrawals are paused until you record a short video. We e-mailed a link to {email}: it works for 5 minutes and only once. Receiving payments is not affected.',
              { email },
            )
          : t('Withdrawals are paused until you record a short video. Open the link we e-mailed you. Receiving payments is not affected.')}
    </Banner>
  );
}
