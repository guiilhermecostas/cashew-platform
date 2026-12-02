import { Link, useLocation } from 'react-router-dom';
import { Icon } from '../../../components/ui';
import { formatNumber } from '../../../lib/format';
import { t, tc } from '../../../i18n';
import { ControlButton } from './MeetControls';
import { useMeeting } from './MeetingProvider';

/** While a call is on and the person is in another section of the console: a small bar to get back to it, mute, or hang up. */
export function MeetDock() {
  const { snap, meeting } = useMeeting();
  const here = useLocation().pathname.startsWith('/admin/meet');
  if (snap.phase !== 'live' || here) return null;
  const others = snap.participants.length;
  return (
    <div className="meet-dock" role="region" aria-label={t('Meeting in progress')}>
      <Link to={{ pathname: '/admin/meet', hash: snap.code ?? '' }} className="meet-dock-back">
        <Icon name="video" size={16} />
        <span>{tc('people in a meeting', 'In a meeting with {count}', { count: formatNumber(others) })}</span>
      </Link>
      <ControlButton
        icon={snap.mic ? 'mic' : 'mic-off'}
        label={snap.mic ? t('Turn off microphone') : t('Turn on microphone')}
        on={snap.mic}
        onClick={() => void meeting.toggleMic()}
      />
      <ControlButton icon="hang-up" label={t('Leave the meeting')} danger onClick={() => meeting.leave()} />
    </div>
  );
}
