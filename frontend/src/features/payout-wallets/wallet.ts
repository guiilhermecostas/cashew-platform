import { PAYOUT_NETWORK_META, normalizeAddress, type PayoutNetwork } from '@cashew/shared';
import { t } from '../../i18n';
import { networkAddressHint } from './sharedTexts';

export type FieldCheck = { state: 'empty' | 'incomplete' | 'valid' | 'invalid'; message?: string };

/**
 * Live feedback while a wallet address is typed or pasted, with the same check the API runs (`normalizeAddress`, shared). Nothing is called
 * "invalid" until the value is long enough to be a complete address, and a valid one is never a promise that the wallet is on that network.
 */
export function checkAddress(network: PayoutNetwork, value: string): FieldCheck {
  const v = value.trim();
  if (!v) return { state: 'empty' };
  if (normalizeAddress(network, v) !== null) return { state: 'valid' };
  const meta = PAYOUT_NETWORK_META[network];
  // EVM: 42 characters, Tron: 34, Solana: 32 to 44. Shorter than that is still being typed.
  const complete = network === 'tron' ? 34 : network === 'solana' ? 32 : 42;
  if (v.length < complete) return { state: 'incomplete' };
  return {
    state: 'invalid',
    message: t('This is not a valid {network} address. {hint} Check it for typos.', {
      network: meta.name,
      hint: networkAddressHint(network),
    }),
  };
}

/** The legal name entered in verification, as the suggested wallet name ("Ada Lovelace" → "Ada's wallet"). */
export const suggestedWalletName = (d: Record<string, string> | null): string => {
  const first = d?.legalFirstName || d?.representativeFirstName;
  return first ? t('{name}’s wallet', { name: first }) : t('Main wallet');
};
