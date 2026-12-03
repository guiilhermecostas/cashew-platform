import { useEffect, useRef } from 'react';
import { Avatar, Icon } from '../../../components/ui';
import { t } from '../../../i18n';
import type { MeetState } from '@cashew/shared';

/**
 * One person's picture. The element is always silent: voices are played by the provider (so they continue when this page is not on screen), and the
 * person's own picture must never be played back to them. A person with the camera off is a name and their initials.
 */
export interface TileProps {
  name: string;
  stream: MediaStream | null;
  state: MeetState;
  self?: boolean;
  /** Only for the others: how the connection to them is. */
  connection?: 'connecting' | 'connected' | 'failed';
}

export function VideoTile({ name, stream, state, self = false, connection = 'connected' }: TileProps) {
  const el = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = el.current;
    if (v && v.srcObject !== stream) v.srcObject = stream;
  }, [stream]);
  const shows = !!stream && (state.video || state.screen);
  const label = self ? t('{name} (you)', { name }) : name;
  return (
    <div className="meet-tile" data-self={self || undefined} data-screen={state.screen || undefined} data-muted={!state.audio || undefined}>
      <video
        ref={el}
        autoPlay
        playsInline
        muted
        hidden={!shows}
        className={self && !state.screen ? 'meet-mirror' : undefined}
        aria-label={label}
      />
      {!shows && (
        <div className="meet-avatar" aria-hidden="true">
          <Avatar name={name} size="lg" src={null} />
        </div>
      )}
      {connection !== 'connected' && (
        <div className="meet-status" role="status">
          {connection === 'failed' ? t('Could not connect to {name}', { name }) : t('Connecting…')}
        </div>
      )}
      <div className="meet-name">
        {!state.audio && <Icon name="mic-off" size={14} aria-label={t('Microphone off')} />}
        <span>{label}</span>
        {state.screen && <Icon name="screen" size={14} aria-label={t('Sharing their screen')} />}
      </div>
    </div>
  );
}
