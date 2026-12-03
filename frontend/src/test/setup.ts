import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { activate } from '../i18n/runtime';
import { splash } from '../features/face/FaceSplash';

splash.ms = 0; // no opening screen in the tests (the one test of it sets its own time)

afterEach(() => {
  cleanup();
  // Every test starts in English, whatever a previous one chose (the language is saved in the browser and held by the runtime).
  if (typeof window !== 'undefined') window.localStorage.removeItem('cw_lang');
  activate('en', []);
});

// jsdom lacks these. (Files marked `@vitest-environment node` have no window at all: skip the DOM shims there.)
const hasDom = typeof window !== 'undefined';
if (hasDom && !window.matchMedia) {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}
if (hasDom && !window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

// jsdom's AbortSignal is not accepted by Node's (undici) Request, which react-router's data router constructs.
const NativeRequest = globalThis.Request;
if (hasDom) {
  globalThis.Request = class extends NativeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      if (init?.signal) {
        const { signal: _s, ...rest } = init;
        super(input, rest);
      } else super(input, init);
    }
  } as typeof Request;
}
