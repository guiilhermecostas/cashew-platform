import { TEAM_PERMISSIONS, type TeamPermission, type TeamRole } from './team-roles.js';

/** True when every permission of `a` is in `b`. */
const isSubset = (a: Iterable<string>, b: Iterable<string>): boolean => {
  const set = new Set(b);
  for (const p of a) if (!set.has(p)) return false;
  return true;
};

/**
 * Who may do what on a MERCHANT account, as DATA (ADR-0026). The owner of an account can share it with their team: each person signs in with their
 * own e-mail, password and authenticator, and holds only the permissions the owner (or a manager) gave them. This file is the single catalogue the
 * server, the web app and the documentation share: the areas, a plain description of every permission, which permissions imply which (so nobody ends
 * up with a button and no page), the presets, how a set of permissions is labelled, and the schemas of the invitation flow.
 *
 * Three roles are stored: `owner` (the person who opened the account: everything, always, and nobody can change that), `admin` (full access: every
 * permission of the catalogue, today's and any added later) and `member` (exactly the stored list).
 */

// ── the catalogue ───────────────────────────────────────────────────────────
export const TEAM_AREAS = [
  { id: 'payments', label: 'Payments', description: 'Seeing, creating and refunding payments, and answering chargebacks.' },
  { id: 'money', label: 'Balances and withdrawals', description: 'The money in the account and how it leaves.' },
  { id: 'reports', label: 'Reports', description: 'Analytics about sales and customers.' },
  { id: 'developers', label: 'Developers', description: 'API keys and webhooks.' },
  { id: 'verification', label: 'Verification', description: 'The identity verification of the business.' },
  { id: 'team', label: 'Team', description: 'Who else has access to this account.' },
] as const;
export type TeamArea = (typeof TEAM_AREAS)[number]['id'];

export interface TeamPermissionMeta {
  area: TeamArea;
  /** Short, in the imperative: what the person can do. */
  label: string;
  description: string;
  /** Needed for this permission to be usable: granting this grants those too. */
  implies: readonly TeamPermission[];
  /** Moves money, opens a way in (keys) or hands out access: the screens mark it, so nobody grants it by accident. */
  sensitive: boolean;
}

export const TEAM_PERMISSION_META: Record<TeamPermission, TeamPermissionMeta> = {
  'payments:read': {
    area: 'payments',
    label: 'View payments',
    description: 'See payments, the home overview and each customer’s details.',
    implies: [],
    sensitive: false,
  },
  'payments:create': {
    area: 'payments',
    label: 'Create payments',
    description: 'Create payment links and test payments.',
    implies: ['payments:read'],
    sensitive: false,
  },
  'payments:refund': {
    area: 'payments',
    label: 'Refund payments',
    description: 'Send a customer’s money back.',
    implies: ['payments:read'],
    sensitive: true,
  },
  'chargebacks:read': {
    area: 'payments',
    label: 'View chargebacks',
    description: 'See the payments customers disputed, their deadlines and the answers given.',
    implies: [],
    sensitive: false,
  },
  'chargebacks:respond': {
    area: 'payments',
    label: 'Answer chargebacks',
    description:
      'Contest or accept a chargeback, with the explanation that staff will read. Every chargeback must be answered before its deadline.',
    implies: ['chargebacks:read', 'payments:read'],
    sensitive: true,
  },
  'balances:read': {
    area: 'money',
    label: 'View balances',
    description: 'See the balances and the history of withdrawals.',
    implies: [],
    sensitive: false,
  },
  'payouts:request': {
    area: 'money',
    label: 'Request withdrawals',
    description: 'Withdraw money to an approved wallet and cancel a withdrawal. Always asks for their own authenticator code.',
    implies: ['balances:read', 'wallets:read'],
    sensitive: true,
  },
  'wallets:read': {
    area: 'money',
    label: 'View payout wallets',
    description: 'See the wallets money can be withdrawn to.',
    implies: [],
    sensitive: false,
  },
  'wallets:manage': {
    area: 'money',
    label: 'Manage payout wallets',
    description: 'Add and remove the wallets money is withdrawn to.',
    implies: ['wallets:read'],
    sensitive: true,
  },
  'reports:read': {
    area: 'reports',
    label: 'View reports',
    description: 'Open the sales and customer reports.',
    implies: [],
    sensitive: false,
  },
  'api_keys:manage': {
    area: 'developers',
    label: 'Manage API keys',
    description: 'See, create and revoke the keys that let software create payments.',
    implies: [],
    sensitive: true,
  },
  'webhooks:read': {
    area: 'developers',
    label: 'View webhooks',
    description: 'See the webhook endpoints and what was delivered to them.',
    implies: [],
    sensitive: false,
  },
  'webhooks:manage': {
    area: 'developers',
    label: 'Manage webhooks',
    description: 'Add, change and remove webhook endpoints, send tests and re-send deliveries.',
    implies: ['webhooks:read'],
    sensitive: false,
  },
  'verification:manage': {
    area: 'verification',
    label: 'Manage verification',
    description: 'Fill in and send the business’s identity verification, including its documents.',
    implies: [],
    sensitive: true,
  },
  'team:manage': {
    area: 'team',
    label: 'Manage the team',
    description: 'Invite people, change their access and remove them. Only ever within the access they have themselves.',
    implies: [],
    sensitive: true,
  },
};

/** Catalogue order (the order of TEAM_PERMISSIONS), without duplicates. */
const ordered = (set: ReadonlySet<TeamPermission>): TeamPermission[] => TEAM_PERMISSIONS.filter((p) => set.has(p));

/** The permissions plus everything they imply (transitively): the set a member really holds. Unknown values are dropped. */
export function closeTeamPermissions(perms: Iterable<string>): TeamPermission[] {
  const out = new Set<TeamPermission>();
  const add = (p: TeamPermission) => {
    if (out.has(p)) return;
    out.add(p);
    for (const q of TEAM_PERMISSION_META[p].implies) add(q);
  };
  for (const p of perms) if ((TEAM_PERMISSIONS as readonly string[]).includes(p)) add(p as TeamPermission);
  return ordered(out);
}

/** Every permission of the catalogue: full access. */
export const isFullTeamAccess = (perms: Iterable<string>): boolean => isSubset(TEAM_PERMISSIONS, perms);

/** Ticking or unticking one permission in a picker: ticking adds what it needs; unticking also removes what needs it. Always returns a closed set. */
export function toggleTeamPermission(selected: readonly TeamPermission[], p: TeamPermission, on: boolean): TeamPermission[] {
  if (on) return closeTeamPermissions([...selected, p]);
  const remaining = new Set(selected);
  remaining.delete(p);
  let changed = true;
  while (changed) {
    changed = false;
    for (const q of [...remaining]) {
      if (!TEAM_PERMISSION_META[q].implies.some((r) => !remaining.has(r))) continue;
      remaining.delete(q);
      changed = true;
    }
  }
  return closeTeamPermissions(remaining);
}

/** The permissions in `selected` that would be removed together with `p` (what unticking it takes away). */
export const teamDependentsOf = (selected: readonly TeamPermission[], p: TeamPermission): TeamPermission[] =>
  selected.filter((q) => q !== p && !toggleTeamPermission(selected, p, false).includes(q));

// ── presets and the label ───────────────────────────────────────────────────
export interface TeamPreset {
  id: 'analyst' | 'support' | 'developer' | 'finance' | 'full';
  label: string;
  description: string;
  permissions: readonly TeamPermission[];
}
export const TEAM_PRESETS: readonly TeamPreset[] = [
  {
    id: 'analyst',
    label: 'Analyst',
    description: 'Look at payments, chargebacks, balances and reports; change nothing.',
    permissions: closeTeamPermissions(['payments:read', 'chargebacks:read', 'balances:read', 'reports:read']),
  },
  {
    id: 'support',
    label: 'Support',
    description: 'Look up payments and chargebacks, and refund payments.',
    permissions: closeTeamPermissions(['payments:read', 'payments:refund', 'chargebacks:read']),
  },
  {
    id: 'developer',
    label: 'Developer',
    description: 'API keys and webhooks, and creating payments.',
    permissions: closeTeamPermissions(['payments:create', 'api_keys:manage', 'webhooks:manage']),
  },
  {
    id: 'finance',
    label: 'Finance',
    description: 'Payments, refunds, chargebacks, balances, wallets, withdrawals and reports.',
    permissions: closeTeamPermissions(['payments:refund', 'chargebacks:respond', 'payouts:request', 'wallets:manage', 'reports:read']),
  },
  {
    id: 'full',
    label: 'Full access',
    description: 'Everything on the account except being its owner.',
    permissions: [...TEAM_PERMISSIONS],
  },
];

/** The label of a set of permissions: a preset's name when it is exactly that preset, `Custom` otherwise. */
export function teamLabelFor(role: TeamRole, perms: Iterable<string>): string {
  if (role === 'owner') return 'Owner';
  const closed = closeTeamPermissions(perms);
  if (role === 'admin' || isFullTeamAccess(closed)) return 'Full access';
  const preset = TEAM_PRESETS.find((p) => p.permissions.length === closed.length && isSubset(p.permissions, closed));
  return preset?.label ?? 'Custom';
}

/** The role to store for a set of permissions: `admin` when they are all of them, `member` otherwise. (`owner` is never given by an invitation.) */
export const teamRoleFor = (perms: Iterable<string>): Exclude<TeamRole, 'owner'> =>
  isFullTeamAccess(closeTeamPermissions(perms)) ? 'admin' : 'member';

/**
 * What a person holds, from what is stored: `owner` and `admin` mean EVERY permission of the catalogue, today's and any added later (so a new
 * permission never leaves them short of it); a `member` is exactly the stored list (closed, unknown values dropped).
 */
export function teamPermissionsFor(role: TeamRole, stored: Iterable<string>): TeamPermission[] {
  return role === 'member' ? closeTeamPermissions(stored) : [...TEAM_PERMISSIONS];
}

/** True when the permission is held, or at least one of a list (`any`). */
export const holdsPermission = (held: readonly string[], needed: TeamPermission | readonly TeamPermission[]): boolean =>
  typeof needed === 'string' ? held.includes(needed) : needed.some((p) => held.includes(p));

// ── limits ──────────────────────────────────────────────────────────────────
export const TEAM_INVITE_TTL_HOURS = 72;
/** People on one account (the owner included) and invitations waiting at once. */
export const MAX_TEAM_MEMBERS = 25;
export const MAX_PENDING_TEAM_INVITES = 20;
