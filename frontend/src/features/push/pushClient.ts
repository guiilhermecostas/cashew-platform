import { PushConfigSchema, type PushConfigDto, type PushLang } from '@cashew/shared';
import { adminGet, adminPost } from '../admin/api';
import { api, get, post } from '../../lib/api';
import { currentLocale } from '../../i18n';

/**
 * Sale notifications on the phone (ADR-0045), the browser's side. Nothing runs until the person turns the option on: the worker is registered and
 * the permission asked at that moment (a browser only shows the question after a tap), never at start-up.
 */
export interface PushApi {
  /** Which sign-in the calls belong to (and the key under which this device is remembered). */
  realm: 'merchant' | 'admin';
  config: (signal?: AbortSignal) => Promise<PushConfigDto>;
  subscribe: (body: { endpoint: string; keys: { p256dh: string; auth: string }; lang: PushLang }) => Promise<unknown>;
  unsubscribe: (endpoint: string) => Promise<unknown>;
  test: () => Promise<{ sent: number }>;
}

export const merchantPushApi: PushApi = {
  realm: 'merchant',
  config: (signal) => get('/api/push/config', { schema: PushConfigSchema, ...(signal ? { signal } : {}) }),
  subscribe: (body) => api('/api/push/subscription', { method: 'PUT', body }),
  unsubscribe: (endpoint) => post('/api/push/unsubscribe', { endpoint }),
  test: () => post('/api/push/test', {}),
};

export const adminPushApi: PushApi = {
  realm: 'admin',
  config: (signal) => adminGet('/push/config', { schema: PushConfigSchema, ...(signal ? { signal } : {}) }),
  subscribe: (body) => api('/api/admin/push/subscription', { method: 'PUT', body, realm: 'admin' }),
  unsubscribe: (endpoint) => adminPost('/push/unsubscribe', { endpoint }),
  test: () => adminPost('/push/test', {}),
};

export type PushSupport = 'ok' | 'unsupported' | 'needs_install';

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = () =>
  window.matchMedia?.('(display-mode: standalone)').matches === true ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Can this browser show push notifications? On an iPhone only the app added to the Home Screen can (iOS 16.4 and later). */
export function pushSupport(): PushSupport {
  if (isIos() && !isInstalled()) return 'needs_install';
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window ? 'ok' : 'unsupported';
}

export const languageOf = (): PushLang => (currentLocale().toLowerCase().startsWith('pt') ? 'pt-BR' : 'en');

/** The server's public key is base64url; the browser wants bytes. */
export function keyBytes(b64url: string): Uint8Array {
  const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
  const raw = atob((b64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const FLAG = 'cw-push'; // which sign-in turned it on on this device (no secret: only the word "merchant" or "admin")

async function registration(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

/** This device's subscription, when the notification is on here. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ok') return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export type EnableResult = 'on' | 'denied' | 'failed';

/** Asks the permission, subscribes this device and tells the server. Must be called from a tap. */
export async function enablePush(api: PushApi, publicKey: string): Promise<EnableResult> {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return 'denied';
    const reg = await registration();
    await navigator.serviceWorker.ready;
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) as BufferSource }));
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error('incomplete subscription');
    await api.subscribe({ endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, lang: languageOf() });
    localStorage.setItem(FLAG, api.realm);
    return 'on';
  } catch {
    return 'failed';
  }
}

export async function disablePush(api: PushApi): Promise<void> {
  const sub = await currentSubscription();
  if (sub) {
    await api.unsubscribe(sub.endpoint).catch(() => undefined); // the server forgets it either way when the push service says it is gone
    await sub.unsubscribe().catch(() => undefined);
  }
  localStorage.removeItem(FLAG);
}

/** Signing out of a phone must not leave its alerts behind: called just before the sign-out, only when this sign-in turned them on here. */
export async function forgetPushDevice(realm: PushApi['realm']): Promise<void> {
  if (localStorage.getItem(FLAG) !== realm) return;
  await disablePush(realm === 'admin' ? adminPushApi : merchantPushApi).catch(() => undefined);
}
