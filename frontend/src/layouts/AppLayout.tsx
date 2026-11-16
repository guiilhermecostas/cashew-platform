import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { AccountBlockedNotice } from '../components/AccountBlockedNotice';
import { SkipLink } from '../components/SkipLink';
import {
  Avatar,
  Banner,
  Button,
  Icon,
  LinkButton,
  Menu,
  MenuHeader,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Tooltip,
  useToast,
  type IconName,
} from '../components/ui';
import { post, isApiError } from '../lib/api';
import { useMediaQuery, usePersistentState } from '../lib/hooks';
import { useAccess, type Need } from '../lib/access';
import { useMode } from '../lib/mode';
import { beginShellAnimation } from '../lib/shell';
import { useAuthedSession } from '../lib/session';
import { useTheme } from '../lib/theme';
import { NotificationsBell } from '../features/notifications/NotificationsBell';
import { prefetchLikelyRoutes, prefetchRoute } from '../app/lazyRoutes';

/** `need`: what the person's role must include for the entry to be shown (the same rule guards the page itself: see app/router.tsx). */
export const NAV: Array<{ label: string; items: Array<{ to: string; label: string; icon: IconName; need?: Need }> }> = [
  {
    label: 'Main menu',
    items: [
      { to: '/home', label: 'Dashboard', icon: 'home' },
      { to: '/payments', label: 'Payments', icon: 'payments', need: 'payments:read' },
      { to: '/balances', label: 'Balances', icon: 'balances', need: 'balances:read' },
      { to: '/kpi', label: 'KPI', icon: 'kpi', need: 'reports:read' },
    ],
  },
  {
    label: 'Integration',
    items: [{ to: '/developers', label: 'Developers', icon: 'developers', need: ['api_keys:manage', 'webhooks:read'] }],
  },
  { label: 'Others', items: [{ to: '/settings', label: 'Settings', icon: 'settings' }] },
];
const TITLES: Array<[string, string]> = [
  ['/home', 'Dashboard'],
  ['/payments', 'Payments'],
  ['/balances', 'Balances'],
  ['/kpi', 'KPI'],
  ['/developers', 'Developers'],
  ['/settings', 'Settings'],
  ['/onboarding', 'Verification'],
];
const pageTitle = (path: string) => TITLES.find(([p]) => path === p || path.startsWith(`${p}/`))?.[1] ?? 'Cash.ew';

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  const { can } = useAccess();
  return (
    <nav aria-label="Main" className="nav">
      {NAV.map((g) => ({ ...g, items: g.items.filter((n) => !n.need || can(n.need)) }))
        .filter((g) => g.items.length > 0)
        .map((g) => (
          <div key={g.label} role="group" aria-label={g.label} className="nav-group">
            <div className="nav-sec" aria-hidden="true">
              {g.label}
            </div>
            {g.items.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                onClick={onNavigate}
                // the page's code starts downloading before the click: the transition does not wait for the network
                onPointerEnter={() => prefetchRoute(n.to)}
                onFocus={() => prefetchRoute(n.to)}
                onTouchStart={() => prefetchRoute(n.to)}
                className={({ isActive }) => (isActive ? 'nav-link on' : 'nav-link')}
              >
                <Icon name={n.icon} size={18} />
                <span>{n.label}</span>
              </NavLink>
            ))}
          </div>
        ))}
    </nav>
  );
}

function ModeSwitch() {
  const { mode, setMode, liveEnabled } = useMode();
  const live = (
    <button
      type="button"
      role="radio"
      aria-checked={mode === 'live'}
      aria-disabled={!liveEnabled || undefined}
      className="seg-btn"
      tabIndex={mode === 'live' ? 0 : -1}
      onClick={() => {
        if (liveEnabled) setMode('live');
      }}
    >
      Live
    </button>
  );
  return (
    <div className="seg mode-switch" role="radiogroup" aria-label="Environment">
      <button
        type="button"
        role="radio"
        aria-checked={mode === 'test'}
        className="seg-btn"
        tabIndex={mode === 'test' ? 0 : -1}
        onClick={() => setMode('test')}
      >
        Test
      </button>
      {liveEnabled ? live : <Tooltip content="Live mode unlocks once your identity is verified.">{live}</Tooltip>}
    </div>
  );
}

/** Account menu (Settings, theme, sign out). `variant="card"` is the sidebar user card; "avatar" is the header avatar button. */
function UserMenu({ variant }: { variant: 'card' | 'avatar' }) {
  const { user, logout, access } = useAuthedSession();
  const [theme, setTheme] = useTheme();
  const navigate = useNavigate();
  const name = `${user.firstName} ${user.lastName}`;
  const items = (
    <>
      <MenuHeader>
        <b>{name}</b>
        <span className="muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {user.email}
        </span>
        {access.role !== 'owner' && <span className="muted small">{access.label} access</span>}
      </MenuHeader>
      <MenuItem to="/settings" icon={<Icon name="settings" />}>
        Settings
      </MenuItem>
      <MenuSeparator />
      <MenuLabel>Theme</MenuLabel>
      <MenuItem keepOpen checked={theme === 'light'} icon={<Icon name="sun" />} onSelect={() => setTheme('light')}>
        Light
      </MenuItem>
      <MenuItem keepOpen checked={theme === 'dark'} icon={<Icon name="moon" />} onSelect={() => setTheme('dark')}>
        Dark
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        danger
        icon={<Icon name="logout" />}
        onSelect={() => {
          void logout().then(() => navigate('/login', { replace: true, state: { loggedOut: true } }));
        }}
      >
        Sign out
      </MenuItem>
    </>
  );
  if (variant === 'card') {
    return (
      <Menu
        up
        block
        align="left"
        triggerClassName="user-card"
        label={`Account menu for ${name}`}
        trigger={
          <>
            <span className="avatar-wrap">
              <Avatar name={name} />
              <span className="online-dot" aria-hidden="true" />
            </span>
            <span className="user-card-text">
              <span className="user-card-name">{name}</span>
              <span className="user-card-mail">{user.email}</span>
            </span>
            <Icon name="chevrons" size={16} />
          </>
        }
      >
        {items}
      </Menu>
    );
  }
  return (
    <Menu triggerClassName="avatar-btn" label={`Account menu for ${name}`} trigger={<Avatar name={name} />}>
      {items}
    </Menu>
  );
}

/** Global banners: email verification + KYC state. */
function GlobalBanners() {
  const { user, account } = useAuthedSession();
  const { can } = useAccess();
  const { toast } = useToast();
  const resend = useMutation({
    mutationFn: () => post('/api/auth/verify-email/resend'),
    onSuccess: () => toast({ title: 'Verification email sent', description: `Check ${user.email} for the link.`, tone: 'good' }),
    onError: (e) =>
      toast({
        title: isApiError(e) && e.status === 429 ? 'Too many requests' : 'Could not send the email',
        description: isApiError(e) ? e.message : undefined,
        tone: 'bad',
      }),
  });
  // Only the people who may do the verification are asked to: a developer or an analyst has nothing to do on that page.
  const kyc = can('verification:manage') ? account.kycStatus : 'approved';
  return (
    <>
      {account.blocked && <AccountBlockedNotice />}
      {!user.emailVerified && (
        <Banner
          tone="warn"
          title="Verify your email"
          actions={
            <Button size="sm" loading={resend.isPending} onClick={() => resend.mutate()}>
              Resend email
            </Button>
          }
        >
          We sent a link to {user.email}. Confirm it to secure your account.
        </Banner>
      )}
      {(kyc === 'not_started' || kyc === 'in_progress' || kyc === 'rejected') && (
        <Banner
          tone={kyc === 'rejected' ? 'bad' : 'info'}
          role="none"
          title={kyc === 'rejected' ? 'Identity verification needs attention' : 'Complete identity verification to go live'}
          actions={
            <LinkButton to="/onboarding" size="sm" variant="primary">
              {kyc === 'in_progress' ? 'Continue' : kyc === 'rejected' ? 'Review' : 'Get started'}
            </LinkButton>
          }
        >
          {kyc === 'rejected'
            ? 'We could not verify your details. Update them and submit again.'
            : 'You can explore everything in test mode while you wait.'}
        </Banner>
      )}
      {kyc === 'pending_review' && (
        <Banner tone="info" role="none" title="Verification under review">
          We are reviewing your details. This usually takes a few minutes.
        </Banner>
      )}
    </>
  );
}

/** Authenticated shell: sidebar (collapsible; drawer on mobile) + one big inset panel with header (toggle, title, Test/Live, bell, avatar). */
export function AppLayout() {
  const [open, setOpen] = useState(false);
  const [collapsedPref, setCollapsedPref] = usePersistentState<'0' | '1'>('cw.sidebar', '0', ['0', '1']);
  const location = useLocation();
  const mobile = useMediaQuery('(max-width: 860px)');
  const sidebar = useRef<HTMLElement>(null);
  const collapsed = !mobile && collapsedPref === '1';

  // Only the CLOSED mobile drawer is hidden from keyboard / screen readers. The desktop icon rail stays fully usable.
  useEffect(() => {
    if (sidebar.current) (sidebar.current as HTMLElement & { inert: boolean }).inert = mobile && !open;
  }, [mobile, open]);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);
  // Once the first screen is usable and the browser is idle, warm the pages people open most (app/lazyRoutes.tsx).
  useEffect(() => prefetchLikelyRoutes(), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  // Move focus to the page content after route changes (screen readers + keyboard users), except when the focus is on an in-page tab list that
  // routes (data-keep-focus, e.g. the KPI tabs): a tab the person just reached with the arrow keys keeps the focus.
  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest('[data-keep-focus]')) return;
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [location.pathname]);

  const toggle = () => {
    if (mobile) setOpen((o) => !o);
    else {
      beginShellAnimation(); // charts wait for the layout to settle instead of redrawing every frame
      setCollapsedPref(collapsed ? '0' : '1');
    }
  };
  const expanded = mobile ? open : !collapsed;

  return (
    <div className="shell" data-collapsed={collapsed || undefined}>
      <SkipLink />
      <aside ref={sidebar} className={`side${open ? ' open' : ''}`} id="sidebar" aria-label="Sidebar">
        <div className="side-top">
          <Link to="/home" className="side-brand" aria-label="Cash.ew home">
            <img src="/logo.png" width={42} height={42} alt="" />
            <span className="side-brand-text">
              <span className="side-brand-name">
                Cash<i>.</i>ew
              </span>
              <span className="side-brand-sub">Payments</span>
            </span>
          </Link>
        </div>
        <SideNav onNavigate={() => setOpen(false)} />
        <div className="side-foot">
          <UserMenu variant="card" />
        </div>
      </aside>
      {mobile && open && <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      <div className="panel">
        <header className="panel-head">
          <button
            type="button"
            className="icon-btn ghost"
            aria-label={mobile ? 'Open navigation' : collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={expanded}
            aria-controls="sidebar"
            onClick={toggle}
          >
            <Icon name="sidebar" />
          </button>
          <span className="vr" aria-hidden="true" />
          <span className="panel-title">{pageTitle(location.pathname)}</span>
          <div className="head-actions">
            <ModeSwitch />
            <NotificationsBell />
            <UserMenu variant="avatar" />
          </div>
        </header>
        <main id="main" className="content" tabIndex={-1}>
          <div className="content-inner">
            <div className="banners">
              <GlobalBanners />
            </div>
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
