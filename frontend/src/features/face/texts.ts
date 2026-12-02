import type { FaceCheckStep } from '@cashew/shared';
import { msg } from '../../i18n';
import type { CheckHint } from './check/movementCheck';

/** What the person is asked to do for each movement. The arrows are functional (they show which way to go); screen readers get the words. */
export const FACE_INSTRUCTION: Record<FaceCheckStep, string> = {
  side_a: msg('Turn your head slowly to one side'),
  side_b: msg('Now turn it to the other side'),
  up: msg('Look up'),
  down: msg('Now look down'),
  smile: msg('Smile at the camera'),
};
export const FACE_ARROW: Record<FaceCheckStep, string> = { side_a: '↔', side_b: '↔', up: '↑', down: '↓', smile: '' };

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
  no_face: msg('We cannot see your face. Move into the frame and look at the camera.'),
  too_far: msg('Move a little closer to the camera.'),
  too_near: msg('Move a little farther from the camera.'),
  off_center: msg('Center your face in the frame.'),
  hold_still: msg('Hold still and look straight at the camera.'),
};
