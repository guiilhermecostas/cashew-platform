import { configure, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requirementStates, requirementsFor, type KycDocumentDto, type KycStateDto } from '@cashew/shared';
import { kycState } from '../../test/featureHelpers';
import { mockApi, renderAppIn, session } from '../../test/helpers';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30000 });
afterEach(() => vi.unstubAllGlobals());

const api = (state: KycStateDto, sess = session()) =>
  mockApi((url, init) => {
    if (url === '/api/auth/session') return { body: sess };
    if (url === '/api/kyc' && (init.method ?? 'GET') === 'GET') return { body: state };
    return url.startsWith('/api/') ? { body: {} } : undefined;
  });

const de: Partial<KycStateDto> = {
  status: 'in_progress',
  businessType: 'individual',
  country: 'DE',
  details: { businessType: 'individual', legalFirstName: 'Ada', legalLastName: 'Lovelace', dateOfBirth: '1990-04-07' },
  requiredDocuments: ['identity_document', 'proof_of_address'],
  documentRequirements: requirementStates(requirementsFor('DE', 'individual'), []),
};

describe('the identity-verification wizard in Brazilian Portuguese', () => {
  it('step 1: the stepper, the choices and the country list are Portuguese; countries are named and sorted in Portuguese', async () => {
    api(kycState());
    await renderAppIn('/onboarding', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Conte sobre o seu negócio' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Verifique sua identidade' })).toBeInTheDocument();
    const steps = screen.getByRole('list', { name: 'Progresso' });
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((li) => li.textContent?.replace(/^\d/, '')),
    ).toEqual(['Negócio', 'Dados', 'Documentos', 'Saque', 'Revisar']);
    expect(screen.getByText('Eu atuo como')).toBeInTheDocument();
    expect(screen.getByLabelText(/Pessoa física/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Empresa/)).toBeInTheDocument();
    const country = screen.getByLabelText(/País de residência ou de registro/);
    const options = within(country)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options[0]).toBe('Escolha um país…');
    expect(options).toContain('Alemanha');
    expect(options).toContain('Brasil');
    expect(options).not.toContain('Germany');
    const names = options.slice(1) as string[];
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'pt-BR')));
    expect(screen.getByRole('button', { name: 'Salvar e continuar' })).toBeInTheDocument();
    for (const english of ['Tell us about your business', 'I operate as', 'Save and continue', 'Choose a country…'])
      expect(screen.queryByText(english), english).toBeNull();
  });

  it('step 2: the legal-details form, the date-of-birth selects (months in Portuguese) and the buttons', async () => {
    api(kycState({ ...de, steps: { business: true, details: false, documents: false, payout: false } }));
    await renderAppIn('/onboarding', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Seus dados legais' })).toBeInTheDocument();
    expect(screen.getByLabelText('Nome (como no documento)')).toBeInTheDocument();
    expect(screen.getByLabelText('Sobrenome (como no documento)')).toBeInTheDocument();
    expect(screen.getByText('Endereço registrado · Alemanha')).toBeInTheDocument();
    expect(screen.getByLabelText('Endereço (linha 1)')).toBeInTheDocument();
    expect(screen.getByLabelText('Código postal')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'março' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Data de nascimento, mês' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Voltar' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Legal first name')).toBeNull();
    expect(screen.queryByRole('option', { name: 'March' })).toBeNull();
  });

  it('step 3: the rules of the country come from shared (English data) and are shown in Portuguese, with local names kept', async () => {
    api(kycState({ ...de, steps: { business: true, details: true, documents: false, payout: false } }));
    await renderAppIn('/onboarding', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Envie seus documentos' })).toBeInTheDocument();
    expect(screen.getByText(/Documentos aceitos \(país: Alemanha\)\./)).toBeInTheDocument();
    expect(screen.getByText('Documento de identidade')).toBeInTheDocument();
    expect(screen.getByText('Comprovante de endereço')).toBeInTheDocument();
    expect(screen.getAllByText('Obrigatório').length).toBe(2);
    expect(screen.getAllByText('Qual documento você vai enviar?').length).toBeGreaterThan(0);
    expect(screen.getByText('Passaporte')).toBeInTheDocument();
    expect(screen.getByText('Personalausweis (documento de identidade)')).toBeInTheDocument(); // the English part translated, the German name kept
    expect(screen.getByText('Conta de consumo')).toBeInTheDocument();
    expect(screen.getAllByText(/frente e verso/).length).toBeGreaterThan(0);
    expect(screen.getByText('Envie todos os documentos obrigatórios para continuar.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
    for (const english of ['Identity document', 'Proof of address', 'Passport', 'Utility bill', 'Required', 'front and back'])
      expect(screen.queryByText(english), english).toBeNull();
  });

  it('an uploaded file is described in Portuguese: size, date and the side of the document', async () => {
    const reqs = requirementsFor('DE', 'individual');
    const uploaded: KycDocumentDto = {
      id: 'doc_1',
      type: 'identity_document',
      kind: 'passport',
      side: 'single',
      originalName: 'passport.pdf',
      mime: 'application/pdf',
      sizeBytes: 1536,
      uploadedAt: '2026-03-05T10:00:00.000Z',
      counts: true,
    } as KycDocumentDto;
    api(
      kycState({
        ...de,
        steps: { business: true, details: true, documents: false, payout: false },
        documents: [uploaded],
        documentRequirements: requirementStates(reqs, [{ type: 'identity_document', kind: 'passport', side: 'single' }]),
      }),
    );
    await renderAppIn('/onboarding', 'pt-BR');
    expect(await screen.findByText(/1,5 KB · enviado em/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Baixar passport.pdf' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Substituir/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remover passport.pdf' })).toBeInTheDocument();
    expect(screen.queryByText(/uploaded/)).toBeNull();
  });

  it('the review: sections, rows, missing values and the confirmation, in Portuguese', async () => {
    const reqs = requirementsFor('DE', 'individual');
    const files = reqs.map((r, i) => ({
      id: `doc_${i}`,
      type: r.slot,
      kind: r.accepted[0]!.kind,
      side: r.accepted[0]!.sides[0]!,
      originalName: `${r.slot}.pdf`,
      mime: 'application/pdf',
      sizeBytes: 2048,
      uploadedAt: '2026-03-05T10:00:00.000Z',
      counts: true,
    })) as KycDocumentDto[];
    api(
      kycState({
        ...de,
        steps: { business: true, details: true, documents: true, payout: true },
        documents: files,
        documentRequirements: requirementStates(
          reqs,
          files.map((f) => ({ type: f.type, kind: f.kind, side: f.side })),
        ),
        payoutAccounts: [
          {
            id: 'bank_1',
            network: 'tron',
            name: 'Tesouraria',
            label: 'Tron (TRC20) · TXyz…9aBc',
            status: 'in_review',
            rejectionReason: null,
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      }),
      session({ emailVerified: false }),
    );
    await renderAppIn('/onboarding', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Revisar e enviar' })).toBeInTheDocument();
    expect(screen.getByText('Confira tudo abaixo. Você pode alterar qualquer seção antes de enviar para análise.')).toBeInTheDocument();
    const business = screen.getByRole('region', { name: 'Negócio' });
    expect(within(business).getByText('Pessoa física / autônomo')).toBeInTheDocument();
    expect(within(business).getByText('Alemanha')).toBeInTheDocument();
    const legal = screen.getByRole('region', { name: 'Dados legais' });
    expect(within(legal).getByText('Ada Lovelace')).toBeInTheDocument();
    expect(within(legal).getByText('Data de nascimento')).toBeInTheDocument();
    expect(within(legal).getByText(/7 de abr\.? de 1990/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Documentos' })).getByText('Documento de identidade')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Carteiras de saque' })).getByText('Tron (TRC20) · TXyz…9aBc')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Editar / }).length).toBe(4);
    expect(screen.getByText('Confirme seu e-mail para enviar')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Reenviar e-mail' })).toHaveLength(2); // the banner of the shell and the one of this step
    expect(screen.getByLabelText('Confirmo que as informações fornecidas são verdadeiras e completas.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar para análise' })).toBeDisabled();
    for (const english of ['Review and submit', 'Legal details', 'Payout wallets', 'Submit for review'])
      expect(screen.queryByText(english), english).toBeNull();
  });

  it('the waiting and approved screens', async () => {
    api(kycState({ status: 'pending_review', businessType: 'individual', country: 'DE', submittedAt: '2026-03-05T10:00:00.000Z' }));
    await renderAppIn('/onboarding', 'pt-BR');
    expect(await screen.findByText('Estamos analisando seus dados')).toBeInTheDocument();
    expect(screen.getByText(/Obrigado — recebemos sua solicitação em .*2026/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar ao início' })).toBeInTheDocument();
  });

  it('the approved screen offers the live mode in Portuguese', async () => {
    api(
      kycState({ status: 'approved', businessType: 'individual', country: 'DE', reviewedAt: '2026-03-06T10:00:00.000Z' }),
      session({}, { kycStatus: 'approved', liveEnabled: true }),
    );
    await renderAppIn('/onboarding', 'pt-BR');
    expect(await screen.findByText('Você está verificado')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Mudar para o modo de produção' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continuar no modo de teste' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Criar uma chave de API de produção' })).toBeInTheDocument();
    expect(screen.getByText('Carteiras de saque')).toBeInTheDocument();
    expect(screen.getByText(/Os saques em produção são pagos em USDT/)).toBeInTheDocument();
  });
});
