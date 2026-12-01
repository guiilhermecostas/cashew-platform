import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FACE_NOT_REQUIRED, type FaceState } from '@cashew/shared';
import { kycState } from '../../test/featureHelpers';
import { mockApi, renderApp, session } from '../../test/helpers';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30000 });
afterEach(() => vi.unstubAllGlobals());

const inMin = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const face = (over: Partial<FaceState> = {}): FaceState => ({
  required: true,
  status: 'sent',
  emailMasked: 'a***@gmail.com',
  sentAt: new Date().toISOString(),
  expiresAt: inMin(5),
  recordedAt: null,
  resendAvailableAt: null,
  ...over,
});

const TITLE = 'Confirm your identity to release withdrawals';
/** The notice itself (its title is inside it). */
const banner = async () => (await screen.findByText(TITLE)).closest('.banner') as HTMLElement;

/** A server whose session and KYC state the test can change. */
function serve(initial: { pending: boolean; face: FaceState }) {
  const box = { ...initial };
  const m = mockApi((url, init) => {
    if (url.startsWith('/api/auth/session'))
      return { body: session({}, { kycStatus: 'approved', liveEnabled: true, faceCheckPending: box.pending }) };
    if (url === '/api/kyc' && (init.method ?? 'GET') === 'GET')
      return { body: kycState({ status: 'approved', country: 'BR', face: box.face }) };
    if (url === '/api/kyc/face/resend' && init.method === 'POST')
      return { body: kycState({ status: 'approved', country: 'BR', face: box.face }) };
    if (url.startsWith('/api/overview')) return { body: { totals: [], series: [] } };
    return url.startsWith('/api/') ? { body: { data: [], nextCursor: null } } : undefined;
  });
  return { box, ...m };
}

describe('the notice about a face verification staff asked for (ADR-0036)', () => {
  it('says withdrawals are paused, names the masked address, and offers a new e-mail; it cannot be dismissed', async () => {
    const m = serve({ pending: true, face: face() });
    renderApp('/settings');
    const alert = await banner();
    expect(alert).toHaveTextContent('Withdrawals are paused until you record a short video');
    await waitFor(() => expect(alert).toHaveTextContent('a***@gmail.com'));
    expect(alert).toHaveTextContent('Receiving payments is not affected');
    expect(within(alert).queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
    await userEvent.click(within(alert).getByRole('button', { name: 'Send the e-mail again' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === '/api/kyc/face/resend' && c.method === 'POST')).toBe(true));
    expect(m.calls.find((c) => c.url === '/api/kyc/face/resend')!.headers['x-csrf-token']).toBe('csrf-token-123');
  });

  it('says the link expired when it did, and waits for the cooldown before the next e-mail', async () => {
    serve({ pending: true, face: face({ status: 'expired', resendAvailableAt: new Date(Date.now() + 45_000).toISOString() }) });
    renderApp('/settings');
    const alert = await banner();
    await waitFor(() => expect(alert).toHaveTextContent('has expired'));
    const button = within(alert).getByRole('button', { name: /Send again in \d+s/ });
    expect(button).toBeDisabled();
  });

  it('is not shown when nothing is owed, and does not even ask for the KYC state', async () => {
    const m = serve({ pending: false, face: FACE_NOT_REQUIRED });
    renderApp('/settings');
    await screen.findByRole('link', { name: 'Payments' }); // the shell is up
    expect(screen.queryByText('Confirm your identity to release withdrawals')).not.toBeInTheDocument();
    expect(m.calls.some((c) => c.url === '/api/kyc')).toBe(false);
  });

  it('goes away by itself once the recording arrived: the session is read again and the banner disappears', async () => {
    const m = serve({ pending: true, face: face() });
    renderApp('/settings');
    await screen.findByText(TITLE);
    m.box.pending = false; // the server lifted the hold when the video arrived...
    m.box.face = face({ status: 'recorded', recordedAt: new Date().toISOString() });
    await waitFor(() => expect(screen.queryByText('Confirm your identity to release withdrawals')).not.toBeInTheDocument(), {
      timeout: 12_000,
    });
  });
});
