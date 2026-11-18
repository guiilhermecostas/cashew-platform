/**
 * Versions of the legal documents the user accepts at sign-up. Bump the date whenever the text changes materially; the API stores
 * the accepted versions with the account (proof of consent) and can ask existing users to accept a newer version.
 * A version is a date, with an optional revision suffix when the text changes twice on one day ("2026-11-16.2").
 */
export const TERMS_VERSION = '2026-11-16.2';
export const PRIVACY_VERSION = '2026-11-18';
export const LEGAL_PATHS = { terms: '/terms', privacy: '/privacy' } as const;
