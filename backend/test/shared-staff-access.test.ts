import { describe, expect, it } from 'vitest';
import {
  ACCESS_PRESETS,
  FULL_ACCESS_CONFIRMATION,
  InviteAcceptRequestSchema,
  InviteTokenSchema,
  PERMISSION_AREAS,
  PERMISSION_META,
  ROLE_PERMISSIONS,
  STAFF_PERMISSIONS,
  StaffInviteCreateSchema,
  closePermissions,
  dependentsOf,
  isFullAccess,
  isSubset,
  permissionsFor,
  roleFor,
  togglePermission,
  type StaffPermission,
} from '@cashew/shared';

describe('the permission catalogue', () => {
  it('describes every permission once, in an existing area, and never implies something unknown or itself', () => {
    expect(Object.keys(PERMISSION_META).sort()).toEqual([...STAFF_PERMISSIONS].sort());
    const areas = new Set<string>(PERMISSION_AREAS.map((a) => a.id));
    for (const p of STAFF_PERMISSIONS) {
      const m = PERMISSION_META[p];
      expect(areas.has(m.area), p).toBe(true);
      expect(m.label.length, p).toBeGreaterThan(3);
      expect(m.description.length, p).toBeGreaterThan(15);
      expect(m.implies, p).not.toContain(p);
      for (const q of m.implies) expect(STAFF_PERMISSIONS).toContain(q);
    }
    expect(new Set(PERMISSION_AREAS.map((a) => a.id)).size).toBe(PERMISSION_AREAS.length);
    for (const a of PERMISSION_AREAS)
      expect(
        STAFF_PERMISSIONS.some((p) => PERMISSION_META[p].area === a.id),
        a.id,
      ).toBe(true);
  });

  it('has no cycle: closing a permission terminates and contains it', () => {
    for (const p of STAFF_PERMISSIONS) expect(closePermissions([p])).toContain(p);
  });
});

describe('closure: whatever you grant, you also grant what it needs', () => {
  it('adds the implied permissions, transitively, in catalogue order, without duplicates', () => {
    expect(closePermissions(['payouts:process'])).toEqual(
      ['payouts:read', 'payouts:process'].sort(
        (a, b) => STAFF_PERMISSIONS.indexOf(a as StaffPermission) - STAFF_PERMISSIONS.indexOf(b as StaffPermission),
      ),
    );
    expect(closePermissions(['kyc:review'])).toEqual(expect.arrayContaining(['kyc:review', 'merchants:read']));
    expect(closePermissions(['payout_accounts:review'])).toEqual(
      expect.arrayContaining(['payout_accounts:review', 'payout_accounts:read', 'merchants:read']),
    );
    expect(closePermissions(['acquirer:manage', 'acquirer:manage', 'acquirer:read'])).toEqual(['acquirer:read', 'acquirer:manage']);
    expect(closePermissions([])).toEqual([]);
  });

  it('drops anything that is not a permission, and is idempotent', () => {
    expect(closePermissions(['payments:read', 'root', '', '__proto__', 'PAYMENTS:READ'])).toEqual(['payments:read']);
    const once = closePermissions(['fees:manage', 'merchants:block']);
    expect(closePermissions(once)).toEqual(once);
  });

  it('every preset and every role is already closed (nobody ends up with a button and no page)', () => {
    for (const preset of ACCESS_PRESETS) expect(closePermissions(preset.permissions), preset.id).toEqual([...preset.permissions]);
    for (const role of ['support', 'reviewer', 'admin'] as const)
      expect(isSubset(closePermissions(ROLE_PERMISSIONS[role]), ROLE_PERMISSIONS[role]), role).toBe(true);
  });
});

describe('ticking and unticking in the picker', () => {
  it('ticking adds what the permission needs', () => {
    expect(togglePermission([], 'merchants:block', true)).toEqual(['merchants:read', 'merchants:block']);
  });

  it('unticking removes what depended on it, down a chain', () => {
    const start = closePermissions(['payouts:process', 'payout_settings:manage', 'kyc:review']);
    const next = togglePermission(start, 'payouts:read', false);
    expect(next).not.toContain('payouts:read');
    expect(next).not.toContain('payouts:process');
    expect(next).not.toContain('payout_settings:manage');
    expect(next).toContain('kyc:review'); // unrelated access stays
    expect(dependentsOf(start, 'payouts:read').sort()).toEqual(['payout_settings:manage', 'payouts:process']);
  });

  it('unticking something nothing depends on removes only that', () => {
    expect(togglePermission(['merchants:read', 'payments:read'], 'payments:read', false)).toEqual(['merchants:read']);
  });
});

describe('the label of an access, and what a member holds', () => {
  it('is admin for all of them, support / reviewer for exactly those presets, custom for anything else', () => {
    expect(roleFor(STAFF_PERMISSIONS)).toBe('admin');
    expect(roleFor(ROLE_PERMISSIONS.support)).toBe('support');
    expect(roleFor(ROLE_PERMISSIONS.reviewer)).toBe('reviewer');
    expect(roleFor(['payments:read'])).toBe('custom');
    expect(roleFor([...ROLE_PERMISSIONS.reviewer, 'audit:read'])).toBe('custom');
    expect(roleFor(STAFF_PERMISSIONS.filter((p) => p !== 'acquirer:manage'))).toBe('custom'); // all but one is NOT full access
    expect(roleFor([])).toBe('custom');
  });

  it('the finance and marketing presets are custom, and full access is admin', () => {
    expect(ACCESS_PRESETS.map((p) => p.id)).toEqual(['support', 'reviewer', 'finance', 'marketing', 'full']);
    for (const p of ACCESS_PRESETS)
      expect(roleFor(p.permissions), p.id).toBe(
        p.id === 'full' ? 'admin' : p.id === 'support' ? 'support' : p.id === 'reviewer' ? 'reviewer' : 'custom',
      );
    expect(isFullAccess(ACCESS_PRESETS.find((p) => p.id === 'full')!.permissions)).toBe(true);
  });

  it('admin always holds every permission of the catalogue, whatever is stored; others hold exactly the stored (closed) list', () => {
    expect(permissionsFor('admin', [])).toEqual([...STAFF_PERMISSIONS]);
    expect(permissionsFor('admin', ['payments:read'])).toEqual([...STAFF_PERMISSIONS]);
    expect(permissionsFor('custom', ['kyc:review', 'nonsense'])).toEqual(closePermissions(['kyc:review']));
    expect(permissionsFor('custom', [])).toEqual([]);
    expect(permissionsFor('support', ROLE_PERMISSIONS.support)).toEqual(closePermissions(ROLE_PERMISSIONS.support));
  });
});

describe('subset and full access', () => {
  it('compares sets', () => {
    expect(isSubset(['payments:read'], ['payments:read', 'merchants:read'])).toBe(true);
    expect(isSubset(['audit:read'], ['payments:read'])).toBe(false);
    expect(isSubset([], [])).toBe(true);
    expect(isFullAccess(STAFF_PERMISSIONS)).toBe(true);
    expect(isFullAccess(STAFF_PERMISSIONS.slice(1))).toBe(false);
  });
});

describe('request schemas', () => {
  const ok = { email: 'Rita@Example.COM ', permissions: ['payments:read'], totpCode: '123456' };
  it('an invitation takes an e-mail (normalised), a non-empty list of known permissions, each once, and a code', () => {
    const v = StaffInviteCreateSchema.parse(ok);
    expect(v.email).toBe('rita@example.com');
    expect(StaffInviteCreateSchema.safeParse({ ...ok, permissions: [] }).success).toBe(false);
    expect(StaffInviteCreateSchema.safeParse({ ...ok, permissions: ['payments:read', 'payments:read'] }).success).toBe(false);
    expect(StaffInviteCreateSchema.safeParse({ ...ok, permissions: ['root'] }).success).toBe(false);
    expect(StaffInviteCreateSchema.safeParse({ ...ok, permissions: [...STAFF_PERMISSIONS, 'payments:read'] }).success).toBe(false);
    expect(StaffInviteCreateSchema.safeParse({ ...ok, totpCode: '12345' }).success).toBe(false);
    expect(StaffInviteCreateSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false); // strict
    expect(StaffInviteCreateSchema.safeParse({ ...ok, email: 'not-an-email' }).success).toBe(false);
    expect(FULL_ACCESS_CONFIRMATION).toBe('FULL ACCESS');
  });

  it('a link token is 43 base64url characters, nothing else', () => {
    const t = 'A'.repeat(43);
    expect(InviteTokenSchema.safeParse(t).success).toBe(true);
    for (const bad of [
      '',
      'A'.repeat(42),
      'A'.repeat(44),
      `${'A'.repeat(42)}+`,
      `${'A'.repeat(42)} `,
      `${'A'.repeat(42)}\n`,
      '../'.repeat(15),
    ])
      expect(InviteTokenSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it('acceptance needs a name, a 12+ character password and a 6-digit code, and nothing more', () => {
    const body = { token: 'A'.repeat(43), name: 'Rita Almeida', password: 'a-long-enough-pass', code: '123456' };
    expect(InviteAcceptRequestSchema.safeParse(body).success).toBe(true);
    expect(InviteAcceptRequestSchema.safeParse({ ...body, password: 'short' }).success).toBe(false);
    expect(InviteAcceptRequestSchema.safeParse({ ...body, name: '' }).success).toBe(false);
    expect(InviteAcceptRequestSchema.safeParse({ ...body, code: 'abcdef' }).success).toBe(false);
    expect(InviteAcceptRequestSchema.safeParse({ ...body, permissions: ['audit:read'] }).success).toBe(false); // the invitee never chooses access
  });
});
