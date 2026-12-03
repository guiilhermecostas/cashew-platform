import { msg, t } from '../../../i18n';
import type { EndReason } from './controller';
import type { MediaProblem } from './media';

/** The words of Meet that depend on a state (the English text is the key of the pt-BR catalogue: see i18n/pt-BR/admin/meet.ts). */
const ENDED: Record<EndReason, string> = {
  ended: msg('The meeting was ended by the person who started it.'),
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
  unsupported: msg('This browser cannot use the microphone here. Open the console over https.'),
  failed: msg('The microphone could not be started.'),
};
const CAM: Record<MediaProblem, string> = {
  denied: msg('Camera blocked. Allow it in the address bar to be seen.'),
  missing: msg('No camera found.'),
  busy: msg('The camera is being used by another app.'),
  unsupported: msg('This browser cannot use the camera here. Open the console over https.'),
  failed: msg('The camera could not be started.'),
};
export const micProblem = (p: MediaProblem): string => t(MIC[p]);
export const camProblem = (p: MediaProblem): string => t(CAM[p]);
