import { configure, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockStaffApi, ok, staffSession } from '../../test/admin';
import { renderApp } from '../../test/helpers';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => {
  vi.unstubAllGlobals();
  // @ts-expect-error: removes the fake registration
  delete navigator.serviceWorker;
  localStorage.clear();
});

const SUB = { endpoint: 'https://web.push.apple.com/Qabc', keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } };

describe('Staff console › Preferences › Sale notifications', () => {
  it('offers the option for every seller’s sales, and turning it on registers the device with the STAFF API', async () => {
    const user = userEvent.setup();
    const sub = { endpoint: SUB.endpoint, toJSON: () => SUB, unsubscribe: vi.fn(async () => true) };
    let subscribed = false;
    const reg = {
      pushManager: {
        getSubscription: async () => (subscribed ? sub : null),
        subscribe: async () => ((subscribed = true), sub),
      },
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register: async () => reg, getRegistration: async () => reg, ready: Promise.resolve(reg) },
    });
    vi.stubGlobal('PushManager', function PushManager() {});
    vi.stubGlobal(
      'Notification',
      Object.assign(function Notification() {}, { permission: 'default', requestPermission: async () => 'granted' }),
    );
    const m = mockStaffApi({
      'GET /api/admin/auth/session': { body: staffSession('admin') },
      'GET /api/admin/push/config': { body: { enabled: true, publicKey: 'B'.repeat(87) } },
      'PUT /api/admin/push/subscription': ok,
    });
    renderApp('/admin/preferences');
    expect(await screen.findByText('Get a notification on this phone for every paid sale of every seller.')).toBeInTheDocument();
    const box = await screen.findByRole('checkbox', { name: 'Notify sales' });
    await waitFor(() => expect(box).toBeEnabled());
    await user.click(box);
    await waitFor(() => expect(box).toBeChecked());
    const put = m.calls.find((c) => c.url === '/api/admin/push/subscription');
    expect(put?.body).toMatchObject({ endpoint: SUB.endpoint, lang: 'en' });
    expect(m.calls.some((c) => c.url.startsWith('/api/push/'))).toBe(false); // never the dashboard's API
    expect(localStorage.getItem('cw-push')).toBe('admin');
  });
});
