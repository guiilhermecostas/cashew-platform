import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, renderAppIn } from '../../test/helpers';
import { acquirerStatus, apiError, inFuture, mockStaffApi, staffSession, type Routes } from '../../test/admin';

vi.setConfig({ testTimeout: 60000 });
configure({ asyncUtilTimeout: 20000 });
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const NOW = '2026-11-14T10:00:00.000Z';
const none = {
  source: 'none',
  configured: false,
  state: 'ok',
  authorizationHint: null,
  storeCodeHint: null,
  verifiedAt: null,
  updatedAt: null,
  updatedBy: null,
};
const saved = {
  ...none,
  source: 'admin',
  configured: true,
  authorizationHint: 'key…6789',
  storeCodeHint: 'sto…3210',
  verifiedAt: NOW,
  updatedAt: NOW,
  updatedBy: 'Sam Admin',
};
const MBWAY = {
  source: 'none',
  configured: false,
  state: 'ok',
  clientId: null,
  publicKeyHint: null,
  secretKeyHint: null,
  verifiedAt: null,
  updatedAt: null,
  updatedBy: null,
  webhookUrl: 'https://pay.example.test/webhooks/eaglepay',
};

const page = (status: object = none, extra: Routes = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession('admin', { stepUpUntil: inFuture() }) },
  'GET /api/admin/acquirer': { body: acquirerStatus() },
  'GET /api/admin/acquirer/mbway': { body: MBWAY },
  'GET /api/admin/acquirer/pix': { body: status },
  ...extra,
});
const type = (el: HTMLElement, v: string) => userEvent.type(el, v, { delay: null });
const AUTH = 'sk-live-Zx8Cv7Bn6Mq5Wd4Er3Ty2Ui1Op0Aa';
const STORE = 'store-Q9w8E7r6T5y4U3i2O1p0';
const REGION = 'Pix live credentials';

describe('the Pix card on the Acquirer page', () => {
  it('shows it is off, says nothing needs registering at the partner, and offers to configure it', async () => {
    mockStaffApi(page());
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: REGION });
    expect(within(card).getByText('Not configured')).toBeInTheDocument();
    expect(within(card).getByText('Live Pix is off')).toBeInTheDocument();
    expect(within(card).getByText(/may only accept requests from allowed IP addresses/)).toBeInTheDocument();
    expect(within(card).getByText(/generated for every charge/)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Configure credentials' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Remove credentials' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pix · Brazil' })).toBeInTheDocument();
  });

  it('shows what is saved only as hints', async () => {
    mockStaffApi(page(saved));
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: REGION });
    expect(within(card).getByText('Configured')).toBeInTheDocument();
    expect(within(card).getByText('key…6789')).toBeInTheDocument();
    expect(within(card).getByText('sto…3210')).toBeInTheDocument();
    expect(within(card).getByText(/by Sam Admin/)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Replace credentials' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(AUTH);
  });

  it('flags credentials that cannot be read', async () => {
    mockStaffApi(page({ ...saved, configured: false, state: 'unreadable' }));
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: REGION });
    expect(within(card).getByText('Cannot be read')).toBeInTheDocument();
    expect(within(card).getByText('These credentials cannot be read')).toBeInTheDocument();
  });

  it('refuses an incomplete form without calling the server, then sends both values, the code and the word LIVE once', async () => {
    const put = vi.fn(() => ({ body: { status: saved, saved: true } }));
    mockStaffApi(page(none, { 'PUT /api/admin/acquirer/pix': put }));
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: REGION });
    await userEvent.click(within(card).getByRole('button', { name: 'Configure credentials' }));
    const d = await screen.findByRole('dialog');
    await userEvent.click(within(d).getByRole('button', { name: 'Save credentials' }));
    expect(await within(d).findByText('Enter the authorization key')).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();

    await type(within(d).getByLabelText('Authorization key'), AUTH);
    await type(within(d).getByLabelText('Store code'), STORE);
    await type(within(d).getByLabelText(/Type LIVE/), 'LIVE');
    await type(within(d).getByLabelText('Authenticator code'), '123456');
    await userEvent.click(within(d).getByRole('button', { name: 'Save credentials' }));
    expect(await within(d).findByText('Credentials saved')).toBeInTheDocument();
    expect(put).toHaveBeenCalledTimes(1);
    // the secrets are gone from the page once saved
    expect(document.body.textContent).not.toContain(AUTH);
    expect(document.body.textContent).not.toContain(STORE);
  });

  it('shows a wrong authenticator code on the code field and empties it', async () => {
    mockStaffApi(page(none, { 'PUT /api/admin/acquirer/pix': apiError(401, 'mfa_invalid', 'Invalid code') }));
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: REGION });
    await userEvent.click(within(card).getByRole('button', { name: 'Configure credentials' }));
    const d = await screen.findByRole('dialog');
    await type(within(d).getByLabelText('Authorization key'), AUTH);
    await type(within(d).getByLabelText('Store code'), STORE);
    await type(within(d).getByLabelText(/Type LIVE/), 'LIVE');
    await type(within(d).getByLabelText('Authenticator code'), '000000');
    await userEvent.click(within(d).getByRole('button', { name: 'Save credentials' }));
    expect(await within(d).findByText(/That code is not valid/)).toBeInTheDocument();
    await waitFor(() => expect(within(d).getByLabelText('Authenticator code')).toHaveValue(''));
  });

  it('removes the credentials only with the word LIVE and a code', async () => {
    const del = vi.fn(() => ({ body: none }));
    mockStaffApi(page(saved, { 'DELETE /api/admin/acquirer/pix': del }));
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: REGION });
    await userEvent.click(within(card).getByRole('button', { name: 'Remove credentials' }));
    const d = await screen.findByRole('dialog');
    await userEvent.click(within(d).getByRole('button', { name: 'Remove credentials' }));
    expect(await within(d).findAllByText(/Type LIVE to confirm|Enter the 6-digit code/)).not.toHaveLength(0);
    expect(del).not.toHaveBeenCalled();
    await type(within(d).getByLabelText(/Type LIVE/), 'LIVE');
    await type(within(d).getByLabelText('Authenticator code'), '123456');
    await userEvent.click(within(d).getByRole('button', { name: 'Remove credentials' }));
    await waitFor(() => expect(del).toHaveBeenCalledTimes(1));
  });

  it('is in Portuguese in the staff console', async () => {
    mockStaffApi(page());
    await renderAppIn('/admin/acquirer', 'pt-BR');
    const card = await screen.findByRole('region', { name: 'Credenciais do Pix em produção' });
    expect(within(card).getByText('Pix em produção desativado')).toBeInTheDocument();
    expect(within(card).getByText('Antes do primeiro pagamento em produção')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Configurar credenciais' })).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Configurar credenciais' }));
    const d = await screen.findByRole('dialog', { name: 'Configurar credenciais do Pix' });
    expect(within(d).getByLabelText('Chave de autorização')).toBeInTheDocument();
    expect(within(d).getByLabelText('Código da loja')).toBeInTheDocument();
  });
});
