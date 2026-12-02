import type { Catalogue } from '../../runtime';
import disputes from './disputes';
import marketing from './marketing';
import meet from './meet';
import merchants from './merchants';
import people from './people';
import pix from './pix-acquirer';
import pixOut from './pix-out';
import pricing from './pricing';
import shell from './shell';

/**
 * Brazilian Portuguese for the staff console (`/admin`): its own chunk, loaded only when the console is opened in Portuguese (merchants never download
 * it). One file per area, keyed by the ENGLISH text; a text the app already translates keeps the app's wording (see i18n/catalogs.ts).
 */
const catalogue: Catalogue = { ...shell, ...people, ...merchants, ...pricing, ...marketing, ...disputes, ...pix, ...pixOut, ...meet };
export default catalogue;
