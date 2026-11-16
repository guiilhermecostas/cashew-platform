import type { Catalogue } from '../runtime';
import chrome from './docs/chrome';
import content from './docs/content';

/**
 * pt-BR: the documentation tab (loaded when the tab opens, a chunk of its own). The PROSE (`./docs/content.ts`) and the interface (`./docs/chrome.ts`).
 * Code, field names, endpoints, headers, events and error codes are NEVER translated: the tests fail if a translation touches a code span or a link.
 */
const catalogue: Catalogue = { ...content, ...chrome };
export default catalogue;
