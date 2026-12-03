import { Banner, Button, Card, CardBody } from '../../components/ui';
import { t } from '../../i18n';
import type { MeetingController, MeetingSnapshot } from './controller';
import { ControlButton } from './MeetControls';
import { CopyLink } from './CopyLink';
import { DevicesPanel } from './DevicesPanel';
import { camProblem, micProblem } from './texts';
import { VideoTile } from './VideoTile';

/**
 * Before joining: the person sees themselves, switches the microphone and the camera, and only then enters. Nobody in the meeting sees or hears anything
 * until "Join now". A device that cannot be used is explained and never blocks joining.
 */
export function MeetLobby({
  snap,
  meeting,
  name,
  onBack,
}: {
  snap: MeetingSnapshot;
  meeting: MeetingController;
  name: string;
  onBack: () => void;
}) {
  const joining = snap.phase === 'joining';
  return (
    <div className="meet-lobby">
      <div className="meet-lobby-preview">
        <VideoTile name={name} self stream={snap.localStream} state={{ audio: snap.mic, video: snap.cam, screen: false }} />
        <div className="meet-lobby-ctls">
          <ControlButton
            icon={snap.mic ? 'mic' : 'mic-off'}
            label={snap.mic ? t('Turn off microphone') : t('Turn on microphone')}
            on={snap.mic}
            disabled={snap.preparing}
            onClick={() => void meeting.toggleMic()}
          />
          <ControlButton
            icon={snap.cam ? 'video' : 'video-off'}
            label={snap.cam ? t('Turn off camera') : t('Turn on camera')}
            on={snap.cam}
            disabled={snap.preparing}
            onClick={() => void meeting.toggleCam()}
          />
        </div>
      </div>
      <Card padded className="meet-lobby-side">
        <CardBody>
          <h2>{t('Ready to join?')}</h2>
          <p className="muted">
            {t('Only the people in the meeting will see and hear you. Everything goes straight between your browsers.')}
          </p>
          {snap.code && <CopyLink code={snap.code} />}
          {snap.preparing && (
            <p className="muted" role="status">
              {t('Waiting for your camera and microphone…')}
            </p>
          )}
          {(snap.problems.audio || snap.problems.video) && (
            <Banner tone="warn" title={t('You can still join')}>
              <ul className="meet-problems">
                {snap.problems.audio && <li>{micProblem(snap.problems.audio)}</li>}
                {snap.problems.video && <li>{camProblem(snap.problems.video)}</li>}
              </ul>
            </Banner>
          )}
          {!snap.preparing && (
            <details className="meet-devices-box" open={!!snap.problems.audio}>
              <summary>{t('Sound and camera')}</summary>
              <DevicesPanel snap={snap} meeting={meeting} />
            </details>
          )}
          {snap.error && <Banner tone="bad">{snap.error}</Banner>}
          <div className="row wrap">
            <Button
              variant="primary"
              loading={joining}
              loadingLabel={t('Joining…')}
              disabled={snap.preparing}
              onClick={() => void meeting.join()}
            >
              {t('Join now')}
            </Button>
            <Button onClick={onBack} disabled={joining}>
              {t('Back')}
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
