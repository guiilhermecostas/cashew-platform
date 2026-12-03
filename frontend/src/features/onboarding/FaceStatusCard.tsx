import type { FaceState } from '@cashew/shared';
import { Card } from '../../components/ui';
import { formatDateTime } from '../../lib/format';
import { rich, t } from '../../i18n';
import { clock, faceView, secondsUntil, useNow } from './faceState';
import { ResendButton, ResendNote, useFaceResend } from './FaceParts';

/**
 * The face verification on the "in review" page, for a person who closed the pop-up (or came back later): where it stands and, when the link is
 * gone or was not received, a way to get a new e-mail. Texts say what happened, nothing more; there is no automatic check to describe.
 */
export function FaceStatusCard({ face }: { face: FaceState }) {
  const recorded = face.status === 'recorded';
  const now = useNow(!recorded);
  const view = faceView(face, now);
  const { resend, pending, sent, error } = useFaceResend();
  const email = face.emailMasked ?? '';
  const b = { b: (c: React.ReactNode) => <b>{c}</b> };

  return (
    <Card padded aria-labelledby="face-status-title">
      <h2 id="face-status-title" style={{ fontSize: 16, margin: 0 }}>
        {t('Face verification')}
      </h2>
      <div className="stack-3" style={{ marginTop: 8 }}>
        {view === 'recorded' && (
          <p role="status" style={{ margin: 0 }}>
            {face.recordedAt
              ? t('Face validation completed on {date}. Our team will review it together with your documents.', {
                  date: formatDateTime(face.recordedAt),
                })
              : t('Face validation completed. Our team will review it together with your documents.')}
          </p>
        )}
        {view === 'sent' && (
          <>
            <p style={{ margin: 0 }}>
              {rich(
                'An e-mail with a link was sent to <b>{email}</b>. Open it, on your phone for the best result, to record a short video.',
                b,
                { email },
              )}
            </p>
            <p className="muted small" style={{ margin: 0 }}>
              {t('The link in the e-mail expires in {time}.', { time: clock(secondsUntil(face.expiresAt, now)) })}
            </p>
          </>
        )}
        {view === 'opened' && (
          <>
            <p style={{ margin: 0 }}>{t('The link was opened. Finish the recording on the page that opened.')}</p>
            <p className="muted small" style={{ margin: 0 }}>
              {t('The link in the e-mail expires in {time}.', { time: clock(secondsUntil(face.expiresAt, now)) })}
            </p>
          </>
        )}
        {view === 'expired' && (
          <p style={{ margin: 0 }}>
            {email
              ? rich('The link sent to <b>{email}</b> expired before the video was recorded. Send a new e-mail to continue.', b, { email })
              : t('The link expired before the video was recorded. Send a new e-mail to continue.')}
          </p>
        )}
        {view === 'none' && (
          <p style={{ margin: 0 }}>{t('The e-mail with the link has not been sent yet. Send it to the e-mail address of your account.')}</p>
        )}
        {view !== 'recorded' && (
          <>
            <p className="muted small" style={{ margin: 0 }}>
              {t('Your application stays in review until the video is recorded.')}
            </p>
            <div className="row">
              <ResendButton face={face} view={view} now={now} pending={pending} onClick={() => void resend()} size="sm" />
            </div>
            <ResendNote sent={sent} error={error} />
          </>
        )}
      </div>
    </Card>
  );
}
