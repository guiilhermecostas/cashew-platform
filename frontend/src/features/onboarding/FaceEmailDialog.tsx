import type { FaceState } from '@cashew/shared';
import { Button, Dialog } from '../../components/ui';
import { rich, t } from '../../i18n';
import { RECORDING_MS } from '../face/timeline';
import { clock, faceView, secondsUntil, useNow } from './faceState';
import { FaceSteps, ResendButton, ResendNote, useFaceResend } from './FaceParts';

/**
 * Opens right after a Brazilian application is submitted: an e-mail with a link that lasts five minutes is on its way to the address of the person who
 * submitted, and the video it asks for is the last thing the review waits for. The state comes from the page's own polling of GET /api/kyc, so this
 * turns into a confirmation by itself when the video arrives. Closing it loses nothing: the same state and the "Send the e-mail again" button stay on
 * the status page.
 */
export function FaceEmailDialog({ open, onClose, face }: { open: boolean; onClose: () => void; face: FaceState }) {
  const recorded = face.status === 'recorded';
  const now = useNow(open && !recorded);
  const view = faceView(face, now);
  const { resend, pending, sent, error } = useFaceResend();
  const left = secondsUntil(face.expiresAt, now);
  const email = face.emailMasked ?? '';
  const b = { b: (c: React.ReactNode) => <b>{c}</b> };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={view === 'recorded' ? t('Video received') : t('Check your e-mail')}
      footer={
        <>
          <Button onClick={onClose} data-autofocus="">
            {t('Close')}
          </Button>
          {view !== 'recorded' && (
            <ResendButton
              face={face}
              view={view}
              now={now}
              pending={pending}
              onClick={() => void resend()}
              variant={view === 'expired' ? 'primary' : 'secondary'}
            />
          )}
        </>
      }
    >
      <div className="stack-3">
        {view === 'recorded' ? (
          <p role="status">
            {t('Thank you. Our team will review the video together with your documents. We’ll email you as soon as there’s a decision.')}
          </p>
        ) : view === 'expired' ? (
          <p>
            {email
              ? rich('The link we sent to <b>{email}</b> expired before the video was recorded. Send a new e-mail to get a new link.', b, {
                  email,
                })
              : t('The link expired before the video was recorded. Send a new e-mail to get a new link.')}
          </p>
        ) : view === 'none' ? (
          <p>{t('The e-mail with the link has not been sent yet. Send it to the e-mail address of your account.')}</p>
        ) : (
          <>
            <p>
              {rich(
                'We sent an e-mail to <b>{email}</b> with a link to record a short video. Open it, on your phone for the best result.',
                b,
                { email },
              )}
            </p>
            {view === 'opened' && <p>{t('The link was opened. Finish the recording on the page that opened.')}</p>}
            <p>{t('The link in the e-mail expires in {time}.', { time: clock(left) })}</p>
            <p className="small muted">{t('Not there yet? Check your spam folder.')}</p>
            <div>
              <p className="small muted">
                {t('The video takes about {seconds} seconds, with no sound. You will be asked to:', { seconds: RECORDING_MS / 1000 })}
              </p>
              <FaceSteps />
            </div>
            <p className="small muted">
              {t('Your application is already in review, but our team can only approve it after the video is recorded.')}
            </p>
          </>
        )}
        <ResendNote sent={sent} error={error} />
      </div>
    </Dialog>
  );
}
