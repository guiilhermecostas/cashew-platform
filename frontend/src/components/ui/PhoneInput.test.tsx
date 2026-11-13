import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PhoneInput } from './PhoneInput';

function Harness({ initial = '', defaultCountry }: { initial?: string; defaultCountry?: 'US' | 'DE' }) {
  const [v, setV] = useState(initial);
  return (
    <>
      <PhoneInput label="Phone" value={v} onChange={setV} {...(defaultCountry ? { defaultCountry } : {})} />
      <output data-testid="e164">{v}</output>
    </>
  );
}
const e164 = () => screen.getByTestId('e164').textContent;

describe('PhoneInput', () => {
  it('formats as you type for the selected country and emits E.164', async () => {
    const user = userEvent.setup();
    render(<Harness defaultCountry="US" />);
    await user.type(screen.getByLabelText('Phone'), '4155550134');
    expect(screen.getByLabelText('Phone')).toHaveValue('(415) 555-0134');
    expect(e164()).toBe('+14155550134');
    expect(screen.getByText(/Example: \(\d{3}\) \d{3}-\d{4}/)).toBeInTheDocument();
  });

  it('switching the country re-formats and re-prefixes the number', async () => {
    const user = userEvent.setup();
    render(<Harness defaultCountry="US" />);
    await user.click(screen.getByRole('button', { name: /Phone country/ }));
    await user.click(screen.getByRole('option', { name: /Germany/ }));
    await user.type(screen.getByLabelText('Phone'), '030123456');
    expect(screen.getByLabelText('Phone')).toHaveValue('030 123456');
    expect(e164()).toBe('+4930123456');
  });

  it('a pasted international number selects the country automatically', async () => {
    const user = userEvent.setup();
    render(<Harness defaultCountry="US" />);
    await user.click(screen.getByLabelText('Phone'));
    await user.paste('+49 30 123456');
    expect(screen.getByRole('button', { name: /Phone country: Germany \+49/ })).toBeInTheDocument();
    expect(e164()).toBe('+4930123456');
  });

  it('typing "+" and a calling code switches country as soon as it is recognised', async () => {
    const user = userEvent.setup();
    render(<Harness defaultCountry="US" />);
    await user.type(screen.getByLabelText('Phone'), '+33');
    expect(screen.getByRole('button', { name: /Phone country: France \+33/ })).toBeInTheDocument();
  });

  it('opens an existing E.164 value with country and local formatting', () => {
    render(<Harness initial="+14155550134" />);
    expect(screen.getByRole('button', { name: /Phone country: United States \+1/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Phone')).toHaveValue('(415) 555-0134');
  });

  it('deleting a separator removes the digit before it instead of re-adding the symbol', async () => {
    const user = userEvent.setup();
    render(<Harness defaultCountry="US" />);
    const input = screen.getByLabelText('Phone');
    await user.type(input, '415555');
    expect(input).toHaveValue('(415) 555');
    await user.type(input, '{Backspace}{Backspace}{Backspace}{Backspace}');
    expect(input).toHaveValue('41');
  });

  it('caps the number at 15 digits', async () => {
    const user = userEvent.setup();
    render(<Harness defaultCountry="US" />);
    await user.type(screen.getByLabelText('Phone'), '1'.repeat(25));
    expect((e164() ?? '').replace(/\D/g, '').length).toBeLessThanOrEqual(15);
  });
});
