/**
 * The id of a sale (ADR-0046): what the merchant sees and what the API returns for a payment and for the session that creates it.
 * `cashew_id_` + 15 random letters and digits (62 symbols, about 89 bits): nothing in it comes from a payment processor, and it is not guessable, so the
 * hosted checkout link built from it stays a capability. The processor's own reference is kept on our side and shown to staff only.
 *
 * Sales created before this format carry `pay_` + 22 characters. They stay valid everywhere an id is read (links already sent, ids merchants stored), so
 * both shapes are accepted; only the new one is ever generated.
 */
export const SALE_ID_PREFIX = 'cashew_id_';
export const SALE_ID_RANDOM_LENGTH = 15;
export const SALE_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' + 'abcdefghijklmnopqrstuvwxyz' + '0123456789';

/** The id this platform generates now. */
export const SALE_ID_RE = /^cashew_id_[A-Za-z0-9]{15}$/;
/** The id sales had before ADR-0046: still accepted, never generated. */
export const LEGACY_SALE_ID_RE = /^pay_[A-Za-z0-9_-]{22}$/;
/** Any id a sale can have. */
export const PAYMENT_ID_RE = /^(?:cashew_id_[A-Za-z0-9]{15}|pay_[A-Za-z0-9_-]{22})$/;

export const isSaleId = (value: unknown): value is string => typeof value === 'string' && PAYMENT_ID_RE.test(value);
