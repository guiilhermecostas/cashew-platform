import { MeetJoinedSchema, MeetOkSchema, MeetRoomListSchema, MeetRoomSchema, type MeetSignal, type MeetState } from '@cashew/shared';
import { ADMIN_BASE, ADMIN_KEY, adminGet, adminPost } from '../api';
import { getAdminCsrfToken } from '../../../lib/api';

/** Every call of Meet (ADR-0038). The code of a meeting only ever travels in a request BODY; the places a call holds are addressed by their own random id. */
export const MEET_KEY = [ADMIN_KEY, 'meet'] as const;
export const OPEN_MEETINGS_KEY = [...MEET_KEY, 'open'] as const;

export const listOpenMeetings = (signal?: AbortSignal) =>
  adminGet('/meet/rooms', { schema: MeetRoomListSchema, ...(signal ? { signal } : {}) });
export const startMeeting = (body: { title: string; listed: boolean }) => adminPost('/meet/rooms', body, { schema: MeetRoomSchema });
export const joinMeeting = (code: string) => adminPost('/meet/join', { code }, { schema: MeetJoinedSchema });

const place = (peerId: string, what: string) => `/meet/peers/${peerId}/${what}`;
export const sendSignals = (peerId: string, messages: Array<{ to: string; signal: MeetSignal }>) =>
  adminPost(place(peerId, 'signal'), { messages }, { schema: MeetOkSchema });
export const sendState = (peerId: string, state: MeetState) => adminPost(place(peerId, 'state'), state, { schema: MeetOkSchema });
export const sendHeartbeat = (peerId: string) => adminPost(place(peerId, 'heartbeat'), {}, { schema: MeetOkSchema });
export const leaveMeeting = (peerId: string) => adminPost(place(peerId, 'leave'), {}, { schema: MeetOkSchema });
export const endMeeting = (peerId: string) => adminPost(place(peerId, 'end'), {}, { schema: MeetOkSchema });
export const eventsUrl = (peerId: string) => `${ADMIN_BASE}${place(peerId, 'events')}`;

/**
 * Leaving because the page is going away (the tab is closed): an ordinary request would be cancelled by the browser, `keepalive` lets this one finish.
 * Best effort: when it does not get through the server notices the missing stream and removes the person a few seconds later.
 */
export function leaveOnUnload(peerId: string): void {
  const csrf = getAdminCsrfToken();
  if (!csrf) return;
  try {
    void fetch(`${ADMIN_BASE}${place(peerId, 'leave')}`, {
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: '{}',
    }).catch(() => undefined);
  } catch {
    /* nothing more can be done while the page closes */
  }
}

/** The calls the signalling and the controller need, as one object so a test can hand in a fake. */
export interface MeetApi {
  join: typeof joinMeeting;
  signals: typeof sendSignals;
  state: typeof sendState;
  heartbeat: typeof sendHeartbeat;
  leave: typeof leaveMeeting;
  end: typeof endMeeting;
}
export const meetApi: MeetApi = {
  join: joinMeeting,
  signals: sendSignals,
  state: sendState,
  heartbeat: sendHeartbeat,
  leave: leaveMeeting,
  end: endMeeting,
};
