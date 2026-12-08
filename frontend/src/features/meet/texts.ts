import type { MeetCap } from '@cashew/shared';
import { msg, t } from '../../i18n';
import type { EndReason } from './controller';
import type { MediaProblem } from './media';

/** The words of Meet that depend on a state (the English text is the key of the pt-BR catalogue: see i18n/pt-BR/admin/meet.ts). */
const ENDED: Record<EndReason, string> = {
  ended: msg('The meeting was ended by an administrator or by the person who started it.'),
  expired: msg('The meeting reached its time limit and was closed.'),
  replaced: msg('You joined this meeting from another tab or device, so this one was closed.'),
  session_ended: msg('Your session ended, so you left the meeting. Sign in again to join.'),
  server_stopping: msg('The server is restarting, so the meeting ended. Start a new one in a moment.'),
  removed: msg('You are no longer in this meeting.'),
  lost: msg('The connection to the meeting was lost.'),
};
export const endedText = (r: EndReason): string => t(ENDED[r]);

const MIC: Record<MediaProblem, string> = {
  denied: msg('Microphone blocked. Allow it in the address bar to be heard.'),
  missing: msg('No microphone found.'),
  busy: msg('The microphone is being used by another app.'),
  unsupported: msg('This browser cannot use the microphone here. Open the page over https.'),
  failed: msg('The microphone could not be started.'),
};
const CAM: Record<MediaProblem, string> = {
  denied: msg('Camera blocked. Allow it in the address bar to be seen.'),
  missing: msg('No camera found.'),
  busy: msg('The camera is being used by another app.'),
  unsupported: msg('This browser cannot use the camera here. Open the page over https.'),
  failed: msg('The camera could not be started.'),
};
export const micProblem = (p: MediaProblem): string => t(MIC[p]);
export const camProblem = (p: MediaProblem): string => t(CAM[p]);

/** What an administrator can lock, said one by one (a sentence cannot be built from parts in every language). */
export const MY_LOCK_NOTE: Record<MeetCap, string> = {
  audio: msg('Your microphone is locked by an administrator.'),
  video: msg('Your camera is locked by an administrator.'),
  screen: msg('Screen sharing is locked for you by an administrator.'),
  chat: msg('The chat is locked for you by an administrator.'),
};
export const ALL_LOCK: Record<MeetCap, [lock: string, unlock: string]> = {
  audio: [msg('Lock everyone’s microphone'), msg('Unlock everyone’s microphone')],
  video: [msg('Lock everyone’s camera'), msg('Unlock everyone’s camera')],
  screen: [msg('Lock everyone’s screen sharing'), msg('Unlock everyone’s screen sharing')],
  chat: [msg('Lock everyone’s chat'), msg('Unlock everyone’s chat')],
};
export const PERSON_LOCK: Record<MeetCap, [lock: string, unlock: string]> = {
  audio: [msg('Lock the microphone of {name}'), msg('Unlock the microphone of {name}')],
  video: [msg('Lock the camera of {name}'), msg('Unlock the camera of {name}')],
  screen: [msg('Lock the screen sharing of {name}'), msg('Unlock the screen sharing of {name}')],
  chat: [msg('Lock the chat of {name}'), msg('Unlock the chat of {name}')],
};
export const CAP_LABEL: Record<MeetCap, string> = {
  audio: msg('Microphones'),
  video: msg('Cameras'),
  screen: msg('Screen sharing'),
  chat: msg('Chat'),
};

/** Why a file was not sent, checked on the page before anything is uploaded (the server says the same when it is asked). */
export const FILE_REFUSED = {
  empty: msg('The file is empty.'),
  big: msg('The file is larger than {size} MB.'),
  kind: msg(
    'This kind of file cannot be shared here. Documents, spreadsheets, presentations, pictures, videos, text files and zip archives can.',
  ),
} as const;
