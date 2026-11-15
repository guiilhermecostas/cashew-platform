import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/helpers';
import { acquirerStatus, apiError, inFuture, mockStaffApi, staffSession, type Routes } from '../../test/admin';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

const NOW = '2026-11-14T10:00:00.000Z';
const none = {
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
const saved = {
  ...none,
  source: 'admin',
  configured: true,
  clientId: 'client-abc-123',
  publicKeyHint: 'pub…6789',
  secretKeyHint: 'sec…3210',
  verifiedAt: NOW,
  updatedAt: NOW,
  updatedBy: 'Sam Admin',
};

const page = (status: object = none, extra: Routes = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession('admin', { stepUpUntil: inFuture() }) },
  'GET /api/admin/acquirer': { body: acquirerStatus() },
  'GET /api/admin/acquirer/mbway': { body: status },
  ...extra,
});
const type = (el: HTMLElement, v: string) => userEvent.type(el, v, { delay: null });
const SECRET = 'sec_Zx8Cv7Bn6Mq5Wd4Er3Ty2Ui1Op0Aa';

describe('the MB WAY card on the Acquirer page', () => {
  it('shows it is off with the address to register, and offers to configure it', async () => {
    mockStaffApi(page());
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: 'MB WAY live credentials' });
    expect(within(card).getByText('Not configured')).toBeInTheDocument();
    expect(within(card).getByText('Live MB WAY is off')).toBeInTheDocument();
    expect(within(card).getByText('https://pay.example.test/webhooks/eaglepay')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Configure credentials' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Remove credentials' })).not.toBeInTheDocument();
  });

  it('shows what is saved only as hints', async () => {
    mockStaffApi(page(saved));
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: 'MB WAY live credentials' });
    expect(within(card).getByText('Configured')).toBeInTheDocument();
    expect(within(card).getByText('sec…3210')).toBeInTheDocument();
    expect(within(card).getByText('pub…6789')).toBeInTheDocument();
    expect(within(card).getByText(/by Sam Admin/)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Replace credentials' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(SECRET);
  });

  it('flags credentials that cannot be read', async () => {
    mockStaffApi(page({ ...saved, configured: false, state: 'unreadable' }));
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: 'MB WAY live credentials' });
    expect(within(card).getByText('Cannot be read')).toBeInTheDocument();
    expect(within(card).getByText('These credentials cannot be read')).toBeInTheDocument();
  });

  it('refuses a form that is incomplete without calling the server, then sends all three values, the code and the word LIVE once', async () => {
    const put = vi.fn(() => ({ body: { status: saved, saved: true } }));
    mockStaffApi(page(none, { 'PUT /api/admin/acquirer/mbway': put }));
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: 'MB WAY live credentials' });
    await userEvent.click(within(card).getByRole('button', { name: 'Configure credentials' }));
    const d = await screen.findByRole('dialog');
    await userEvent.click(within(d).getByRole('button', { name: 'Save credentials' }));
    expect(await within(d).findByText('Enter the Client ID')).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();

    await type(within(d).getByLabelText('Client ID'), 'client-abc-123');
    await type(within(d).getByLabelText('Public key'), 'pub_Q9w8E7r6T5y4U3i2O1p0');
    await type(within(d).getByLabelText('Secret key'), SECRET);
    await type(within(d).getByLabelText(/Type LIVE/), 'LIVE');
    await type(within(d).getByLabelText('Authenticator code'), '123456');
    await userEvent.click(within(d).getByRole('button', { name: 'Save credentials' }));
    expect(await within(d).findByText('Credentials saved')).toBeInTheDocument();
    expect(put).toHaveBeenCalledTimes(1);
    expect(within(d).getByText('https://pay.example.test/webhooks/eaglepay')).toBeInTheDocument();
    // the secret is gone from the page once saved
    expect(document.body.textContent).not.toContain(SECRET);
  });

  it('shows a wrong authenticator code on the code field and empties it', async () => {
    mockStaffApi(page(none, { 'PUT /api/admin/acquirer/mbway': apiError(401, 'mfa_invalid', 'Invalid code') }));
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: 'MB WAY live credentials' });
    await userEvent.click(within(card).getByRole('button', { name: 'Configure credentials' }));
    const d = await screen.findByRole('dialog');
    await type(within(d).getByLabelText('Client ID'), 'client-abc-123');
    await type(within(d).getByLabelText('Public key'), 'pub_Q9w8E7r6T5y4U3i2O1p0');
    await type(within(d).getByLabelText('Secret key'), SECRET);
    await type(within(d).getByLabelText(/Type LIVE/), 'LIVE');
    await type(within(d).getByLabelText('Authenticator code'), '000000');
    await userEvent.click(within(d).getByRole('button', { name: 'Save credentials' }));
    expect(await within(d).findByText(/That code is not valid/)).toBeInTheDocument();
    await waitFor(() => expect(within(d).getByLabelText('Authenticator code')).toHaveValue(''));
  });

  it('removes the credentials only with the word LIVE and a code', async () => {
    const del = vi.fn(() => ({ body: none }));
    mockStaffApi(page(saved, { 'DELETE /api/admin/acquirer/mbway': del }));
    renderApp('/admin/acquirer');
    const card = await screen.findByRole('region', { name: 'MB WAY live credentials' });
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
});
