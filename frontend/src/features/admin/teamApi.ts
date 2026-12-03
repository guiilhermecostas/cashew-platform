import { useQuery } from '@tanstack/react-query';
import {
  AdminStaffMemberSchema,
  InviteAcceptResponseSchema,
  InviteStartResponseSchema,
  ResetCompleteResponseSchema,
  ResetStartResponseSchema,
  StaffResetSentSchema,
  StaffInviteListSchema,
  StaffInviteSchema,
  StaffInviteSentSchema,
  type InviteAcceptRequest,
  type ResetCompleteRequest,
  type StaffInviteCreate,
  type StaffPermissionsUpdate,
} from '@cashew/shared';
import { api, post } from '../../lib/api';
import { ADMIN_BASE, ADMIN_KEY, adminDelete, adminPost } from './api';

/** Everything of the team feature: members, invitations, and the two public calls of the invitation link (ADR-0023). */
export const INVITES_KEY = [ADMIN_KEY, 'staff', 'invites'] as const;
const enc = encodeURIComponent;

/** Invitations name people: not kept in the cache once nobody looks at them. */
export const useInvites = (enabled = true) =>
  useQuery({
    queryKey: INVITES_KEY,
    queryFn: ({ signal }) => api(`${ADMIN_BASE}/staff/invites`, { schema: StaffInviteListSchema, signal, realm: 'admin' }),
    enabled,
    gcTime: 0,
  });

/** Creates an invitation. The fresh authenticator code travels in the body: it is the confirmation. A wrong code answers 401 `mfa_invalid`: an answer for the code field, not the end of the session (`expect401`). */
export const createInvite = (body: StaffInviteCreate) =>
  adminPost('/staff/invites', body, { schema: StaffInviteSentSchema, expect401: true });
export const resendInvite = (id: string) => adminPost(`/staff/invites/${enc(id)}/resend`, {}, { schema: StaffInviteSentSchema });
export const revokeInvite = (id: string) => adminDelete(`/staff/invites/${enc(id)}`, { schema: StaffInviteSchema });
export const updateAccess = (id: string, body: StaffPermissionsUpdate) =>
  api(`${ADMIN_BASE}/staff/${enc(id)}/permissions`, {
    method: 'PATCH',
    body,
    schema: AdminStaffMemberSchema,
    realm: 'admin',
    expect401: true,
  });

// ── the invitee (no session): the answers of these two calls are the same for every link that cannot be used ──
export const startInvite = (token: string) =>
  post(`${ADMIN_BASE}/invites/start`, { token }, { schema: InviteStartResponseSchema, realm: 'admin', expect401: true });
export const acceptInvite = (body: InviteAcceptRequest) =>
  post(`${ADMIN_BASE}/invites/accept`, body, { schema: InviteAcceptResponseSchema, realm: 'admin', expect401: true });

// ── resetting a member's sign-in (ADR-0041) ──
/** Starts a reset: the fresh authenticator code of the person asking travels in the body (it is the confirmation). A wrong code answers 401 `mfa_invalid`: an answer for the code field, not the end of the session. */
export const startSignInReset = (id: string, totpCode: string) =>
  adminPost(`/staff/${enc(id)}/reset`, { totpCode }, { schema: StaffResetSentSchema, expect401: true });
export const resendSignInReset = (id: string) => adminPost(`/staff/${enc(id)}/reset/resend`, {}, { schema: StaffResetSentSchema });
export const cancelSignInReset = (id: string) => adminDelete(`/staff/${enc(id)}/reset`, { schema: AdminStaffMemberSchema });
// the member (no session): the answers of these two calls are the same for every link that cannot be used
export const startResetLink = (token: string) =>
  post(`${ADMIN_BASE}/resets/start`, { token }, { schema: ResetStartResponseSchema, realm: 'admin', expect401: true });
export const completeReset = (body: ResetCompleteRequest) =>
  post(`${ADMIN_BASE}/resets/complete`, body, { schema: ResetCompleteResponseSchema, realm: 'admin', expect401: true });
