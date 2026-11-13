import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AuthShowcase } from './AuthShowcase';

describe('AuthShowcase', () => {
  it('is a labelled region with a heading and four assurances', () => {
    render(<AuthShowcase />);
    const region = screen.getByRole('region', { name: /accept card payments/i });
    expect(within(region).getByRole('heading', { level: 2 })).toBeInTheDocument();
    expect(within(region).getAllByRole('listitem')).toHaveLength(4);
  });

  it('has no icons: the only graphic is the decorative chart, hidden from assistive technology', () => {
    const { container } = render(<AuthShowcase />);
    const graphics = [...container.querySelectorAll('svg')];
    expect(graphics).toHaveLength(1);
    expect(graphics[0]!.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(container.querySelector('.sc-icon')).toBeNull();
  });

  it('only states things the platform really does: no certifications, guarantees or processor names', () => {
    const { container } = render(<AuthShowcase />);
    const text = container.textContent ?? '';
    for (const forbidden of [
      /stripe/i,
      /pci/i,
      /soc ?2/i,
      /iso ?27001/i,
      /certified/i,
      /guarantee/i,
      /100 ?%/,
      /bank-grade/i,
      /military/i,
    ]) {
      expect(text, String(forbidden)).not.toMatch(forbidden);
    }
    expect(text).toMatch(/HMAC-SHA256/);
  });
});
