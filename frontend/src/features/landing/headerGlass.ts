/**
 * The glass of the landing header (GlassSurface, see GlassSurface.tsx). The values are shared with landing.contrast.test.ts, which checks the header
 * text against the worst background that can be behind the glass.
 *  - `tint`: opacity of the BLACK tint over the glass where the browser bends the light (Chromium): the animation behind can be as bright as pure white,
 *    so the tint is what keeps the links readable;
 *  - the frosted fallback (Safari, Firefox) has its own, darker tint in WelcomePage.css (`--lp-glass-fallback-tint`).
 */
export const HEADER_GLASS = { tint: 0.65, radius: 32, distortion: -180, displace: 0.5, saturation: 1.2 } as const;
