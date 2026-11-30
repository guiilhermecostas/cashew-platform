// `/pure`: importing the module must NOT inject the browser SDK; it is fetched only when a real card form is shown (never in the simulated checkout or on any other page).
import { loadStripe } from '@stripe/stripe-js/pure';
import type { Appearance, Stripe } from '@stripe/stripe-js';
import { BRAND } from '@cashew/shared';

/**
 * Stripe.js is ALWAYS loaded from js.stripe.com by `loadStripe` (never bundled or self-hosted), as Stripe requires for PCI scope.
 * One promise per publishable key so React re-renders never create a second Stripe instance.
 */
const cache = new Map<string, Promise<Stripe | null>>();
export function getStripe(publishableKey: string): Promise<Stripe | null> {
  let p = cache.get(publishableKey);
  if (!p) {
    p = loadStripe(publishableKey);
    cache.set(publishableKey, p);
  }
  return p;
}

/** Stripe's iframe cannot read our CSS variables, so the design tokens (tokens.css) are mirrored here. */
const LIGHT = { primary: BRAND.fill, text: '#171717', background: '#ffffff', muted: '#626262', danger: '#b42318', border: '#cfcfcf' };
const DARK = { primary: BRAND.fill, text: '#f5f5f5', background: '#161616', muted: '#a3a3a3', danger: '#ff8a7d', border: '#363636' };

export function stripeAppearance(dark: boolean): Appearance {
  const c = dark ? DARK : LIGHT;
  return {
    theme: dark ? 'night' : 'stripe',
    labels: 'above',
    variables: {
      colorPrimary: c.primary,
      colorBackground: c.background,
      colorText: c.text,
      colorTextSecondary: c.muted,
      colorDanger: c.danger,
      fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      fontSizeBase: '14px',
      spacingUnit: '4px',
      borderRadius: '8px',
    },
    rules: {
      '.Input': { border: `1px solid ${c.border}`, boxShadow: 'none' },
      '.Input:focus': { border: `1px solid ${c.primary}`, boxShadow: `0 0 0 3px ${c.primary}59` },
      '.Label': { fontWeight: '500' },
    },
  };
}
