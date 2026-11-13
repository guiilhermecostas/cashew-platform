/**
 * Versions of the legal documents the user accepts at sign-up. Bump the date whenever the text changes materially; the API stores
 * the accepted versions with the account (proof of consent) and can ask existing users to accept a newer version.
 */
export const TERMS_VERSION = '2026-11-12';
export const PRIVACY_VERSION = '2026-11-12';
export const LEGAL_PATHS = { terms: '/terms', privacy: '/privacy' } as const;
