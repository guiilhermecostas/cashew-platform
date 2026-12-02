import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { MEET_LIMITS, parseMeetCode } from '@cashew/shared';
import {
  Badge,
  Banner,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  EmptyState,
  Icon,
  Input,
  PageHeader,
  useToast,
} from '../../../components/ui';
import { isApiError } from '../../../lib/api';
import { formatNumber } from '../../../lib/format';
import { t, tc } from '../../../i18n';
import { useAdminTitle } from '../hooks';
import { useStaff } from '../session';
import { listOpenMeetings, OPEN_MEETINGS_KEY, startMeeting } from './api';
import { MeetCall } from './MeetCall';
import { MeetLobby } from './MeetLobby';
import { useMeeting } from './MeetingProvider';
import { endedText } from './texts';
import './meet.css';

const HOME = '/admin/meet';

/**
 * Meet (ADR-0038): video meetings between the people of the console. The code of a meeting is kept after the `#` of the address, so opening a link takes
 * the person to the lobby of that meeting. The call itself lives in the MeetingProvider above this page: leaving the page does not hang up.
 */
export function MeetPage() {
  useAdminTitle(t('Meet'));
  const { snap, meeting } = useMeeting();
  const { staff } = useStaff();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const code = parseMeetCode(hash);
  const name = staff?.name ?? '';
  const home = () => navigate(HOME, { replace: true });

  // An address with a meeting code opens that meeting's lobby (unless the person was just told that a meeting ended).
  useEffect(() => {
    if (code && snap.phase === 'home' && !snap.endedBy) meeting.openLobby(code);
  }, [code, snap.phase, snap.endedBy, meeting]);
  // A meeting that ended for the person: the address stops pointing at it.
  useEffect(() => {
    if (snap.endedBy && hash) navigate(HOME, { replace: true });
  }, [snap.endedBy, hash, navigate]);
  // The address went to another meeting (or nowhere) while a lobby was open.
  useEffect(() => {
    if (snap.phase === 'lobby' && snap.code && code !== snap.code) meeting.closeLobby();
  }, [code, snap.phase, snap.code, meeting]);

  if (snap.phase === 'live') return <MeetCall snap={snap} meeting={meeting} name={name} onLeft={home} />;
  if (snap.phase === 'lobby' || snap.phase === 'joining')
    return (
      <MeetLobby
        snap={snap}
        meeting={meeting}
        name={name}
        onBack={home} // the address no longer names the meeting, which closes the lobby (effect above)
      />
    );
  return (
    <MeetHome
      ended={snap.endedBy}
      onDismiss={() => meeting.dismissEnded()}
      onOpen={(c) => {
        meeting.dismissEnded();
        navigate({ pathname: HOME, hash: `#${c}` });
      }}
    />
  );
}

function MeetHome({
  ended,
  onDismiss,
  onOpen,
}: {
  ended: ReturnType<typeof useMeeting>['snap']['endedBy'];
  onDismiss: () => void;
  onOpen: (code: string) => void;
}) {
  const open = useQuery({ queryKey: OPEN_MEETINGS_KEY, queryFn: ({ signal }) => listOpenMeetings(signal), refetchInterval: 8000 });
  return (
    <>
      <PageHeader title={t('Meet')} subtitle={t('Video meetings for the people of this console. Start one, or join with a code.')} />
      {ended && (
        <Banner tone="info" onDismiss={onDismiss}>
          {endedText(ended)}
        </Banner>
      )}
      <div className="meet-home">
        <StartCard onStarted={onOpen} />
        <JoinCard onJoin={onOpen} />
        <Card className="meet-open">
          <CardHeader title={t('Open to the team')} subtitle={t('Meetings someone chose to show here. Anyone in the console can join.')} />
          <CardBody>
            {open.isError ? (
              <p className="muted">{t('Could not load the open meetings.')}</p>
            ) : open.data && open.data.data.length === 0 ? (
              <EmptyState
                icon={null}
                title={t('No open meetings')}
                description={t('When someone starts one for the team, it shows up here.')}
              />
            ) : (
              <ul className="meet-list">
                {open.data?.data.map((r) => (
                  <li key={r.code}>
                    <div>
                      <b>{r.title || t('Team meeting')}</b>
                      <div className="muted small">
                        {t('Started by {name}', { name: r.host })} · {r.names.join(', ') || t('Nobody yet')}
                      </div>
                    </div>
                    <Badge tone={r.full ? 'warn' : 'good'} dot>
                      {r.full ? t('Full') : tc('people in a meeting', '{count} in it', { count: formatNumber(r.participants) })}
                    </Badge>
                    <Button size="sm" disabled={r.full} onClick={() => onOpen(r.code)}>
                      {t('Join')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}

function StartCard({ onStarted }: { onStarted: (code: string) => void }) {
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [listed, setListed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const room = await startMeeting({ title: title.trim(), listed });
      onStarted(room.code);
    } catch (err) {
      const message = isApiError(err) ? err.message : t('We could not start the meeting. Try again.');
      setError(message);
      toast({ tone: 'bad', title: message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card as="section" className="meet-start">
      <CardHeader title={t('Start a meeting')} subtitle={t('You get a link to share. People join from this console.')} />
      <CardBody>
        <form onSubmit={(e) => void submit(e)} noValidate className="stack">
          <Input
            label={t('Title (optional)')}
            value={title}
            maxLength={MEET_LIMITS.titleMax}
            onChange={(e) => setTitle(e.target.value)}
            autoComplete="off"
            error={error ?? undefined}
          />
          <Checkbox
            label={t('Show it to the whole team')}
            hint={t('It appears under “Open to the team” and anyone can join without the code.')}
            checked={listed}
            onChange={(e) => setListed(e.target.checked)}
          />
          <div>
            <Button type="submit" variant="primary" loading={busy} loadingLabel={t('Starting…')} leftIcon={<Icon name="video" />}>
              {t('Start a meeting')}
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

function JoinCard({ onJoin }: { onJoin: (code: string) => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const code = parseMeetCode(value);
    if (!code) return setError(t('That is not a meeting code. It looks like abcd-efgh-jkmn-pqrs.'));
    onJoin(code);
  };
  return (
    <Card as="section" className="meet-join">
      <CardHeader title={t('Join with a code')} subtitle={t('Paste the code or the whole link.')} />
      <CardBody>
        <form onSubmit={submit} noValidate className="stack">
          <Input
            label={t('Meeting code or link')}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            autoComplete="off"
            spellCheck={false}
            error={error ?? undefined}
          />
          <div>
            <Button type="submit">{t('Continue')}</Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
