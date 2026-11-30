import { z } from 'zod';
import { IsoDate } from './common.js';
import { PayoutNetworkSchema, normalizeAddress, PAYOUT_NETWORK_META } from './payout-networks.js';
import { PixKeySchema, PixKeyTypeSchema } from './pix-keys.js';
import { shortText } from './validators.js';

/**
 * Payout accounts are USDT wallets: a network + an address (ADR-0017). A merchant may have several (MAX_ACTIVE_PAYOUT_ACCOUNTS), each added
 * with two independent proofs (a code e-mailed to the user and a code from their authenticator app) and then reviewed by Cash.ew staff before
 * a live withdrawal may go to it. Before identity approval, wallets are added through the verification wizard (`/api/kyc/payout-accounts`).
 */
export const PAYOUT_CODE_LENGTH = 6;
export const PAYOUT_REQUEST_TTL_MINUTES = 10;
/** Wallets in review or approved (not removed). The limit keeps the review queue and the blast radius of a stolen session small. */
export const MAX_ACTIVE_PAYOUT_ACCOUNTS = 5;

export const PAYOUT_ACCOUNT_STATUSES = ['in_review', 'approved', 'rejected'] as const;
export const PayoutAccountStatusSchema = z.enum(PAYOUT_ACCOUNT_STATUSES);
export type PayoutAccountStatus = z.infer<typeof PayoutAccountStatusSchema>;

/**
 * A wallet as the merchant types it: the network, the address and a name to recognise it by. The address is validated for the network (format and
 * checksum, never against a blockchain) and returned in its canonical form (`normalizeAddress`).
 */
export const PayoutAccountRequestBodySchema = z
  .object({ network: PayoutNetworkSchema, address: z.string().trim().min(1, 'Enter the wallet address').max(100), name: shortText(40) })
  .strict()
  .superRefine((v, ctx) => {
    if (normalizeAddress(v.network, v.address) === null)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['address'],
        message: `Enter a valid ${PAYOUT_NETWORK_META[v.network].name} address. ${PAYOUT_NETWORK_META[v.network].addressHint}`,
      });
  })
  .transform((v) => ({ ...v, address: normalizeAddress(v.network, v.address)! }));
export type PayoutAccountRequestBody = z.infer<typeof PayoutAccountRequestBodySchema>;

/**
 * A Pix KEY as a payout account (ADR-0034): the kind of key picked by the merchant, the key (read according to its kind, so a CPF is never taken for a phone
 * number) and a name to recognise it by. Added, reviewed and removed exactly like a wallet. BRL withdrawals only.
 */
export const PixKeyAccountRequestBodySchema = z
  .object({
    kind: z.literal('pix'),
    keyType: PixKeyTypeSchema,
    key: z.string({ required_error: 'Enter the Pix key' }).max(100),
    name: shortText(40),
  })
  .strict()
  .superRefine((v, ctx) => {
    const parsed = PixKeySchema.safeParse({ keyType: v.keyType, key: v.key });
    if (!parsed.success) for (const i of parsed.error.issues) ctx.addIssue({ code: 'custom', path: i.path, message: i.message });
  })
  .transform((v) => ({ ...v, ...PixKeySchema.parse({ keyType: v.keyType, key: v.key }) }));
export type PixKeyAccountRequestBody = z.infer<typeof PixKeyAccountRequestBodySchema>;

/** Either kind of payout account, as `POST /api/payout-accounts/requests` takes it: a `kind: "pix"` body is a Pix key, anything else is a wallet. */
export type AnyPayoutAccountRequestBody = PayoutAccountRequestBody | PixKeyAccountRequestBody;
export const isPixAccountBody = (raw: unknown): boolean => !!raw && typeof raw === 'object' && (raw as { kind?: unknown }).kind === 'pix';

/** A payout account as the merchant sees it: the full address is encrypted at rest and only ever shown masked. */
export const PayoutAccountSchema = z.object({
  id: z.string(),
  /** `wallet` (a USDT wallet, the default) or `pix` (a Pix key, ADR-0034). */
  kind: z.enum(['wallet', 'pix']).optional(),
  /** The blockchain of a wallet; null for a Pix key. */
  network: PayoutNetworkSchema.nullable(),
  /** The kind of a Pix key (`cpf`, `cnpj`, `email`, `phone`, `random`); null for a wallet. */
  pixKeyType: PixKeyTypeSchema.nullable().optional(),
  /** The name the merchant gave it ("Main wallet"). */
  name: z.string(),
  /** Masked: "Tron (TRC20) · TXyz12…9aBc". */
  label: z.string(),
  /** A live withdrawal may only go to an `approved` account. Approval is manual (identity review, or Cash.ew staff for accounts added later). */
  status: PayoutAccountStatusSchema,
  /** Why it was rejected (only when `status` is `rejected`). */
  rejectionReason: z.string().nullable(),
  createdAt: IsoDate,
});
export type PayoutAccountDto = z.infer<typeof PayoutAccountSchema>;

export const PayoutAccountRequestResponseSchema = z.object({
  /** Opaque, unguessable; hashed at rest. Keep it in memory only. */
  requestId: z.string(),
  kind: z.enum(['wallet', 'pix']).optional(),
  network: PayoutNetworkSchema.nullable(),
  pixKeyType: PixKeyTypeSchema.nullable().optional(),
  /** Masked label of the wallet being added: first 6 and last 4 characters only (a Pix key: masked by its kind). */
  label: z.string(),
  emailMasked: z.string(),
  codeLength: z.number().int(),
  expiresAt: IsoDate,
  resendAvailableAt: IsoDate,
});
export type PayoutAccountRequestResponse = z.infer<typeof PayoutAccountRequestResponseSchema>;

const sixDigits = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit code');

/** Step 2: BOTH factors in one call. */
export const PayoutAccountConfirmSchema = z.object({ emailCode: sixDigits, totpCode: sixDigits }).strict();
export type PayoutAccountConfirm = z.infer<typeof PayoutAccountConfirmSchema>;

/** Removing an in-review or approved account: the authenticator code (the password step-up is a separate, session-level check). */
export const PayoutAccountRemoveSchema = z.object({ totpCode: sixDigits }).strict();
export type PayoutAccountRemove = z.infer<typeof PayoutAccountRemoveSchema>;

export const PayoutAccountListSchema = z.object({ data: z.array(PayoutAccountSchema) });
export type PayoutAccountList = z.infer<typeof PayoutAccountListSchema>;

/** Dev-only: reject with a reason shown to the owner. */
export const PayoutAccountRejectSchema = z.object({ reason: z.string().trim().min(1).max(300).optional() }).strict();
