import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  requirementStates,
  requirementsFor,
  type BusinessType,
  type DocumentSide,
  type KycDocumentDto,
  type KycStateDto,
} from '@cashew/shared';
import { kycState } from '../../test/featureHelpers';
import { mockApi, renderApp, session } from '../../test/helpers';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => {
  vi.unstubAllGlobals();
});

/** The documents step, with the rules the server would send for a country (taken from the same catalogue). */
type Up = { type: KycDocumentDto['type']; kind: string; side: DocumentSide; counts?: boolean; name?: string };
function state(country: string, businessType: BusinessType, uploaded: Up[] = [], over: Partial<KycStateDto> = {}): KycStateDto {
  const reqs = requirementsFor(country, businessType);
  const documents: KycDocumentDto[] = uploaded.map((u, i) => ({
    id: `doc_${i + 1}`,
    type: u.type,
    kind: u.kind,
    side: u.side,
    counts: u.counts ?? true,
    originalName: u.name ?? `${u.kind}-${u.side}.png`,
    sizeBytes: 68,
    uploadedAt: '2026-01-01T00:00:00.000Z',
  }));
  const states = requirementStates(
    reqs,
    uploaded.filter((u) => u.counts !== false).map((u) => ({ type: u.type, kind: u.kind, side: u.side })),
  );
  const ok = states.length > 0 && states.every((r) => r.satisfied);
  return kycState({
    status: 'in_progress',
    businessType,
    country: country as KycStateDto['country'],
    details: { legalFirstName: 'Ada' },
    steps: { business: true, details: true, documents: ok, payout: false },
    requiredDocuments: reqs.map((r) => r.slot),
    documentRequirements: states,
    documents,
    payoutAccounts: [], // (the wallet step has its own tests)
    ...over,
  });
}

function open(s: KycStateDto, extra: Parameters<typeof mockApi>[0] = () => undefined) {
  const calls: Array<{ method: string; url: string }> = [];
  mockApi((url, init) => {
    if (url === '/api/auth/session') return { body: session() };
    if (url === '/api/kyc' && (init.method ?? 'GET') === 'GET') return { body: s };
    calls.push({ method: init.method ?? 'GET', url });
    return extra(url, init);
  });
  return { calls, ...renderApp('/onboarding') };
}
const card = async (name: RegExp | string) => (await screen.findByRole('listitem', { name })) as HTMLElement;

describe('Documents step: Brazil', () => {
  it('names the country, offers RG or CNH for the identity and the address proofs, and asks to choose first', async () => {
    open(state('BR', 'individual'));
    expect(await screen.findByRole('heading', { name: 'Upload your documents' })).toBeInTheDocument();
    expect(screen.getByText(/Documents accepted in Brazil\./)).toBeInTheDocument();

    const id = await card('Identity document');
    const group = within(id).getByRole('group', { name: 'Which document will you upload?' });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((r) => (r as HTMLInputElement).value),
    ).toEqual(['rg', 'cnh']);
    expect(within(group).getByRole('radio', { name: /RG \(Registro Geral\)/ })).not.toBeChecked();
    expect(within(group).getByRole('radio', { name: /CNH \(Carteira Nacional de Habilitação\)/ })).not.toBeChecked();
    expect(within(id).getByText('Choose the document you will upload.')).toBeInTheDocument();
    expect(within(id).queryByLabelText(/choose file/i)).not.toBeInTheDocument(); // nothing to upload until a kind is chosen

    const addr = await card('Proof of address');
    expect(
      within(addr)
        .getAllByRole('radio')
        .map((r) => (r as HTMLInputElement).value),
    ).toEqual(['utility_bill', 'bank_statement', 'lease_agreement']);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('an RG shows a Front and a Back upload; a CNH shows one', async () => {
    const user = userEvent.setup();
    open(state('BR', 'individual'));
    const id = await card('Identity document');
    await user.click(within(id).getByRole('radio', { name: /RG \(Registro Geral\)/ }));
    expect(within(id).getByLabelText('RG (Registro Geral), front: choose file')).toBeInTheDocument();
    expect(within(id).getByLabelText('RG (Registro Geral), back: choose file')).toBeInTheDocument();
    expect(within(id).getByText('Front')).toBeInTheDocument();
    expect(within(id).getByText('Back')).toBeInTheDocument();
    await user.click(within(id).getByRole('radio', { name: /CNH/ }));
    expect(within(id).getByLabelText('CNH (Carteira Nacional de Habilitação), whole document: choose file')).toBeInTheDocument();
    expect(within(id).queryByLabelText(/RG \(Registro Geral\), front/)).not.toBeInTheDocument();
    expect(within(id).queryByText('Front')).not.toBeInTheDocument(); // a one-file document has no side names
  });

  it('uploads with the slot, the kind and the side in the form, and shows the state the server returns', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const forms: Array<Record<string, string>> = [];
    const after = state('BR', 'individual', [{ type: 'identity_document', kind: 'rg', side: 'front', name: 'rg-frente.png' }]);
    class FakeXHR {
      upload: { onprogress?: (e: unknown) => void } = {};
      status = 0;
      responseText = '';
      onload?: () => void;
      onerror?: () => void;
      onabort?: () => void;
      open() {}
      setRequestHeader() {}
      send(body: FormData) {
        forms.push(Object.fromEntries([...body.entries()].filter(([, v]) => typeof v === 'string')) as Record<string, string>);
        queueMicrotask(() => {
          this.status = 201;
          this.responseText = JSON.stringify(after);
          this.onload?.();
        });
      }
    }
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    open(state('BR', 'individual'));
    const id = await card('Identity document');
    await user.click(within(id).getByRole('radio', { name: /RG \(Registro Geral\)/ }));
    await user.upload(
      within(id).getByLabelText('RG (Registro Geral), front: choose file'),
      new File([new Uint8Array(68)], 'rg-frente.png', { type: 'image/png' }),
    );
    await waitFor(() => expect(forms).toHaveLength(1));
    expect(forms[0]).toEqual({ type: 'identity_document', kind: 'rg', side: 'front' });
    expect(await screen.findByText('rg-frente.png')).toBeInTheDocument();
  });

  it('with one side uploaded the card says what is missing, and Continue stays off', async () => {
    open(state('BR', 'individual', [{ type: 'identity_document', kind: 'rg', side: 'front', name: 'rg-frente.png' }]));
    const id = await card('Identity document');
    expect(within(id).getByRole('radio', { name: /RG \(Registro Geral\)/ })).toBeChecked(); // follows what is already there
    expect(within(id).getByText('Incomplete')).toBeInTheDocument();
    expect(within(id).getByText('rg-frente.png')).toBeInTheDocument();
    expect(within(id).getByRole('link', { name: 'Download rg-frente.png' })).toHaveAttribute('href', '/api/kyc/documents/doc_1/download');
    expect(within(id).getByRole('button', { name: 'Replace RG (Registro Geral), front' })).toBeInTheDocument();
    expect(within(id).getByLabelText('RG (Registro Geral), back: choose file')).toBeInTheDocument(); // the back is still to do
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('a complete set (CNH + proof of address) is marked complete and Continue is on (reached from the review)', async () => {
    const user = userEvent.setup();
    open(
      state(
        'BR',
        'individual',
        [
          { type: 'identity_document', kind: 'cnh', side: 'single' },
          { type: 'proof_of_address', kind: 'utility_bill', side: 'single' },
        ],
        { steps: { business: true, details: true, documents: true, payout: true } },
      ),
    );
    await user.click(await screen.findByRole('button', { name: 'Edit documents' }));
    const id = await card('Identity document');
    expect(within(id).getByText('Complete')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('warns that choosing the other document replaces the files already uploaded', async () => {
    const user = userEvent.setup();
    open(
      state('BR', 'individual', [
        { type: 'identity_document', kind: 'rg', side: 'front' },
        { type: 'identity_document', kind: 'rg', side: 'back' },
      ]),
    );
    const id = await card('Identity document');
    expect(within(id).queryByRole('note')).not.toBeInTheDocument();
    await user.click(within(id).getByRole('radio', { name: /CNH/ }));
    expect(within(id).getByRole('note')).toHaveTextContent('replaces the files you added for the other choice');
  });

  it('shows the server’s reason when a document is refused', async () => {
    const user = userEvent.setup({ applyAccept: false });
    class FailingXHR {
      upload = {};
      status = 0;
      responseText = '';
      onload?: () => void;
      onerror?: () => void;
      onabort?: () => void;
      open() {}
      setRequestHeader() {}
      send() {
        queueMicrotask(() => {
          this.status = 400;
          this.responseText = JSON.stringify({
            error: { code: 'file_rejected', message: 'This type of document is not accepted in Brazil.' },
          });
          this.onload?.();
        });
      }
    }
    vi.stubGlobal('XMLHttpRequest', FailingXHR);
    open(state('BR', 'individual'));
    const id = await card('Identity document');
    await user.click(within(id).getByRole('radio', { name: /CNH/ }));
    await user.upload(
      within(id).getByLabelText(/whole document: choose file/),
      new File([new Uint8Array(68)], 'x.png', { type: 'image/png' }),
    );
    expect(await within(id).findByRole('alert')).toHaveTextContent('This type of document is not accepted in Brazil.');
  });
});

describe('Documents step: other countries and business types', () => {
  it('a country with a single accepted kind shows it as text, not as a choice', async () => {
    open(state('DE', 'company'));
    const reg = await card('Company registration');
    expect(within(reg).queryByRole('radio')).not.toBeInTheDocument();
    expect(within(reg).getByText('Handelsregisterauszug')).toBeInTheDocument();
    expect(within(reg).getByLabelText('Handelsregisterauszug, whole document: choose file')).toBeInTheDocument(); // no choice to make: the upload is ready
  });

  it('a Brazilian company gets the CNPJ card and the representative’s identity', async () => {
    open(state('BR', 'company'));
    expect(await card('Company registration')).toBeInTheDocument();
    const tax = await card('CNPJ registration');
    expect(within(tax).getByText('Cartão CNPJ')).toBeInTheDocument();
    expect(await card(/Legal representative/)).toBeInTheDocument();
  });

  it('the United States offers a passport as one file and a licence as two', async () => {
    const user = userEvent.setup();
    open(state('US', 'individual'));
    const id = await card('Identity document');
    await user.click(within(id).getByRole('radio', { name: /Passport/ }));
    expect(within(id).getAllByLabelText(/: choose file$/)).toHaveLength(1);
    await user.click(within(id).getByRole('radio', { name: /Driver’s license/ }));
    expect(within(id).getAllByLabelText(/: choose file$/)).toHaveLength(2);
  });

  it('Japan’s My Number card carries its warning', async () => {
    open(state('JP', 'individual'));
    expect(await screen.findByText(/Never upload the back/)).toBeInTheDocument();
  });

  it('without a country there are no rules: the step sends the person back to choose one', async () => {
    open(
      kycState({ status: 'in_progress', payoutAccounts: [], steps: { business: true, details: true, documents: false, payout: false } }),
    );
    expect(await screen.findByText('Choose your country first')).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: /document/i })).not.toBeInTheDocument();
  });
});

describe('Documents step: after a change of country', () => {
  it('lists the files that no longer count, says why, and lets the person remove them', async () => {
    const user = userEvent.setup();
    const cleaned = state('US', 'individual', []);
    const { calls } = open(
      state('US', 'individual', [{ type: 'identity_document', kind: 'rg', side: 'front', counts: false, name: 'old-rg.png' }]),
      (url, init) => (url === '/api/kyc/documents/doc_1' && init.method === 'DELETE' ? { body: cleaned } : undefined),
    );
    expect(await screen.findByText('Files that do not match the rules for your country')).toBeInTheDocument();
    expect(screen.getByText('old-rg.png')).toBeInTheDocument();
    // the kind keeps a readable name even though the United States rules do not list it
    expect(screen.getByText(/RG \(Registro Geral\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove old-rg.png' }));
    await waitFor(() => expect(screen.queryByText('Files that do not match the rules for your country')).not.toBeInTheDocument());
    expect(calls).toContainEqual({ method: 'DELETE', url: '/api/kyc/documents/doc_1' });
  });
});

describe('Review step shows what was chosen', () => {
  it('names the document kind and the files per requirement', async () => {
    open(
      state(
        'BR',
        'individual',
        [
          { type: 'identity_document', kind: 'cnh', side: 'single', name: 'minha-cnh.pdf' },
          { type: 'proof_of_address', kind: 'utility_bill', side: 'single', name: 'conta-de-luz.pdf' },
        ],
        { steps: { business: true, details: true, documents: true, payout: true } },
      ),
    );
    expect(await screen.findByText(/CNH \(Carteira Nacional de Habilitação\): minha-cnh\.pdf/)).toBeInTheDocument();
  });
});
