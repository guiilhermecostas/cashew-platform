import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AuthShowcase } from './AuthShowcase';

describe('AuthShowcase', () => {
  it('is one decorative photograph: empty alt, fixed size (no layout shift), lazy, in three sizes', () => {
    const { container } = render(<AuthShowcase />);
    const img = container.querySelector('img')!;
    expect(container.children).toHaveLength(1);
    expect(img).not.toBeNull();
    expect(img.getAttribute('alt')).toBe(''); // decorative: assistive technology skips it
    expect(img).toHaveAttribute('loading', 'lazy'); // never downloaded where the panel is hidden
    expect(img).toHaveAttribute('width', '960');
    expect(img).toHaveAttribute('height', '1440');
    expect(img.getAttribute('srcset')?.split(',')).toHaveLength(3);
    expect(img.getAttribute('src')).toBeTruthy();
  });

  it('carries no text, no icons and no claims: the words were replaced by the picture', () => {
    const { container } = render(<AuthShowcase />);
    expect((container.textContent ?? '').trim()).toBe('');
    expect(container.querySelector('svg, h2, ul, p')).toBeNull();
  });

  it('only loads files from this site (nothing external reaches the browser, in line with the img-src policy)', () => {
    const { container } = render(<AuthShowcase />);
    const img = container.querySelector('img')!;
    const urls = [
      img.getAttribute('src')!,
      ...img
        .getAttribute('srcset')!
        .split(',')
        .map((s) => s.trim().split(' ')[0]!),
    ];
    for (const u of urls) expect(u, u).not.toMatch(/^(https?:)?\/\//);
  });
});
