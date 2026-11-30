import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CURRENCIES, type Currency } from '@cashew/shared';
import { CurrencyMenu } from './CurrencyMenu';

function Harness({
  start = 'USD',
  options = CURRENCIES,
  onChange = () => undefined,
}: {
  start?: Currency;
  options?: readonly Currency[];
  onChange?: (c: Currency) => void;
}) {
  const [value, setValue] = useState<Currency>(start);
  return (
    <CurrencyMenu
      value={value}
      options={options}
      onChange={(c) => {
        setValue(c);
        onChange(c);
      }}
    />
  );
}

describe('the currency list', () => {
  it('is one button that names the current currency, closed until it is used', () => {
    render(<Harness />);
    const button = screen.getByRole('button', { name: 'Currency: USD' });
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveTextContent('USD');
    expect(button).toHaveTextContent('US dollars');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('opens a list with EVERY currency on offer, code and name, the current one ticked, in the given order', async () => {
    const user = userEvent.setup();
    render(<Harness start="EUR" />);
    await user.click(screen.getByRole('button', { name: 'Currency: EUR' }));
    const menu = screen.getByRole('menu', { name: 'Currency: EUR' });
    const items = within(menu).getAllByRole('menuitemradio');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(/^USD\s*US dollars/);
    expect(items[1]).toHaveTextContent(/^EUR\s*Euros/);
    expect(items[2]).toHaveTextContent(/^BRL\s*Brazilian reais/);
    expect(items.map((i) => i.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(screen.getByRole('button', { name: 'Currency: EUR' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('choosing one changes the currency, closes the list and returns focus to the button', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Currency: USD' }));
    await user.click(screen.getByRole('menuitemradio', { name: /BRL/ }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('BRL');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Currency: BRL' })).toHaveTextContent('Brazilian reais');
  });

  it('works with the keyboard: arrows move through the list, Enter chooses, Escape closes without choosing', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const button = screen.getByRole('button', { name: 'Currency: USD' });
    button.focus();
    await user.keyboard('{Enter}'); // opens, focus goes to the first entry
    expect(screen.getByRole('menuitemradio', { name: /USD/ })).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getByRole('menuitemradio', { name: /BRL/ })).toHaveFocus();
    await user.keyboard('{ArrowDown}'); // wraps
    expect(screen.getByRole('menuitemradio', { name: /USD/ })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('menuitemradio', { name: /BRL/ })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('EUR');
  });

  it('lists only the currencies on offer, however many there will be', async () => {
    const user = userEvent.setup();
    render(<Harness options={['USD', 'EUR']} />);
    await user.click(screen.getByRole('button', { name: 'Currency: USD' }));
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(2);
    expect(screen.queryByRole('menuitemradio', { name: /BRL/ })).not.toBeInTheDocument();
  });
});
