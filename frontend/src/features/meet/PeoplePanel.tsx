import { useState } from 'react';
import { MEET_CAPS, type MeetCap } from '@cashew/shared';
import { Badge } from '../../components/ui';
import { t } from '../../i18n';
import type { MeetingController, MeetingSnapshot, Participant } from './controller';
import { ALL_LOCK, CAP_LABEL, PERSON_LOCK } from './texts';
import { MeetIcon, type MeetIconName } from './MeetIcon';

const CAP_ICON: Record<MeetCap, [on: MeetIconName, off: MeetIconName]> = {
  audio: ['mic', 'mic-off'],
  video: ['video', 'video-off'],
  screen: ['screen', 'screen'],
  chat: ['chat', 'chat'],
};

/**
 * Who is in the meeting. An administrator also sees the locks: one switch per thing for everybody, and the same four for each person. A lock is the
 * administrator's alone to lift (the locked person has no switch), and it holds for the person even if they leave and come back.
 */
export function PeoplePanel({ snap, meeting, name }: { snap: MeetingSnapshot; meeting: MeetingController; name: string }) {
  const moderator = !!snap.self?.moderator;
  const [error, setError] = useState<string | null>(null);
  const lock = async (target: 'all' | string, cap: MeetCap, locked: boolean) => {
    setError(await meeting.lock(target, [cap], locked));
  };
  const allowFiles = async (target: string, allowed: boolean) => {
    setError(await meeting.allowFiles(target, allowed));
  };
  return (
    <section className="meet-panel" aria-label={t('People')}>
      {moderator && (
        <div className="meet-locks" role="group" aria-label={t('Lock for everybody')}>
          <p className="muted small">{t('Lock for everybody. Administrators are never locked, and only an administrator can unlock.')}</p>
          <div className="meet-lock-row">
            {MEET_CAPS.map((cap) => {
              const on = snap.locks.all.includes(cap);
              return (
                <button
                  key={cap}
                  type="button"
                  className="meet-lock-btn"
                  aria-pressed={on}
                  aria-label={t(ALL_LOCK[cap][on ? 1 : 0])}
                  title={t(ALL_LOCK[cap][on ? 1 : 0])}
                  onClick={() => void lock('all', cap, !on)}
                >
                  <MeetIcon name={CAP_ICON[cap][on ? 1 : 0]} size={16} />
                  <span>{t(CAP_LABEL[cap])}</span>
                  {on && <MeetIcon name="lock" size={12} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {error && (
        <p className="meet-chat-error" role="alert">
          {error}
        </p>
      )}
      <ul className="meet-people">
        <li>
          <Who name={t('{name} (you)', { name })} kind={snap.self?.kind ?? 'staff'} moderator={moderator} />
        </li>
        {snap.participants.map((p) => (
          <li key={p.peerId}>
            <Who name={p.name} kind={p.kind} moderator={p.moderator} state={p} />
            {moderator && !p.moderator && <PersonLocks p={p} lock={lock} allowFiles={allowFiles} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Who({ name, kind, moderator, state }: { name: string; kind: 'staff' | 'guest'; moderator: boolean; state?: Participant }) {
  return (
    <div className="meet-who">
      <span className="meet-who-name">{name}</span>
      {moderator ? <Badge tone="brand">{t('Admin')}</Badge> : kind === 'guest' ? <Badge>{t('Guest')}</Badge> : null}
      {state && !state.state.audio && <MeetIcon name="mic-off" size={14} aria-label={t('Microphone off')} />}
    </div>
  );
}

function PersonLocks({
  p,
  lock,
  allowFiles,
}: {
  p: Participant;
  lock: (target: string, cap: MeetCap, locked: boolean) => Promise<void>;
  allowFiles: (target: string, allowed: boolean) => Promise<void>;
}) {
  const filesLabel = p.canUpload
    ? t('Stop {name} from sharing files', { name: p.name })
    : t('Allow {name} to share files', { name: p.name });
  return (
    <div className="meet-lock-row meet-lock-row--person" role="group" aria-label={t('Locks for {name}', { name: p.name })}>
      {MEET_CAPS.map((cap) => {
        const on = p.locked.includes(cap);
        const label = t(PERSON_LOCK[cap][on ? 1 : 0], { name: p.name });
        return (
          <button
            key={cap}
            type="button"
            className="meet-lock-btn meet-lock-btn--icon"
            aria-pressed={on}
            aria-label={label}
            title={label}
            onClick={() => void lock(p.peerId, cap, !on)}
          >
            <MeetIcon name={CAP_ICON[cap][on ? 1 : 0]} size={15} />
          </button>
        );
      })}
      <button
        type="button"
        className="meet-lock-btn meet-lock-btn--icon"
        aria-pressed={p.canUpload}
        aria-label={filesLabel}
        title={filesLabel}
        onClick={() => void allowFiles(p.peerId, !p.canUpload)}
      >
        <MeetIcon name="paperclip" size={15} />
      </button>
    </div>
  );
}
