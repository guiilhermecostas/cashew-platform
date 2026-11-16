import { PAYOUT_NETWORKS, type PayoutNetwork } from '@cashew/shared';
import { msg, t } from '../../i18n';

/**
 * The English texts that live in `shared/payout-networks.ts` (the address hint and the placeholder of each network), listed here so they can be translated
 * where they are shown. The network NAMES ("Tron (TRC20)") are proper names and never change. `sharedTexts.test.ts` fails when the shared source has a text
 * that is not listed (or one that changed), so a new network or a new wording cannot reach a screen untranslated.
 */
export const NETWORK_TEXTS: Record<PayoutNetwork, { placeholder: string; addressHint: string }> = {
  tron: { placeholder: msg('T… (34 characters)'), addressHint: msg('Starts with T and has 34 characters.') },
  ethereum: { placeholder: msg('0x… (42 characters)'), addressHint: msg('Starts with 0x and has 42 characters.') },
  bsc: { placeholder: msg('0x… (42 characters)'), addressHint: msg('Starts with 0x and has 42 characters.') },
  polygon: { placeholder: msg('0x… (42 characters)'), addressHint: msg('Starts with 0x and has 42 characters.') },
  solana: { placeholder: msg('Base58 address (32–44 characters)'), addressHint: msg('A Base58 address of 32 to 44 characters.') },
};

export const networkPlaceholder = (n: PayoutNetwork): string => t(NETWORK_TEXTS[n].placeholder);
export const networkAddressHint = (n: PayoutNetwork): string => t(NETWORK_TEXTS[n].addressHint);
export const NETWORK_IDS = PAYOUT_NETWORKS;
