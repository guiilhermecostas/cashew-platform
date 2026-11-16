import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PAYOUT_NETWORKS, PAYOUT_NETWORK_META, type PayoutAccountDto } from '@cashew/shared';
import { I18nProvider, setActiveLocale } from '../../i18n';
import { NETWORK_TEXTS, networkAddressHint, networkPlaceholder } from './sharedTexts';
import { checkAddress, suggestedWalletName } from './wallet';
import { WalletForm } from './WalletForm';
import { WALLET_STATUS_LABEL, WalletList } from './WalletList';

/** The payout wallet screens in Brazilian Portuguese (ADR-0028). */
const accounts: PayoutAccountDto[] = [
  {
    id: 'bank_1',
    network: 'tron',
    name: 'Main wallet',
    label: 'Tron (TRC20) · TXyz12…9aBc',
    status: 'approved',
    rejectionReason: null,
    createdAt: '2026-01-02T10:00:00.000Z',
  },
  {
    id: 'bank_2',
    network: 'ethereum',
    name: 'Treasury',
    label: 'Ethereum (ERC20) · 0xdAC1…1ec7',
    status: 'rejected',
    rejectionReason: 'The address does not match',
    createdAt: '2026-01-03T10:00:00.000Z',
  },
  {
    id: 'bank_3',
    network: 'solana',
    name: 'Backup',
    label: 'Solana · So1111…1112',
    status: 'in_review',
    rejectionReason: null,
    createdAt: '2026-01-04T10:00:00.000Z',
  },
];

describe('the texts that live in the shared package', () => {
  it('lists every network and says exactly what shared says (a new network or a new wording fails here until it is listed and translated)', () => {
    expect(Object.keys(NETWORK_TEXTS).sort()).toEqual([...PAYOUT_NETWORKS].sort());
    for (const n of PAYOUT_NETWORKS) {
      expect(NETWORK_TEXTS[n].placeholder, n).toBe(PAYOUT_NETWORK_META[n].placeholder);
      expect(NETWORK_TEXTS[n].addressHint, n).toBe(PAYOUT_NETWORK_META[n].addressHint);
    }
  });

  it('English is unchanged; Portuguese translates the hints and the placeholders but never a network name', async () => {
    expect(networkAddressHint('tron')).toBe('Starts with T and has 34 characters.');
    await setActiveLocale('pt-BR');
    expect(networkAddressHint('tron')).toBe('Começa com T e tem 34 caracteres.');
    expect(networkPlaceholder('solana')).toBe('Endereço Base58 (32 a 44 caracteres)');
    for (const n of PAYOUT_NETWORKS) {
      expect(networkAddressHint(n), n).not.toBe(PAYOUT_NETWORK_META[n].addressHint);
      expect(PAYOUT_NETWORK_META[n].label.length).toBeGreaterThan(2); // the names stay as they are
    }
  });
});

describe('WalletList in Portuguese', () => {
  it('names the statuses in the feminine (a carteira), the date, the reason and the remove action', async () => {
    await setActiveLocale('pt-BR');
    const onRemove = vi.fn();
    render(
      <I18nProvider initial="pt-BR">
        <WalletList accounts={accounts} detailed onRemove={onRemove} />
      </I18nProvider>,
    );
    const list = screen.getByRole('list', { name: 'Carteiras salvas' });
    expect(within(list).getByText('Aprovada')).toBeInTheDocument();
    expect(within(list).getByText('Rejeitada')).toBeInTheDocument();
    expect(within(list).getByText('Em análise')).toBeInTheDocument();
    expect(list.textContent).toMatch(/Adicionada em \d{1,2} de jan/);
    expect(within(list).getByText(/Não aprovada: /)).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Remover carteira Main wallet' }));
    expect(onRemove).toHaveBeenCalledWith(accounts[0]);
    expect(Object.values(WALLET_STATUS_LABEL)).toEqual(['Em análise', 'Aprovada', 'Rejeitada']);
  });
});

describe('WalletForm in Portuguese', () => {
  it('labels, hints, the warning about the network, the live check of the address and the name suggestion', async () => {
    await setActiveLocale('pt-BR');
    const user = userEvent.setup();
    render(
      <I18nProvider initial="pt-BR">
        <WalletForm onSubmit={async () => undefined} onCancel={() => undefined} />
      </I18nProvider>,
    );
    const form = screen.getByRole('form', { name: 'Adicionar uma carteira de saque' });
    expect(within(form).getByLabelText(/^Rede/)).toBeInTheDocument();
    expect(within(form).getByText('Os saques são pagos em USDT na rede que você escolher.')).toBeInTheDocument();
    expect(within(form).getByText('Começa com T e tem 34 caracteres.')).toBeInTheDocument();
    expect(within(form).getByLabelText(/^Endereço da carteira/)).toHaveAttribute('placeholder', 'T… (34 caracteres)');
    expect(within(form).getByText('Confira a rede antes de salvar')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Adicionar carteira' })).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
    // a long address that is not valid says so, in Portuguese, naming the network
    await user.type(within(form).getByLabelText(/^Endereço da carteira/), 'T'.repeat(34));
    expect(
      await within(form).findByText(
        /Este não é um endereço Tron válido\. Começa com T e tem 34 caracteres\. Confira se há erros de digitação\./,
      ),
    ).toBeInTheDocument();
    for (const english of ['Add wallet', 'Wallet address', 'Network', 'Cancel'])
      expect(within(form).queryByText(english)).not.toBeInTheDocument();
  });

  it('check and suggestion helpers', async () => {
    expect(suggestedWalletName({ legalFirstName: 'Ada' })).toBe('Ada’s wallet');
    expect(suggestedWalletName(null)).toBe('Main wallet');
    await setActiveLocale('pt-BR');
    expect(suggestedWalletName({ legalFirstName: 'Ada' })).toBe('Carteira de Ada');
    expect(suggestedWalletName(null)).toBe('Carteira principal');
    expect(checkAddress('tron', 'T'.repeat(34))).toMatchObject({ state: 'invalid', message: expect.stringContaining('Tron') });
    expect(checkAddress('tron', 'T')).toEqual({ state: 'incomplete' });
  });
});
