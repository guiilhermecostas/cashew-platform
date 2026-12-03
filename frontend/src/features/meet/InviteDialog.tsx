import { useEffect, useState } from 'react';
import { MEET_LIMITS, type MeetInviteeDto } from '@cashew/shared';
import { Banner, Button, Dialog, Input } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { t, tc } from '../../i18n';
import type { MeetApi } from './api';
import type { MeetingController } from './controller';
import { CopyLink } from './CopyLink';
import { MeetIcon } from './MeetIcon';

/**
 * Bringing platform users into the meeting (an administrator only). They get a link that opens THIS meeting and nothing else of their account, and they
 * see nothing of the console. Named people are e-mailed; "everybody" opens the meeting to any signed-in user and puts a notice in every dashboard.
 */
export function InviteDialog({
  open,
  onClose,
  code,
  meeting,
  api,
}: {
  open: boolean;
  onClose: () => void;
  code: string;
  meeting: MeetingController;
  api: MeetApi;
}) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<MeetInviteeDto[]>([]);
  const [chosen, setChosen] = useState<Map<string, MeetInviteeDto>>(new Map());
  const [searchError, setSearchError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);

  useEffect(() => {
    if (!open) return;
    const text = q.trim();
    if (text.length < 2) {
      setFound([]);
      setSearchError(null);
      return;
    }
    const ctrl = new AbortController();
    const id = setTimeout(() => {
      api
        .invitees(text, ctrl.signal)
        .then((r) => (setFound(r.data), setSearchError(null)))
        .catch((e) => {
          if ((e as Error)?.name !== 'AbortError') setSearchError(isApiError(e) ? e.message : t('The search did not work. Try again.'));
        });
    }, 300); // a pause in typing, not a request per key
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [q, open, api]);

  const toggle = (p: MeetInviteeDto) =>
    setChosen((m) => {
      const next = new Map(m);
      if (next.has(p.userId)) next.delete(p.userId);
      else if (next.size < MEET_LIMITS.maxInvitesPerRequest) next.set(p.userId, p);
      return next;
    });

  const sendNamed = async () => {
    setBusy(true);
    setResult(null);
    const r = await meeting.invite({ userIds: [...chosen.keys()] });
    setBusy(false);
    if ('error' in r) return setResult({ tone: 'bad', text: r.error });
    setChosen(new Map());
    setResult({
      tone: 'good',
      text:
        r.done.invited === 0
          ? t('They were already invited.')
          : tc('invitations sent', '{count} invited. Each person got an e-mail with the link.', { count: String(r.done.emailed) }),
    });
  };
  const sendAll = async () => {
    setBusy(true);
    setResult(null);
    const r = await meeting.invite({ all: true });
    setBusy(false);
    setConfirmAll(false);
    setResult(
      'error' in r
        ? { tone: 'bad', text: r.error }
        : { tone: 'good', text: t('Everybody who is signed in can join now. A notice is in every dashboard.') },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('Invite people')}
      description={t('They join this meeting only. They get no access to the console.')}
      wide
    >
      <div className="stack">
        <CopyLink code={code} />
        <Input
          label={t('Find a user by name or e-mail')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          error={searchError ?? undefined}
        />
        {found.length > 0 && (
          <ul className="meet-invitees" aria-label={t('Search results')}>
            {found.map((p) => (
              <li key={p.userId}>
                <label>
                  <input type="checkbox" checked={chosen.has(p.userId)} onChange={() => toggle(p)} />
                  <span>
                    <b>{p.name}</b>
                    <span className="muted small"> {p.email}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {chosen.size > 0 && (
          <div className="meet-chosen" aria-label={t('Chosen')}>
            {[...chosen.values()].map((p) => (
              <button
                key={p.userId}
                type="button"
                className="meet-chip"
                onClick={() => toggle(p)}
                aria-label={t('Remove {name}', { name: p.name })}
              >
                {p.name} <MeetIcon name="close" size={12} />
              </button>
            ))}
          </div>
        )}
        <div>
          <Button
            variant="primary"
            loading={busy}
            disabled={chosen.size === 0}
            onClick={() => void sendNamed()}
            leftIcon={<MeetIcon name="mail" />}
          >
            {tc('send invitations', 'Send {count} invitation(s)', { count: String(chosen.size) })}
          </Button>
        </div>
        <hr className="meet-rule" />
        {confirmAll ? (
          <Banner tone="warn" title={t('Invite every user of the platform?')}>
            {t(
              'Anyone who is signed in to Cash.ew will be able to join with the link, and every dashboard gets a notice. You can lock their microphones, cameras, screens and chat afterwards.',
            )}
            <div className="row wrap" style={{ marginTop: 8 }}>
              <Button variant="primary" size="sm" loading={busy} onClick={() => void sendAll()}>
                {t('Yes, invite everybody')}
              </Button>
              <Button size="sm" onClick={() => setConfirmAll(false)}>
                {t('Cancel')}
              </Button>
            </div>
          </Banner>
        ) : (
          <div>
            <Button leftIcon={<MeetIcon name="users" />} onClick={() => setConfirmAll(true)}>
              {t('Invite every user')}
            </Button>
          </div>
        )}
        {result && (
          <Banner tone={result.tone} role={result.tone === 'bad' ? 'alert' : 'status'}>
            {result.text}
          </Banner>
        )}
      </div>
    </Dialog>
  );
}
