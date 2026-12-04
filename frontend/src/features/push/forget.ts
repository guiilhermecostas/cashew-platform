/**
 * Called at sign-out, before the session ends. It is almost always a no-op: only a device that turned the sale notification on (a marker in local
 * storage) loads the push code at all, so signing out stays as light as it was.
 */
export async function forgetPushOnSignOut(realm: 'merchant' | 'admin'): Promise<void> {
  try {
    if (localStorage.getItem('cw-push') !== realm) return;
    const { forgetPushDevice } = await import('./pushClient');
    await forgetPushDevice(realm);
  } catch {
    /* signing out never waits for, or fails because of, a notification */
  }
}
