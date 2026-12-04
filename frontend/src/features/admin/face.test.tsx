import { configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/helpers';
import { apiError, faceVerification, inFuture, mockStaffApi, ok, staffSession, verificationDetail, type Routes } from '../../test/admin';
import { shownStatus } from './FaceVerificationCard';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

const ACCOUNT = 'acct_merchant_0000001';
const DETAIL = `GET /api/admin/verifications/${ACCOUNT}`;
const RESEND = `POST /api/admin/verifications/${ACCOUNT}/face/resend`;

const as = (role: Parameters<typeof staffSession>[0], over: Parameters<typeof staffSession>[1] = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession(role, over) },
});
const detail = (face: Record<string, unknown>, over: Record<string, unknown> = {}, extra: Routes = {}) => ({
  ...as('reviewer', { stepUpUntil: inFuture() }),
  [DETAIL]: { body: verificationDetail({ country: 'BR', face: faceVerification(face), ...over }) },
  ...extra,
});

const RECORDING = {
  required: true,
  status: 'recorded',
  emailMasked: 'g••••@acme.test',
  sentAt: '2026-04-01T09:00:00.000Z',
  openedAt: '2026-04-01T09:01:00.000Z',
  recordedAt: '2026-04-01T09:02:00.000Z',
  expiresAt: '2026-04-01T09:05:00.000Z',
  sends: 2,
  video: {
    mime: 'video/webm',
    sizeBytes: 2_411_724,
    durationMs: 14_000,
    steps: [
      { step: 'left', startMs: 1_000, endMs: 5_000 },
      { step: 'right', startMs: 5_500, endMs: 9_500 },
      { step: 'smile', startMs: 10_000, endMs: 14_000 },
    ],
  },
};
const WAITING = {
  required: true,
  status: 'sent',
  emailMasked: 'g••••@acme.test',
  sentAt: '2026-04-01T09:00:00.000Z',
  expiresAt: inFuture(),
  sends: 1,
};

// jsdom does not play media: record what the card asks of the video element.
let seeks: number[];
let plays: number;
beforeEach(() => {
  seeks = [];
  plays = 0;
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
    configurable: true,
    get: () => 0,
    set: (v: number) => void seeks.push(v),
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => {
    plays += 1;
    return Promise.resolve();
  });
});

describe('Staff console › face verification card', () => {
  it('is not shown for an application of another country', async () => {
    mockStaffApi(detail({}, { country: 'DE' }));
    renderApp(`/admin/verifications/${ACCOUNT}`);
    expect(await screen.findByRole('heading', { name: 'Documents' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Face verification' })).not.toBeInTheDocument();
    // nothing blocks the decision either
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('a Brazilian application while the feature is off says "Not required" and stays approvable', async () => {
    mockStaffApi(detail({}));
    renderApp(`/admin/verifications/${ACCOUNT}`);
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(within(card).getByText('Not required')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Send a new e-mail' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('waiting for the link: badge, masked phone, e-mail count, expiry; Approve is disabled and says why', async () => {
    mockStaffApi(detail(WAITING));
    renderApp(`/admin/verifications/${ACCOUNT}`);
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(within(card).getByText('Waiting for the e-mail link')).toBeInTheDocument();
    expect(within(card).getByText('g••••@acme.test')).toBeInTheDocument();
    expect(within(card).getByText(/^1 · last on /)).toBeInTheDocument();
    expect(within(card).getByText('Link expires')).toBeInTheDocument();
    expect(card.querySelector('video')).toBeNull(); // nothing to play yet

    const approve = screen.getByRole('button', { name: 'Approve' });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription(/The face verification has not been recorded yet\./);
    expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled(); // rejecting is always possible
  });

  it('waiting for the link: staff can approve WITHOUT the face verification, with a reason that is sent as an internal note', async () => {
    const m = mockStaffApi(detail(WAITING, {}, { [`POST /api/admin/verifications/${ACCOUNT}/approve`]: ok }));
    renderApp(`/admin/verifications/${ACCOUNT}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Approve without face verification' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve without the face verification?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve without face verification' }));
    expect(await within(dialog).findByText('Give the merchant a reason')).toBeInTheDocument(); // no reason, nothing sent
    expect(m.calls.some((c) => c.url.endsWith('/approve'))).toBe(false);
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Identity confirmed on a video call');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve without face verification' }));
    await waitFor(() =>
      expect(m.calls.find((c) => c.url.endsWith('/approve'))?.body).toEqual({
        withoutFace: true,
        reason: 'Identity confirmed on a video call',
      }),
    );
    expect(await screen.findByText('Verification approved')).toBeInTheDocument();
  });

  it('the option appears only while the recording is missing', async () => {
    mockStaffApi(detail(RECORDING));
    renderApp(`/admin/verifications/${ACCOUNT}`);
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Approve without face verification' })).not.toBeInTheDocument();
  });

  it('link opened: the badge follows the server', async () => {
    mockStaffApi(detail({ ...WAITING, status: 'opened', openedAt: '2026-04-01T09:01:00.000Z' }));
    renderApp(`/admin/verifications/${ACCOUNT}`);
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(within(card).getAllByText('Link opened').length).toBeGreaterThan(0);
    expect(within(card).getByText('Opened')).toBeInTheDocument();
  });

  it('expired: says so, offers a new e-mail and keeps Approve disabled', async () => {
    mockStaffApi(detail({ ...WAITING, status: 'expired', expiresAt: '2026-04-01T09:05:00.000Z' }));
    renderApp(`/admin/verifications/${ACCOUNT}`);
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(within(card).getByText('Link expired')).toBeInTheDocument();
    expect(within(card).getByText(/The link expired before a video was recorded/)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Send a new e-mail' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
  });

  it('required but no e-mail went out (the application predates the feature): says so', async () => {
    mockStaffApi(detail({ required: true, status: 'none' }));
    renderApp(`/admin/verifications/${ACCOUNT}`);
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(within(card).getByText('No e-mail sent yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
  });

  it('recorded: a native video from the staff endpoint, step buttons that seek, and Approve is enabled', async () => {
    mockStaffApi(detail(RECORDING));
    renderApp(`/admin/verifications/${ACCOUNT}`);
    const card = await screen.findByRole('region', { name: 'Face verification' });
    expect(within(card).getByText('Recorded')).toBeInTheDocument();
    expect(within(card).getByText('0:14 · 2.3 MB')).toBeInTheDocument();
    const video = card.querySelector('video')!;
    expect(video).toHaveAttribute('src', `/api/admin/verifications/${ACCOUNT}/face/video`);
    expect(video).toHaveAttribute('controls');
    expect(video).toHaveAttribute('playsinline');
    expect(video).toHaveAttribute('preload', 'metadata');
    expect(video).not.toHaveAttribute('autoplay');
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
    expect(screen.queryByText(/has not been recorded yet/)).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Send a new e-mail' })).not.toBeInTheDocument(); // a recording is final

    await userEvent.click(within(card).getByRole('button', { name: /^Right/ }));
    await userEvent.click(within(card).getByRole('button', { name: /^Smile/ }));
    await userEvent.click(within(card).getByRole('button', { name: /^Left/ }));
    expect(seeks).toEqual([5.5, 10, 1]);
    expect(plays).toBe(3);
  });

  it('recorded: a video that fails to load is reported', async () => {
    mockStaffApi(detail(RECORDING));
    renderApp(`/admin/verifications/${ACCOUNT}`);
    const card = await screen.findByRole('region', { name: 'Face verification' });
    fireEvent.error(card.querySelector('video')!);
    expect(await within(card).findByText(/The video could not be loaded/)).toBeInTheDocument();
  });

  describe('sending a new e-mail', () => {
    it('asks first, then calls the endpoint and refreshes', async () => {
      let sent = false;
      const m = mockStaffApi(
        detail(
          WAITING,
          {},
          {
            [DETAIL]: () => ({
              body: verificationDetail({ country: 'BR', face: faceVerification({ ...WAITING, sends: sent ? 2 : 1 }) }),
            }),
            [RESEND]: () => {
              sent = true;
              return ok;
            },
          },
        ),
      );
      renderApp(`/admin/verifications/${ACCOUNT}`);
      const card = await screen.findByRole('region', { name: 'Face verification' });
      await userEvent.click(within(card).getByRole('button', { name: 'Send a new e-mail' }));
      const dialog = await screen.findByRole('dialog', { name: 'Send a new e-mail?' });
      expect(m.calls.some((c) => c.url.endsWith('/face/resend'))).toBe(false); // a click opens the question, nothing is sent yet
      await userEvent.click(within(dialog).getByRole('button', { name: 'Send e-mail' }));
      expect(await screen.findByText('A new e-mail was sent')).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const call = m.calls.find((c) => c.url.endsWith('/face/resend'))!;
      expect(call.method).toBe('POST');
      expect(call.headers['x-csrf-token']).toBe('staff-csrf-1');
      expect(await within(card).findByText(/^2 · last on /)).toBeInTheDocument(); // the card was refreshed
    });

    it('cancel sends nothing', async () => {
      const m = mockStaffApi(detail(WAITING, {}, { [RESEND]: ok }));
      renderApp(`/admin/verifications/${ACCOUNT}`);
      await userEvent.click(await screen.findByRole('button', { name: 'Send a new e-mail' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(m.calls.some((c) => c.url.endsWith('/face/resend'))).toBe(false);
    });

    it('shows what the server says when it refuses (cooldown, limits) and the card stays usable', async () => {
      mockStaffApi(detail(WAITING, {}, { [RESEND]: apiError(429, 'rate_limited', 'Wait a minute before sending another e-mail.', {}) }));
      renderApp(`/admin/verifications/${ACCOUNT}`);
      await userEvent.click(await screen.findByRole('button', { name: 'Send a new e-mail' }));
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send e-mail' }));
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('The e-mail was not sent');
      expect(alert).toHaveTextContent('Wait a minute before sending another e-mail.');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Send a new e-mail' })).toBeEnabled();
    });

    it('a member without kyc:review cannot open the page, so nobody else can ask for an e-mail', async () => {
      mockStaffApi({ ...detail(WAITING), ...as('support') });
      renderApp(`/admin/verifications/${ACCOUNT}`);
      expect(await screen.findByText('You do not have access to this section')).toBeInTheDocument();
    });

    it('is not offered once the application was decided', async () => {
      mockStaffApi(detail({ ...WAITING, status: 'expired' }, { status: 'rejected', rejectionReason: 'Unreadable' }));
      renderApp(`/admin/verifications/${ACCOUNT}`);
      const card = await screen.findByRole('region', { name: 'Face verification' });
      expect(within(card).queryByRole('button', { name: 'Send a new e-mail' })).not.toBeInTheDocument();
    });
  });

  it('the server also refuses an approval without a recording: its message is shown', async () => {
    // (a page that was loaded before the recording was deleted or superseded)
    const m = mockStaffApi(
      detail(
        RECORDING,
        {},
        {
          [`POST /api/admin/verifications/${ACCOUNT}/approve`]: apiError(
            409,
            'face_required',
            'The face verification has not been recorded yet.',
          ),
        },
      ),
    );
    renderApp(`/admin/verifications/${ACCOUNT}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve verification' }));
    expect(await screen.findByText('The face verification has not been recorded yet.')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/approve'))).toBe(true);
  });
});

describe('shownStatus', () => {
  const base = { ...faceVerification(), required: true } as Parameters<typeof shownStatus>[0];
  it('maps the server state to what the reviewer reads', () => {
    expect(shownStatus({ ...base, required: false })).toBe('not_required');
    expect(shownStatus(base)).toBe('not_sent');
    expect(shownStatus({ ...base, status: 'recorded' })).toBe('recorded');
    expect(shownStatus({ ...base, status: 'expired' })).toBe('expired');
  });
  it('a link that ran out while the page was open reads as expired, a recording never does', () => {
    const now = Date.parse('2026-04-01T09:06:00.000Z');
    const expiresAt = '2026-04-01T09:05:00.000Z';
    expect(shownStatus({ ...base, status: 'sent', expiresAt }, now)).toBe('expired');
    expect(shownStatus({ ...base, status: 'opened', expiresAt }, now)).toBe('expired');
    expect(shownStatus({ ...base, status: 'sent', expiresAt: '2026-04-01T09:07:00.000Z' }, now)).toBe('sent');
    expect(shownStatus({ ...base, status: 'recorded', expiresAt }, now)).toBe('recorded');
  });
});
