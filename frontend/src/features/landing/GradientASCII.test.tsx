import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GradientASCII } from './GradientASCII';
import { DEFAULT_COLORS, DEFAULT_FONT, MAX_COLORS, resolveSettings } from './gradientAsciiSettings';

/** A WebGL2 stand-in: every method answers with an object (or 0 uniforms), every constant is its own name. It records what was called. */
function fakeGl() {
  const calls: string[] = [];
  const gl = new Proxy({} as Record<string, unknown>, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      if (prop === 'getProgramParameter') return (_program: unknown, name: string) => (name === 'ACTIVE_UNIFORMS' ? 0 : true);
      if (prop === 'getExtension') return () => null;
      if (prop === 'isContextLost') return () => false;
      if (/^[A-Z][A-Z0-9_]+$/.test(prop)) return prop;
      return () => {
        calls.push(prop);
        return {};
      };
    },
  });
  return { gl, calls };
}

class FakeObserver {
  static all: FakeObserver[] = [];
  disconnected = false;
  constructor(public callback: (entries: unknown[]) => void) {
    FakeObserver.all.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    this.disconnected = true;
  }
}

/** The frame loop, driven by hand. */
let queue: Array<{ id: number; cb: FrameRequestCallback }>;
let nextId: number;
const runFrame = (now = 16) => {
  const due = queue;
  queue = [];
  due.forEach(({ cb }) => cb(now));
};

function installWebGl() {
  const { gl, calls } = fakeGl();
  vi.stubGlobal('WebGL2RenderingContext', class {});
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  vi.stubGlobal('ResizeObserver', FakeObserver);
  const getContext = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(((kind: string) => (kind === 'webgl2' ? gl : null)) as HTMLCanvasElement['getContext']);
  return { calls, getContext };
}

function reducedMotion(on: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: on && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }));
}

beforeEach(() => {
  queue = [];
  nextId = 0;
  FakeObserver.all = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    queue.push({ id: ++nextId, cb });
    return nextId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    queue = queue.filter((f) => f.id !== id);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GradientASCII without WebGL2 (jsdom, old browsers)', () => {
  it('renders an empty, hidden canvas inside its container and unmounts cleanly', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container, unmount } = render(<GradientASCII className="x" style={{ height: 40 }} data-testid="bg" />);
    const box = container.firstElementChild as HTMLElement;
    expect(box).toHaveClass('gradient-ascii-container', 'x');
    expect(box.style.height).toBe('40px');
    expect(box).toHaveAttribute('data-testid', 'bg');
    expect(box.dataset.gl).toBeUndefined();
    const canvas = box.querySelector('canvas');
    expect(canvas).toHaveClass('gradient-ascii-canvas');
    expect(canvas).toHaveAttribute('aria-hidden', 'true');
    expect(() => unmount()).not.toThrow();
    expect(error).not.toHaveBeenCalled();
  });

  it('does not throw when a context cannot be created, or without the observers', () => {
    vi.stubGlobal('WebGL2RenderingContext', class {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => render(<GradientASCII />).unmount()).not.toThrow();
    vi.restoreAllMocks();
    installWebGl();
    vi.stubGlobal('IntersectionObserver', undefined);
    const { container, unmount } = render(<GradientASCII />);
    expect((container.firstElementChild as HTMLElement).dataset.gl).toBeUndefined();
    expect(() => unmount()).not.toThrow();
  });
});

describe('GradientASCII with WebGL2', () => {
  it('draws, marks itself ready, and removes everything it attached when it unmounts', () => {
    installWebGl();
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const addDoc = vi.spyOn(document, 'addEventListener');
    const removeDoc = vi.spyOn(document, 'removeEventListener');
    const { container, unmount } = render(<GradientASCII />);
    const box = container.firstElementChild as HTMLElement;
    expect(box.dataset.gl).toBe('ready');

    // the pointer and click effects: window listeners, PASSIVE (they can never block scrolling, text selection or a link)
    const own = (type: string) => add.mock.calls.filter(([t]) => t === type);
    for (const type of ['pointermove', 'pointerdown']) {
      expect(own(type)).toHaveLength(1);
      expect(own(type)[0]?.[2]).toEqual({ passive: true });
    }
    expect(addDoc.mock.calls.filter(([t]) => t === 'visibilitychange')).toHaveLength(1);
    expect(FakeObserver.all).toHaveLength(2);

    unmount();
    for (const type of ['pointermove', 'pointerdown']) {
      const attached = own(type)[0]?.[1];
      expect(remove.mock.calls.some(([t, l]) => t === type && l === attached)).toBe(true);
    }
    const visibility = addDoc.mock.calls.find(([t]) => t === 'visibilitychange')?.[1];
    expect(removeDoc.mock.calls.some(([t, l]) => t === 'visibilitychange' && l === visibility)).toBe(true);
    expect(FakeObserver.all.every((o) => o.disconnected)).toBe(true);
    expect(box.dataset.gl).toBeUndefined();
    expect(queue).toHaveLength(0); // no frame is left scheduled
  });

  it('never prevents the default action of the pointer events it listens to', () => {
    installWebGl();
    render(
      <>
        <GradientASCII />
        <a href="/docs">link</a>
      </>,
    );
    const link = document.querySelector('a') as HTMLElement;
    for (const type of ['pointermove', 'pointerdown']) {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 5, clientY: 5 });
      link.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
  });

  it('keeps animating when motion is allowed, and stops after the first frames when reduced motion is on', () => {
    installWebGl();
    reducedMotion(false);
    const live = render(<GradientASCII />);
    for (let i = 0; i < 5; i++) runFrame(16 * (i + 1));
    expect(queue.length).toBeGreaterThan(0); // always asks for the next frame
    live.unmount();

    queue = [];
    reducedMotion(true);
    const still = render(<GradientASCII />);
    for (let i = 0; i < 5; i++) runFrame(16 * (i + 1));
    expect(queue).toHaveLength(0); // drew its still frame and went idle
    // and the pointer does not wake it
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 1, clientY: 1 }));
    window.dispatchEvent(new MouseEvent('pointerdown', { clientX: 1, clientY: 1 }));
    expect(queue).toHaveLength(0);
    still.unmount();
  });

  it('shows the parent fallback while the context is lost and builds everything again when it comes back', () => {
    const { getContext } = installWebGl();
    const { container } = render(<GradientASCII />);
    const box = container.firstElementChild as HTMLElement;
    const canvas = box.querySelector('canvas') as HTMLCanvasElement;
    expect(box.dataset.gl).toBe('ready');
    expect(getContext.mock.calls.filter(([k]) => k === 'webgl2')).toHaveLength(1);

    const lost = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBe(true); // lets the browser restore it
    expect(box.dataset.gl).toBeUndefined();
    expect(queue).toHaveLength(0);

    act(() => {
      canvas.dispatchEvent(new Event('webglcontextrestored'));
    });
    expect(getContext.mock.calls.filter(([k]) => k === 'webgl2')).toHaveLength(2);
    expect(box.dataset.gl).toBe('ready');
  });
});

describe('settings', () => {
  it('clamps every number to the range the shaders expect, NaN included', () => {
    const s = resolveSettings({
      cellSize: 2,
      density: 5,
      glyphOpacity: -1,
      glow: 9,
      depthOfField: 2,
      flicker: Number.NaN,
      softness: -3,
      scale: 100,
      flow: 7,
      speed: -4,
      gradientOpacity: 3,
      grain: 3,
      variation: -2,
      scrambleRadius: 0,
    });
    expect(s).toMatchObject({
      cellSize: 6,
      density: 1,
      glyphOpacity: 0,
      glow: 2,
      depthOfField: 1,
      flicker: 0,
      softness: 0,
      scale: 2.5,
      flow: 2,
      speed: 0,
      gradientOpacity: 1,
      grain: 0.4,
      variation: 0,
      scrambleRadius: 0.02,
    });
    expect(resolveSettings({ cellSize: 500 }).cellSize).toBe(64);
    expect(resolveSettings({ speed: Number.NaN }).speed).toBe(0);
  });

  it('has the defaults of the original, a system font, and a ramp the shader can use', () => {
    const s = resolveSettings({});
    expect(s).toMatchObject({
      shape: 0,
      cellSize: 18,
      density: 0.8,
      glyphOpacity: 0.85,
      glow: 0.2,
      clickEffect: 1,
      intro: true,
      lightMode: false,
    });
    expect(s.fontFamily).toBe(DEFAULT_FONT);
    expect(DEFAULT_FONT).not.toMatch(/geist/i); // no web font: the page's CSP allows fonts from its own origin only
    expect(s.colors).toEqual(DEFAULT_COLORS);
    expect(resolveSettings({ colors: ['#f97316'] }).colors).toEqual(['#f97316', '#f97316']);
    expect(resolveSettings({ colors: [] }).colors).toEqual(DEFAULT_COLORS);
    expect(resolveSettings({ colors: Array.from({ length: 12 }, () => '#fff') }).colors).toHaveLength(MAX_COLORS);
    expect(resolveSettings({ fontFamily: '' }).fontFamily).toBe(DEFAULT_FONT);
    expect(resolveSettings({ characters: '' }).characters).toBe(' =+xX0S8#@');
  });

  it('maps the names to the indexes the shaders use', () => {
    expect(['horizon', 'pinch', 'rise', 'eclipse'].map((shape) => resolveSettings({ shape: shape as 'horizon' }).shape)).toEqual([
      0, 1, 2, 3,
    ]);
    expect(['none', 'wave', 'burst'].map((clickEffect) => resolveSettings({ clickEffect: clickEffect as 'wave' }).clickEffect)).toEqual([
      0, 1, 2,
    ]);
    expect(resolveSettings({ shape: 'nope' as 'horizon' }).shape).toBe(0);
  });
});
