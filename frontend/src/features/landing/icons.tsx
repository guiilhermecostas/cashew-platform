import type { SVGProps } from 'react';

/** The few glyphs of the landing page, inline (no external assets, CSP-safe). Decorative: every use sits next to its own text label. */
type P = SVGProps<SVGSVGElement>;
const base = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const;

export const ArrowRight = (p: P) => (
  <svg width="20" height="20" viewBox="0 0 24 24" {...base} {...p}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);
export const Chevron = (p: P) => (
  <svg width="16" height="16" viewBox="0 0 24 24" {...base} {...p}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);
export const MenuIcon = (p: P) => (
  <svg width="22" height="22" viewBox="0 0 24 24" {...base} {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </svg>
);
export const CloseIcon = (p: P) => (
  <svg width="22" height="22" viewBox="0 0 24 24" {...base} {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);

/* The four cards under the statement: one pictogram per row, drawn on a 72 grid. */
export const PixGlyph = (p: P) => (
  <svg viewBox="0 0 72 72" {...base} strokeWidth={2.4} {...p}>
    <path d="M36 8 56 28a11 11 0 0 1 0 16L36 64 16 44a11 11 0 0 1 0-16L36 8Z" />
    <path d="m24 36 8-8c2-2 6-2 8 0l8 8M24 36l8 8c2 2 6 2 8 0l8-8" />
  </svg>
);
export const CardGlyph = (p: P) => (
  <svg viewBox="0 0 72 72" {...base} strokeWidth={2.4} {...p}>
    <rect x="9" y="18" width="54" height="36" rx="7" />
    <path d="M9 29h54" strokeWidth={6} />
    <path d="M18 44h14" />
  </svg>
);
export const PhoneGlyph = (p: P) => (
  <svg viewBox="0 0 72 72" {...base} strokeWidth={2.4} {...p}>
    <rect x="22" y="8" width="28" height="56" rx="7" />
    <path d="M32 15h8" />
    <path d="m29 38 5 5 9-11" />
  </svg>
);
export const FlaskGlyph = (p: P) => (
  <svg viewBox="0 0 72 72" {...base} strokeWidth={2.4} {...p}>
    <path d="M28 9h16M31 9v19L16 52a6 6 0 0 0 5 9h30a6 6 0 0 0 5-9L41 28V9" />
    <path d="M22 44h28" />
  </svg>
);

/* The sidebar of the dashboard picture. */
const small = { width: 16, height: 16, viewBox: '0 0 24 24', ...base, strokeWidth: 1.9 } as const;
export const NavHome = () => (
  <svg {...small}>
    <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
  </svg>
);
export const NavPay = () => (
  <svg {...small}>
    <rect x="3" y="6" width="18" height="12" rx="2" />
    <path d="M3 10h18" />
  </svg>
);
export const NavBack = () => (
  <svg {...small}>
    <path d="M4 12a8 8 0 1 0 3-6.2M4 4v5h5" />
  </svg>
);
export const NavWallet = () => (
  <svg {...small}>
    <path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Zm0 0V6a2 2 0 0 1 2-2h10" />
    <circle cx="16" cy="14" r="1.2" />
  </svg>
);
