import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MEET_LIMITS, type MeetChatMessage } from '@cashew/shared';
import { Button } from '../../components/ui';
import { dateFormatter } from '../../lib/format';
import { t } from '../../i18n';
import type { MeetingController, MeetingSnapshot } from './controller';
import { MY_LOCK_NOTE } from './texts';
import { MeetIcon } from './MeetIcon';

/**
 * The chat of the meeting. Lines of plain text, shown as text (never as markup), the latest 100, kept only while the meeting lasts. When an administrator locks
 * somebody's chat the box is disabled with the reason, and the server refuses the message too (the lock is not only a disabled button).
 */
export function ChatPanel({ snap, meeting, selfId }: { snap: MeetingSnapshot; meeting: MeetingController; selfId: string | null }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const log = useRef<HTMLOListElement>(null);
  const locked = snap.myLocks.includes('chat');

  // Opening the panel reads everything; a new line keeps the latest one in view.
  useEffect(() => {
    meeting.setChatOpen(true);
    return () => meeting.setChatOpen(false);
  }, [meeting]);
  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [snap.chat.length]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const line = text.trim();
    if (!line || locked || sending) return;
    setSending(true);
    setError(null);
    const problem = await meeting.sendChat(line);
    setSending(false);
    if (problem) setError(problem);
    else setText('');
  };

  return (
    <section className="meet-panel" aria-label={t('Chat')}>
      <ol className="meet-chat-log" ref={log} role="log" aria-live="polite" aria-relevant="additions">
        {snap.chat.length === 0 && <li className="muted meet-chat-empty">{t('No messages yet. Say hello.')}</li>}
        {snap.chat.map((m) => (
          <ChatLine key={m.id} m={m} mine={m.from === selfId} />
        ))}
      </ol>
      <form className="meet-chat-form" onSubmit={(e) => void send(e)} noValidate>
        {locked && (
          <p className="meet-lock-note" role="status">
            <MeetIcon name="lock" size={14} /> {t(MY_LOCK_NOTE.chat)}
          </p>
        )}
        {error && (
          <p className="meet-chat-error" role="alert">
            {error}
          </p>
        )}
        <div className="meet-chat-row">
          <input
            className="control"
            value={text}
            maxLength={MEET_LIMITS.chatMax}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('Write a message')}
            aria-label={t('Write a message')}
            autoComplete="off"
            disabled={locked}
          />
          <Button
            type="submit"
            variant="primary"
            iconOnly
            aria-label={t('Send message')}
            disabled={locked || !text.trim()}
            loading={sending}
          >
            <MeetIcon name="arrow" />
          </Button>
        </div>
      </form>
    </section>
  );
}

function ChatLine({ m, mine }: { m: MeetChatMessage; mine: boolean }) {
  return (
    <li className="meet-chat-line" data-mine={mine || undefined}>
      <div className="meet-chat-meta">
        <b>{mine ? t('You') : m.name}</b>
        <time dateTime={m.at}>{dateFormatter({ hour: '2-digit', minute: '2-digit' }).format(new Date(m.at))}</time>
      </div>
      {/* Text, never markup: React escapes it, and nothing here turns a link into a link. */}
      <p>{m.text}</p>
    </li>
  );
}
