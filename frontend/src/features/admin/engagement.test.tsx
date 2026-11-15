import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/helpers';
import { inFuture, mockStaffApi, page, staffSession, type Routes } from '../../test/admin';

vi.setConfig({ testTimeout: 40000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

const as = (role: Parameters<typeof staffSession>[0], over: Parameters<typeof staffSession>[1] = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession(role, { stepUpUntil: inFuture(), ...over }) },
});
const NID = 'ntf_aaaaaaaaaaaaaaaaaaaa';
const CID = 'cmp_aaaaaaaaaaaaaaaaaaaa';
const notification = (over: Record<string, unknown> = {}) => ({
  id: NID,
  title: 'Maintenance',
  body: 'We will be offline briefly.',
  kind: 'info',
  link: null,
  status: 'draft',
  audience: {},
  expiresAt: null,
  createdAt: '2026-05-01T10:00:00.000Z',
  sentAt: null,
  createdBy: 'Sam',
  recipients: 0,
  read: 0,
  ...over,
});
const campaign = (over: Record<string, unknown> = {}) => ({
  id: CID,
  name: 'Spring update',
  subject: 'What is new',
  preheader: '',
  body: 'Hello **there**',
  type: 'marketing',
  status: 'draft',
  audience: {},
  scheduledAt: null,
  startedAt: null,
  completedAt: null,
  createdAt: '2026-05-01T10:00:00.000Z',
  createdBy: 'Sam',
  counts: { total: 0, queued: 0, sent: 0, failed: 0, skipped: 0 },
  ...over,
});
const settings = (over: Record<string, unknown> = {}) => ({
  perSecond: 2,
  perDay: 500,
  footerAddress: 'Somewhere 1, Lisbon',
  sentToday: 12,
  updatedAt: '2026-05-01T10:00:00.000Z',
  ...over,
});

describe('who sees it', () => {
  it('lists Notifications and Campaigns in the menu for an admin, and for nobody else', async () => {
    mockStaffApi({
      ...as('admin'),
      'GET /api/admin/overview': {
        body: {
          merchants: { total: 0, verified: 0, newLast7Days: 0, blocked: 0 },
          queues: { verificationsPending: 0, payoutAccountsInReview: 0, withdrawalsOpen: 0 },
          volume30d: [],
        },
      },
    });
    renderApp('/admin/overview');
    const nav = await screen.findByRole('navigation', { name: 'Staff console' });
    expect(within(nav).getByRole('link', { name: 'Notifications' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Campaigns' })).toBeInTheDocument();
  });

  it('a reviewer does not see them and a direct visit says there is no access', async () => {
    mockStaffApi({ ...as('reviewer') });
    renderApp('/admin/marketing/campaigns');
    expect(await screen.findByText('You do not have access to this section')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Staff console' });
    expect(within(nav).queryByRole('link', { name: 'Campaigns' })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Notifications' })).not.toBeInTheDocument();
  });
});

describe('Notifications', () => {
  const routes = (extra: Routes = {}): Routes => ({
    ...as('admin'),
    'GET /api/admin/notifications': page([]),
    'POST /api/admin/notifications/audience-count': { body: { count: 7 } },
    ...extra,
  });

  it('shows the live recipient count and a preview of the bell, in plain text', async () => {
    const user = userEvent.setup();
    mockStaffApi(routes());
    renderApp('/admin/notifications');
    await screen.findByRole('heading', { name: 'Notifications' });
    await user.type(screen.getByLabelText('Title'), '<b>Hi</b>');
    await user.type(screen.getByLabelText('Text'), 'Plain <i>text</i>');
    expect(await screen.findByText('7 accounts')).toBeInTheDocument();
    const preview = screen.getByLabelText('Preview in the bell');
    expect(within(preview).getByText('<b>Hi</b>')).toBeInTheDocument();
    expect(preview.querySelector('b, i')).toBeNull();
  });

  it('refuses an external link, a link without a slash and an empty title, with the reason next to the field', async () => {
    const user = userEvent.setup();
    mockStaffApi(routes());
    renderApp('/admin/notifications');
    await screen.findByRole('heading', { name: 'Notifications' });
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findAllByText(/too small|required|String must contain/i)).not.toHaveLength(0);
    await user.type(screen.getByLabelText('Title'), 'T');
    await user.type(screen.getByLabelText('Text'), 'B');
    await user.type(screen.getByLabelText('Link (optional)'), 'https://evil.example');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Use an in-app path such as /balances')).toBeInTheDocument();
  });

  it('sends only after a confirmation that names the recipient count, and posts that exact count', async () => {
    const user = userEvent.setup();
    const posts: Array<[string, unknown]> = [];
    mockStaffApi(
      routes({
        'POST /api/admin/notifications': (_u, body) => {
          posts.push(['create', body]);
          return { status: 201, body: notification() };
        },
        [`POST /api/admin/notifications/${NID}/send`]: (_u, body) => {
          posts.push(['send', body]);
          return { body: notification({ status: 'sent', recipients: 7, sentAt: '2026-05-01T11:00:00.000Z' }) };
        },
      }),
    );
    renderApp('/admin/notifications');
    await screen.findByRole('heading', { name: 'Notifications' });
    await user.type(screen.getByLabelText('Title'), 'Maintenance');
    await user.type(screen.getByLabelText('Text'), 'We will be offline briefly.');
    await screen.findByText('7 accounts');
    await user.click(screen.getByRole('button', { name: 'Send…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send this notification?' });
    expect(within(dialog).getByText('7', { selector: 'b' })).toBeInTheDocument();
    expect(posts).toHaveLength(0); // nothing is sent before the confirmation
    await user.click(within(dialog).getByRole('button', { name: 'Send to 7' }));
    await waitFor(() => expect(posts.map((p) => p[0])).toEqual(['create', 'send']));
    expect(posts[1]![1]).toEqual({ confirmCount: 7 });
    expect(posts[0]![1]).toMatchObject({ title: 'Maintenance', kind: 'info', link: null, audience: {} });
  });

  it('shows the history with the read rate and lets a draft be edited', async () => {
    const user = userEvent.setup();
    mockStaffApi(
      routes({
        'GET /api/admin/notifications': page([
          notification({
            id: 'ntf_bbbbbbbbbbbbbbbbbbbb',
            title: 'Sent one',
            status: 'sent',
            recipients: 10,
            read: 4,
            sentAt: '2026-05-01T11:00:00.000Z',
          }),
          notification({ title: 'A draft' }),
        ]),
      }),
    );
    renderApp('/admin/notifications');
    const table = await screen.findByRole('table', { name: 'Notifications' });
    expect(await within(table).findByText('10 · 40% read')).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Take down' })).toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Title')).toHaveValue('A draft');
    expect(screen.getByText('Edit draft')).toBeInTheDocument();
  });
});

describe('Campaigns', () => {
  const routes = (extra: Routes = {}): Routes => ({
    ...as('admin'),
    'GET /api/admin/marketing/settings': { body: settings() },
    'POST /api/admin/marketing/audience-count': { body: { count: 5 } },
    ...extra,
  });

  it('lists campaigns with type, status and progress, and opens one', async () => {
    mockStaffApi(
      routes({
        'GET /api/admin/marketing/campaigns': page([
          campaign({
            status: 'sending',
            startedAt: '2026-05-02T10:00:00.000Z',
            counts: { total: 10, queued: 7, sent: 3, failed: 0, skipped: 0 },
          }),
          campaign({
            id: 'cmp_bbbbbbbbbbbbbbbbbbbb',
            name: 'Outage notice',
            type: 'service',
            status: 'sent',
            completedAt: '2026-05-03T10:00:00.000Z',
            counts: { total: 4, queued: 0, sent: 4, failed: 0, skipped: 0 },
          }),
        ]),
      }),
    );
    renderApp('/admin/marketing/campaigns');
    const table = await screen.findByRole('table', { name: 'Campaigns' });
    expect(await within(table).findByText('3 of 10')).toBeInTheDocument();
    expect(within(table).getByText('Service')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: /Spring update/ })).toHaveAttribute('href', `/admin/marketing/campaigns/${CID}`);
    expect(screen.getByRole('navigation', { name: 'Marketing sections' })).toBeInTheDocument();
  });

  it('previews the body as React elements: emphasis works, markup is shown as text, and a bad link is flagged', async () => {
    const user = userEvent.setup();
    mockStaffApi(routes());
    renderApp('/admin/marketing/campaigns/new');
    await screen.findByLabelText('Message');
    await user.type(screen.getByLabelText('Subject'), 'Hello');
    await user.click(screen.getByLabelText('Message'));
    await user.paste('Hi **bold** <script>alert(1)</script> [x](http://insecure.example)');
    const preview = screen.getByLabelText('Preview of the e-mail');
    expect(preview.querySelector('strong')?.textContent).toBe('bold');
    expect(preview.querySelector('script')).toBeNull();
    expect(preview).toHaveTextContent('<script>alert(1)</script>');
    expect(await screen.findByText(/must be a valid https/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send campaign…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send me a test' })).toBeDisabled();
  });

  async function fillAndOpenSend(user: ReturnType<typeof userEvent.setup>, type: 'marketing' | 'service' = 'marketing') {
    await screen.findByLabelText('Message');
    await user.type(screen.getByLabelText('Name (internal)'), 'Spring update');
    await user.type(screen.getByLabelText('Subject'), 'What is new');
    await user.click(screen.getByLabelText('Message'));
    await user.paste('Hello **there**');
    if (type === 'service') await user.selectOptions(screen.getByLabelText('Type'), 'service');
    await screen.findByText(/5 (opted-in|verified) users/);
    await user.click(screen.getByRole('button', { name: 'Send campaign…' }));
    return screen.findByRole('dialog', { name: /Send this (campaign|service message)\?/ });
  }

  it('sending asks for the typed word, the exact count and a fresh code, and posts all three', async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    mockStaffApi(
      routes({
        'POST /api/admin/marketing/campaigns': { status: 201, body: campaign() },
        [`GET /api/admin/marketing/campaigns/${CID}`]: { body: campaign() },
        [`PUT /api/admin/marketing/campaigns/${CID}`]: { body: campaign() },
        [`POST /api/admin/marketing/campaigns/${CID}/send`]: (_u, body) => {
          sent.push(body);
          return { body: campaign({ status: 'sending', counts: { total: 5, queued: 5, sent: 0, failed: 0, skipped: 0 } }) };
        },
      }),
    );
    renderApp('/admin/marketing/campaigns/new');
    const dialog = await fillAndOpenSend(user);
    expect(within(dialog).getByText('5', { selector: 'b' })).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await user.click(within(dialog).getByRole('button', { name: 'Send now' }));
    expect((await within(dialog).findAllByText('Type SEND to confirm')).length).toBeGreaterThan(0); // the word is required
    expect(sent).toHaveLength(0);
    await user.type(within(dialog).getByLabelText('Type SEND to confirm'), 'SEND');
    await user.clear(within(dialog).getByLabelText('Authenticator code'));
    await user.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await user.click(within(dialog).getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(sent).toEqual([{ confirmCount: 5, confirmWord: 'SEND', totpCode: '123456', scheduledAt: null }]));
  });

  it('a service message needs its own word and says who will receive it', async () => {
    const user = userEvent.setup();
    mockStaffApi(
      routes({
        'POST /api/admin/marketing/campaigns': { status: 201, body: campaign({ type: 'service' }) },
        [`GET /api/admin/marketing/campaigns/${CID}`]: { body: campaign({ type: 'service' }) },
      }),
    );
    renderApp('/admin/marketing/campaigns/new');
    const dialog = await fillAndOpenSend(user, 'service');
    expect(within(dialog).getByText(/every verified user, whatever their marketing choice/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Type SERVICE to confirm')).toBeInTheDocument();
  });

  it('when the confirmation window is closed, the first step only unlocks it with a code', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    mockStaffApi(
      routes({
        ...as('admin', { stepUpUntil: null }),
        'POST /api/admin/marketing/campaigns': { status: 201, body: campaign() },
        [`GET /api/admin/marketing/campaigns/${CID}`]: { body: campaign() },
        'POST /api/admin/auth/reauth': () => {
          calls.push('reauth');
          return { body: staffSession('admin', { stepUpUntil: inFuture() }) };
        },
      }),
    );
    renderApp('/admin/marketing/campaigns/new');
    const dialog = await fillAndOpenSend(user);
    expect(within(dialog).getByText(/confirmation window is closed/i)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Type SEND/)).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Authenticator code'), '654321');
    await user.click(within(dialog).getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(calls).toEqual(['reauth']));
  });

  it('a running campaign shows its progress and can be paused or canceled; the message is shown as it will be read', async () => {
    const user = userEvent.setup();
    const posts: string[] = [];
    const running = campaign({
      status: 'sending',
      startedAt: '2026-05-02T10:00:00.000Z',
      counts: { total: 10, queued: 6, sent: 3, failed: 1, skipped: 0 },
    });
    mockStaffApi(
      routes({
        [`GET /api/admin/marketing/campaigns/${CID}`]: { body: running },
        [`POST /api/admin/marketing/campaigns/${CID}/pause`]: () => {
          posts.push('pause');
          return { body: { ...running, status: 'paused' } };
        },
      }),
    );
    renderApp(`/admin/marketing/campaigns/${CID}`);
    const bar = await screen.findByRole('progressbar', { name: 'Sending progress' });
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    expect(screen.getByText(/handed to the mail provider/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel campaign' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pause this campaign?' });
    await user.click(within(dialog).getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(posts).toEqual(['pause']));
  });
});

describe('Sending limits', () => {
  it("shows today's use, validates the ranges, and saves behind the confirmation", async () => {
    const user = userEvent.setup();
    const puts: unknown[] = [];
    mockStaffApi({
      ...as('admin'),
      'GET /api/admin/marketing/settings': { body: settings() },
      'PUT /api/admin/marketing/settings': (_u, body) => {
        puts.push(body);
        return { body: settings({ perDay: 800 }) };
      },
    });
    renderApp('/admin/marketing/limits');
    expect(await screen.findByText('12 of 500 sent today (UTC day).')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Messages per second'));
    await user.type(screen.getByLabelText('Messages per second'), '11');
    await user.click(screen.getByRole('button', { name: 'Save limits' }));
    expect(await screen.findByText('Whole number from 1 to 10')).toBeInTheDocument();
    expect(puts).toHaveLength(0);
    await user.clear(screen.getByLabelText('Messages per second'));
    await user.type(screen.getByLabelText('Messages per second'), '3');
    await user.clear(screen.getByLabelText('Messages per day'));
    await user.type(screen.getByLabelText('Messages per day'), '800');
    await user.click(screen.getByRole('button', { name: 'Save limits' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save the sending limits?' });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(puts).toEqual([{ perSecond: 3, perDay: 800, footerAddress: 'Somewhere 1, Lisbon' }]));
  });
});
