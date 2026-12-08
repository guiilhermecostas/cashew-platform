import { useState } from 'react';
import { Banner, Button, ConfirmDialog, Dialog } from '../../components/ui';
import { formatNumber } from '../../lib/format';
import { t, tc } from '../../i18n';
import type { MeetApi } from './api';
import { ChatPanel } from './ChatPanel';
import type { MeetingController, MeetingSnapshot } from './controller';
import { CopyLink } from './CopyLink';
import { DevicesPanel } from './DevicesPanel';
import { InviteDialog } from './InviteDialog';
import { ControlButton } from './MeetControls';
import { PeoplePanel } from './PeoplePanel';
import { MY_LOCK_NOTE } from './texts';
import { VideoTile } from './VideoTile';
import { Voices } from './Voices';
import { MeetIcon } from './MeetIcon';

type Panel = 'chat' | 'people' | null;

/**
 * The call: everybody's picture, the bar (microphone, camera, screen, chat, people, invite, leave) and a side panel. What an administrator locked is
 * explained and its button disabled (the server and the other browsers enforce it as well). Whoever started the meeting, or any administrator, can end it for
 * everybody; an administrator also invites platform users and locks the others from here.
 */
export function MeetCall({
  snap,
  meeting,
  api,
  name,
  onLeft,
}: {
  snap: MeetingSnapshot;
  meeting: MeetingController;
  api: MeetApi;
  name: string;
  onLeft: () => void;
}) {
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [settings, setSettings] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const total = snap.participants.length + 1;
  const sharing = snap.screen || snap.participants.some((p) => p.state.screen);
  // Who is shown big while a screen is shared: you if it is yours, otherwise the first person who shares.
  const presenter = snap.screen ? 'self' : (snap.participants.find((p) => p.state.screen)?.peerId ?? null);
  const moderator = !!snap.self?.moderator;
  const mayEnd = snap.host || moderator;
  const lockedNow = snap.myLocks;
  const togglePanel = (p: Exclude<Panel, null>) => setPanel((cur) => (cur === p ? null : p));
  const lockLabel = (cap: 'audio' | 'video' | 'screen', on: string, off: string, state: boolean) =>
    lockedNow.includes(cap) ? t(MY_LOCK_NOTE[cap]) : state ? off : on;

  return (
    <div className="meet-call" data-panel={panel ?? undefined}>
      <Voices participants={snap.participants} sinkId={snap.choice.audioOutput} />
      <header className="meet-call-head">
        <div className="meet-call-title">
          <h1>{snap.room?.title || t('Team meeting')}</h1>
          <span className="muted small">
            <MeetIcon name="users" size={14} /> {tc('people in a meeting', '{count} in this meeting', { count: formatNumber(total) })}
          </span>
        </div>
        {snap.code && api.door === 'staff' && <CopyLink code={snap.code} />}
      </header>
      {snap.reconnecting && (
        <Banner tone="warn" title={t('Reconnecting…')}>
          {t('Your call goes on while the connection to the console comes back.')}
        </Banner>
      )}
      {lockedNow.length > 0 && (
        <Banner tone="info" role="status">
          {lockedNow.map((c) => (
            <div key={c}>{t(MY_LOCK_NOTE[c])}</div>
          ))}
        </Banner>
      )}
      <div className="meet-stage">
        <div
          className="meet-grid"
          data-count={total}
          data-sharing={sharing || undefined}
          role="list"
          aria-label={t('People in the meeting')}
        >
          <div role="listitem" data-presenting={presenter === 'self' || undefined}>
            <VideoTile
              name={name}
              self
              stream={snap.localStream}
              state={{ audio: snap.mic, video: snap.cam, screen: snap.screen }}
              locked={lockedNow.some((c) => c !== 'chat')}
              role={moderator ? 'admin' : snap.self?.kind === 'guest' ? 'guest' : null}
            />
          </div>
          {snap.participants.map((p) => (
            <div role="listitem" key={p.peerId} data-presenting={presenter === p.peerId || undefined}>
              <VideoTile
                name={p.name}
                stream={p.stream}
                state={p.state}
                connection={p.connection}
                locked={p.locked.some((c) => c !== 'chat')}
                role={p.moderator ? 'admin' : p.kind === 'guest' ? 'guest' : null}
              />
            </div>
          ))}
        </div>
        {panel && (
          <aside className="meet-side">
            {panel === 'chat' ? (
              <ChatPanel snap={snap} meeting={meeting} selfId={snap.selfId} />
            ) : (
              <PeoplePanel snap={snap} meeting={meeting} name={name} />
            )}
          </aside>
        )}
      </div>
      {snap.participants.length === 0 && (
        <p className="muted meet-alone" role="status">
          {moderator ? t('You are the only one here. Share the link or invite people to start.') : t('You are the only one here for now.')}
        </p>
      )}
      <div className="meet-bar" role="toolbar" aria-label={t('Call controls')}>
        <ControlButton
          icon={snap.mic ? 'mic' : 'mic-off'}
          label={lockLabel('audio', t('Turn on microphone'), t('Turn off microphone'), snap.mic)}
          on={snap.mic}
          disabled={lockedNow.includes('audio')}
          onClick={() => void meeting.toggleMic()}
        />
        <ControlButton
          icon={snap.cam ? 'video' : 'video-off'}
          label={lockLabel('video', t('Turn on camera'), t('Turn off camera'), snap.cam)}
          on={snap.cam}
          disabled={lockedNow.includes('video')}
          onClick={() => void meeting.toggleCam()}
        />
        {snap.canShareScreen && (
          <ControlButton
            icon="screen"
            label={lockLabel('screen', t('Share your screen'), t('Stop sharing your screen'), snap.screen)}
            on={snap.screen}
            active={snap.screen}
            calm
            disabled={lockedNow.includes('screen') && !snap.screen}
            onClick={() => void meeting.toggleScreen()}
          />
        )}
        <ControlButton
          icon="chat"
          label={t('Chat')}
          on={panel === 'chat'}
          active={panel === 'chat'}
          calm
          onClick={() => togglePanel('chat')}
        >
          {snap.unread > 0 && (
            <span className="meet-badge" aria-label={tc('unread messages', '{count} unread', { count: String(snap.unread) })}>
              {snap.unread > 9 ? '9+' : snap.unread}
            </span>
          )}
        </ControlButton>
        <ControlButton
          icon="users"
          label={t('People')}
          on={panel === 'people'}
          active={panel === 'people'}
          calm
          onClick={() => togglePanel('people')}
        />
        <ControlButton icon="settings" label={t('Sound and camera settings')} calm onClick={() => setSettings(true)} />
        {moderator && <ControlButton icon="user-plus" label={t('Invite people')} calm onClick={() => setInviting(true)} />}
        <ControlButton
          icon="hang-up"
          label={t('Leave the meeting')}
          danger
          onClick={() => {
            onLeft(); // the address first: a meeting code left in it would open the lobby again
            meeting.leave();
          }}
        />
        {mayEnd && (
          <Button size="sm" variant="ghost" onClick={() => setConfirmEnd(true)}>
            {t('End for everyone')}
          </Button>
        )}
      </div>
      <Dialog
        open={settings}
        onClose={() => setSettings(false)}
        title={t('Sound and camera')}
        description={t('Pick the microphone, the speaker and the camera. The change takes effect right away, without leaving the meeting.')}
        footer={
          <Button variant="primary" onClick={() => setSettings(false)} data-autofocus="">
            {t('Done')}
          </Button>
        }
      >
        <DevicesPanel snap={snap} meeting={meeting} />
      </Dialog>
      {moderator && snap.code && (
        <InviteDialog open={inviting} onClose={() => setInviting(false)} code={snap.code} meeting={meeting} api={api} />
      )}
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
