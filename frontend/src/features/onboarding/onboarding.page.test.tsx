import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KycStateDto } from '@cashew/shared';
import { kycState } from '../../test/featureHelpers';
import { mockApi, renderApp, session } from '../../test/helpers';

vi.setConfig({ testTimeout: 20000 });
configure({ asyncUtilTimeout: 6000 });
afterEach(() => {
  vi.unstubAllGlobals();
});

const individualDone: Partial<KycStateDto> = {
  status: 'in_progress',
  businessType: 'individual',
  country: 'DE',
  details: { businessType: 'individual', legalFirstName: 'Ada', legalLastName: 'Lovelace' },
  requiredDocuments: ['identity_document', 'proof_of_address'],
};

function api(
  state: KycStateDto,
  extra: (url: string, init: RequestInit) => ReturnType<Parameters<typeof mockApi>[0]> = () => undefined,
  sess = session(),
) {
  return mockApi((url, init) => {
    if (url === '/api/auth/session') return { body: sess };
    if (url === '/api/kyc' && (init.method ?? 'GET') === 'GET') return { body: state };
    return extra(url, init);
  });
}

describe('onboarding wizard', () => {
  it('opens at the first incomplete step', async () => {
    api(kycState({ ...individualDone, steps: { business: true, details: true, documents: false, payout: false } }));
    renderApp('/onboarding');
    expect(await screen.findByRole('heading', { name: 'Upload your documents' })).toBeInTheDocument();
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Documents');
  });

  it('starts at Business for a brand-new account', async () => {
    api(kycState());
    renderApp('/onboarding');
    expect(await screen.findByRole('heading', { name: 'Tell us about your business' })).toBeInTheDocument();
  });

  it('validates the IBAN live and sends the compact IBAN', async () => {
    const user = userEvent.setup();
    const after = kycState({
      ...individualDone,
      steps: { business: true, details: true, documents: true, payout: true },
      bankAccounts: [
        {
          id: 'bank_1',
          currency: 'EUR',
          accountHolder: 'Ada Lovelace',
          label: 'IBAN •••• 3000',
          status: 'in_review',
          rejectionReason: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    const m = api(kycState({ ...individualDone, steps: { business: true, details: true, documents: true, payout: false } }), (url, init) =>
      url === '/api/kyc/bank-accounts' && init.method === 'POST' ? { status: 201, body: after } : undefined,
    );
    renderApp('/onboarding');
    const iban = await screen.findByLabelText('IBAN');
    await user.type(iban, 'de89370400440532013001');
    expect(await screen.findByText(/checksum does not match/i)).toBeInTheDocument();
    await user.clear(iban);
    await user.type(iban, 'de89370400440532013000');
    expect(iban).toHaveValue('DE89 3704 0044 0532 0130 00');
    expect(await screen.findByText('Looks like a valid IBAN.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add bank account' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === '/api/kyc/bank-accounts')).toBe(true));
    expect(m.calls.find((c) => c.url === '/api/kyc/bank-accounts')!.body).toEqual({
      currency: 'EUR',
      accountHolder: 'Ada Lovelace',
      iban: 'DE89370400440532013000',
    });
    expect(await screen.findByText('IBAN •••• 3000')).toBeInTheDocument(); // masked label only
  });

  it('refuses a bad file before any upload starts, then uploads a good one with progress', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const sent: Array<{ method: string; url: string; csrf?: string }> = [];
    const done = kycState({
      ...individualDone,
      steps: { business: true, details: true, documents: false, payout: false },
      documents: [
        { id: 'doc_1', type: 'identity_document', originalName: 'passport.png', sizeBytes: 68, uploadedAt: '2026-01-01T00:00:00.000Z' },
      ],
    });
    class FakeXHR {
      upload: { onprogress?: (e: unknown) => void } = {};
      status = 0;
      responseText = '';
      headers: Record<string, string> = {};
      onload?: () => void;
      onerror?: () => void;
      onabort?: () => void;
      method = '';
      url = '';
      open(m: string, u: string) {
        this.method = m;
        this.url = u;
      }
      setRequestHeader(k: string, v: string) {
        this.headers[k] = v;
      }
      send() {
        sent.push({ method: this.method, url: this.url, csrf: this.headers['x-csrf-token'] });
        queueMicrotask(() => {
          this.upload.onprogress?.({ lengthComputable: true, loaded: 34, total: 68 });
          this.status = 201;
          this.responseText = JSON.stringify(done);
          this.onload?.();
        });
      }
    }
    api(kycState({ ...individualDone, steps: { business: true, details: true, documents: false, payout: false } }));
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    renderApp('/onboarding');
    const idInput = await screen.findByLabelText('Government-issued ID: choose file');

    await user.upload(idInput, new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    expect(await screen.findByText('Only PDF, JPEG or PNG files are accepted.')).toBeInTheDocument();
    await user.upload(idInput, new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'huge.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText(/maximum is 5\.0 MB/)).toBeInTheDocument();
    expect(sent).toHaveLength(0);

    await user.upload(idInput, new File([new Uint8Array(68)], 'passport.png', { type: 'image/png' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ method: 'POST', url: '/api/kyc/documents', csrf: 'csrf-token-123' });
    const slot = (await screen.findByText('passport.png')).closest('li')!;
    expect(within(slot).getByText('Uploaded')).toBeInTheDocument();
    expect(within(slot).getByRole('link', { name: 'Download passport.png' })).toHaveAttribute('href', '/api/kyc/documents/doc_1/download');
  });

  it('explains an unverified email on submit and offers to resend', async () => {
    const user = userEvent.setup();
    const ready = kycState({ ...individualDone, steps: { business: true, details: true, documents: true, payout: true } });
    const m = api(ready, (url, init) => {
      if (url === '/api/kyc/submit' && init.method === 'POST')
        return { status: 403, body: { error: { code: 'email_not_verified', message: 'Verify your email address first.' } } };
      if (url === '/api/auth/verify-email/resend') return { body: { ok: true } };
      return undefined;
    });
    renderApp('/onboarding');
    expect(await screen.findByRole('heading', { name: 'Review and submit' })).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Submit for review' });
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /information I provided is accurate/ }));
    await user.click(submit);
    expect(await screen.findByText('Verify your email to submit')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Resend email' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === '/api/auth/verify-email/resend')).toBe(true));
    expect(await screen.findByText(/new email is on its way/i)).toBeInTheDocument();
  });

  it('shows a calm, read-only screen while under review', async () => {
    api(
      kycState({
        ...individualDone,
        status: 'pending_review',
        submittedAt: '2026-01-01T10:00:00.000Z',
        steps: { business: true, details: true, documents: true, payout: true },
      }),
      undefined,
      session({}, { kycStatus: 'pending_review' }),
    );
    renderApp('/onboarding');
    expect(await screen.findByText('We’re reviewing your details')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /submit|save/i })).not.toBeInTheDocument();
  });

  it('shows the rejection reason and lets the user resubmit', async () => {
    api(
      kycState({
        ...individualDone,
        status: 'rejected',
        rejectionReason: 'The ID photo is blurry.',
        steps: { business: true, details: true, documents: true, payout: true },
      }),
      undefined,
      session({}, { kycStatus: 'rejected' }),
    );
    renderApp('/onboarding');
    expect(await screen.findByRole('heading', { name: 'Review and resubmit' })).toBeInTheDocument();
    expect(screen.getAllByText('The ID photo is blurry.').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Resubmit for review' })).toBeInTheDocument();
  });

  it('offers the Live switch once approved', async () => {
    api(
      kycState({
        ...individualDone,
        status: 'approved',
        reviewedAt: '2026-01-01T10:00:00.000Z',
        steps: { business: true, details: true, documents: true, payout: true },
      }),
      undefined,
      session({}, { kycStatus: 'approved', liveEnabled: true }),
    );
    renderApp('/onboarding');
    expect(await screen.findByText('You’re verified')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Switch to Live mode' })).toHaveAttribute('href', '/home');
  });
});
