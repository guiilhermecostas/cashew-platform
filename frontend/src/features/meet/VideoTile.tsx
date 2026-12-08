import { useEffect, useRef } from 'react';
import { Avatar } from '../../components/ui';
import { t } from '../../i18n';
import type { MeetState } from '@cashew/shared';
import { MeetIcon } from './MeetIcon';
import { useFullscreen } from './useFullscreen';

/**
 * One person's picture. The element is always silent: voices are played by the provider (so they continue when this page is not on screen), and the
 * person's own picture must never be played back to them. A person with the camera off is a name and their initials.
 *
 * The button in the corner (or a double click) puts the picture, camera or shared screen, on the whole screen; Escape or the same button comes back. It is
 * always in the page for a keyboard and a touch screen, and appears on hover or focus for a mouse.
 */
export interface TileProps {
  name: string;
  stream: MediaStream | null;
  state: MeetState;
  self?: boolean;
  /** Only for the others: how the connection to them is. */
  connection?: 'connecting' | 'connected' | 'failed';
  /** Something of theirs is locked by an administrator. */
  locked?: boolean;
  /** A platform user invited to the meeting, or somebody with full access: a small label next to the name. */
  role?: 'guest' | 'admin' | null;
}

export function VideoTile({ name, stream, state, self = false, connection = 'connected', locked = false, role = null }: TileProps) {
  const el = useRef<HTMLVideoElement>(null);
  const tile = useRef<HTMLDivElement>(null);
  const { active: maximized, toggle } = useFullscreen(tile);
  useEffect(() => {
    const v = el.current;
    if (v && v.srcObject !== stream) v.srcObject = stream;
  }, [stream]);
  const shows = !!stream && (state.video || state.screen);
  const label = self ? t('{name} (you)', { name }) : name;
  return (
    <div
      ref={tile}
      className="meet-tile"
      data-self={self || undefined}
      data-screen={state.screen || undefined}
      data-muted={!state.audio || undefined}
      data-maximized={maximized || undefined}
      onDoubleClick={toggle}
    >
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
      <button
        type="button"
        className="meet-tile-max"
        aria-pressed={maximized}
        aria-label={maximized ? t('Exit full screen') : t('Full screen: {name}', { name: label })}
        title={maximized ? t('Exit full screen') : t('Full screen')}
        onClick={toggle}
      >
        <MeetIcon name={maximized ? 'minimize' : 'maximize'} size={18} />
      </button>
      <div className="meet-name">
        {!state.audio && <MeetIcon name="mic-off" size={14} aria-label={t('Microphone off')} />}
        <span>{label}</span>
        {role && <span className="meet-role">{role === 'guest' ? t('Guest') : t('Admin')}</span>}
        {locked && <MeetIcon name="lock" size={14} aria-label={t('Locked by an administrator')} />}
        {state.screen && <MeetIcon name="screen" size={14} aria-label={t('Sharing their screen')} />}
      </div>
    </div>
  );
}
