import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { MEET_FILE_TYPES, MEET_LIMITS, meetFileType, type MeetChatMessage } from '@cashew/shared';
import { Button } from '../../components/ui';
import { dateFormatter, formatNumber } from '../../lib/format';
import { t } from '../../i18n';
import type { MeetingController, MeetingSnapshot } from './controller';
import { FILE_REFUSED, MY_LOCK_NOTE } from './texts';
import { MeetIcon } from './MeetIcon';

/**
 * The chat of the meeting. Lines of plain text, shown as text (never as markup), the latest 100, kept only while the meeting lasts. When an administrator locks
 * somebody's chat the box is disabled with the reason, and the server refuses the message too (the lock is not only a disabled button).
 *
 * Files (ADR-0043): an administrator, or somebody an administrator allowed, sees a paperclip. The page checks the kind and the size first only to save a
 * pointless upload; the server decides (name, content, size, permission). A shared file shows as a card with a Download button: it is only ever saved to the
 * device, never opened in the page.
 */
const ACCEPT = MEET_FILE_TYPES.map((x) => `.${x}`).join(',');
/** 1.5 MB, 800 KB: the size a person reads. */
const sizeText = (bytes: number): string =>
  bytes >= 1024 * 1024
    ? `${formatNumber(Math.round((bytes / 1024 / 1024) * 10) / 10)} MB`
    : `${formatNumber(Math.max(1, Math.round(bytes / 1024)))} KB`;

export function ChatPanel({ snap, meeting, selfId }: { snap: MeetingSnapshot; meeting: MeetingController; selfId: string | null }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  /** 0 to 1 while a file is on its way, null when none is. */
  const [uploading, setUploading] = useState<number | null>(null);
  const log = useRef<HTMLOListElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const locked = snap.myLocks.includes('chat');
  const mayShare = !!snap.self?.canUpload && !locked;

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

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same file can be picked again
    if (!file || uploading !== null) return;
    setError(null);
    if (file.size === 0) return setError(t(FILE_REFUSED.empty));
    if (file.size > MEET_LIMITS.fileMaxBytes)
      return setError(t(FILE_REFUSED.big, { size: String(MEET_LIMITS.fileMaxBytes / 1024 / 1024) }));
    if (!meetFileType(file.name)) return setError(t(FILE_REFUSED.kind));
    setUploading(0);
    const problem = await meeting.shareFile(file, setUploading);
    setUploading(null);
    if (problem) setError(problem);
  };

  return (
    <section className="meet-panel" aria-label={t('Chat')}>
      <ol className="meet-chat-log" ref={log} role="log" aria-live="polite" aria-relevant="additions">
        {snap.chat.length === 0 && <li className="muted meet-chat-empty">{t('No messages yet. Say hello.')}</li>}
        {snap.chat.map((m) => (
          <ChatLine key={m.id} m={m} mine={m.from === selfId} onError={setError} meeting={meeting} />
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
        {uploading !== null && (
          <div className="meet-upload" role="status">
            <span>{t('Sending the file… {percent}%', { percent: String(Math.round(uploading * 100)) })}</span>
            <progress max={1} value={uploading} aria-label={t('Sending the file')} />
          </div>
        )}
        <div className="meet-chat-row">
          {mayShare && (
            <>
              <input ref={picker} type="file" accept={ACCEPT} hidden onChange={(e) => void pick(e)} data-testid="meet-file-input" />
              <Button
                type="button"
                iconOnly
                aria-label={t('Share a file')}
                title={t('Share a file')}
                disabled={uploading !== null}
                onClick={() => picker.current?.click()}
              >
                <MeetIcon name="paperclip" />
              </Button>
            </>
          )}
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

function ChatLine({
  m,
  mine,
  meeting,
  onError,
}: {
  m: MeetChatMessage;
  mine: boolean;
  meeting: MeetingController;
  onError: (problem: string | null) => void;
}) {
  const [saving, setSaving] = useState(false);
  const save = async (file: NonNullable<MeetChatMessage['file']>) => {
    setSaving(true);
    onError(null);
    const problem = await meeting.downloadFile({ id: file.id, name: file.name });
    setSaving(false);
    if (problem) onError(problem);
  };
  return (
    <li className="meet-chat-line" data-mine={mine || undefined}>
      <div className="meet-chat-meta">
        <b>{mine ? t('You') : m.name}</b>
        <time dateTime={m.at}>{dateFormatter({ hour: '2-digit', minute: '2-digit' }).format(new Date(m.at))}</time>
      </div>
      {/* Text, never markup: React escapes it, and nothing here turns a link into a link. */}
      {m.text && <p>{m.text}</p>}
      {m.file && (
        <div className="meet-file">
          <MeetIcon name="file" size={20} />
          <div className="meet-file-info">
            <span className="meet-file-name" title={m.file.name}>
              {m.file.name}
            </span>
            <span className="muted small">{sizeText(m.file.size)}</span>
          </div>
          <Button
            size="sm"
            iconOnly
            aria-label={t('Download {name}', { name: m.file.name })}
            title={t('Download')}
            loading={saving}
            onClick={() => void save(m.file!)}
          >
            <MeetIcon name="download" />
          </Button>
        </div>
      )}
    </li>
  );
}
