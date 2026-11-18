/**
 * GradientASCII: an animated ASCII gradient drawn with WebGL2. Decorative only (the canvas is `aria-hidden`).
 *
 * VENDORED from React Bits (https://reactbits.dev, "Gradient ASCII"), ported from JavaScript to TypeScript. The shaders (gradientAsciiShaders.ts)
 * and the drawing logic are the published ones; the changes are the ones this product needs:
 *  - the default font is a system monospace stack (the page's Content-Security-Policy allows fonts from its own origin only);
 *  - it never throws without WebGL2, ResizeObserver or IntersectionObserver (old browsers, jsdom): it draws nothing and the parent's CSS shows;
 *  - `data-gl="ready"` is set on the container once a frame has been drawn (and removed on context loss), so the page can show a fallback before;
 *  - a lost WebGL context (the browser reclaims the GPU) is handled: the canvas keeps nothing stale, and the effect starts again when it is restored;
 *  - `prefers-reduced-motion` is followed live; the settings are normalised in gradientAsciiSettings.ts (NaN and out-of-range values cannot reach the GPU).
 * The pointer and click effects listen on `window` with PASSIVE listeners (they never block scrolling, selection or links) and are removed on unmount.
 */
import { useEffect, useRef, useState } from 'react';
import { MAX_COLORS, clamp, resolveSettings, type GradientASCIIProps, type ResolvedSettings } from './gradientAsciiSettings';
import { BLUR, COMPOSITE, FIELD, HALO, VERTEX } from './gradientAsciiShaders';
import './GradientASCII.css';

export type { GradientASCIIClickEffect, GradientASCIIProps, GradientASCIIShape } from './gradientAsciiSettings';

const MAX_CLICKS = 4;
const MAX_TRAIL = 24;
const CLICK_LIFE = 1.2;
const TRAIL_LIFE = 0.7;
const TRAIL_STEP = 0.015;
const INTRO_SECONDS = 2.4;
const ATLAS_CELL_W = 60;
const ATLAS_CELL_H = 100;
const ATLAS_COLUMNS = 16;
const FONT_SCALE = 0.78;

type Vec3 = [number, number, number];
interface Program {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}
interface Target {
  textures: WebGLTexture[];
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}
interface Atlas {
  texture: WebGLTexture;
  count: number;
  grid: [number, number];
}
interface Mark {
  x: number;
  y: number;
  age: number;
}
type ParallelCompile = { COMPLETION_STATUS_KHR: number };

const toLinear = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

const toLab = ([r, g, b]: Vec3): Vec3 => {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

const compile = (gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null => {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
};

const link = (gl: WebGL2RenderingContext, fragmentSource: string): Program | null => {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  return { program, uniforms: {} };
};

const resolveUniforms = (gl: WebGL2RenderingContext, item: Program): boolean => {
  if (!gl.getProgramParameter(item.program, gl.LINK_STATUS)) return false;
  const count = gl.getProgramParameter(item.program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(item.program, i);
    if (!info) continue;
    const name = info.name.replace(/\[0\]$/, '');
    item.uniforms[name] = gl.getUniformLocation(item.program, name);
  }
  return true;
};

/** A uniform of a program (null when the shader optimised it away: setting it is then a no-op, as in the original). */
const loc = (item: Program, name: string): WebGLUniformLocation | null => item.uniforms[name] ?? null;

const createTarget = (gl: WebGL2RenderingContext, count: number): Target | null => {
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) return null;
  const textures: WebGLTexture[] = [];
  for (let i = 0; i < count; i++) {
    const texture = gl.createTexture();
    if (!texture) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    textures.push(texture);
  }
  return { textures, framebuffer, width: 0, height: 0 };
};

const sizeTarget = (gl: WebGL2RenderingContext, target: Target, width: number, height: number): void => {
  if (target.width === width && target.height === height) return;
  target.width = width;
  target.height = height;
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
  target.textures.forEach((texture, i) => {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0);
  });
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
};

const buildAtlas = (gl: WebGL2RenderingContext, characters: string, fontFamily: string): Atlas | null => {
  const list = [...new Set([...characters].filter((char) => char !== '\n' && char !== '\r'))];
  if (!list.length) list.push(' ');
  const font = `300 ${Math.round(ATLAS_CELL_H * FONT_SCALE)}px ${fontFamily}`;
  const columns = Math.min(ATLAS_COLUMNS, list.length);
  const rows = Math.ceil(list.length / columns);
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_CELL_W * columns;
  canvas.height = ATLAS_CELL_H * rows;
  const context = canvas.getContext('2d');
  if (context) {
    context.font = font;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = '#fff';
    list.forEach((char, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      context.fillText(char, column * ATLAS_CELL_W + ATLAS_CELL_W / 2, row * ATLAS_CELL_H + ATLAS_CELL_H / 2 + 3);
    });
  }
  const texture = gl.createTexture();
  if (!texture) return null;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return { texture, count: list.length, grid: [columns, rows] };
};

/** What the effect needs from the browser; without all of it nothing is drawn (the parent's CSS shows instead). */
const supportsWebGL2 = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.WebGL2RenderingContext !== 'undefined' &&
  typeof window.ResizeObserver !== 'undefined' &&
  typeof window.IntersectionObserver !== 'undefined';

export function GradientASCII({ className = '', style, ...props }: GradientASCIIProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wakeRef = useRef<(() => void) | null>(null);
  const resizeRef = useRef<(() => void) | null>(null);
  // Bumped when the browser gives the WebGL context back after losing it: the effect then builds everything again.
  const [epoch, setEpoch] = useState(0);

  // The props that are not settings (aria-*, data-*, id, onClick…) go to the container; the rest is normalised.
  const {
    colors,
    shape,
    characters,
    cellSize,
    density,
    glyphOpacity,
    gradientOpacity,
    glow,
    depthOfField,
    flicker,
    softness,
    scale,
    flow,
    speed,
    grain,
    variation,
    mouseInteraction,
    scrambleRadius,
    clickEffect,
    intro,
    lightMode,
    fontFamily,
    dpr,
    ...rest
  } = props;
  const settings = resolveSettings({
    colors,
    shape,
    characters,
    cellSize,
    density,
    glyphOpacity,
    gradientOpacity,
    glow,
    depthOfField,
    flicker,
    softness,
    scale,
    flow,
    speed,
    grain,
    variation,
    mouseInteraction,
    scrambleRadius,
    clickEffect,
    intro,
    lightMode,
    fontFamily,
    dpr,
  });
  const settingsRef = useRef<ResolvedSettings>(settings);
  settingsRef.current = settings;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas || !supportsWebGL2()) return undefined;
    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    } catch {
      gl = null;
    }
    if (!gl) return undefined;
    const ctx: WebGL2RenderingContext = gl;

    const parallel = ctx.getExtension('KHR_parallel_shader_compile') as ParallelCompile | null;
    const field = link(ctx, FIELD);
    const halo = link(ctx, HALO);
    const blur = link(ctx, BLUR);
    const composite = link(ctx, COMPOSITE);
    if (!field || !halo || !blur || !composite) return undefined;
    const programs = [field, halo, blur, composite];
    if (!parallel && !programs.every((item) => resolveUniforms(ctx, item))) {
      programs.forEach((item) => ctx.deleteProgram(item.program));
      return undefined;
    }
    const vao = ctx.createVertexArray();
    const fieldTarget = createTarget(ctx, 2);
    const haloA = createTarget(ctx, 1);
    const haloB = createTarget(ctx, 1);
    if (!fieldTarget || !haloA || !haloB) return undefined;

    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const colorCache = new Map<string, Vec3>();
    const parse = (value: string): Vec3 => {
      const key = String(value);
      const cached = colorCache.get(key);
      if (cached) return cached;
      let rgb: Vec3 = [0, 0, 0];
      if (probe) {
        probe.clearRect(0, 0, 1, 1);
        probe.fillStyle = '#000000';
        probe.fillStyle = key;
        probe.fillRect(0, 0, 1, 1);
        const [r = 0, g = 0, b = 0] = probe.getImageData(0, 0, 1, 1).data;
        rgb = [r / 255, g / 255, b / 255];
      }
      colorCache.set(key, rgb);
      return rgb;
    };

    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let reduce = motion?.matches ?? false;
    const view = { width: 1, height: 1, ratio: 1 };
    const ramp = new Float32Array(MAX_COLORS * 3);
    const clickData = new Float32Array(MAX_CLICKS * 4);
    const clicks: Mark[] = [];
    const trailData = new Float32Array(MAX_TRAIL * 4);
    const trail: Mark[] = [];
    const pointer = { x: 0, y: 0, inside: false };
    let atlas: Atlas | null = null;
    let atlasKey = '';
    let paletteKey = '';
    let time = 0;
    let glyphTime = 0;
    let introClock = settingsRef.current.intro && !reduce ? 0 : 1;
    let frameSeed = 0;
    let grainClock = 0;
    let raf = 0;
    let last = 0;
    let visible = true;
    let disposed = false;
    let lost = false;
    let drawn = false;
    let ready = !parallel;

    const linked = () => !parallel || programs.every((item) => ctx.getProgramParameter(item.program, parallel.COMPLETION_STATUS_KHR));

    const release = () => {
      if (ctx.isContextLost()) return;
      if (!ready && !linked()) {
        requestAnimationFrame(release);
        return;
      }
      programs.forEach((item) => ctx.deleteProgram(item.program));
    };

    const syncAtlas = () => {
      const s = settingsRef.current;
      const key = `${s.fontFamily}|${s.characters}`;
      if (key === atlasKey && atlas) return;
      atlasKey = key;
      if (atlas) ctx.deleteTexture(atlas.texture);
      atlas = buildAtlas(ctx, s.characters, s.fontFamily);
      document.fonts?.load?.(`300 64px ${s.fontFamily}`, s.characters).then(
        () => {
          if (disposed || lost || atlasKey !== key) return;
          if (atlas) ctx.deleteTexture(atlas.texture);
          atlas = buildAtlas(ctx, s.characters, s.fontFamily);
          draw();
        },
        () => {},
      );
    };

    const syncPalette = () => {
      const s = settingsRef.current;
      const key = s.colors.join(',');
      if (key === paletteKey) return;
      paletteKey = key;
      s.colors.forEach((color, i) => ramp.set(toLab(parse(color)), i * 3));
    };

    const bindGlyphs = (program: Program, width: number, height: number) => {
      if (!atlas) return;
      const s = settingsRef.current;
      const cellH = s.cellSize * view.ratio;
      const cellW = cellH * (ATLAS_CELL_W / ATLAS_CELL_H);
      ctx.activeTexture(ctx.TEXTURE0);
      ctx.bindTexture(ctx.TEXTURE_2D, fieldTarget.textures[0] ?? null);
      ctx.uniform1i(loc(program, 'uField'), 0);
      ctx.activeTexture(ctx.TEXTURE1);
      ctx.bindTexture(ctx.TEXTURE_2D, fieldTarget.textures[1] ?? null);
      ctx.uniform1i(loc(program, 'uAux'), 1);
      ctx.activeTexture(ctx.TEXTURE2);
      ctx.bindTexture(ctx.TEXTURE_2D, atlas.texture);
      ctx.uniform1i(loc(program, 'uAtlas'), 2);
      ctx.uniform2f(loc(program, 'uResolution'), width, height);
      ctx.uniform2f(loc(program, 'uCell'), cellW, cellH);
      ctx.uniform2f(
        loc(program, 'uOffset'),
        (width - Math.ceil(width / cellW) * cellW) / 2,
        (height - Math.ceil(height / cellH) * cellH) / 2,
      );
      ctx.uniform2f(loc(program, 'uAtlasGrid'), atlas.grid[0], atlas.grid[1]);
      ctx.uniform1f(loc(program, 'uCount'), atlas.count);
      ctx.uniform1f(loc(program, 'uDensity'), s.density);
      ctx.uniform1f(loc(program, 'uOpacity'), s.glyphOpacity);
      ctx.uniform1f(loc(program, 'uFlicker'), reduce ? 0 : s.flicker);
      ctx.uniform1f(loc(program, 'uDepth'), s.depthOfField);
      ctx.uniform1f(loc(program, 'uGlyphTime'), glyphTime);
      ctx.uniform1f(loc(program, 'uSeedValue'), s.variation);
      ctx.uniform1f(loc(program, 'uLight'), s.lightMode ? 1 : 0);
    };

    const draw = () => {
      if (!ready || lost) return;
      const s = settingsRef.current;
      const aspect = view.width / view.height;
      syncAtlas();
      syncPalette();
      ctx.bindVertexArray(vao);
      ctx.disable(ctx.BLEND);

      ctx.bindFramebuffer(ctx.FRAMEBUFFER, fieldTarget.framebuffer);
      ctx.drawBuffers([ctx.COLOR_ATTACHMENT0, ctx.COLOR_ATTACHMENT1]);
      ctx.viewport(0, 0, fieldTarget.width, fieldTarget.height);
      ctx.useProgram(field.program);
      ctx.uniform1f(loc(field, 'uAspect'), aspect);
      ctx.uniform1f(loc(field, 'uTime'), time);
      ctx.uniform1i(loc(field, 'uShape'), s.shape);
      ctx.uniform3fv(loc(field, 'uRamp'), ramp);
      ctx.uniform1i(loc(field, 'uCount'), s.colors.length);
      ctx.uniform1f(loc(field, 'uScale'), s.scale);
      ctx.uniform1f(loc(field, 'uSoftness'), s.softness);
      ctx.uniform1f(loc(field, 'uFlow'), s.flow);
      ctx.uniform2f(loc(field, 'uSeed'), s.variation * 3.17, s.variation * 1.91);
      ctx.uniform4fv(loc(field, 'uTrail'), trailData);
      ctx.uniform1f(loc(field, 'uRadius'), s.scrambleRadius);
      ctx.uniform4fv(loc(field, 'uClicks'), clickData);
      ctx.uniform1i(loc(field, 'uClickEffect'), s.clickEffect);
      ctx.uniform1f(loc(field, 'uIntro'), introClock);
      ctx.uniform1f(loc(field, 'uFrame'), frameSeed);
      ctx.drawArrays(ctx.TRIANGLES, 0, 3);

      const glowing = s.glow > 0.001;
      if (glowing) {
        ctx.bindFramebuffer(ctx.FRAMEBUFFER, haloA.framebuffer);
        ctx.drawBuffers([ctx.COLOR_ATTACHMENT0]);
        ctx.viewport(0, 0, haloA.width, haloA.height);
        ctx.useProgram(halo.program);
        bindGlyphs(halo, canvas.width, canvas.height);
        ctx.uniform1f(loc(halo, 'uDownscale'), canvas.width / haloA.width);
        ctx.drawArrays(ctx.TRIANGLES, 0, 3);

        ctx.useProgram(blur.program);
        ctx.activeTexture(ctx.TEXTURE0);
        ctx.uniform1i(loc(blur, 'uSource'), 0);
        ctx.bindFramebuffer(ctx.FRAMEBUFFER, haloB.framebuffer);
        ctx.bindTexture(ctx.TEXTURE_2D, haloA.textures[0] ?? null);
        ctx.uniform2f(loc(blur, 'uStep'), 1 / haloA.width, 0);
        ctx.drawArrays(ctx.TRIANGLES, 0, 3);
        ctx.bindFramebuffer(ctx.FRAMEBUFFER, haloA.framebuffer);
        ctx.bindTexture(ctx.TEXTURE_2D, haloB.textures[0] ?? null);
        ctx.uniform2f(loc(blur, 'uStep'), 0, 1 / haloA.height);
        ctx.drawArrays(ctx.TRIANGLES, 0, 3);
      }

      ctx.bindFramebuffer(ctx.FRAMEBUFFER, null);
      ctx.viewport(0, 0, canvas.width, canvas.height);
      ctx.useProgram(composite.program);
      bindGlyphs(composite, canvas.width, canvas.height);
      ctx.activeTexture(ctx.TEXTURE3);
      ctx.bindTexture(ctx.TEXTURE_2D, haloA.textures[0] ?? null);
      ctx.uniform1i(loc(composite, 'uHalo'), 3);
      ctx.uniform1f(loc(composite, 'uGlow'), glowing ? s.glow : 0);
      ctx.uniform1f(loc(composite, 'uGradient'), s.gradientOpacity);
      ctx.uniform1f(loc(composite, 'uGrain'), s.grain);
      ctx.uniform1f(loc(composite, 'uFrame'), frameSeed);
      ctx.drawArrays(ctx.TRIANGLES, 0, 3);
      if (!drawn) {
        drawn = true;
        container.dataset.gl = 'ready'; // the parent's fallback background can step aside
      }
    };

    const resize = () => {
      const s = settingsRef.current;
      view.width = Math.max(1, container.clientWidth);
      view.height = Math.max(1, container.clientHeight);
      view.ratio = Math.min(s.dpr || window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(view.width * view.ratio));
      canvas.height = Math.max(1, Math.round(view.height * view.ratio));
      sizeTarget(ctx, fieldTarget, Math.max(1, Math.round(canvas.width / 2)), Math.max(1, Math.round(canvas.height / 2)));
      const haloWidth = Math.max(1, Math.round(canvas.width / 4));
      const haloHeight = Math.max(1, Math.round(canvas.height / 4));
      sizeTarget(ctx, haloA, haloWidth, haloHeight);
      sizeTarget(ctx, haloB, haloWidth, haloHeight);
      draw();
      wake();
    };

    const updateInput = (dt: number) => {
      trail.forEach((point) => {
        point.age += dt;
      });
      while (trail.length && (trail[trail.length - 1]?.age ?? 0) > TRAIL_LIFE) trail.pop();
      for (let i = 0; i < MAX_TRAIL; i++) {
        const point = trail[i];
        if (!point) {
          trailData[i * 4 + 2] = 0;
          continue;
        }
        const k = 1 - point.age / TRAIL_LIFE;
        trailData.set([point.x, point.y, k * k, 0], i * 4);
      }
      clicks.forEach((click) => {
        click.age += dt;
      });
      while (clicks.length && (clicks[clicks.length - 1]?.age ?? 0) > CLICK_LIFE) clicks.pop();
      for (let i = 0; i < MAX_CLICKS; i++) {
        const click = clicks[i];
        if (!click) {
          clickData[i * 4 + 3] = 0;
          continue;
        }
        const k = click.age / CLICK_LIFE;
        const envelope = Math.min(1, click.age / 0.08) * (1 - k) * (1 - k);
        clickData.set([click.x, click.y, click.age, envelope], i * 4);
      }
    };

    const frame = (now: number) => {
      raf = 0;
      if (disposed || lost || !visible || document.hidden) return;
      if (!ready) {
        if (!ctx.isContextLost() && !linked()) {
          raf = requestAnimationFrame(frame);
          return;
        }
        if (!programs.every((item) => resolveUniforms(ctx, item))) {
          dispose();
          return;
        }
        ready = true;
      }
      const s = settingsRef.current;
      const dt = last ? clamp((now - last) / 1000, 0.001, 0.05) : 1 / 60;
      last = now;
      if (!reduce) {
        time += dt * s.speed * 0.5;
        glyphTime += dt * Math.max(s.speed, 0.15);
      }
      if (introClock < 1) introClock = Math.min(1, introClock + dt / INTRO_SECONDS);
      grainClock += dt;
      if (!reduce && grainClock > 1 / 24) {
        grainClock = 0;
        frameSeed = (frameSeed + 1) % 97;
      }
      updateInput(dt);
      draw();
      const busy = !reduce || introClock < 1 || clicks.length > 0 || trail.length > 0;
      if (busy) raf = requestAnimationFrame(frame);
      else last = 0;
    };

    function wake() {
      if (!raf && !disposed && !lost && visible && !document.hidden) raf = requestAnimationFrame(frame);
    }

    const locate = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const x = (event.clientX - rect.left) / Math.max(1, rect.width);
      const y = 1 - (event.clientY - rect.top) / Math.max(1, rect.height);
      const aspect = rect.width / Math.max(1, rect.height);
      pointer.inside = x >= 0 && x <= 1 && y >= 0 && y <= 1;
      pointer.x = (x - 0.5) * aspect;
      pointer.y = y - 0.5;
    };

    const onPointerMove = (event: PointerEvent) => {
      locate(event);
      const s = settingsRef.current;
      if (!pointer.inside || !s.mouseInteraction || reduce) return;
      const head = trail[0];
      const gap = head ? Math.hypot(pointer.x - head.x, pointer.y - head.y) : Infinity;
      if (gap < TRAIL_STEP) return;
      if (head && head.age < 0.1) {
        const steps = Math.min(6, Math.floor(gap / (TRAIL_STEP * 2)));
        for (let i = 1; i <= steps; i++) {
          const k = i / (steps + 1);
          trail.unshift({ x: head.x + (pointer.x - head.x) * k, y: head.y + (pointer.y - head.y) * k, age: 0 });
        }
      }
      trail.unshift({ x: pointer.x, y: pointer.y, age: 0 });
      trail.length = Math.min(trail.length, MAX_TRAIL);
      wake();
    };

    const onPointerDown = (event: PointerEvent) => {
      locate(event);
      const s = settingsRef.current;
      if (!pointer.inside || !s.clickEffect || reduce) return;
      clicks.unshift({ x: pointer.x, y: pointer.y, age: 0 });
      if (clicks.length > MAX_CLICKS) clicks.pop();
      wake();
    };

    const onVisibility = () => {
      last = 0;
      wake();
    };

    // The browser took the GPU context away (memory pressure, a driver reset): stop drawing, show the parent's fallback instead of a blank canvas,
    // and let the browser restore it (preventDefault) — then everything is built again.
    const onContextLost = (event: Event) => {
      event.preventDefault();
      lost = true;
      drawn = false;
      cancelAnimationFrame(raf);
      raf = 0;
      delete container.dataset.gl;
    };
    const onContextRestored = () => {
      if (!disposed) setEpoch((n) => n + 1);
    };
    const onMotionChange = () => {
      reduce = motion?.matches ?? false;
      last = 0;
      wake();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    const intersection = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible) {
        last = 0;
        wake();
      }
    });
    intersection.observe(container);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    motion?.addEventListener?.('change', onMotionChange);
    resize();
    wakeRef.current = wake;
    resizeRef.current = resize;

    const dispose = () => {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      wakeRef.current = null;
      resizeRef.current = null;
      resizeObserver.disconnect();
      intersection.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      motion?.removeEventListener?.('change', onMotionChange);
      delete container.dataset.gl;
      // After a lost context every object belongs to the old one: deleting them would only raise WebGL errors (the new effect builds its own).
      if (lost) return;
      [fieldTarget, haloA, haloB].forEach((target) => {
        target.textures.forEach((texture) => ctx.deleteTexture(texture));
        ctx.deleteFramebuffer(target.framebuffer);
      });
      if (atlas) ctx.deleteTexture(atlas.texture);
      ctx.deleteVertexArray(vao);
      if (canvas.isConnected) {
        release();
      } else {
        programs.forEach((item) => ctx.deleteProgram(item.program));
        ctx.getExtension('WEBGL_lose_context')?.loseContext();
      }
    };

    return dispose;
  }, [epoch]);

  useEffect(() => {
    wakeRef.current?.();
  });

  // A new pixel-ratio cap (a phone turned, a window moved to another screen) is applied at once, not at the next resize.
  const ratioCap = settings.dpr;
  useEffect(() => {
    resizeRef.current?.();
  }, [ratioCap]);

  return (
    <div ref={containerRef} className={`gradient-ascii-container${className ? ` ${className}` : ''}`} style={style} {...rest}>
      <canvas ref={canvasRef} className="gradient-ascii-canvas" aria-hidden="true" />
    </div>
  );
}

export default GradientASCII;
