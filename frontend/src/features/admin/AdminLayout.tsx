import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import type { StaffPermission } from '@cashew/shared';
import { LanguageChip, LanguageList } from '../../components/LanguageMenu';
import { SkipLink } from '../../components/SkipLink';
import { Avatar, Badge, Icon, Menu, MenuHeader, MenuItem, MenuLabel, MenuSeparator, type IconName } from '../../components/ui';
import { msg, t } from '../../i18n';
import { useMediaQuery, usePersistentState } from '../../lib/hooks';
import { beginShellAnimation } from '../../lib/shell';
import { useTheme } from '../../lib/theme';
import { ROLE_LABEL } from './labels';
import { useAuthedStaff } from './session';
import { LOGO_SRC } from '../../assets/brand';

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  /** Shown only to roles that hold it (the server enforces the same rule). */
  permission?: StaffPermission;
  /** Opens in a new tab (Meet: a call must not depend on this console's tab, ADR-0039). */
  newTab?: boolean;
}
const NAV: Array<{ label: string; items: NavItem[] }> = [
  {
    label: msg('Main menu'),
    items: [
      { to: '/admin/overview', label: msg('Overview'), icon: 'home', permission: 'merchants:read' },
      // Open to every member (no permission of its own): video meetings (ADR-0038). Its own page, in its own tab: the call goes on whatever this tab does.
      { to: '/meet', label: msg('Meet'), icon: 'video', newTab: true },
    ],
  },
  {
    label: msg('Operations'),
    items: [
      { to: '/admin/merchants', label: msg('Merchants'), icon: 'wallet', permission: 'merchants:read' },
      { to: '/admin/payments', label: msg('Payments'), icon: 'payments', permission: 'payments:read' },
      { to: '/admin/chargebacks', label: msg('Chargebacks'), icon: 'alert', permission: 'chargebacks:read' },
      { to: '/admin/reserves', label: msg('Reserves'), icon: 'balances', permission: 'reserves:read' },
    ],
  },
  {
    label: msg('Reviews'),
    items: [
      { to: '/admin/verifications', label: msg('Verifications'), icon: 'shield', permission: 'kyc:review' },
      { to: '/admin/withdrawals', label: msg('Withdrawals'), icon: 'balances', permission: 'payouts:read' },
      { to: '/admin/payout-accounts', label: msg('Payout wallets'), icon: 'bank', permission: 'payout_accounts:read' },
    ],
  },
  {
    label: msg('Marketing'),
    items: [
      { to: '/admin/notifications', label: msg('Notifications'), icon: 'bell', permission: 'notifications:manage' },
      { to: '/admin/marketing', label: msg('Campaigns'), icon: 'inbox', permission: 'marketing:manage' },
    ],
  },
  {
    label: msg('Administration'),
    items: [
      { to: '/admin/fees', label: msg('Fees'), icon: 'payments', permission: 'fees:read' },
      { to: '/admin/payout-settings', label: msg('Payout settings'), icon: 'bank', permission: 'payouts:read' },
      { to: '/admin/acquirer', label: msg('Acquirer'), icon: 'key', permission: 'acquirer:read' },
      { to: '/admin/audit', label: msg('Audit log'), icon: 'inbox', permission: 'audit:read' },
      { to: '/admin/team', label: msg('Team'), icon: 'user', permission: 'staff:manage' },
      { to: '/admin/preferences', label: msg('Preferences'), icon: 'bell', permission: 'payments:read' },
    ],
  },
];
const TITLES: Array<[string, string]> = [
  ['/admin/overview', msg('Overview')],
  ['/admin/merchants', msg('Merchants')],
  ['/admin/payments', msg('Payments')],
  ['/admin/chargebacks', msg('Chargebacks')],
  ['/admin/reserves', msg('Reserves')],
  ['/admin/verifications', msg('Verifications')],
  ['/admin/withdrawals', msg('Withdrawals')],
  ['/admin/payout-accounts', msg('Payout wallets')],
  ['/admin/fees', msg('Fees')],
  ['/admin/payout-settings', msg('Payout settings')],
  ['/admin/acquirer', msg('Acquirer')],
  ['/admin/notifications', msg('Notifications')],
  ['/admin/marketing', msg('Marketing')],
  ['/admin/audit', msg('Audit log')],
  ['/admin/team', msg('Team')],
  ['/admin/preferences', msg('Preferences')],
];
const pageTitle = (path: string) => TITLES.find(([p]) => path === p || path.startsWith(`${p}/`))?.[1] ?? msg('Staff console');

function SideNav({ onNavigate }: { onNavigate: () => void }) {
  const { can } = useAuthedStaff();
  return (
    <nav aria-label={t('Staff console')} className="nav">
      {NAV.map((g) => {
        const items = g.items.filter((i) => !i.permission || can(i.permission));
        if (items.length === 0) return null;
        return (
          <div key={g.label} role="group" aria-label={t(g.label)} className="nav-group">
            <div className="nav-sec" aria-hidden="true">
              {t(g.label)}
            </div>
            {items.map((n) =>
              n.newTab ? (
                <a key={n.to} href={n.to} target="_blank" rel="noopener noreferrer" onClick={onNavigate} className="nav-link">
                  <Icon name={n.icon} size={18} />
                  <span>{t(n.label)}</span>
                  <span className="sr-only"> {t('(opens in a new tab)')}</span>
                </a>
              ) : (
                <NavLink key={n.to} to={n.to} onClick={onNavigate} className={({ isActive }) => (isActive ? 'nav-link on' : 'nav-link')}>
                  <Icon name={n.icon} size={18} />
                  <span>{t(n.label)}</span>
                </NavLink>
              ),
            )}
          </div>
        );
      })}
    </nav>
  );
}

function StaffMenu({ variant }: { variant: 'card' | 'avatar' }) {
  const { staff, logout } = useAuthedStaff();
  const [theme, setTheme] = useTheme();
  const navigate = useNavigate();
  const [langOpen, setLangOpen] = useState(false);
  const items = (
    <>
      <MenuHeader aside={<LanguageChip open={langOpen} onToggle={() => setLangOpen((v) => !v)} />}>
        <b>{staff.name}</b>
        <span className="muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {staff.email}
        </span>
        <span className="muted small">{t(ROLE_LABEL[staff.role])}</span>
      </MenuHeader>
      <MenuSeparator />
      <LanguageList open={langOpen} />
      <MenuItem to="/admin/password" icon={<Icon name="lock" />}>
        {t('Change password')}
      </MenuItem>
      <MenuSeparator />
      <MenuLabel>{t('Theme')}</MenuLabel>
      <MenuItem keepOpen checked={theme === 'light'} icon={<Icon name="sun" />} onSelect={() => setTheme('light')}>
        {t('Light')}
      </MenuItem>
      <MenuItem keepOpen checked={theme === 'dark'} icon={<Icon name="moon" />} onSelect={() => setTheme('dark')}>
        {t('Dark')}
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        danger
        icon={<Icon name="logout" />}
        onSelect={() => {
          void logout().then(() => navigate('/admin/login', { replace: true }));
        }}
      >
        {t('Sign out')}
      </MenuItem>
    </>
  );
  if (variant === 'card')
    return (
      <Menu
        up
        block
        align="left"
        triggerClassName="user-card"
        label={t('Account menu for {name}', { name: staff.name })}
        trigger={
          <>
            <Avatar name={staff.name} src={null} />
            <span className="user-card-text">
              <span className="user-card-name">{staff.name}</span>
              <span className="user-card-mail">{t(ROLE_LABEL[staff.role])}</span>
            </span>
            <Icon name="chevrons" size={16} />
          </>
        }
      >
        {items}
      </Menu>
    );
  return (
    <Menu
      triggerClassName="avatar-btn"
      label={t('Account menu for {name}', { name: staff.name })}
      trigger={<Avatar name={staff.name} src={null} />}
    >
      {items}
    </Menu>
  );
}

/** The staff shell: sidebar with only the sections the role may open, a header that always says this is the staff console. */
export function AdminLayout() {
  const [open, setOpen] = useState(false);
  const [collapsedPref, setCollapsedPref] = usePersistentState<'0' | '1'>('cw.admin.sidebar', '0', ['0', '1']);
  const location = useLocation();
  const mobile = useMediaQuery('(max-width: 860px)');
  const sidebar = useRef<HTMLElement>(null);
  const { staff } = useAuthedStaff();
  const collapsed = !mobile && collapsedPref === '1';
  const toggle = () => {
    if (mobile) setOpen((o) => !o);
    else {
      beginShellAnimation(); // charts wait for the layout to settle instead of redrawing every frame
      setCollapsedPref(collapsed ? '0' : '1');
    }
  };
  const expanded = mobile ? open : !collapsed;

  useEffect(() => {
    if (sidebar.current) (sidebar.current as HTMLElement & { inert: boolean }).inert = mobile && !open;
  }, [mobile, open]);
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  useEffect(() => {
    // A route change that happens while a dialog is in use (a draft saved by "Send" moves to its own address) must not pull the focus out of it.
    if (document.activeElement?.closest('[role="dialog"]')) return;
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [location.pathname]);

  return (
    <div className="shell adm-shell" data-collapsed={collapsed || undefined}>
      <SkipLink />
      <aside ref={sidebar} className={`side${open ? ' open' : ''}`} id="sidebar" aria-label={t('Sidebar')}>
        <div className="side-top">
          <Link to="/admin/overview" className="side-brand" aria-label={t('Staff console home')}>
            <img src={LOGO_SRC} width={32} height={32} alt="" />
            <span className="side-brand-text">
              <span className="side-brand-name">
                Cash<i>.</i>ew
              </span>
              <span className="side-brand-sub">{t('Staff console')}</span>
            </span>
          </Link>
        </div>
        <SideNav onNavigate={() => setOpen(false)} />
        <div className="side-foot">
          <StaffMenu variant="card" />
        </div>
      </aside>
      {mobile && open && <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      <div className="panel">
        <header className="panel-head">
          <button
            type="button"
            className="icon-btn ghost"
            aria-label={mobile ? t('Open navigation') : collapsed ? t('Expand sidebar') : t('Collapse sidebar')}
            aria-expanded={expanded}
            aria-controls="sidebar"
            onClick={toggle}
          >
            <Icon name="sidebar" />
          </button>
          <span className="vr" aria-hidden="true" />
          <span className="panel-title">{t(pageTitle(location.pathname))}</span>
          <div className="head-actions">
            <Badge tone="brand">{t('Staff console')}</Badge>
            <Badge>{t(ROLE_LABEL[staff.role])}</Badge>
            <StaffMenu variant="avatar" />
          </div>
        </header>
        <main id="main" className="content" tabIndex={-1}>
          <div className="content-inner">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
