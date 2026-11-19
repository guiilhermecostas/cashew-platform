import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { REVEAL_ATTRIBUTE, startReveal, useReveal } from './useReveal';

type Callback = (entries: Array<Pick<IntersectionObserverEntry, 'target' | 'isIntersecting'>>) => void;
class FakeObserver {
  static all: FakeObserver[] = [];
  observed = new Set<Element>();
  disconnected = false;
  constructor(public callback: Callback) {
    FakeObserver.all.push(this);
  }
  observe = (el: Element) => void this.observed.add(el);
  unobserve = (el: Element) => void this.observed.delete(el);
  disconnect = () => {
    this.disconnected = true;
    this.observed.clear();
  };
  fire(el: Element, isIntersecting = true) {
    this.callback([{ target: el, isIntersecting }]);
  }
}

/** Where each element is on the screen: `top` of its box, against a window 800 px high. */
const place = (el: Element, top: number) => vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top } as DOMRect);
const reducedMotion = (on: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: on && query.includes('reduce'),
    addEventListener() {},
    removeEventListener() {},
  }));

const Fixture = () => {
  const ref = useRef<HTMLDivElement>(null);
  useReveal(ref);
  return (
    <div ref={ref}>
      <section data-testid="above" data-reveal />
      <section data-testid="below" data-reveal />
    </div>
  );
};

beforeEach(() => {
  FakeObserver.all = [];
  vi.stubGlobal('innerHeight', 800);
  reducedMotion(false);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('startReveal / useReveal', () => {
  it('without IntersectionObserver nothing is touched: everything stays visible', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const { getByTestId } = render(<Fixture />);
    expect(getByTestId('below')).not.toHaveAttribute(REVEAL_ATTRIBUTE);
    expect(getByTestId('above')).not.toHaveAttribute(REVEAL_ATTRIBUTE);
  });

  it('with reduced motion nothing is touched and no observer is made', () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    reducedMotion(true);
    const root = document.createElement('div');
    root.innerHTML = '<section data-reveal></section>';
    place(root.firstElementChild as Element, 5000);
    const stop = startReveal(root);
    expect(root.firstElementChild).not.toHaveAttribute(REVEAL_ATTRIBUTE);
    expect(FakeObserver.all).toHaveLength(0);
    expect(() => stop()).not.toThrow();
  });

  it('hides only what is below the fold, shows it when it comes into view, and watches it once', () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const root = document.createElement('div');
    root.innerHTML = '<section id="a" data-reveal></section><section id="b" data-reveal></section>';
    const [a, b] = Array.from(root.children) as [Element, Element];
    place(a, 120); // already on the screen
    place(b, 1400); // below the fold
    startReveal(root);
    expect(a).not.toHaveAttribute(REVEAL_ATTRIBUTE);
    expect(b).toHaveAttribute(REVEAL_ATTRIBUTE, 'pending');
    const observer = FakeObserver.all[0] as FakeObserver;
    expect([...observer.observed]).toEqual([b]);
    observer.fire(b, false); // not yet
    expect(b).toHaveAttribute(REVEAL_ATTRIBUTE, 'pending');
    observer.fire(b, true);
    expect(b).toHaveAttribute(REVEAL_ATTRIBUTE, 'in');
    expect(observer.observed.size).toBe(0);
  });

  it('shows everything again when it is torn down', () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const root = document.createElement('div');
    root.innerHTML = '<section data-reveal></section>';
    place(root.firstElementChild as Element, 3000);
    const stop = startReveal(root);
    expect(root.firstElementChild).toHaveAttribute(REVEAL_ATTRIBUTE, 'pending');
    stop();
    expect(root.firstElementChild).not.toHaveAttribute(REVEAL_ATTRIBUTE);
    expect((FakeObserver.all[0] as FakeObserver).disconnected).toBe(true);
  });

  it('the hook arms its children after mount and disarms them on unmount', () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 2000 } as DOMRect);
    const { getByTestId, unmount } = render(<Fixture />);
    expect(getByTestId('below')).toHaveAttribute(REVEAL_ATTRIBUTE, 'pending');
    const below = getByTestId('below');
    unmount();
    expect(below).not.toHaveAttribute(REVEAL_ATTRIBUTE);
  });
});
