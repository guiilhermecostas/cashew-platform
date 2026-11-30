import type { PixStatus } from '@cashew/shared';
import { tc } from '../../i18n';

/**
 * The state of a Pix charge in words. Its own tiny module (the badge that shows it is in `pixMeta.tsx`) so the screens that only need the words do
 * not carry the badge. "MED" is the name of the bank mechanism (Mecanismo Especial de Devolução): it is the same word in every language.
 */
export const PIX_STATUS_LABEL = (s: PixStatus): string =>
  ({
    pending: tc('Pix status', 'Pending'),
    paid: tc('Pix status', 'Paid'),
    refund_requested: tc('Pix status', 'Refund requested'),
    refunded: tc('Pix status', 'Refunded'),
    med: tc('Pix status', 'MED'),
    expired: tc('Pix status', 'Expired'),
  })[s];
