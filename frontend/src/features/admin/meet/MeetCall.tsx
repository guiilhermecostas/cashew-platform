import { useState } from 'react';
import { Banner, ConfirmDialog, Icon, Button } from '../../../components/ui';
import { formatNumber } from '../../../lib/format';
import { t, tc } from '../../../i18n';
import type { MeetingController, MeetingSnapshot } from './controller';
import { CopyLink } from './CopyLink';
import { ControlButton } from './MeetControls';
import { VideoTile } from './VideoTile';

/** The call: everybody's picture, and the bar with the microphone, the camera, the screen and the way out. */
export function MeetCall({
  snap,
  meeting,
  name,
  onLeft,
}: {
  snap: MeetingSnapshot;
  meeting: MeetingController;
  name: string;
  onLeft: () => void;
}) {
  const [confirmEnd, setConfirmEnd] = useState(false);
  const total = snap.participants.length + 1;
  const sharing = snap.screen || snap.participants.some((p) => p.state.screen);
  return (
    <div className="meet-call">
      <header className="meet-call-head">
        <div className="meet-call-title">
          <h1>{snap.room?.title || t('Team meeting')}</h1>
          <span className="muted small">
            <Icon name="users" size={14} /> {tc('people in a meeting', '{count} in this meeting', { count: formatNumber(total) })}
          </span>
        </div>
        {snap.code && <CopyLink code={snap.code} />}
      </header>
      {snap.reconnecting && (
        <Banner tone="warn" title={t('Reconnecting…')}>
          {t('Your call goes on while the connection to the console comes back.')}
        </Banner>
      )}
      <div className="meet-grid" data-count={total} data-sharing={sharing || undefined} role="list" aria-label={t('People in the meeting')}>
        <div role="listitem">
          <VideoTile name={name} self stream={snap.localStream} state={{ audio: snap.mic, video: snap.cam, screen: snap.screen }} />
        </div>
        {snap.participants.map((p) => (
          <div role="listitem" key={p.peerId}>
            <VideoTile name={p.name} stream={p.stream} state={p.state} connection={p.connection} />
          </div>
        ))}
      </div>
      {snap.participants.length === 0 && (
        <p className="muted meet-alone" role="status">
          {t('You are the only one here. Share the link to invite your team.')}
        </p>
      )}
      <div className="meet-bar" role="toolbar" aria-label={t('Call controls')}>
        <ControlButton
          icon={snap.mic ? 'mic' : 'mic-off'}
          label={snap.mic ? t('Turn off microphone') : t('Turn on microphone')}
          on={snap.mic}
          onClick={() => void meeting.toggleMic()}
        />
        <ControlButton
          icon={snap.cam ? 'video' : 'video-off'}
          label={snap.cam ? t('Turn off camera') : t('Turn on camera')}
          on={snap.cam}
          onClick={() => void meeting.toggleCam()}
        />
        {snap.canShareScreen && (
          <ControlButton
            icon="screen"
            label={snap.screen ? t('Stop sharing your screen') : t('Share your screen')}
            on={snap.screen}
            active={snap.screen}
            calm
            onClick={() => void meeting.toggleScreen()}
          />
        )}
        <ControlButton
          icon="hang-up"
          label={t('Leave the meeting')}
          danger
          onClick={() => {
            onLeft(); // the address first: a meeting code left in it would open the lobby again
            meeting.leave();
          }}
        />
        {snap.host && (
          <Button size="sm" variant="ghost" onClick={() => setConfirmEnd(true)}>
            {t('End for everyone')}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirmEnd}
        onClose={() => setConfirmEnd(false)}
        title={t('End the meeting for everyone?')}
        description={t('Everybody in it is taken out right away. Nobody can come back with the same code.')}
        confirmLabel={t('End for everyone')}
        danger
        onConfirm={() => {
          setConfirmEnd(false);
          onLeft();
          meeting.endForEveryone();
        }}
      />
    </div>
  );
}
