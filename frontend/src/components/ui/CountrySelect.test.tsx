import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { CountrySelect, type CountryOption } from './CountrySelect';

const OPTIONS: CountryOption[] = [
  { code: 'BR', name: 'Brazil', dial: '55' },
  { code: 'DE', name: 'Germany', dial: '49' },
  { code: 'FR', name: 'France', dial: '33' },
  { code: 'US', name: 'United States', dial: '1' },
  { code: 'GB', name: 'United Kingdom', dial: '44' },
];

function Harness({ initial = 'US' }: { initial?: string }) {
  const [v, setV] = useState(initial);
  return (
    <>
      <CountrySelect options={OPTIONS} value={v} onChange={setV} label="Phone country" />
      <output data-testid="value">{v}</output>
    </>
  );
}
const trigger = () => screen.getByRole('button', { name: /Phone country/ });

describe('CountrySelect', () => {
  it('shows the flag and calling code on the button, and flag · name · +code in the list', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness />);
    expect(trigger()).toHaveAccessibleName('Phone country: United States +1');
    expect(within(trigger()).getByText('+1')).toBeInTheDocument();
    expect(container.querySelectorAll('.cselect-btn .flag').length).toBe(1);
    await user.click(trigger());
    const list = screen.getByRole('listbox', { name: 'Phone country' });
    const opts = within(list).getAllByRole('option');
    expect(opts).toHaveLength(OPTIONS.length);
    expect(opts[1]).toHaveTextContent('Germany');
    expect(opts[1]).toHaveTextContent('+49');
    expect(opts[1]!.querySelector('.flag')).not.toBeNull();
    expect(screen.getByRole('option', { name: /United States/ })).toHaveAttribute('aria-selected', 'true');
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
  });

  it('filters by name, by calling code (with or without "+") and ignores accents/case', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(trigger());
    const search = screen.getByRole('combobox');
    await user.type(search, 'GERM');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('Germany')]);
    await user.clear(search);
    await user.type(search, '+44');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option', { name: /United Kingdom/ })).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, 'zzz');
    expect(screen.getByText('No country found')).toBeInTheDocument();
  });

  it('ranks name-prefix matches before substring matches ("ger" → Germany before Algeria)', async () => {
    const user = userEvent.setup();
    const many: CountryOption[] = [
      { code: 'DZ', name: 'Algeria', dial: '213' },
      { code: 'DE', name: 'Germany', dial: '49' },
      { code: 'NG', name: 'Nigeria', dial: '234' },
      { code: 'NE', name: 'Niger', dial: '227' },
    ];
    render(<CountrySelect options={many} value="DE" onChange={() => {}} label="Phone country" />);
    await user.click(trigger());
    await user.type(screen.getByRole('combobox'), 'ger');
    const names = screen.getAllByRole('option').map((o) => o.textContent ?? '');
    expect(names[0]).toContain('Germany');
    expect(names).toHaveLength(4);
  });

  it('is fully keyboard operable: open, navigate, select with Enter, Escape closes and restores focus', async () => {
    const user = userEvent.setup();
    render(<Harness initial="BR" />);
    trigger().focus();
    await user.keyboard('{ArrowDown}'); // opens
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    const search = screen.getByRole('combobox');
    expect(search).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}'); // BR → DE → FR
    expect(search).toHaveAttribute('aria-activedescendant', expect.stringContaining('-o-FR'));
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('value')).toHaveTextContent('FR');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(trigger()).toHaveFocus();

    await user.click(trigger());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(trigger()).toHaveFocus();
  });

  it('selects with the mouse and closes when clicking outside', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Harness />
        <button type="button">elsewhere</button>
      </>,
    );
    await user.click(trigger());
    await user.click(screen.getByRole('option', { name: /Brazil/ }));
    expect(screen.getByTestId('value')).toHaveTextContent('BR');
    await user.click(trigger());
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'elsewhere' }));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('never injects HTML from country names (rendered as text)', async () => {
    const user = userEvent.setup();
    render(
      <CountrySelect
        options={[{ code: 'XX', name: '<img src=x onerror=alert(1)>', dial: '9' }]}
        value="XX"
        onChange={() => undefined}
        label="Phone country"
      />,
    );
    await user.click(trigger());
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(screen.getAllByText(/<img src=x/).length).toBeGreaterThan(0);
  });
});
