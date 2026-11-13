/**
 * Cross-tab auth signalling. Carries ONLY an event type ('logout' | 'login'): never user data, tokens or CSRF values.
 * Uses a BroadcastChannel named 'cw-auth'; where that is missing it falls back to the `storage` event with a throw-away key
 * whose value is just the event type and a timestamp (and is removed again straight away).
 */
export type AuthEvent = 'logout' | 'login';

export const AUTH_CHANNEL = 'cw-auth';
export const AUTH_STORAGE_KEY = 'cw-auth-event';

export interface AuthSync {
  post: (type: AuthEvent) => void;
  close: () => void;
}

const asEvent = (v: unknown): AuthEvent | null => (v === 'logout' || v === 'login' ? v : null);

export function openAuthSync(onEvent: (type: AuthEvent) => void): AuthSync {
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(AUTH_CHANNEL);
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
    if (e.key !== AUTH_STORAGE_KEY || !e.newValue) return;
    const type = asEvent(e.newValue.split(':')[0]);
    if (type) onEvent(type);
  };
  window.addEventListener('storage', onStorage);
  return {
    post: (type) => {
      try {
        localStorage.setItem(AUTH_STORAGE_KEY, `${type}:${Date.now()}`);
        localStorage.removeItem(AUTH_STORAGE_KEY);
      } catch {
        /* storage unavailable: other tabs fall back to their next API call */
      }
    },
    close: () => window.removeEventListener('storage', onStorage),
  };
}
