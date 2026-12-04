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
  type MeetUploaderRequest,
} from '@cashew/shared';
import type { ZodType, ZodTypeDef } from 'zod';
import { ApiError, get, getAdminCsrfToken, getCsrfToken, post } from '../../lib/api';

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
    allowFiles: (peerId: string, body: MeetUploaderRequest) => post(place(peerId, 'uploader'), body, opts(MeetOkSchema)),
    end: (peerId: string) => post(place(peerId, 'end'), {}, opts(MeetOkSchema)),
    // guest only
    invitations: (signal?: AbortSignal) => get(`${base}/invitations`, opts(MeetInvitationListSchema, signal)),
    // both
    join: (code: string) => post(`${base}/join`, { code }, opts(MeetJoinedSchema)),
    signals: (peerId: string, messages: Array<{ to: string; signal: MeetSignal }>) =>
      post(place(peerId, 'signal'), { messages }, opts(MeetOkSchema)),
    state: (peerId: string, state: MeetState) => post(place(peerId, 'state'), state, opts(MeetOkSchema)),
    chat: (peerId: string, text: string) => post(place(peerId, 'chat'), { text }, opts(MeetOkSchema)),
    /**
     * Shares a file in the chat (ADR-0043). Multipart with progress (fetch cannot report upload progress, XHR can); mirrors lib/api.ts: same-origin cookie, the
     * realm's CSRF token from memory, every failure becomes an ApiError. The file comes back to everybody as a chat message: the answer carries nothing.
     */
    shareFile: (peerId: string, file: File, onProgress?: (fraction: number) => void): Promise<void> =>
      new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', place(peerId, 'files'));
        xhr.setRequestHeader('accept', 'application/json');
        const csrf = door === 'staff' ? getAdminCsrfToken() : getCsrfToken();
        if (csrf) xhr.setRequestHeader('x-csrf-token', csrf);
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total);
        };
        xhr.onerror = () => reject(new ApiError(0, 'network_error', 'We could not reach Cash.ew. Check your connection and try again.'));
        xhr.onabort = () => reject(new ApiError(0, 'network_error', 'The upload was cancelled.'));
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) return resolve();
          let env: { code?: ApiError['code']; message?: string; fields?: Record<string, string> } | undefined;
          try {
            env = (JSON.parse(xhr.responseText) as { error?: typeof env }).error;
          } catch {
            /* not JSON */
          }
          reject(new ApiError(xhr.status, env?.code ?? 'unknown', env?.message ?? 'The upload failed. Please try again.', env?.fields));
        };
        const form = new FormData();
        form.append('file', file, file.name);
        xhr.send(form);
      }),
    /**
     * Fetches a file of the meeting and hands it to the browser to save. Done with a request of the page (not a link): the answer of a refusal is read, not
     * shown as a page of JSON, and the bytes are only ever offered for saving, never opened.
     */
    downloadFile: async (peerId: string, file: { id: string; name: string }): Promise<void> => {
      let res: Response;
      try {
        res = await fetch(place(peerId, `files/${file.id}`), { credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
      } catch {
        throw new ApiError(0, 'network_error', 'We could not reach Cash.ew. Check your connection and try again.');
      }
      if (!res.ok) {
        let env: { code?: ApiError['code']; message?: string } | undefined;
        try {
          env = ((await res.json()) as { error?: typeof env }).error;
        } catch {
          /* not JSON */
        }
        throw new ApiError(res.status, env?.code ?? 'unknown', env?.message ?? 'The file could not be downloaded.');
      }
      const url = URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: 'application/octet-stream' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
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
  | 'join'
  | 'signals'
  | 'state'
  | 'chat'
  | 'heartbeat'
  | 'leave'
  | 'end'
  | 'lock'
  | 'allowFiles'
  | 'shareFile'
  | 'downloadFile'
  | 'invite'
  | 'eventsUrl'
  | 'leaveOnUnload'
>;
