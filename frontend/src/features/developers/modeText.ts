import type { Mode } from '@cashew/shared';
import { tc } from '../../i18n';

/**
 * The mode's name inside a sentence ("This key will be created in Live mode."). English keeps the capital it always had; Portuguese says "produção" and
 * "teste" in lower case in the middle of a sentence. The badges and table cells use `t('Live')` / `t('Test')` (title case).
 */
export const modeInSentence = (mode: Mode): string =>
  mode === 'live' ? tc('mode in a sentence', 'Live') : tc('mode in a sentence', 'Test');
