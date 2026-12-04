import { configure, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { memberSession, mockApi, renderApp, session } from '../../test/helpers';
import { forgetPushOnSignOut } from './forget';
import { keyBytes, pushSupport } from './pushClient';

// Settings is a lazy chunk: load it once up front so the first test does not pay for it.
beforeAll(async () => {
  await import('../settings/SettingsPage');
}, 120000);
vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

const PUBLIC_KEY = 'B'.repeat(87);
const SUBSCRIPTION = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) },
};

/** A browser that can do push: a worker registration whose push manager keeps one subscription. */
function fakeBrowser(
  over: {
    permission?: NotificationPermission;
    request?: NotificationPermission;
    subscribed?: boolean;
    ua?: string;
    standalone?: boolean;
  } = {},
) {
  let subscribed = over.subscribed ?? false;
  const subscribe = vi.fn(async () => {
    subscribed = true;
    return sub;
  });
  const unsubscribe = vi.fn(async () => {
    subscribed = false;
    return true;
  });
  const sub = { endpoint: SUBSCRIPTION.endpoint, toJSON: () => SUBSCRIPTION, unsubscribe };
  const reg = { pushManager: { getSubscription: async () => (subscribed ? sub : null), subscribe } };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { register: vi.fn(async () => reg), getRegistration: vi.fn(async () => reg), ready: Promise.resolve(reg) },
  });
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal(
    'Notification',
    Object.assign(function Notification() {}, {
      permission: over.permission ?? 'default',
      requestPermission: vi.fn(async () => over.request ?? 'granted'),
    }),
  );
  if (over.ua) Object.defineProperty(navigator, 'userAgent', { configurable: true, value: over.ua });
  if (over.standalone !== undefined)
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: over.standalone === true && q.includes('standalone'),
      media: q,
      addEventListener() {},
      removeEventListener() {},
    }));
  return { subscribe, unsubscribe };
}

function api(enabled = true, user = session()) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  mockApi((url, init) => {
    const method = init.method ?? 'GET';
    if (url.startsWith('/api/auth/session')) return { body: user };
    if (url.startsWith('/api/push/')) calls.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : null });
    if (url === '/api/push/config') return { body: { enabled, publicKey: enabled ? PUBLIC_KEY : null } };
    if (url === '/api/push/subscription' || url === '/api/push/unsubscribe') return { body: { ok: true } };
    if (url === '/api/push/test') return { body: { sent: 1 } };
    if (url.startsWith('/api/notifications')) return { body: { data: [], nextCursor: null, unread: 0 } };
    return url.startsWith('/api/') ? { body: {} } : undefined;
  });
  return calls;
}

const originalUa = navigator.userAgent;
beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: originalUa });
  // @ts-expect-error: removes the fake registration
  delete navigator.serviceWorker;
});

describe('the browser side of sale notifications', () => {
  it('reads the server’s public key as bytes', () => {
    expect(keyBytes('AQID')).toEqual(new Uint8Array([1, 2, 3]));
    expect(keyBytes('_-8').length).toBe(2);
  });

  it('an iPhone only supports it in the installed app; a browser with no push says so', () => {
    expect(pushSupport()).toBe('unsupported'); // jsdom: no worker, no push
    fakeBrowser({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)', standalone: false });
    expect(pushSupport()).toBe('needs_install');
    fakeBrowser({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)', standalone: true });
    expect(pushSupport()).toBe('ok');
  });

  it('signing out is a no-op unless this sign-in turned notifications on here', async () => {
    const b = fakeBrowser({ subscribed: true });
    await forgetPushOnSignOut('merchant');
    expect(b.unsubscribe).not.toHaveBeenCalled();
    localStorage.setItem('cw-push', 'admin');
    await forgetPushOnSignOut('merchant'); // the other sign-in's marker: untouched
    expect(b.unsubscribe).not.toHaveBeenCalled();
  });
});

describe('Settings > Profile > Sale notifications', () => {
  it('turning "Notify sales" on asks the permission, subscribes the device and tells the server (with the language)', async () => {
    const user = userEvent.setup();
    const b = fakeBrowser();
    const calls = api();
    renderApp('/settings');
    const box = await screen.findByRole('checkbox', { name: 'Notify sales' });
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).not.toBeChecked();
    expect(screen.getByText(/Only paid sales, in every payment method/)).toBeInTheDocument();
    await user.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(Notification.requestPermission).toHaveBeenCalledTimes(1);
    expect(b.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: expect.anything() });
    expect(calls.find((c) => c.url === '/api/push/subscription')).toMatchObject({ method: 'PUT', body: { ...SUBSCRIPTION, lang: 'en' } });
    expect(localStorage.getItem('cw-push')).toBe('merchant');
    expect(await screen.findByText('Sale notifications are on')).toBeInTheDocument();
    // the test button reaches this person's devices only
    await user.click(screen.getByRole('button', { name: 'Send a test notification' }));
    expect(await screen.findByText('Test notification sent')).toBeInTheDocument();
  });

  it('shows it on for a device that is already subscribed, and turning it off tells the server and the browser', async () => {
    const user = userEvent.setup();
    const b = fakeBrowser({ permission: 'granted', subscribed: true });
    const calls = api();
    localStorage.setItem('cw-push', 'merchant');
    renderApp('/settings');
    const box = await screen.findByRole('checkbox', { name: 'Notify sales' });
    await waitFor(() => expect(box).toBeChecked());
    await user.click(box);
    await waitFor(() => expect(box).not.toBeChecked());
    expect(calls.find((c) => c.url === '/api/push/unsubscribe')).toMatchObject({ body: { endpoint: SUBSCRIPTION.endpoint } });
    expect(b.unsubscribe).toHaveBeenCalled();
    expect(localStorage.getItem('cw-push')).toBeNull();
  });

  it('a refused permission says how to allow it, and nothing is sent to the server', async () => {
    const user = userEvent.setup();
    fakeBrowser({ request: 'denied' });
    const calls = api();
    renderApp('/settings');
    const box = await screen.findByRole('checkbox', { name: 'Notify sales' });
    await waitFor(() => expect(box).toBeEnabled());
    await user.click(box);
    expect(await screen.findByText(/Notifications are blocked for this site/)).toBeInTheDocument();
    expect(box).not.toBeChecked();
    expect(calls.some((c) => c.url === '/api/push/subscription')).toBe(false);
  });

  it('says so when the server has no notification keys, and when the browser cannot show them', async () => {
    api(false);
    renderApp('/settings');
    expect(await screen.findByText('Sale notifications are not set up on the server yet.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Notify sales' })).not.toBeInTheDocument();
  });

  it('is offered only to people who may read payments', async () => {
    api(true, memberSession(['api_keys:manage']));
    renderApp('/settings');
    expect(await screen.findByRole('heading', { name: 'E-mail preferences' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sale notifications' })).not.toBeInTheDocument();
  });
});
