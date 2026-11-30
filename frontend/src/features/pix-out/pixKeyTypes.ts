import { PIX_KEY_TYPES, type PixKeyType } from '@cashew/shared';
import { msg, t } from '../../i18n';

/**
 * How each kind of Pix key is called, typed and explained. The labels and hints are marked with `msg()` so they are translated where they are shown; the
 * placeholders are formats (digits, an address), not words, and stay as they are.
 */
const TEXT: Record<PixKeyType, { label: string; hint: string; placeholder: string }> = {
  cpf: { label: msg('CPF'), hint: msg('The 11 digits of the CPF.'), placeholder: '000.000.000-00' },
  cnpj: { label: msg('CNPJ'), hint: msg('The 14 characters of the CNPJ.'), placeholder: '00.000.000/0000-00' },
  email: { label: msg('E-mail'), hint: msg('The e-mail address registered as a Pix key.'), placeholder: 'name@example.com' },
  phone: {
    label: msg('Mobile phone'),
    hint: msg('The mobile number registered as a Pix key, with the area code.'),
    placeholder: '(11) 91234-5678',
  },
  random: {
    label: msg('Random key'),
    hint: msg('The 36-character random key shown in your bank app.'),
    placeholder: '123e4567-e89b-42d3-a456-426614174000',
  },
};
export const PIX_KEY_TYPE_IDS = PIX_KEY_TYPES;
export const pixKeyTypeLabel = (k: PixKeyType): string => t(TEXT[k].label);
export const pixKeyTypeHint = (k: PixKeyType): string => t(TEXT[k].hint);
export const pixKeyTypePlaceholder = (k: PixKeyType): string => TEXT[k].placeholder;

/** The name suggested for a first Pix key, from the legal name entered in verification ("Ada Lovelace" → "Ada’s Pix key"). */
export const suggestedPixName = (d: Record<string, string> | null): string => {
  const first = d?.legalFirstName || d?.representativeFirstName;
  return first ? t('{name}’s Pix key', { name: first }) : t('Main Pix key');
};
