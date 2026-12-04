/*
 * Sale notifications (ADR-0045). This worker only does two things: show the notification a push message carries, and open the app when it is tapped.
 * It has no fetch handler (it never touches the network or any cache) and holds no secret: the message is `{ title, body, url, tag }`, written by our
 * own server, and everything in it is treated as text.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = text(data.title, 80) || 'Cash.ew';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: text(data.body, 200),
      tag: text(data.tag, 80) || undefined,
      icon: '/pwa-icon-192.png',
      badge: '/pwa-icon-192.png',
      data: { url: text(data.url, 200) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only a path of THIS site is ever opened, whatever the message said.
  const raw = event.notification.data && event.notification.data.url;
  const path = typeof raw === 'string' && /^\/(?!\/)[\w\-./?=&%]*$/.test(raw) ? raw : '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const w of windows) {
        if (new URL(w.url).origin === self.location.origin && 'focus' in w) {
          if ('navigate' in w) w.navigate(path).catch(() => undefined);
          return w.focus();
        }
      }
      return self.clients.openWindow(path);
    }),
  );
});
