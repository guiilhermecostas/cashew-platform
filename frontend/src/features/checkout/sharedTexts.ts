import { msg } from '../../i18n';

/**
 * Texts that live in `@cashew/shared` (the test cards and the MB WAY simulator, shown in TEST mode only, and the MB WAY failure reasons). They are English
 * data shared with the server, listed here once so the extraction check sees them, and translated where they are shown (`t(text)`).
 */
export const SHARED_CHECKOUT_TEXTS: readonly string[] = [
  // test cards (test mode only): what each one does
  msg('Payment succeeds'),
  msg('Requires 3-D Secure authentication'),
  msg('Declined: insufficient funds'),
  msg('Declined: generic decline'),
  msg('Declined: expired card'),
  msg('Declined: incorrect CVC'),
  // card field guidance
  msg('Any future date, e.g. 12/34'),
  msg('Any 3 digits (4 for American Express)'),
  msg('Any, e.g. 12345'),
  // MB WAY simulator numbers
  msg('About 5 seconds after the request'),
  msg('The customer approves: the payment succeeds'),
  msg('About 3 seconds after the request'),
  msg('The customer declines: failed, mbway_declined'),
  msg('After 120 seconds'),
  msg('Nobody answers: failed, mbway_expired'),
  msg('Immediately'),
  msg('MB WAY is unavailable: error processor_unavailable (503), nothing is created'),
  msg('The bank rejects it: failed, mbway_rejected'),
  // MB WAY failure texts
  msg('The customer declined the payment in the MB WAY app.'),
  msg('MB WAY or the customer’s bank did not authorise the payment.'),
  msg('The customer did not approve in time.'),
];
