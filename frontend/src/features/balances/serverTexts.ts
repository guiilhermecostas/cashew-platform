import { msg, tServer } from '../../i18n';

/**
 * Texts the SERVER puts in a withdrawal (backend/src/modules/payments/payouts.ts): the destination of a simulated test withdrawal. Listed here so the
 * extraction check sees it; `payoutDestination` translates it where it is shown (anything else, a real wallet label, stays as it is).
 */
export const SERVER_DESTINATIONS = [msg('Test wallet (simulated)')] as const;
export const payoutDestination = (destination: string): string => tServer(destination);
