/**
 * GlassSurface: a pane of glass. In browsers that can run an SVG filter inside `backdrop-filter` (Chromium) it BENDS whatever is behind it at its edges
 * (a displacement map split into red, green and blue so the edge shows colour fringes); everywhere else (Safari, Firefox) it is frosted glass.
 *
 * VENDORED from React Bits (https://reactbits.dev, "Glass Surface"), ported from JavaScript to TypeScript. Only what this product uses was brought:
 * the SVG-filter glass and the frosted fallback. The WebGL glass (`backdrop`, `renderer`) and the outline from an image (`shape`) were left out, so those
 * props do not exist here instead of being accepted and ignored. Changes from the published component:
 *  - the displacement map is built by a pure function (glassMap) and the effects list their dependencies, so no lint rule is switched off;
 *  - every number is checked (a NaN or Infinity can never reach the SVG that is built), the blend mode is a closed list and the ids come from `useId`;
 *  - it never throws without ResizeObserver (jsdom, old browsers);
 *  - the keyboard focus ring is the product's orange (see GlassSurface.css), not blue.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import './GlassSurface.css';

export type GlassBlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity'
  | 'plus-darker'
  | 'plus-lighter';
export type GlassChannel = 'R' | 'G' | 'B';

export interface GlassSurfaceProps {
  children?: ReactNode;
  /** Width in px, or any CSS value like '100%'. */
  width?: number | string;
  /** Height in px, or any CSS value like 'auto'. */
  height?: number | string;
  /** Corner radius in px. */
  borderRadius?: number;
  /** Width of the bending edge, as a fraction of the shorter side. */
  borderWidth?: number;
  /** Brightness of the calm centre, in %: 50 leaves it undistorted. */
  brightness?: number;
  /** How strongly the calm centre holds the view still, from 0 to 1. */
  opacity?: number;
  /** Softness of the transition from the bending edge to the calm centre, in px. */
  blur?: number;
  /** Blurs the light coming through the glass, for a frosted look. */
  displace?: number;
  /** Opacity of the tint over the glass, from 0 to 1 (white in a light colour scheme, black in a dark one). */
  backgroundOpacity?: number;
  /** Saturation of what is seen through the glass. */
  saturation?: number;
  /** How strongly the edge bends what is behind it; negative values pull the view inward. */
  distortionScale?: number;
  redOffset?: number;
  greenOffset?: number;
  blueOffset?: number;
  /** Channel of the displacement map that moves pixels sideways / up and down. */
  xChannel?: GlassChannel;
  yChannel?: GlassChannel;
  /** How the two edge gradients of the displacement map are combined. */
  mixBlendMode?: GlassBlendMode;
  /** False uses the frosted glass look everywhere. */
  refraction?: boolean;
  className?: string;
  style?: CSSProperties;
}

const idsOf = (uniqueId: string) => ({ red: `red-grad-${uniqueId}`, blue: `blue-grad-${uniqueId}`, soft: `soft-${uniqueId}` });
const finite = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

interface MapParams {
  width: number;
  height: number;
  borderRadius: number;
  borderWidth: number;
  brightness: number;
  opacity: number;
  blur: number;
  mixBlendMode: GlassBlendMode;
  ids: { red: string; blue: string; soft: string };
}

/** The displacement map of the filter, as an SVG data URL: two edge gradients (red from the sides, blue from the top) over black, plus a calm centre. */
export function glassMap(p: MapParams): string {
  const edge = Math.min(p.width, p.height) * (p.borderWidth * 0.5);
  const svg = `
      <svg width="${p.width}" height="${p.height}" viewBox="0 0 ${p.width} ${p.height}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="${p.ids.red}" x1="100%" y1="0%" x2="0%" y2="0%">
            <stop offset="0%" stop-color="#0000"/>
            <stop offset="100%" stop-color="red"/>
          </linearGradient>
          <linearGradient id="${p.ids.blue}" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#0000"/>
            <stop offset="100%" stop-color="blue"/>
          </linearGradient>
          <filter id="${p.ids.soft}" filterUnits="userSpaceOnUse" x="0" y="0" width="${p.width}" height="${p.height}" color-interpolation-filters="sRGB">
            <feGaussianBlur stdDeviation="${p.blur}" />
          </filter>
        </defs>
        <rect x="0" y="0" width="${p.width}" height="${p.height}" fill="black"></rect>
        <rect x="0" y="0" width="${p.width}" height="${p.height}" rx="${p.borderRadius}" fill="url(#${p.ids.red})" />
        <rect x="0" y="0" width="${p.width}" height="${p.height}" rx="${p.borderRadius}" fill="url(#${p.ids.blue})" style="mix-blend-mode: ${p.mixBlendMode}" />
        <rect x="${edge}" y="${edge}" width="${p.width - edge * 2}" height="${p.height - edge * 2}" rx="${p.borderRadius}" fill="hsl(0 0% ${p.brightness}% / ${p.opacity})" filter="url(#${p.ids.soft})" />
      </svg>
    `;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Can this browser run an SVG filter as a `backdrop-filter`? Chromium can; Safari and Firefox cannot (they get the frosted glass). */
export function supportsSvgBackdropFilter(filterId: string): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const ua = navigator.userAgent;
  const isWebkit = /Safari/.test(ua) && !/Chrome/.test(ua);
  const isFirefox = /Firefox/.test(ua);
  if (isWebkit || isFirefox) return false;
  const probe = document.createElement('div');
  probe.style.backdropFilter = `url(#${filterId})`;
  return probe.style.backdropFilter !== '';
}

const GlassSurface = ({
  children,
  width = 200,
  height = 80,
  borderRadius = 20,
  borderWidth = 0.07,
  brightness = 50,
  opacity = 0.93,
  blur = 11,
  displace = 0,
  backgroundOpacity = 0,
  saturation = 1,
  distortionScale = -180,
  redOffset = 0,
  greenOffset = 10,
  blueOffset = 20,
  xChannel = 'R',
  yChannel = 'G',
  mixBlendMode = 'difference',
  refraction = true,
  className = '',
  style = {},
}: GlassSurfaceProps) => {
  const uniqueId = useId().replace(/:/g, '-');
  const filterId = `glass-filter-${uniqueId}`;

  const [svgSupported] = useState(() => supportsSvgBackdropFilter(filterId));
  const [boxSize, setBoxSize] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const feImageRef = useRef<SVGFEImageElement>(null);
  const redRef = useRef<SVGFEDisplacementMapElement>(null);
  const greenRef = useRef<SVGFEDisplacementMapElement>(null);
  const blueRef = useRef<SVGFEDisplacementMapElement>(null);
  const blurRef = useRef<SVGFEGaussianBlurElement>(null);

  const safe = {
    borderRadius: clamp(finite(borderRadius, 20), 0, 1000),
    borderWidth: clamp(finite(borderWidth, 0.07), 0, 0.5),
    brightness: clamp(finite(brightness, 50), 0, 100),
    opacity: clamp(finite(opacity, 0.93), 0, 1),
    blur: clamp(finite(blur, 11), 0, 100),
    displace: clamp(finite(displace, 0), 0, 50),
    frost: clamp(finite(backgroundOpacity, 0), 0, 1),
    saturation: clamp(finite(saturation, 1), 0, 4),
    distortionScale: clamp(finite(distortionScale, -180), -1000, 1000),
    redOffset: clamp(finite(redOffset, 0), -200, 200),
    greenOffset: clamp(finite(greenOffset, 10), -200, 200),
    blueOffset: clamp(finite(blueOffset, 20), -200, 200),
  };

  // The map depends on the size of the glass, which the layout decides: a ResizeObserver reports it and the effect below builds the map again.
  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setBoxSize(`${element.offsetWidth}x${element.offsetHeight}`));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    const url = glassMap({
      width: Math.round(rect?.width || 400),
      height: Math.round(rect?.height || 200),
      borderRadius: safe.borderRadius,
      borderWidth: safe.borderWidth,
      brightness: safe.brightness,
      opacity: safe.opacity,
      blur: safe.blur,
      mixBlendMode,
      ids: idsOf(uniqueId),
    });
    feImageRef.current?.setAttribute('href', url);
    (
      [
        [redRef, safe.redOffset],
        [greenRef, safe.greenOffset],
        [blueRef, safe.blueOffset],
      ] as const
    ).forEach(([ref, offset]) => {
      ref.current?.setAttribute('scale', String(safe.distortionScale + offset));
      ref.current?.setAttribute('xChannelSelector', xChannel);
      ref.current?.setAttribute('yChannelSelector', yChannel);
    });
    blurRef.current?.setAttribute('stdDeviation', String(safe.displace));
  }, [
    boxSize,
    width,
    height,
    safe.borderRadius,
    safe.borderWidth,
    safe.brightness,
    safe.opacity,
    safe.blur,
    safe.displace,
    safe.distortionScale,
    safe.redOffset,
    safe.greenOffset,
    safe.blueOffset,
    xChannel,
    yChannel,
    mixBlendMode,
    uniqueId,
  ]);

  const refractive = svgSupported && refraction;

  const containerStyle = {
    ...style,
    width: typeof width === 'number' ? `${width}px` : width,
    height: typeof height === 'number' ? `${height}px` : height,
    borderRadius: `${safe.borderRadius}px`,
    '--glass-frost': safe.frost,
    '--glass-saturation': safe.saturation,
    '--filter-id': `url(#${filterId})`,
  } as CSSProperties;

  return (
    <div
      ref={containerRef}
      className={`glass-surface ${refractive ? 'glass-surface--svg' : 'glass-surface--fallback'}${className ? ` ${className}` : ''}`}
      style={containerStyle}
    >
      <svg className="glass-surface__filter" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
        <defs>
          <filter id={filterId} colorInterpolationFilters="sRGB" x="0%" y="0%" width="100%" height="100%">
            <feImage ref={feImageRef} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="map" />

            <feDisplacementMap ref={redRef} in="SourceGraphic" in2="map" result="dispRed" />
            <feColorMatrix
              in="dispRed"
              type="matrix"
              values="1 0 0 0 0
                      0 0 0 0 0
                      0 0 0 0 0
                      0 0 0 1 0"
              result="red"
            />

            <feDisplacementMap ref={greenRef} in="SourceGraphic" in2="map" result="dispGreen" />
            <feColorMatrix
              in="dispGreen"
              type="matrix"
              values="0 0 0 0 0
                      0 1 0 0 0
                      0 0 0 0 0
                      0 0 0 1 0"
              result="green"
            />

            <feDisplacementMap ref={blueRef} in="SourceGraphic" in2="map" result="dispBlue" />
            <feColorMatrix
              in="dispBlue"
              type="matrix"
              values="0 0 0 0 0
                      0 0 0 0 0
                      0 0 1 0 0
                      0 0 0 1 0"
              result="blue"
            />

            <feBlend in="red" in2="green" mode="screen" result="rg" />
            <feBlend in="rg" in2="blue" mode="screen" result="output" />
            <feGaussianBlur ref={blurRef} in="output" stdDeviation="0.7" />
          </filter>
        </defs>
      </svg>

      {!refractive && <span className="glass-surface__sheen" aria-hidden="true" />}
      {!refractive && <span className="glass-surface__rim" aria-hidden="true" />}

      <div className="glass-surface__content">{children}</div>
    </div>
  );
};

export default GlassSurface;
