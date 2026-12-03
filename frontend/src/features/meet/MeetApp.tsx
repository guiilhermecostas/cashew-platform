import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { parseMeetCode } from '@cashew/shared';
import { LOGO_SRC } from '../../assets/brand';
import { Badge, Banner, LinkButton, PageSpinner } from '../../components/ui';
import { AdminTexts, t } from '../../i18n';
import { useDocumentTitle } from '../../lib/hooks';
import { meetApiFor, type MeetDoor } from './api';
import { defaultDeps, MeetingController } from './controller';
import { MeetCall } from './MeetCall';
import { MeetHome } from './MeetHome';
import { MeetLobby } from './MeetLobby';
import { useMeetIdentity } from './useMeetDoor';
import './meet.css';

const HOME = '/meet';

/**
 * The meeting page (`/meet`, ADR-0038, ADR-0039). Its own page, opened in its own tab, for a member of the console and for an invited platform user alike: it
 * has no menu, no link to the console and nothing of the account behind it. The tab keeps the person's session alive for as long as the call lasts (the
 * heartbeat), so the console in another tab never has to be kept open for it. The code of a meeting is kept after the `#` of the address.
 */
export default function MeetApp() {
  return (
    <AdminTexts>
      <MeetShell />
    </AdminTexts>
  );
}

/** Keeps the page out of search engines while it is on screen. */
function useNoIndex() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}

function MeetShell() {
  useDocumentTitle(t('Meet'));
  useNoIndex();
  const identity = useMeetIdentity();
  return (
    <div className="meet-app">
      <header className="meet-app-head">
        <span className="meet-app-brand">
          <img src={LOGO_SRC} width={28} height={28} alt="" />
          <span>
            Cash<i>.</i>ew
          </span>
          <span className="muted">· {t('Meet')}</span>
        </span>
        {identity.status === 'ready' && (
          <span className="meet-app-who">
            <span>{identity.name}</span>
            <Badge tone={identity.door === 'staff' ? 'brand' : 'neutral'}>{identity.door === 'staff' ? t('Team') : t('Guest')}</Badge>
          </span>
        )}
      </header>
      <main id="main" className="meet-app-main">
        {identity.status === 'loading' && <PageSpinner label={t('Loading…')} />}
        {identity.status === 'anonymous' && <SignInNeeded mustChangePassword={identity.mustChangePassword} />}
        {identity.status === 'ready' && <MeetSpace door={identity.door} name={identity.name} />}
      </main>
    </div>
  );
}

/** Nobody is signed in: the way back to this very meeting after signing in, by whichever door the person has. */
function SignInNeeded({ mustChangePassword }: { mustChangePassword: boolean }) {
  const { hash } = useLocation();
  const code = parseMeetCode(hash);
  const next = encodeURIComponent(`${HOME}${code ? `#${code}` : ''}`);
  return (
    <div className="meet-signin">
      <h1>{t('Sign in to join')}</h1>
      <p className="muted">
        {t('Meetings are for members of the Cash.ew team and for people they invite. Sign in with your own account.')}
      </p>
      {mustChangePassword && <Banner tone="warn">{t('Your console account needs a new password first.')}</Banner>}
      <div className="row wrap">
        <LinkButton variant="primary" to={`/login?next=${next}`}>
          {t('I have a Cash.ew account')}
        </LinkButton>
        <LinkButton to={`/admin/login?next=${next}`}>{t('I am on the team')}</LinkButton>
      </div>
    </div>
  );
}

function MeetSpace({ door, name }: { door: MeetDoor; name: string }) {
  const api = useMemo(() => meetApiFor(door), [door]);
  const meeting = useMemo(() => new MeetingController(defaultDeps(api)), [api]);
  const snap = useSyncExternalStore(meeting.subscribe, meeting.getSnapshot);
  const navigate = useNavigate();
  const { hash } = useLocation();
  const code = parseMeetCode(hash);
  const home = () => navigate(HOME, { replace: true });

  useEffect(() => {
    const hidden = () => meeting.pageHidden();
    // Closing the tab while in a call: leave at once, and ask first (a stray Cmd+W would end the call).
    const warn = (e: BeforeUnloadEvent) => {
      if (meeting.getSnapshot().phase !== 'live') return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('pagehide', hidden);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('pagehide', hidden);
      window.removeEventListener('beforeunload', warn);
      meeting.dispose();
    };
  }, [meeting]);

  // An address with a meeting code opens that meeting's lobby, except the meeting the person was just told has ended (a link to ANOTHER one opens normally).
  useEffect(() => {
    if (code && snap.phase === 'home' && code !== snap.endedCode) meeting.openLobby(code);
  }, [code, snap.phase, snap.endedCode, meeting]);
  // The meeting that ended for the person: the address stops pointing at it.
  useEffect(() => {
    if (snap.endedBy && code && code === snap.endedCode) navigate(HOME, { replace: true });
  }, [snap.endedBy, snap.endedCode, code, navigate]);
  // The address went to another meeting (or nowhere) while a lobby was open: the lobby closes.
  useEffect(() => {
    if (snap.phase === 'lobby' && snap.code && code !== snap.code) meeting.closeLobby();
  }, [code, snap.phase, snap.code, meeting]);

  if (snap.phase === 'live') return <MeetCall snap={snap} meeting={meeting} api={api} name={name} onLeft={home} />;
  if (snap.phase === 'lobby' || snap.phase === 'joining') return <MeetLobby snap={snap} meeting={meeting} name={name} onBack={home} />;
  return (
    <MeetHome
      api={api}
      ended={snap.endedBy}
      onDismiss={() => meeting.dismissEnded()}
      onOpen={(c) => {
        meeting.dismissEnded();
        navigate({ pathname: HOME, hash: `#${c}` });
      }}
    />
  );
}
