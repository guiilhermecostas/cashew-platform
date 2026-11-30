import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PIX_KEY_TYPES, type PayoutAccountDto } from '@cashew/shared';
import { I18nProvider, setActiveLocale } from '../../i18n';
import { WalletList } from '../payout-wallets/WalletList';
import { inactiveText } from './PixOutCard';
import { PixKeyForm } from './PixKeyForm';
import { pixKeyTypeLabel, suggestedPixName } from './pixKeyTypes';

/** Pix keys in the web app (ADR-0034): the form reads a key as the TYPE that was picked, the list shows only masked keys, in English and in Portuguese. */
const key: PayoutAccountDto = {
  id: 'bank_9',
  kind: 'pix',
  pixKeyType: 'cpf',
  network: null,
  name: 'Company',
  label: 'Pix · CPF · •••.982.247-••',
  status: 'approved',
  rejectionReason: null,
  createdAt: '2026-01-02T10:00:00.000Z',
};

const setup = (onSubmit = vi.fn(async () => undefined)) => {
  render(
    <I18nProvider initial="en">
      <PixKeyForm onSubmit={onSubmit} onCancel={() => undefined} />
    </I18nProvider>,
  );
  return { onSubmit, form: screen.getByRole('form', { name: 'Add a Pix key' }) };
};

describe('PixKeyForm', () => {
  it('sends the key in its canonical form, for the kind that was picked', async () => {
    const user = userEvent.setup();
    const { onSubmit, form } = setup();
    await user.type(within(form).getByLabelText(/^Pix key/), '529.982.247-25');
    expect(await within(form).findByText('Looks like a valid CPF.')).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Name/), 'Company');
    await user.click(within(form).getByRole('button', { name: 'Add Pix key' }));
    expect(onSubmit).toHaveBeenCalledWith({ kind: 'pix', keyType: 'cpf', key: '52998224725', name: 'Company' });
  });

  it('a key that is not what its type says is refused before anything is sent, with the field named', async () => {
    const user = userEvent.setup();
    const { onSubmit, form } = setup();
    await user.type(within(form).getByLabelText(/^Pix key/), '111.111.111-11');
    await user.type(within(form).getByLabelText(/^Name/), 'Company');
    await user.click(within(form).getByRole('button', { name: 'Add Pix key' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(await within(form).findAllByText('Enter a valid CPF')).not.toHaveLength(0);
  });

  it('offers the type a pasted key looks like (an e-mail pasted under CPF), and never switches by itself', async () => {
    const user = userEvent.setup();
    const { form } = setup();
    await user.type(within(form).getByLabelText(/^Pix key/), 'pagamentos@example.com');
    expect(await within(form).findByText('This looks like a E-mail.')).toBeInTheDocument();
    expect(within(form).getByLabelText(/^Type of key/)).toHaveValue('cpf');
    await user.click(within(form).getByRole('button', { name: 'Use E-mail' }));
    expect(within(form).getByLabelText(/^Type of key/)).toHaveValue('email');
  });

  it('lists the five kinds of key', () => {
    setup();
    const options = within(screen.getByLabelText(/^Type of key/)).getAllByRole('option');
    expect(options.map((o) => (o as HTMLOptionElement).value)).toEqual([...PIX_KEY_TYPES]);
  });
});

describe('the list of Pix keys', () => {
  it('shows the masked key and what it is, never anything else, and the remove button names the key', async () => {
    const onRemove = vi.fn();
    render(
      <I18nProvider initial="en">
        <WalletList accounts={[key]} detailed onRemove={onRemove} label="Saved Pix keys" />
      </I18nProvider>,
    );
    const list = screen.getByRole('list', { name: 'Saved Pix keys' });
    expect(within(list).getByText('Pix · CPF · •••.982.247-••')).toBeInTheDocument();
    expect(list.textContent).toContain('Pix key · BRL');
    expect(list.textContent).not.toMatch(/52998224725|529\.982\.247-25/);
    await userEvent.click(within(list).getByRole('button', { name: 'Remove Pix key Company' }));
    expect(onRemove).toHaveBeenCalledWith(key);
  });
});

describe('in Portuguese', () => {
  it('labels, names and the reasons PIX OUT is off are translated; the names of the kinds of key too', async () => {
    await setActiveLocale('pt-BR');
    expect(pixKeyTypeLabel('phone')).toBe('Celular');
    expect(pixKeyTypeLabel('random')).toBe('Chave aleatória');
    expect(pixKeyTypeLabel('cpf')).toBe('CPF');
    expect(suggestedPixName({ legalFirstName: 'Ada' })).toBe('Chave Pix de Ada');
    expect(suggestedPixName(null)).toBe('Chave Pix principal');
    expect(inactiveText('staff_off', null)).toBe('O PIX OUT não está liberado para a sua conta. Fale com o suporte para pedir.');
    expect(inactiveText(null, null)).toBeNull();
    render(
      <I18nProvider initial="pt-BR">
        <WalletList accounts={[key]} detailed onRemove={() => undefined} label="Chaves Pix salvas" />
      </I18nProvider>,
    );
    const list = screen.getByRole('list', { name: 'Chaves Pix salvas' });
    expect(list.textContent).toContain('Chave Pix · BRL');
    expect(within(list).getByRole('button', { name: 'Remover a chave Pix Company' })).toBeInTheDocument();
    await setActiveLocale('en');
  });

  it('every reason has a text, and only "no reason" has none', () => {
    for (const r of ['staff_off', 'merchant_off', 'cooling_off', 'paused', 'blocked', 'kyc', 'two_step'] as const)
      expect(inactiveText(r, '2026-12-01T10:00:00.000Z'), r).toEqual(expect.any(String));
  });
});
