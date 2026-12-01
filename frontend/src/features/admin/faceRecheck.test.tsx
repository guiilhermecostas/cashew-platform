import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/helpers';
import { inFuture, merchant, mockStaffApi, ok, payoutAccount, staffSession, type Routes } from '../../test/admin';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

const ID = 'acct_merchant_0000001';
const inMin = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const NONE = {
  required: true,
  status: 'none',
  emailMasked: null,
  sentAt: null,
  openedAt: null,
  recordedAt: null,
  expiresAt: null,
  sends: 0,
  video: null,
};
const WAITING = { ...NONE, status: 'sent', emailMasked: 'g***@acme.test', sentAt: new Date().toISOString(), expiresAt: inMin(5), sends: 2 };
const RECORDED = {
  ...NONE,
  status: 'recorded',
  emailMasked: 'g***@acme.test',
  recordedAt: '2026-04-02T09:00:00.000Z',
  sends: 1,
  video: { mime: 'video/webm', sizeBytes: 90_000, durationMs: 12_000, steps: [{ step: 'left', startMs: 0, endMs: 4000 }] },
};
const HOLD = { since: '2026-05-01T12:00:00.000Z', by: 'Rita Reviewer' };

const detail = (over: Record<string, unknown> = {}) => ({
  ...merchant({ country: 'BR' }),
  kycSubmittedAt: '2026-04-01T09:00:00.000Z',
  kycReviewedAt: '2026-04-02T09:00:00.000Z',
  kycRejectionReason: null,
  blockedBy: null,
  blockReason: null,
  users: [merchant().owner],
  payoutAccounts: [payoutAccount()],
  live: [],
  recentPayments: [],
  recentActivity: [],
  face: RECORDED,
  faceHold: null,
  ...over,
});
const route = (d: object, role: Parameters<typeof staffSession>[0], extra: Routes = {}, session = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession(role, { stepUpUntil: inFuture(), ...session }) },
  [`GET /api/admin/merchants/${ID}`]: { body: d },
  ...extra,
});
const card = () => screen.findByRole('region', { name: 'Face verification' });
const asked = { hold: HOLD, face: WAITING };
const URL_ASK = `/api/admin/merchants/${ID}/face-recheck`;

describe('the face verification card of an approved merchant', () => {
  it('is not shown when there is nothing to ask for (another country, or the feature is off: the server says required: false)', async () => {
    mockStaffApi(route(detail({ face: { ...NONE, required: false } }), 'admin'));
    renderApp(`/admin/merchants/${ID}`);
    await screen.findByRole('region', { name: 'Account status' });
    expect(screen.queryByRole('region', { name: 'Face verification' })).not.toBeInTheDocument();
  });

  it('is not shown for an account that is not approved yet: that is the application’s own verification', async () => {
    mockStaffApi(route(detail({ kycStatus: 'pending_review' }), 'admin'));
    renderApp(`/admin/merchants/${ID}`);
    await screen.findByRole('region', { name: 'Account status' });
    expect(screen.queryByRole('region', { name: 'Face verification' })).not.toBeInTheDocument();
  });

  it('with nothing owed: says withdrawals are not paused, shows the last recording and offers to request a new one', async () => {
    mockStaffApi(route(detail(), 'reviewer'));
    renderApp(`/admin/merchants/${ID}`);
    const c = within(await card());
    expect(c.getByText('Not paused')).toBeInTheDocument();
    expect(c.getByText('Last recording')).toBeInTheDocument();
    expect(c.getByLabelText('Face verification video')).toBeInTheDocument();
    expect(c.getByRole('button', { name: 'Request face verification' })).toBeInTheDocument();
    expect(c.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument();
  });

  it('support can read the state but sees no buttons and no video (the server would refuse both)', async () => {
    mockStaffApi(route(detail({ faceHold: HOLD, face: WAITING }), 'support'));
    renderApp(`/admin/merchants/${ID}`);
    const c = within(await card());
    expect(c.getByText('Paused')).toBeInTheDocument();
    expect(c.getByText('Rita Reviewer')).toBeInTheDocument();
    expect(c.queryByRole('button')).not.toBeInTheDocument();
    expect(c.queryByLabelText('Face verification video')).not.toBeInTheDocument();
  });

  it('while owed: who asked, since when, the masked address and the link, with a new e-mail and a cancel', async () => {
    mockStaffApi(route(detail({ faceHold: HOLD, face: WAITING }), 'reviewer'));
    renderApp(`/admin/merchants/${ID}`);
    const c = within(await card());
    expect(c.getByText('Paused')).toBeInTheDocument();
    expect(c.getByText('Rita Reviewer')).toBeInTheDocument();
    expect(c.getByText('g***@acme.test')).toBeInTheDocument();
    expect(c.getByText('Waiting for the e-mail link')).toBeInTheDocument();
    expect(c.getByRole('button', { name: 'Send a new e-mail' })).toBeInTheDocument();
    expect(c.getByRole('button', { name: 'Cancel request' })).toBeInTheDocument();
    expect(c.queryByRole('button', { name: 'Request face verification' })).not.toBeInTheDocument();
  });
});

describe('asking, resending and cancelling', () => {
  it('asking explains what stops, sends nothing until confirmed, then posts with the CSRF token', async () => {
    const m = mockStaffApi(route(detail(), 'reviewer', { [`POST ${URL_ASK}`]: { body: asked } }));
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(within(await card()).getByRole('button', { name: 'Request face verification' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ask for a new face verification?' });
    expect(dialog).toHaveTextContent('Grace Hopper');
    expect(dialog).toHaveTextContent('withdrawals, Pix withdrawals, PIX OUT and changes to payout accounts stop');
    expect(dialog).toHaveTextContent('Receiving payments is not affected');
    expect(m.calls.some((c) => c.url === URL_ASK)).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Request verification' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === URL_ASK)).toBe(true));
    const call = m.calls.find((c) => c.url === URL_ASK)!;
    expect(call.method).toBe('POST');
    expect(call.headers['x-csrf-token']).toBe('staff-csrf-1');
    expect(await screen.findByText('Face verification requested')).toBeInTheDocument();
  });

  it('asks for a fresh authenticator code first when the window is closed, and sends nothing before it is accepted', async () => {
    let stepped = false;
    const m = mockStaffApi(
      route(
        detail(),
        'reviewer',
        {
          'GET /api/admin/auth/session': () => ({ body: staffSession('reviewer', { stepUpUntil: stepped ? inFuture() : null }) }),
          'POST /api/admin/auth/reauth': () => {
            stepped = true;
            return ok;
          },
          [`POST ${URL_ASK}`]: { body: asked },
        },
        { stepUpUntil: null },
      ),
    );
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(within(await card()).getByRole('button', { name: 'Request face verification' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ask for a new face verification?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Request verification' }));
    expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url === URL_ASK)).toBe(false);
    await userEvent.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Request verification' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const urls = m.calls.map((c) => `${c.method} ${c.url}`);
    expect(urls.indexOf('POST /api/admin/auth/reauth')).toBeLessThan(urls.indexOf(`POST ${URL_ASK}`));
  });

  it('shows the server’s reason inside the dialog when it refuses, and keeps it open', async () => {
    mockStaffApi(
      route(detail(), 'reviewer', {
        [`POST ${URL_ASK}`]: {
          status: 409,
          body: { error: { code: 'conflict', message: 'A face verification was already requested for this account.' } },
        },
      }),
    );
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(within(await card()).getByRole('button', { name: 'Request face verification' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ask for a new face verification?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Request verification' }));
    expect(await within(dialog).findByText(/already requested/)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Ask for a new face verification?' })).toBeInTheDocument();
  });

  it('does not send twice when the button is pressed twice', async () => {
    const m = mockStaffApi(route(detail(), 'reviewer', { [`POST ${URL_ASK}`]: { body: asked } }));
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(within(await card()).getByRole('button', { name: 'Request face verification' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ask for a new face verification?' });
    await userEvent.dblClick(within(dialog).getByRole('button', { name: 'Request verification' }));
    await waitFor(() => expect(m.calls.filter((c) => c.url === URL_ASK)).toHaveLength(1));
  });

  it('cancelling says the money is released at once, needs the confirmation, and posts', async () => {
    const m = mockStaffApi(
      route(detail({ faceHold: HOLD, face: WAITING }), 'admin', { [`POST ${URL_ASK}/cancel`]: { body: { hold: null, face: RECORDED } } }),
    );
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(within(await card()).getByRole('button', { name: 'Cancel request' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel the face verification request?' });
    expect(dialog).toHaveTextContent('Withdrawals are released at once');
    expect(m.calls.some((c) => c.url.endsWith('/cancel'))).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel request' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === `${URL_ASK}/cancel` && c.method === 'POST')).toBe(true));
    expect(await screen.findByText('Request canceled')).toBeInTheDocument();
  });

  it('a new e-mail is confirmed first and then posted (no authenticator code: it only repeats the message)', async () => {
    const m = mockStaffApi(route(detail({ faceHold: HOLD, face: WAITING }), 'reviewer', { [`POST ${URL_ASK}/resend`]: { body: asked } }));
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(within(await card()).getByRole('button', { name: 'Send a new e-mail' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send a new e-mail?' });
    expect(m.calls.some((c) => c.url.endsWith('/resend'))).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send e-mail' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === `${URL_ASK}/resend` && c.method === 'POST')).toBe(true));
    expect(await screen.findByText('A new e-mail was sent')).toBeInTheDocument();
  });
});
