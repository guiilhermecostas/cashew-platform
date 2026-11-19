import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GlassSurface, { glassMap, supportsSvgBackdropFilter } from './GlassSurface';

afterEach(() => vi.unstubAllGlobals());

const ids = { red: 'r', blue: 'b', soft: 's' };

describe('GlassSurface', () => {
  it('renders its children on the glass and hides the filter from assistive technology', () => {
    const { container, getByText } = render(
      <GlassSurface>
        <span>Menu</span>
      </GlassSurface>,
    );
    expect(getByText('Menu')).toBeInTheDocument();
    const svg = container.querySelector('svg.glass-surface__filter');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('focusable', 'false');
  });

  it('takes numbers as pixels and CSS values as they are, and exposes the tint and the filter to the stylesheet', () => {
    const { container } = render(<GlassSurface width="100%" height={64} borderRadius={32} backgroundOpacity={0.65} saturation={1.2} />);
    const pane = container.firstElementChild as HTMLElement;
    expect(pane.style.width).toBe('100%');
    expect(pane.style.height).toBe('64px');
    expect(pane.style.borderRadius).toBe('32px');
    expect(pane.style.getPropertyValue('--glass-frost')).toBe('0.65');
    expect(pane.style.getPropertyValue('--glass-saturation')).toBe('1.2');
    expect(pane.style.getPropertyValue('--filter-id')).toMatch(/^url\(#glass-filter-[\w-]+\)$/);
  });

  it('gives every instance its own filter id (two panes on a page must not share one)', () => {
    const { container } = render(
      <>
        <GlassSurface />
        <GlassSurface />
      </>,
    );
    const filters = [...container.querySelectorAll('filter')].map((f) => f.id);
    expect(filters).toHaveLength(2);
    expect(new Set(filters).size).toBe(2);
    expect(container.querySelectorAll('[id="redchannel"]')).toHaveLength(0);
  });

  it('sets the channel offsets, the displacement map and the blur on the filter', () => {
    const { container } = render(
      <GlassSurface distortionScale={-100} redOffset={1} greenOffset={2} blueOffset={3} displace={0.5} xChannel="G" yChannel="B" />,
    );
    const maps = [...container.querySelectorAll('feDisplacementMap')];
    expect(maps.map((m) => m.getAttribute('scale'))).toEqual(['-99', '-98', '-97']);
    expect(maps.every((m) => m.getAttribute('xChannelSelector') === 'G' && m.getAttribute('yChannelSelector') === 'B')).toBe(true);
    expect(container.querySelector('feImage')?.getAttribute('href')).toMatch(/^data:image\/svg\+xml,/);
    expect(container.querySelector('feGaussianBlur')?.getAttribute('stdDeviation')).toBe('0.5');
  });

  it('cannot be fed a NaN or an Infinity: the values are replaced by safe ones before they reach the SVG', () => {
    const { container } = render(
      <GlassSurface distortionScale={Number.NaN} borderRadius={Number.POSITIVE_INFINITY} backgroundOpacity={Number.NaN} />,
    );
    const pane = container.firstElementChild as HTMLElement;
    expect(pane.style.getPropertyValue('--glass-frost')).toBe('0');
    expect(pane.style.borderRadius).toBe('20px'); // the default, not Infinity
    expect(container.querySelector('feDisplacementMap')?.getAttribute('scale')).toBe('-180');
    expect(decodeURIComponent(container.querySelector('feImage')?.getAttribute('href') ?? '')).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('uses the frosted look where the browser cannot run an SVG filter as a backdrop filter (Safari, Firefox)', () => {
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15' });
    const { container } = render(<GlassSurface />);
    expect(container.firstElementChild).toHaveClass('glass-surface--fallback');
    expect(container.querySelector('.glass-surface__sheen')).not.toBeNull();
    expect(supportsSvgBackdropFilter('x')).toBe(false);
  });

  it('can be told to use the frosted look everywhere (refraction off)', () => {
    const { container } = render(<GlassSurface refraction={false} />);
    expect(container.firstElementChild).toHaveClass('glass-surface--fallback');
  });

  it('does not throw without ResizeObserver and stops observing on unmount', () => {
    expect(() => render(<GlassSurface />)).not.toThrow(); // jsdom has none
    const disconnect = vi.fn();
    const observe = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = observe;
        disconnect = disconnect;
      },
    );
    const { unmount } = render(<GlassSurface />);
    expect(observe).toHaveBeenCalledTimes(1);
    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});

describe('glassMap', () => {
  const base = {
    width: 300,
    height: 64,
    borderRadius: 32,
    borderWidth: 0.07,
    brightness: 50,
    opacity: 0.93,
    blur: 11,
    mixBlendMode: 'difference' as const,
    ids,
  };

  it('is an SVG data URL of the size it was asked for, with the ids it was given and nothing else from outside', () => {
    const url = glassMap(base);
    expect(url.startsWith('data:image/svg+xml,')).toBe(true);
    const svg = decodeURIComponent(url.slice('data:image/svg+xml,'.length));
    expect(svg).toContain('width="300" height="64" viewBox="0 0 300 64"');
    expect(svg).toContain('id="r"');
    expect(svg).toContain('url(#b)');
    expect(svg).toContain('mix-blend-mode: difference');
    expect(svg).toContain('rx="32"');
    expect(svg).not.toMatch(/<script|onload|javascript:/i);
  });

  it('keeps the calm centre inside the edge', () => {
    const svg = decodeURIComponent(glassMap(base).slice('data:image/svg+xml,'.length));
    const edge = Math.min(300, 64) * 0.035; // the shorter side times half the border width
    expect(svg).toContain(`x="${edge}" y="${edge}" width="${300 - edge * 2}" height="${64 - edge * 2}"`);
  });
});
