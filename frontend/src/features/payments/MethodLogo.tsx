import type { ReactNode } from 'react';
import type { CardBrand, PaymentMethod } from '@cashew/shared';
import { METHOD_LABEL } from './meta';
import { BRAND } from '@cashew/shared';

/**
 * Small payment-method marks drawn as inline SVG (no external assets, CSP-safe). They are simplified, recognisable
 * glyphs for a dashboard list — not the official brand artwork. The tile stays white in both themes so brand
 * colours remain legible.
 */
const FONT = '-apple-system, "Inter Variable", Inter, "Segoe UI", sans-serif';

const APPLE =
  'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701';

const GLYPHS: Record<PaymentMethod, ReactNode> = {
  card: (
    <g fill="none" style={{ stroke: 'var(--mlogo-ink, #404040)' }} strokeWidth="1.4" strokeLinecap="round">
      <rect x="9" y="6.5" width="22" height="13" rx="2.4" />
      <path d="M9 10.6h22" strokeWidth="2.6" stroke={BRAND.fill} />
      <path d="M12.5 15.8h5" />
    </g>
  ),
  apple_pay: (
    <g style={{ fill: 'var(--mlogo-ink, #000)' }}>
      <g transform="translate(6.2 6) scale(.6)">
        <path d={APPLE} />
      </g>
      <text x="21" y="17.4" fontFamily={FONT} fontSize="9.4" fontWeight="600" letterSpacing="-.2">
        Pay
      </text>
    </g>
  ),
  google_pay: (
    <g>
      <g fill="none" strokeWidth="2.5" transform="translate(7.5 5.5)">
        <circle r="0" />
        <circle cx="5.2" cy="7.5" r="4.6" stroke="#ea4335" strokeDasharray="14.5 28.9" strokeDashoffset="-15.9" />
        <circle cx="5.2" cy="7.5" r="4.6" stroke="#fbbc05" strokeDasharray="4.3 24.6" strokeDashoffset="-11.6" />
        <circle cx="5.2" cy="7.5" r="4.6" stroke="#34a853" strokeDasharray="8 21" strokeDashoffset="-3.6" />
        <circle cx="5.2" cy="7.5" r="4.6" stroke="#4285f4" strokeDasharray="3.6 25.3" />
        <path d="M5.4 7.5h4.6" stroke="#4285f4" strokeWidth="2.2" />
      </g>
      <text
        x="19.5"
        y="17.2"
        fontFamily={FONT}
        fontSize="8.6"
        fontWeight="600"
        style={{ fill: 'var(--mlogo-ink-2, #5f6368)' }}
        letterSpacing="-.1"
      >
        Pay
      </text>
    </g>
  ),
  mbway: (
    <g>
      <rect x="8.5" y="6.5" width="23" height="13" rx="2.6" fill="#d6001c" />
      <text x="20" y="15.9" textAnchor="middle" fontFamily={FONT} fontSize="7.4" fontWeight="800" fill="#fff" letterSpacing=".2">
        MB WAY
      </text>
    </g>
  ),
  pix: (
    <g>
      <path
        d="M13 7.4l4.6 4.6-4.6 4.6-4.6-4.6z"
        fill="none"
        strokeWidth="1.8"
        strokeLinejoin="round"
        style={{ stroke: 'var(--mlogo-ink, #404040)' }}
      />
      <text
        x="20.5"
        y="16.2"
        fontFamily={FONT}
        fontSize="9.6"
        fontWeight="700"
        style={{ fill: 'var(--mlogo-ink, #404040)' }}
        letterSpacing="-.1"
      >
        Pix
      </text>
    </g>
  ),
  sepa_debit: (
    <g>
      <text x="20" y="15.6" textAnchor="middle" fontFamily={FONT} fontSize="8.4" fontWeight="800" fill="#1d3f8e" letterSpacing=".3">
        SEPA
      </text>
      <rect x="9" y="18.4" width="22" height="1.6" rx=".8" fill="#f5b800" />
    </g>
  ),
  ideal: (
    <g>
      <rect x="9.5" y="5.5" width="21" height="15" rx="3" fill="#cc0066" />
      <text x="20" y="16.4" textAnchor="middle" fontFamily={FONT} fontSize="8.6" fontWeight="800" fill="#fff" letterSpacing="-.2">
        iDEAL
      </text>
    </g>
  ),
  bank_transfer: (
    <g fill="none" stroke="#404040" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 5.8l9 4.2H11z" />
      <path d="M12.8 12.4v5M17.4 12.4v5M22.6 12.4v5M27.2 12.4v5M11 19.6h18" />
    </g>
  ),
};

const BRAND_LABEL: Record<CardBrand, string> = { visa: 'Visa', mastercard: 'Mastercard' }; // brand names: never translated

const BRAND_GLYPHS: Record<CardBrand, ReactNode> = {
  visa: (
    <text
      x="20"
      y="17"
      textAnchor="middle"
      fontFamily={FONT}
      fontSize="11.5"
      fontWeight="900"
      fontStyle="italic"
      style={{ fill: 'var(--mlogo-visa, #1a1f71)' }}
      letterSpacing="-.4"
    >
      VISA
    </text>
  ),
  mastercard: (
    <g>
      <circle cx="16.2" cy="13" r="6.2" fill="#eb001b" />
      <circle cx="23.8" cy="13" r="6.2" fill="#f79e1b" />
      <path d="M20 8.2a6.2 6.2 0 010 9.6 6.2 6.2 0 010-9.6z" fill="#ff5f00" />
    </g>
  ),
};

/** Name shown next to the logo: the card network when known, otherwise the method. */
export const methodName = (method: PaymentMethod, brand?: CardBrand | null) =>
  method === 'card' && brand ? BRAND_LABEL[brand] : METHOD_LABEL[method];

/** `bare`: just the mark, without the white tile and its border (it follows the theme's ink colours, so it stays legible in dark mode). */
export function MethodLogo({
  method,
  brand,
  size = 'md',
  bare = false,
}: {
  method: PaymentMethod;
  brand?: CardBrand | null;
  size?: 'sm' | 'md';
  bare?: boolean;
}) {
  return (
    <span className={`mlogo mlogo-${size}${bare ? ' mlogo-bare' : ''}`} role="img" aria-label={methodName(method, brand)}>
      <svg viewBox="0 0 40 26" aria-hidden="true" focusable="false">
        {method === 'card' && brand ? BRAND_GLYPHS[brand] : GLYPHS[method]}
      </svg>
    </span>
  );
}

/** Logo + name, for tables and detail rows. */
export function MethodCell({ method, brand }: { method: PaymentMethod; brand?: CardBrand | null }) {
  return (
    <span className="method-cell">
      <MethodLogo method={method} brand={brand} />
      <span>{methodName(method, brand)}</span>
    </span>
  );
}
