import type { Catalogue } from '../runtime';
import auth from './auth';
import balances from './balances';
import chargebacks from './chargebacks';
import checkout from './checkout';
import developers from './developers';
import face from './face';
import home from './home';
import kpi from './kpi';
import landing from './landing';
import messages from './messages';
import notifications from './notifications';
import onboarding from './onboarding';
import payments from './payments';
import pix from './pix';
import pixOut from './pix-out';
import reserves from './reserves';
import settings from './settings';
import shell from './shell';
import team from './team';
import ui from './ui';
import wallets from './wallets';

/**
 * Brazilian Portuguese (pt-BR): everything on the screens except the documentation (see ./docs). One file per area of the app, each keyed by the
 * ENGLISH text. `npm run i18n:check` fails when a text of the code has no entry here, an entry is no longer used, or the placeholders differ.
 */
const catalogue: Catalogue = {
  ...ui,
  ...shell,
  ...home,
  ...payments,
  ...pix,
  ...pixOut,
  ...balances,
  ...reserves,
  ...kpi,
  ...wallets,
  ...onboarding,
  ...settings,
  ...team,
  ...auth,
  ...chargebacks,
  ...checkout,
  ...developers,
  ...face,
  ...landing,
  ...notifications,
  ...messages,
};
export default catalogue;

const fixedText = (k: string) => k.replace(/\{\w+\}/g, '').trim().length;
/**
 * The texts that come FROM THE SERVER and carry values (error messages; the sentences of the KPI insights): only these may be matched as patterns with
 * `{placeholders}` (see `tServer`). Short interface patterns such as "{from} to {to}" must never match a server message, so from the KPI catalogue only
 * the long ones (at least 15 characters that are not placeholders) count.
 */
export const serverKeys: readonly string[] = [
  ...Object.keys(messages),
  ...Object.keys(kpi).filter((k) => /\{\w+\}/.test(k) && fixedText(k) >= 15),
];
