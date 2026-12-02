import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FACE_STEPS, LEGAL_PATHS } from '@cashew/shared';
import { Button, Checkbox, Spinner } from '../../components/ui';
import { useDocumentTitle } from '../../lib/hooks';
import { msg, rich, t } from '../../i18n';
import './face.css';
import { FACE_ARROW, FACE_HINT, FACE_INSTRUCTION, FACE_STEP_NAME } from './texts';
import { formatClock, tokenFromHash } from './timeline';
import { useFaceFlow, type CameraProblem, type FaceFlow } from './useFaceFlow';
import type { FaceFailure } from './api';

const CAMERA_PROBLEMS: Record<CameraProblem, [title: string, body: string]> = {
  denied: [
    msg('The camera is blocked'),
    msg('This page cannot use the camera. Allow it for this page in your browser settings, then try again.'),
  ],
  none: [
    msg('No camera found'),
    msg('This device has no camera we can use. Open the link on a device that has a camera, such as a phone.'),
  ],
  busy: [msg('The camera could not start'), msg('Close any other app that is using the camera, then try again.')],
  unsupported: [msg('This browser cannot record video'), msg('Open the link in the current version of Safari, Chrome, Edge or Firefox.')],
  recorder: [msg('The recording failed'), msg('Nothing was sent. Try again.')],
  interrupted: [
    msg('The recording was interrupted'),
    msg('The page was hidden while recording. Nothing was sent. Keep this page open and try again.'),
  ],
  check: [
    msg('The movement check could not start'),
    msg(
      'This device or connection could not load the check that confirms your movements. Try again, or open the link in the current version of Chrome, Safari or Edge on a phone or computer.',
    ),
  ],
};
const camMsg = (p: CameraProblem) => CAMERA_PROBLEMS[p];

/** The screen's heading. Focusable so that, when the screen changes, a screen-reader user lands on it. */
const Title = ({ children }: { children: ReactNode }) => <h1 tabIndex={-1}>{children}</h1>;

/** Mirrored live preview. The same element serves the preview and the recording, so the picture never blinks; the movement check reads its frames. */
function CameraView({
  stream,
  recording,
  videoRef,
}: {
  stream: MediaStream | null;
  recording: boolean;
  videoRef: (el: HTMLVideoElement | null) => void;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return (
    <div className="face-stage">
      <video
        ref={(el) => {
          ref.current = el;
          videoRef(el);
        }}
        className="face-video"
        autoPlay
        muted
        playsInline
        aria-label={t('Camera preview')}
      />
      <span className="face-pill" data-recording={recording}>
        {recording ? t('Recording') : t('Camera on, not recording')}
      </span>
    </div>
  );
}

const LinkClock = ({ seconds }: { seconds: number | null }) =>
  seconds === null ? null : <p className="face-small">{t('This link expires in {time}.', { time: formatClock(seconds) })}</p>;

function Intro({ f }: { f: FaceFlow }) {
  return (
    <>
      <Title>{t('Record a short video to confirm your identity')}</Title>
      <p>{t('We need to see that you are the person who owns this account. It takes about a minute.')}</p>
      <section aria-labelledby="face-notice" className="stack-2">
        <h2 id="face-notice">{t('Before you start')}</h2>
        <ul>
          <li>{t('The camera turns on and records a video of your face. The microphone is not used: there is no sound.')}</li>
          <li>
            {t(
              'You look to one side, then to the other side, then up, then down, and then you smile. Each movement is checked on your device while you make it.',
            )}
          </li>
          <li>
            {t(
              'If a movement is missed, nothing is sent and you start again. The check is done by the page on your device: the picture is not sent anywhere to be analysed.',
            )}
          </li>
          <li>{t('A person on our team watches the video to compare your face with your documents. Nobody else sees it.')}</li>
          <li>
            {rich(
              'The video is stored encrypted and handled as described in our <link>Privacy Policy</link>.',
              {
                link: (c) => (
                  <a href={LEGAL_PATHS.privacy} target="_blank" rel="noopener noreferrer">
                    {c}
                  </a>
                ),
              },
              {},
            )}
          </li>
        </ul>
      </section>
      <Checkbox
        label={t('I have read this and agree to be recorded on video for this verification.')}
        checked={f.consent}
        onChange={(e) => f.setConsent(e.target.checked)}
      />
      <div className="face-actions">
        <Button variant="primary" size="lg" block disabled={!f.consent} onClick={f.startCamera}>
          {t('Turn on the camera')}
        </Button>
        <LinkClock seconds={f.linkSecondsLeft} />
      </div>
    </>
  );
}

function Preparing() {
  return (
    <div role="status" className="stack-2">
      <div className="row" style={{ gap: 10 }}>
        <Spinner />
        <Title>{t('Getting the check ready')}</Title>
      </div>
      <p>{t('The camera is on. We are loading the check that confirms your movements. This can take a moment on a slow connection.')}</p>
    </div>
  );
}

/** What the person needs to know before pressing the button: is the face where the check can read it? Read out when it changes. */
function Readiness({ f }: { f: FaceFlow }) {
  const r = f.readiness;
  const text =
    r === null ? t('Looking for your face…') : r === 'ready' ? t('We can see you. Press the button when you are ready.') : t(FACE_HINT[r]);
  return (
    <p className="face-msg" data-ok={r === 'ready'} role="status">
      {text}
    </p>
  );
}

function Preview({ f }: { f: FaceFlow }) {
  return (
    <>
      <Title>{t('Get ready')}</Title>
      <CameraView stream={f.stream} recording={false} videoRef={f.videoRef} />
      <p>
        {t(
          'Hold the device at eye level, with your face inside the frame and good light on it. Then press the button: the recording starts.',
        )}
      </p>
      <Readiness f={f} />
      <div className="face-actions">
        <Button variant="primary" size="lg" block disabled={f.readiness !== 'ready'} onClick={f.startRecording}>
          {t('Start recording')}
        </Button>
        <LinkClock seconds={f.linkSecondsLeft} />
      </div>
    </>
  );
}

/** The five movements, as the person ticks them off: done, the one being asked, still to come. */
function Checklist({ done }: { done: number }) {
  return (
    <ol className="face-checklist" aria-label={t('Movements')}>
      {FACE_STEPS.map((step, i) => (
        <li key={step} data-state={i < done ? 'done' : i === done ? 'now' : 'next'}>
          <span aria-hidden="true">{i < done ? '✓' : i + 1}</span>
          <span>
            {t(FACE_STEP_NAME[step])}
            {i < done && <span className="face-sr"> {t('(done)')}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Recording({ f }: { f: FaceFlow }) {
  const c = f.check;
  const step = c.phase === 'step' ? c.step : null;
  const instruction = step ? t(FACE_INSTRUCTION[step]) : t('Look straight at the camera and hold still');
  const hint = c.phase === 'neutral' || c.phase === 'step' ? c.hint : null;
  const done = c.phase === 'step' ? c.index : c.phase === 'passed' ? FACE_STEPS.length : 0;
  return (
    <>
      <Title>{t('Recording in progress')}</Title>
      <CameraView stream={f.stream} recording videoRef={f.videoRef} />
      <div className="face-guide">
        {/* One instruction at a time; read out when it changes (the countdown beside it is not, so it does not chatter every second). */}
        <p className="face-instruction" role="status" aria-live="polite">
          {step && FACE_ARROW[step] && (
            <>
              <span className="face-arrow" aria-hidden="true">
                {FACE_ARROW[step]}
              </span>{' '}
            </>
          )}
          {instruction}
        </p>
        {(c.phase === 'neutral' || c.phase === 'step') && (
          <span className="face-count" aria-hidden="true">
            {c.secondsLeft}
          </span>
        )}
      </div>
      {c.phase === 'step' && (
        <progress className="face-progress" value={c.progress} max={1} aria-label={t('How far along this movement is')} />
      )}
      {hint && (
        <p className="face-msg" role="status">
          {t(FACE_HINT[hint])}
        </p>
      )}
      <p className="face-small">
        {c.phase === 'step'
          ? t('Movement {current} of {total}', { current: c.index + 1, total: FACE_STEPS.length })
          : t('The first movement is next.')}
      </p>
      <Checklist done={done} />
      <Button size="lg" block onClick={f.cancelRecording}>
        {t('Stop and start over')}
      </Button>
    </>
  );
}

/** A movement was not seen: nothing was sent, the camera is still on, and the person is told which one and how to get it right. */
function CheckFailed({ f }: { f: FaceFlow }) {
  const step = f.missed?.step ?? null;
  return (
    <>
      <Title>{t('We could not confirm your movements')}</Title>
      <p className="face-msg face-msg-bad" role="alert">
        {step
          ? t('We did not see you {movement}. Nothing was sent.', { movement: t(FACE_STEP_NAME[step]) })
          : t('We could not see your face clearly enough. Nothing was sent. Check the light and hold the device at eye level.')}
      </p>
      <p>{t('Make each movement slowly and clearly, and keep your whole face in the frame. Then try again.')}</p>
      <div className="face-actions">
        <Button variant="primary" size="lg" block onClick={f.recordAgain}>
          {t('Try again')}
        </Button>
        <LinkClock seconds={f.linkSecondsLeft} />
      </div>
    </>
  );
}

function Uploading({ f }: { f: FaceFlow }) {
  const pct = Math.round(f.progress * 100);
  return (
    <>
      <Title>{t('Sending your video')}</Title>
      <div role="status">
        <progress className="face-progress" value={f.progress} max={1} aria-label={t('Upload progress')} />
        <p className="face-small">{t('{percent}% sent. Keep this page open.', { percent: pct })}</p>
      </div>
    </>
  );
}

const UPLOAD_PROBLEMS: Partial<Record<FaceFailure, string>> = {
  network: msg('We could not reach Cash.ew. Check your connection and send the video again.'),
  server: msg('Something went wrong on our side. Send the video again in a moment.'),
  busy: msg('Too many attempts. Wait a minute and send the video again.'),
  too_large: msg('The video is too large to send. Record it again.'),
  rejected: msg('We could not accept this video. Record it again.'),
};

function UploadError({ f }: { f: FaceFlow }) {
  const kind = f.uploadFailure ?? 'server';
  const again = kind === 'too_large' || kind === 'rejected';
  return (
    <>
      <Title>{t('The video was not sent')}</Title>
      <p className="face-msg face-msg-bad" role="alert">
        {t(UPLOAD_PROBLEMS[kind] ?? UPLOAD_PROBLEMS.server!)}
      </p>
      <div className="face-actions">
        {again ? (
          <Button variant="primary" size="lg" block onClick={f.recordAgain}>
            {t('Record again')}
          </Button>
        ) : (
          <>
            <Button variant="primary" size="lg" block onClick={f.retryUpload}>
              {t('Send again')}
            </Button>
            <Button size="lg" block onClick={f.recordAgain}>
              {t('Record again')}
            </Button>
          </>
        )}
      </div>
    </>
  );
}

function Body({ f }: { f: FaceFlow }): ReactNode {
  switch (f.phase) {
    case 'loading':
      return (
        <div role="status" className="row" style={{ gap: 10 }}>
          <Spinner />
          <Title>{t('Opening your link…')}</Title>
        </div>
      );
    case 'invalid':
      return (
        <>
          <Title>{t('This link is not valid or has expired.')}</Title>
          <p>{t('Open the identity verification in your Cash.ew account and ask for a new e-mail.')}</p>
        </>
      );
    case 'expired':
      return (
        <>
          <Title>{t('The link has expired')}</Title>
          <p>{t('The time ran out before the video was sent, so nothing was saved. Ask for a new e-mail in your Cash.ew account.')}</p>
        </>
      );
    case 'unavailable':
    case 'busy':
      return (
        <>
          <Title>{f.phase === 'busy' ? t('Too many attempts') : t('We could not open your link')}</Title>
          <p className="face-msg face-msg-bad" role="alert">
            {f.phase === 'busy' ? t('Wait a minute and try again.') : t('We could not reach Cash.ew. Check your connection and try again.')}
          </p>
          <Button variant="primary" size="lg" block onClick={f.retryOpen}>
            {t('Try again')}
          </Button>
        </>
      );
    case 'intro':
      return <Intro f={f} />;
    case 'asking':
      return (
        <div role="status" className="stack-2">
          <Title>{t('Allow the camera')}</Title>
          <p>{t('Your browser is asking for permission to use the camera. Choose “Allow” to continue.')}</p>
        </div>
      );
    case 'camera_error': {
      const [title, body] = camMsg(f.cameraProblem ?? 'busy');
      return (
        <>
          <Title>{t(title)}</Title>
          <p className="face-msg face-msg-bad" role="alert">
            {t(body)}
          </p>
          {f.cameraProblem !== 'unsupported' && f.cameraProblem !== 'none' && (
            <Button variant="primary" size="lg" block onClick={f.startCamera}>
              {t('Try again')}
            </Button>
          )}
        </>
      );
    }
    case 'preparing':
      return <Preparing />;
    case 'preview':
      return <Preview f={f} />;
    case 'recording':
      return <Recording f={f} />;
    case 'check_failed':
      return <CheckFailed f={f} />;
    case 'uploading':
      return <Uploading f={f} />;
    case 'upload_error':
      return <UploadError f={f} />;
    case 'done':
      return (
        <>
          <Title>{t('Video received')}</Title>
          <p className="face-msg face-msg-good" role="status">
            {f.session?.purpose === 'recheck'
              ? t(
                  'Thank you. Your identity is confirmed and withdrawals work as usual again. You can close this page and go back to Cash.ew.',
                )
              : t('Thank you. You can close this page and go back to Cash.ew. We will e-mail you when your application has a decision.')}
          </p>
        </>
      );
  }
}

/**
 * /face#<token>: the page the link in the e-mail opens (on a phone or a computer). Public and outside the signed-in app: it makes no session call and sends no cookie; the token
 * (read from the address fragment, which no server ever sees) is the credential. The fragment is removed from the address bar at once, so the link
 * is not left in the history, a screenshot or a shared URL. Nothing is stored in the browser.
 */
export default function FacePage() {
  useDocumentTitle(t('Identity video'));
  const { hash, search } = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => tokenFromHash(hash));
  const f = useFaceFlow(token);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Remove the token from the address bar, the history entry and any copied URL. (`replace` is history.replaceState.)
    if (hash || search) navigate('/face', { replace: true });
  }, [hash, search, navigate]);

  // When the screen changes, a screen-reader user lands on its heading (the recording is announced by its own live region instead).
  useEffect(() => {
    if (f.phase === 'loading') return;
    card.current?.querySelector<HTMLElement>('h1')?.focus();
  }, [f.phase]);

  return (
    <div className="face-card" ref={card}>
      <Body f={f} />
    </div>
  );
}
