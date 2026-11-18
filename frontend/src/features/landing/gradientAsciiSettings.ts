/**
 * Props of the ASCII gradient background and how they are normalised (vendored from React Bits, https://reactbits.dev: see GradientASCII.tsx).
 * Every number is clamped to the range the shaders were written for, so a wrong value (a typo, NaN, a negative speed) can never reach the GPU.
 */
import type { CSSProperties, HTMLAttributes } from 'react';

export type GradientASCIIShape = 'horizon' | 'pinch' | 'rise' | 'eclipse';
export type GradientASCIIClickEffect = 'wave' | 'burst' | 'none';

export interface GradientASCIIProps extends Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'style' | 'children'> {
  /** The colour ramp, dark to light along the shape (CSS colours, 8 at most; one colour is used for the whole ramp). */
  colors?: readonly string[];
  shape?: GradientASCIIShape;
  /** The glyphs from the faintest to the strongest. */
  characters?: string;
  /** Height of one character cell, in CSS pixels (6 to 64). */
  cellSize?: number;
  /** Share of the cells that show a glyph (0 to 1). */
  density?: number;
  glyphOpacity?: number;
  gradientOpacity?: number;
  /** Soft light around the glyphs (0 to 2). */
  glow?: number;
  depthOfField?: number;
  /** How much the glyphs change on their own (0 to 1). */
  flicker?: number;
  softness?: number;
  scale?: number;
  flow?: number;
  /** Animation speed; 0 freezes it. */
  speed?: number;
  grain?: number;
  /** Another number gives another (still deterministic) pattern. */
  variation?: number;
  /** Glyphs near the pointer scramble. */
  mouseInteraction?: boolean;
  scrambleRadius?: number;
  clickEffect?: GradientASCIIClickEffect;
  /** The reveal when the background first appears. */
  intro?: boolean;
  /** Dark ink on a light page instead of light glyphs on a dark one. */
  lightMode?: boolean;
  /** Font of the glyphs. A system stack by default: nothing is downloaded (the page allows fonts from its own origin only). */
  fontFamily?: string;
  /** Pixel ratio cap (never above 2). Defaults to the device's. */
  dpr?: number;
  className?: string;
  style?: CSSProperties;
}

export const MAX_COLORS = 8;
export const DEFAULT_COLORS: readonly string[] = ['#1e3fd8', '#f6f8ff', '#a5d8ff', '#38bdf8'];
export const DEFAULT_CHARACTERS = ' =+xX0S8#@';
// A system monospace stack: the original names a web font, which the Content-Security-Policy (`font-src 'self'`) would not load.
export const DEFAULT_FONT = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

const SHAPES: Record<GradientASCIIShape, number> = { horizon: 0, pinch: 1, rise: 2, eclipse: 3 };
const CLICK_EFFECTS: Record<GradientASCIIClickEffect, number> = { none: 0, wave: 1, burst: 2 };

/** `min` for NaN as well (`Math.min/max` would pass it on to the shader). */
export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, Number.isNaN(value) ? min : value));

export interface ResolvedSettings {
  colors: readonly string[];
  /** Index the shader expects (0 horizon, 1 pinch, 2 rise, 3 eclipse). */
  shape: number;
  characters: string;
  cellSize: number;
  density: number;
  glyphOpacity: number;
  glow: number;
  depthOfField: number;
  flicker: number;
  softness: number;
  scale: number;
  flow: number;
  speed: number;
  gradientOpacity: number;
  grain: number;
  variation: number;
  mouseInteraction: boolean;
  scrambleRadius: number;
  /** 0 none, 1 wave, 2 burst. */
  clickEffect: number;
  intro: boolean;
  lightMode: boolean;
  fontFamily: string;
  dpr: number | undefined;
}

/** The defaults of the original component, with the system font. */
export function resolveSettings(props: GradientASCIIProps): ResolvedSettings {
  const {
    colors = DEFAULT_COLORS,
    shape = 'horizon',
    characters = DEFAULT_CHARACTERS,
    cellSize = 18,
    density = 0.8,
    glyphOpacity = 0.85,
    glow = 0.2,
    depthOfField = 0,
    flicker = 0.2,
    softness = 0.5,
    scale = 1,
    flow = 0.5,
    speed = 1,
    gradientOpacity = 0.9,
    grain = 0.08,
    variation = 0,
    mouseInteraction = true,
    scrambleRadius = 0.1,
    clickEffect = 'wave',
    intro = true,
    lightMode = false,
    fontFamily = DEFAULT_FONT,
    dpr,
  } = props;
  const palette = (Array.isArray(colors) && colors.length ? colors : DEFAULT_COLORS).slice(0, MAX_COLORS);
  const first = palette[0] ?? DEFAULT_COLORS[0] ?? '#ffffff';
  return {
    colors: palette.length > 1 ? palette : [first, first],
    shape: SHAPES[shape] ?? 0,
    characters: characters || DEFAULT_CHARACTERS,
    cellSize: clamp(cellSize, 6, 64),
    density: clamp(density, 0, 1),
    glyphOpacity: clamp(glyphOpacity, 0, 1),
    glow: clamp(glow, 0, 2),
    depthOfField: clamp(depthOfField, 0, 1),
    flicker: clamp(flicker, 0, 1),
    softness: clamp(softness, 0, 1),
    scale: clamp(scale, 0.4, 2.5),
    flow: clamp(flow, 0, 2),
    speed: Math.max(0, Number.isNaN(speed) ? 0 : speed),
    gradientOpacity: clamp(gradientOpacity, 0, 1),
    grain: clamp(grain, 0, 0.4),
    variation: Math.max(0, Number.isNaN(variation) ? 0 : variation),
    mouseInteraction,
    scrambleRadius: clamp(scrambleRadius, 0.02, 0.4),
    clickEffect: CLICK_EFFECTS[clickEffect] ?? 1,
    intro,
    lightMode,
    fontFamily: fontFamily || DEFAULT_FONT,
    dpr,
  };
}
