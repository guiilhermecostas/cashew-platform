import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MEET_LIMITS, parseMeetCode } from '@cashew/shared';
import { Badge, Banner, Button, Card, CardBody, CardHeader, Checkbox, EmptyState, Input, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatNumber } from '../../lib/format';
import { t, tc } from '../../i18n';
import { INVITATIONS_KEY, OPEN_MEETINGS_KEY, type MeetApi } from './api';
import type { EndReason } from './controller';
import { endedText } from './texts';
import { MeetIcon } from './MeetIcon';

/**
 * The start of the meeting page. A member of the console starts a meeting, joins one with a code and sees the ones opened to the team; an invited platform
 * user sees the meetings they were invited to and can join one with a code. Nothing else of either side's account is on this page.
 */
export function MeetHome({
  api,
  ended,
  onDismiss,
  onOpen,
}: {
  api: MeetApi;
  ended: EndReason | null;
  onDismiss: () => void;
  onOpen: (code: string) => void;
}) {
  const staff = api.door === 'staff';
  return (
    <div className="meet-home-wrap">
      <header className="meet-intro">
        <h1>{t('Meet')}</h1>
        <p className="muted">
          {staff
            ? t('Video meetings for your team. Start one, or join with a code.')
            : t('The meetings you were invited to. You can also join with a code.')}
        </p>
      </header>
      {ended && (
        <Banner tone="info" onDismiss={onDismiss}>
          {endedText(ended)}
        </Banner>
      )}
      <div className="meet-home">
        {staff ? <StartCard api={api} onStarted={onOpen} /> : <Invitations api={api} onOpen={onOpen} />}
        <JoinCard onJoin={onOpen} />
        {staff && <OpenToTheTeam api={api} onOpen={onOpen} />}
      </div>
    </div>
  );
}

function OpenToTheTeam({ api, onOpen }: { api: MeetApi; onOpen: (code: string) => void }) {
  const open = useQuery({ queryKey: OPEN_MEETINGS_KEY, queryFn: ({ signal }) => api.listOpen(signal), refetchInterval: 8000 });
  return (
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
  );
}

function Invitations({ api, onOpen }: { api: MeetApi; onOpen: (code: string) => void }) {
  const inv = useQuery({ queryKey: INVITATIONS_KEY, queryFn: ({ signal }) => api.invitations(signal), refetchInterval: 10_000 });
  return (
    <Card as="section" className="meet-start">
      <CardHeader title={t('Your invitations')} subtitle={t('Meetings someone from Cash.ew invited you to.')} />
      <CardBody>
        {inv.isError ? (
          <p className="muted">{t('Could not load your invitations.')}</p>
        ) : inv.data && inv.data.data.length === 0 ? (
          <EmptyState
            icon={null}
            title={t('No invitations right now')}
            description={t('When you are invited to a meeting it shows up here, and in your e-mail.')}
          />
        ) : (
          <ul className="meet-list">
            {inv.data?.data.map((r) => (
              <li key={r.code}>
                <div>
                  <b>{r.title || t('Team meeting')}</b>
                  <div className="muted small">{t('Started by {name}', { name: r.host })}</div>
                </div>
                <span />
                <Button size="sm" variant="primary" onClick={() => onOpen(r.code)}>
                  {t('Join')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function StartCard({ api, onStarted }: { api: MeetApi; onStarted: (code: string) => void }) {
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
      onStarted((await api.start({ title: title.trim(), listed })).code);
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
      <CardHeader title={t('Start a meeting')} subtitle={t('You get a link to share. Administrators can also invite platform users.')} />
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
            <Button type="submit" variant="primary" loading={busy} loadingLabel={t('Starting…')} leftIcon={<MeetIcon name="video" />}>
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
