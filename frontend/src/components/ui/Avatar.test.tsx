import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Avatar } from './Avatar';

describe('Avatar', () => {
  it('shows the default profile picture, sized to avoid layout shift', () => {
    const { container } = render(<Avatar name="Demo Merchant" />);
    const img = container.querySelector('img')!;
    expect(img).toBeInTheDocument();
    expect(img.getAttribute('src')).toBeTruthy();
    expect(img).toHaveAttribute('width', '28');
    expect(img).toHaveAttribute('height', '28');
    expect(img).toHaveAttribute('alt', ''); // decorative: the name is rendered next to it
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows initials when asked (src={null})', () => {
    const { container } = render(<Avatar name="Ada Lovelace" src={null} />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('AL')).toBeInTheDocument();
  });

  it('falls back to initials if the image fails to load', () => {
    const { container } = render(<Avatar name="Demo Merchant" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('DM')).toBeInTheDocument();
  });

  it('is exposed to assistive tech only when labelled', () => {
    render(<Avatar name="Demo Merchant" label size="lg" />);
    expect(screen.getByRole('img', { name: 'Demo Merchant' })).toBeInTheDocument();
  });
});
