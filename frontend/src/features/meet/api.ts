import {
  MeetInvitationListSchema,
  MeetInvitedSchema,
  MeetInviteeListSchema,
  MeetJoinedSchema,
  MeetOkSchema,
  MeetRoomListSchema,
  MeetRoomSchema,
  type MeetInviteRequest,
  type MeetLockRequest,
  type MeetSignal,
  type MeetState,
} from '@cashew/shared';
import type { ZodType, ZodTypeDef } from 'zod';
import { get, getAdminCsrfToken, getCsrfToken, post } from '../../lib/api';

/**
 * Every call of Meet (ADR-0038, ADR-0039), for either door: a member of the console talks to `/api/admin/meet` (the console's own cookie and CSRF token), an
 * invited platform user to `/api/meet` (the platform's own). The code of a meeting only ever travels in a request BODY; the places a call holds are addressed
 * by their own random id.
 */
export type MeetDoor = 'staff' | 'guest';

export const OPEN_MEETINGS_KEY = ['meet', 'open'] as const;
export const INVITATIONS_KEY = ['meet', 'invitations'] as const;

const baseOf = (door: MeetDoor) => (door === 'staff' ? '/api/admin/meet' : '/api/meet');
const realmOf = (door: MeetDoor) => (door === 'staff' ? ('admin' as const) : undefined);

export function meetApiFor(door: MeetDoor) {
  const base = baseOf(door);
  const realm = realmOf(door);
  const opts = <T>(schema: ZodType<T, ZodTypeDef, unknown>, signal?: AbortSignal) => ({
    schema,
    ...(realm ? { realm } : {}),
    ...(signal ? { signal } : {}),
  });
  const place = (peerId: string, what: string) => `${base}/peers/${peerId}/${what}`;
  return {
    door,
    // staff only (the guest door has no such routes)
    listOpen: (signal?: AbortSignal) => get(`${base}/rooms`, opts(MeetRoomListSchema, signal)),
    start: (body: { title: string; listed: boolean }) => post(`${base}/rooms`, body, opts(MeetRoomSchema)),
    invitees: (q: string, signal?: AbortSignal) => get(`${base}/invitees`, { ...opts(MeetInviteeListSchema, signal), query: { q } }),
    invite: (peerId: string, spec: MeetInviteRequest) => post(place(peerId, 'invite'), spec, opts(MeetInvitedSchema)),
    lock: (peerId: string, body: MeetLockRequest) => post(place(peerId, 'lock'), body, opts(MeetOkSchema)),
    end: (peerId: string) => post(place(peerId, 'end'), {}, opts(MeetOkSchema)),
    // guest only
    invitations: (signal?: AbortSignal) => get(`${base}/invitations`, opts(MeetInvitationListSchema, signal)),
    // both
    join: (code: string) => post(`${base}/join`, { code }, opts(MeetJoinedSchema)),
    signals: (peerId: string, messages: Array<{ to: string; signal: MeetSignal }>) =>
      post(place(peerId, 'signal'), { messages }, opts(MeetOkSchema)),
    state: (peerId: string, state: MeetState) => post(place(peerId, 'state'), state, opts(MeetOkSchema)),
    chat: (peerId: string, text: string) => post(place(peerId, 'chat'), { text }, opts(MeetOkSchema)),
    heartbeat: (peerId: string) => post(place(peerId, 'heartbeat'), {}, opts(MeetOkSchema)),
    leave: (peerId: string) => post(place(peerId, 'leave'), {}, opts(MeetOkSchema)),
    eventsUrl: (peerId: string) => place(peerId, 'events'),
    /**
     * Leaving because the page is going away (the tab is closed): an ordinary request would be cancelled by the browser, `keepalive` lets this one finish.
     * Best effort: when it does not get through the server notices the missing stream and removes the person a few seconds later.
     */
    leaveOnUnload: (peerId: string): void => {
      const csrf = door === 'staff' ? getAdminCsrfToken() : getCsrfToken();
      if (!csrf) return;
      try {
        void fetch(place(peerId, 'leave'), {
          method: 'POST',
          keepalive: true,
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
          body: '{}',
        }).catch(() => undefined);
      } catch {
        /* nothing more can be done while the page closes */
      }
    },
  };
}
export type MeetApi = ReturnType<typeof meetApiFor>;

/** The calls the signalling and the controller need, so a test can hand in a fake. */
export type MeetCalls = Pick<
  MeetApi,
  'join' | 'signals' | 'state' | 'chat' | 'heartbeat' | 'leave' | 'end' | 'lock' | 'invite' | 'eventsUrl' | 'leaveOnUnload'
>;
