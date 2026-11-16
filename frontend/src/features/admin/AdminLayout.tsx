import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import type { StaffPermission } from '@cashew/shared';
import { SkipLink } from '../../components/SkipLink';
import { Avatar, Badge, Icon, Menu, MenuHeader, MenuItem, MenuLabel, MenuSeparator, type IconName } from '../../components/ui';
import { useMediaQuery, usePersistentState } from '../../lib/hooks';
import { beginShellAnimation } from '../../lib/shell';
import { useTheme } from '../../lib/theme';
import { ROLE_LABEL } from './labels';
import { useAuthedStaff } from './session';

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  /** Shown only to roles that hold it (the server enforces the same rule). */
  permission?: StaffPermission;
}
const NAV: Array<{ label: string; items: NavItem[] }> = [
  { label: 'Main menu', items: [{ to: '/admin/overview', label: 'Overview', icon: 'home', permission: 'merchants:read' }] },
  {
    label: 'Operations',
    items: [
      { to: '/admin/merchants', label: 'Merchants', icon: 'wallet', permission: 'merchants:read' },
      { to: '/admin/payments', label: 'Payments', icon: 'payments', permission: 'payments:read' },
      { to: '/admin/chargebacks', label: 'Chargebacks', icon: 'alert', permission: 'chargebacks:read' },
      { to: '/admin/reserves', label: 'Reserves', icon: 'balances', permission: 'reserves:read' },
    ],
  },
  {
    label: 'Reviews',
    items: [
      { to: '/admin/verifications', label: 'Verifications', icon: 'shield', permission: 'kyc:review' },
      { to: '/admin/withdrawals', label: 'Withdrawals', icon: 'balances', permission: 'payouts:read' },
      { to: '/admin/payout-accounts', label: 'Payout wallets', icon: 'bank', permission: 'payout_accounts:read' },
    ],
  },
  {
    label: 'Marketing',
    items: [
      { to: '/admin/notifications', label: 'Notifications', icon: 'bell', permission: 'notifications:manage' },
      { to: '/admin/marketing', label: 'Campaigns', icon: 'inbox', permission: 'marketing:manage' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { to: '/admin/fees', label: 'Fees', icon: 'payments', permission: 'fees:read' },
      { to: '/admin/payout-settings', label: 'Payout settings', icon: 'bank', permission: 'payouts:read' },
      { to: '/admin/acquirer', label: 'Acquirer', icon: 'key', permission: 'acquirer:read' },
      { to: '/admin/audit', label: 'Audit log', icon: 'inbox', permission: 'audit:read' },
      { to: '/admin/team', label: 'Team', icon: 'user', permission: 'staff:manage' },
    ],
  },
];
const TITLES: Array<[string, string]> = [
  ['/admin/overview', 'Overview'],
  ['/admin/merchants', 'Merchants'],
  ['/admin/payments', 'Payments'],
  ['/admin/chargebacks', 'Chargebacks'],
  ['/admin/reserves', 'Reserves'],
  ['/admin/verifications', 'Verifications'],
  ['/admin/withdrawals', 'Withdrawals'],
  ['/admin/payout-accounts', 'Payout wallets'],
  ['/admin/fees', 'Fees'],
  ['/admin/payout-settings', 'Payout settings'],
  ['/admin/acquirer', 'Acquirer'],
  ['/admin/notifications', 'Notifications'],
  ['/admin/marketing', 'Marketing'],
  ['/admin/audit', 'Audit log'],
  ['/admin/team', 'Team'],
];
const pageTitle = (path: string) => TITLES.find(([p]) => path === p || path.startsWith(`${p}/`))?.[1] ?? 'Staff console';

function SideNav({ onNavigate }: { onNavigate: () => void }) {
  const { can } = useAuthedStaff();
  return (
    <nav aria-label="Staff console" className="nav">
      {NAV.map((g) => {
        const items = g.items.filter((i) => !i.permission || can(i.permission));
        if (items.length === 0) return null;
        return (
          <div key={g.label} role="group" aria-label={g.label} className="nav-group">
            <div className="nav-sec" aria-hidden="true">
              {g.label}
            </div>
            {items.map((n) => (
              <NavLink key={n.to} to={n.to} onClick={onNavigate} className={({ isActive }) => (isActive ? 'nav-link on' : 'nav-link')}>
                <Icon name={n.icon} size={18} />
                <span>{n.label}</span>
              </NavLink>
            ))}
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
  const items = (
    <>
      <MenuHeader>
        <b>{staff.name}</b>
        <span className="muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {staff.email}
        </span>
        <span className="muted small">{ROLE_LABEL[staff.role]}</span>
      </MenuHeader>
      <MenuSeparator />
      <MenuItem to="/admin/password" icon={<Icon name="lock" />}>
        Change password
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
          void logout().then(() => navigate('/admin/login', { replace: true }));
        }}
      >
        Sign out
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
        label={`Account menu for ${staff.name}`}
        trigger={
          <>
            <Avatar name={staff.name} src={null} />
            <span className="user-card-text">
              <span className="user-card-name">{staff.name}</span>
              <span className="user-card-mail">{ROLE_LABEL[staff.role]}</span>
            </span>
            <Icon name="chevrons" size={16} />
          </>
        }
      >
        {items}
      </Menu>
    );
  return (
    <Menu triggerClassName="avatar-btn" label={`Account menu for ${staff.name}`} trigger={<Avatar name={staff.name} src={null} />}>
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
      <aside ref={sidebar} className={`side${open ? ' open' : ''}`} id="sidebar" aria-label="Sidebar">
        <div className="side-top">
          <Link to="/admin/overview" className="side-brand" aria-label="Staff console home">
            <img src="/logo.png" width={42} height={42} alt="" />
            <span className="side-brand-text">
              <span className="side-brand-name">
                Cash<i>.</i>ew
              </span>
              <span className="side-brand-sub">Staff console</span>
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
            <Badge tone="brand">Staff console</Badge>
            <Badge>{ROLE_LABEL[staff.role]}</Badge>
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
