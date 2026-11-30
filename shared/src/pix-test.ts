/**
 * Pix test mode (ADR-0032): the built-in simulator's documents, timings and scenarios. Kept apart from `pix.ts` so that the dashboard's first page does not carry
 * what only the documentation and the server use (the bundle budget counts every byte of the entry chunk).
 */
/** How long a simulated charge that nobody pays stays `pending` in test mode. */
export const PIX_SIMULATED_EXPIRY_SECONDS = 120;
/** Seconds after the code is generated at which each simulated scenario pays; and how long a simulated refund takes. */
export const PIX_SIMULATED_PAY_SECONDS = 5;
export const PIX_SIMULATED_MED_SECONDS = 20;
export const PIX_SIMULATED_REFUND_SECONDS = 3;

export type PixScenario = 'paid' | 'expired' | 'med' | 'unavailable';
export interface PixTestDocument {
  scenario: PixScenario;
  /** Digits only, as the customer would type them. All of them are valid CPFs. */
  document: string;
  outcome: string;
  timing: string;
}
/** Test mode runs against a built-in simulator: nothing is charged and no bank is involved. Any other VALID CPF or CNPJ behaves like the first line. */
export const PIX_TEST_DOCUMENTS: readonly PixTestDocument[] = [
  {
    scenario: 'paid',
    document: '52998224725',
    outcome: 'The customer pays: the payment succeeds',
    timing: `About ${PIX_SIMULATED_PAY_SECONDS} seconds after the code`,
  },
  {
    scenario: 'expired',
    document: '11144477735',
    outcome: 'Nobody pays: the charge expires',
    timing: `After ${PIX_SIMULATED_EXPIRY_SECONDS} seconds`,
  },
  {
    scenario: 'med',
    document: '39053344705',
    outcome: 'The customer pays, then the bank returns it (MED): a chargeback opens',
    timing: `Pays after ${PIX_SIMULATED_PAY_SECONDS} s, MED after ${PIX_SIMULATED_MED_SECONDS} s`,
  },
  {
    scenario: 'unavailable',
    document: '16899535009',
    outcome: 'Pix is unavailable: error processor_unavailable (503), nothing is created',
    timing: 'Immediately',
  },
] as const;
/** The scenario of a (normalised) CPF or CNPJ in test mode. */
export function pixScenarioFor(taxId: string): PixScenario {
  return PIX_TEST_DOCUMENTS.find((t) => t.document === taxId)?.scenario ?? 'paid';
}
