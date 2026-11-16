import { useQuery } from '@tanstack/react-query';
import {
  OkSchema,
  TeamInviteAcceptResponseSchema,
  TeamInviteSchema,
  TeamInviteSentSchema,
  TeamInviteStartResponseSchema,
  TeamMemberSchema,
  TeamOverviewSchema,
  type TeamInviteAcceptRequest,
  type TeamInviteCreate,
  type TeamPermissionsUpdate,
  type TeamRemove,
} from '@cashew/shared';
import { del, get, patch, post } from '../../lib/api';

/** The team of the account: members, invitations that are not accepted yet, and the limits (ADR-0026). Names and addresses: not kept once nobody looks. */
export const teamKey = ['team'] as const;
const enc = encodeURIComponent;

export const useTeam = (enabled = true) =>
  useQuery({ queryKey: teamKey, queryFn: ({ signal }) => get('/api/team', { schema: TeamOverviewSchema, signal }), enabled, gcTime: 0 });

/** Creating an invitation, changing access and removing a member carry a FRESH single-use authenticator code in the body: it is the confirmation. */
export const createInvite = (body: TeamInviteCreate) => post('/api/team/invites', body, { schema: TeamInviteSentSchema });
export const resendInvite = (id: string) => post(`/api/team/invites/${enc(id)}/resend`, {}, { schema: TeamInviteSentSchema });
export const revokeInvite = (id: string) => del(`/api/team/invites/${enc(id)}`, { schema: TeamInviteSchema });
export const updateMember = (id: string, body: TeamPermissionsUpdate) =>
  patch(`/api/team/members/${enc(id)}`, body, { schema: TeamMemberSchema });
export const removeMember = (id: string, body: TeamRemove) => post(`/api/team/members/${enc(id)}/remove`, body, { schema: OkSchema });

// ── the invitee (no session): every link that cannot be used gets the same answer ──
export const startTeamInvite = (token: string) =>
  post('/api/auth/team-invite/start', { token }, { schema: TeamInviteStartResponseSchema, expect401: true });
export const acceptTeamInvite = (body: TeamInviteAcceptRequest) =>
  post('/api/auth/team-invite/accept', body, { schema: TeamInviteAcceptResponseSchema, expect401: true });
