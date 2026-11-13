/**
 * Cross-tab auth signalling. Carries ONLY an event type ('logout' | 'login'): never user data, tokens or CSRF values.
 * Uses a BroadcastChannel named 'cw-auth'; where that is missing it falls back to the `storage` event with a throw-away key
 * whose value is just the event type and a timestamp (and is removed again straight away).
 */
export type AuthEvent = 'logout' | 'login';

export const AUTH_CHANNEL = 'cw-auth';
export const AUTH_STORAGE_KEY = 'cw-auth-event';

/** The staff console signals on its own channel, so signing out of one realm never signs out the other. */
export const ADMIN_AUTH_CHANNEL = 'cw-admin-auth';
export const ADMIN_AUTH_STORAGE_KEY = 'cw-admin-auth-event';
export interface AuthSyncNames {
  channel: string;
  storageKey: string;
}
const MERCHANT_NAMES: AuthSyncNames = { channel: AUTH_CHANNEL, storageKey: AUTH_STORAGE_KEY };
export const ADMIN_NAMES: AuthSyncNames = { channel: ADMIN_AUTH_CHANNEL, storageKey: ADMIN_AUTH_STORAGE_KEY };

export interface AuthSync {
  post: (type: AuthEvent) => void;
  close: () => void;
}

const asEvent = (v: unknown): AuthEvent | null => (v === 'logout' || v === 'login' ? v : null);

export function openAuthSync(onEvent: (type: AuthEvent) => void, names: AuthSyncNames = MERCHANT_NAMES): AuthSync {
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(names.channel);
    ch.onmessage = (e: MessageEvent<unknown>) => {
      const type = asEvent((e.data as { type?: unknown } | null)?.type);
      if (type) onEvent(type);
    };
    return {
      post: (type) => {
        try {
          ch.postMessage({ type });
        } catch {
          /* channel closed */
        }
      },
      close: () => ch.close(),
    };
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key !== names.storageKey || !e.newValue) return;
    const type = asEvent(e.newValue.split(':')[0]);
    if (type) onEvent(type);
  };
  window.addEventListener('storage', onStorage);
  return {
    post: (type) => {
      try {
        localStorage.setItem(names.storageKey, `${type}:${Date.now()}`);
        localStorage.removeItem(names.storageKey);
      } catch {
        /* storage unavailable: other tabs fall back to their next API call */
      }
    },
    close: () => window.removeEventListener('storage', onStorage),
  };
}
