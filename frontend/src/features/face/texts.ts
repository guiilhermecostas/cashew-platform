import type { FaceStep } from '@cashew/shared';
import { msg } from '../../i18n';

/** What the person is asked to do for each movement. The arrows are functional (they show which way to look); screen readers get the words. */
export const FACE_INSTRUCTION: Record<FaceStep, string> = {
  left: msg('Look to your left'),
  right: msg('Look to your right'),
  smile: msg('Smile at the camera'),
};
export const FACE_ARROW: Record<FaceStep, string> = { left: '←', right: '→', smile: '' };
