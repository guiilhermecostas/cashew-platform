import { describe, expect, it } from 'vitest';
import {
  AccessSchema,
  TEAM_AREAS,
  TEAM_PERMISSIONS,
  TEAM_PERMISSION_META,
  TEAM_PRESETS,
  TeamInviteAcceptRequestSchema,
  TeamInviteCreateSchema,
  closeTeamPermissions,
  holdsPermission,
  isFullTeamAccess,
  teamDependentsOf,
  teamLabelFor,
  teamPermissionsFor,
  teamRoleFor,
  toggleTeamPermission,
} from '@cashew/shared';

/** The catalogue the server, the web app and the documentation share (ADR-0026). */
describe('the permission catalogue', () => {
  it('describes every permission, in an area that exists, with implications that exist and no cycle', () => {
    const areas = TEAM_AREAS.map((a) => a.id) as string[];
    for (const p of TEAM_PERMISSIONS) {
      const m = TEAM_PERMISSION_META[p];
      expect(areas, p).toContain(m.area);
      expect(m.label.length, p).toBeGreaterThan(3);
      expect(m.description.length, p).toBeGreaterThan(10);
      for (const q of m.implies) expect(TEAM_PERMISSIONS as readonly string[], `${p} implies ${q}`).toContain(q);
      expect(closeTeamPermissions([p]), p).toContain(p); // closing terminates and keeps the permission
    }
    expect(Object.keys(TEAM_PERMISSION_META).sort()).toEqual([...TEAM_PERMISSIONS].sort());
  });

  it('closing a set adds what it needs, in catalogue order, once, and drops what it does not know', () => {
    expect(closeTeamPermissions(['payouts:request'])).toEqual(['balances:read', 'payouts:request', 'wallets:read']);
    expect(closeTeamPermissions(['wallets:manage', 'wallets:read', 'wallets:manage'])).toEqual(['wallets:read', 'wallets:manage']);
    expect(closeTeamPermissions(['root', '', 'payments:read'])).toEqual(['payments:read']);
    expect(closeTeamPermissions([])).toEqual([]);
  });

  it('unticking removes what needs it, and ticking adds what it needs; the result is always closed', () => {
    const withdraw = closeTeamPermissions(['payouts:request']);
    expect(toggleTeamPermission(withdraw, 'wallets:read', false)).toEqual(['balances:read']); // a withdrawal needs the wallet list
    expect(toggleTeamPermission([], 'payments:refund', true)).toEqual(['payments:read', 'payments:refund']);
    expect(teamDependentsOf(withdraw, 'balances:read')).toEqual(['payouts:request']);
    for (const p of TEAM_PERMISSIONS)
      for (const next of [toggleTeamPermission([...TEAM_PERMISSIONS], p, false), toggleTeamPermission([], p, true)])
        expect(closeTeamPermissions(next)).toEqual(next);
  });

  it('marks as sensitive what moves money, hands out access or opens a way in', () => {
    const sensitive = TEAM_PERMISSIONS.filter((p) => TEAM_PERMISSION_META[p].sensitive);
    expect(sensitive).toEqual(
      expect.arrayContaining([
        'payments:refund',
        'payouts:request',
        'wallets:manage',
        'api_keys:manage',
        'verification:manage',
        'team:manage',
      ]),
    );
    expect(TEAM_PERMISSION_META['payments:read'].sensitive).toBe(false);
  });
});

describe('presets and labels', () => {
  it('every preset is a closed set of real permissions, and full access is all of them', () => {
    for (const p of TEAM_PRESETS) {
      expect(closeTeamPermissions(p.permissions), p.id).toEqual([...p.permissions]);
      expect(p.permissions.length, p.id).toBeGreaterThan(0);
    }
    expect(TEAM_PRESETS.find((p) => p.id === 'full')!.permissions).toEqual([...TEAM_PERMISSIONS]);
    // none of the everyday roles can manage the team: that is for the owner to give deliberately
    for (const p of TEAM_PRESETS.filter((x) => x.id !== 'full')) expect(p.permissions).not.toContain('team:manage');
  });

  it('labels the owner, full access, an exact preset, and everything else as Custom', () => {
    expect(teamLabelFor('owner', [])).toBe('Owner');
    expect(teamLabelFor('admin', [])).toBe('Full access');
    expect(teamLabelFor('member', [...TEAM_PERMISSIONS])).toBe('Full access');
    for (const p of TEAM_PRESETS.filter((x) => x.id !== 'full')) expect(teamLabelFor('member', p.permissions)).toBe(p.label);
    expect(teamLabelFor('member', ['payments:read', 'reports:read'])).toBe('Custom');
    expect(teamLabelFor('member', [])).toBe('Custom');
  });

  it('stores `admin` for every permission and `member` for anything less; an admin and the owner hold the whole catalogue, a member exactly the stored list', () => {
    expect(teamRoleFor([...TEAM_PERMISSIONS])).toBe('admin');
    expect(teamRoleFor(['payments:read'])).toBe('member');
    expect(teamPermissionsFor('owner', [])).toEqual([...TEAM_PERMISSIONS]);
    expect(teamPermissionsFor('admin', [])).toEqual([...TEAM_PERMISSIONS]); // a permission added later reaches them without a migration
    expect(teamPermissionsFor('member', ['payouts:request', 'nope'])).toEqual(['balances:read', 'payouts:request', 'wallets:read']);
    expect(isFullTeamAccess(TEAM_PERMISSIONS)).toBe(true);
    expect(isFullTeamAccess(TEAM_PERMISSIONS.slice(1))).toBe(false);
  });

  it('answers "does this person hold it" for one permission and for any of several', () => {
    expect(holdsPermission(['payments:read'], 'payments:read')).toBe(true);
    expect(holdsPermission(['payments:read'], 'payments:refund')).toBe(false);
    expect(holdsPermission(['balances:read'], ['payments:read', 'balances:read'])).toBe(true);
    expect(holdsPermission([], ['payments:read'])).toBe(false);
  });
});

describe('the schemas', () => {
  it('an invitation names an address, at least one known permission, each once, and a 6-digit code', () => {
    const ok = { email: ' Rita@Example.com ', permissions: ['payments:read'], totpCode: '123456' };
    expect(TeamInviteCreateSchema.parse(ok).email).toBe('rita@example.com');
    expect(TeamInviteCreateSchema.safeParse({ ...ok, permissions: [] }).success).toBe(false);
    expect(TeamInviteCreateSchema.safeParse({ ...ok, permissions: ['payments:read', 'payments:read'] }).success).toBe(false);
    expect(TeamInviteCreateSchema.safeParse({ ...ok, permissions: ['root'] }).success).toBe(false);
    expect(TeamInviteCreateSchema.safeParse({ ...ok, totpCode: '12345' }).success).toBe(false);
    expect(TeamInviteCreateSchema.safeParse({ ...ok, role: 'owner' }).success).toBe(false); // strict: no way to ask for a role
  });

  it('accepting needs a well-formed link token, the names, a phone, a password, a code and the terms; unknown fields are refused', () => {
    const ok = {
      token: 'A'.repeat(43),
      firstName: 'Rita',
      lastName: 'Almeida',
      phone: '+5511987654321',
      password: 'long-enough-passphrase-1',
      code: '123456',
      acceptTerms: true,
    };
    expect(TeamInviteAcceptRequestSchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { token: 'short' },
      { acceptTerms: false },
      { password: 'short' },
      { code: 'abcdef' },
      { phone: '123' },
      { firstName: '' },
    ])
      expect(TeamInviteAcceptRequestSchema.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(false);
    expect(TeamInviteAcceptRequestSchema.safeParse({ ...ok, teamRole: 'admin' }).success).toBe(false);
  });

  it('the session carries what the person may do', () => {
    expect(AccessSchema.parse({ role: 'member', label: 'Support', permissions: ['payments:read'] })).toBeTruthy();
    expect(AccessSchema.safeParse({ role: 'root', label: 'x', permissions: [] }).success).toBe(false);
  });
});
