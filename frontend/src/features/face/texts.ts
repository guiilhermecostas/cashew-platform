import type { FaceCheckStep } from '@cashew/shared';
import { msg } from '../../i18n';
import type { CheckHint } from './check/movementCheck';

/** What the person is asked to do for each movement. The oval over the camera shows it too (arrows on the side to turn to); this is the line over the picture and what screen readers get. */
export const FACE_INSTRUCTION: Record<FaceCheckStep, string> = {
  side_a: msg('Turn your head slowly to one side'),
  side_b: msg('Now turn it to the other side'),
  up: msg('Look up'),
  down: msg('Now look down'),
  smile: msg('Smile at the camera'),
};

/** The movement as a short phrase, for the list of what was done and for "we did not see you …". */
export const FACE_STEP_NAME: Record<FaceCheckStep, string> = {
  side_a: msg('turn to one side'),
  side_b: msg('turn to the other side'),
  up: msg('look up'),
  down: msg('look down'),
  smile: msg('smile'),
};

/** Why the check cannot read the face right now, and what to do about it. */
export const FACE_HINT: Record<Exclude<CheckHint, null>, string> = {
  no_face: msg('We cannot see your face. Fit it inside the oval and look at the camera.'),
  too_far: msg('Move a little closer to the camera.'),
  too_near: msg('Move a little farther from the camera.'),
  off_center: msg('Center your face in the oval.'),
  hold_still: msg('Hold still and look straight at the camera.'),
};
