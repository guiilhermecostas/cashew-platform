import { useEffect, useState } from 'react';
import { StaffSessionSchema } from '@cashew/shared';
import { get, setAdminCsrfToken } from '../../lib/api';
import { useSession } from '../../lib/session';
import type { MeetDoor } from './api';

/**
 * Who is opening the meeting page (ADR-0039): a member of the console (the console's own session) or a platform user (the platform's own). The page never
 * mixes the two: a member joins through the console's door with the console's CSRF token, a user through the platform's. Neither session is changed here.
 */
export type MeetIdentity =
  { status: 'loading' } | { status: 'anonymous'; mustChangePassword: boolean } | { status: 'ready'; door: MeetDoor; name: string };

export function useMeetIdentity(): MeetIdentity {
  const platform = useSession();
  const [staff, setStaff] = useState<'loading' | { name: string; mustChangePassword: boolean } | null>('loading');

  useEffect(() => {
    let live = true;
    get('/api/admin/auth/session', { realm: 'admin', expect401: true, schema: StaffSessionSchema })
      .then((s) => {
        if (!live) return;
        setAdminCsrfToken(s.csrfToken);
        setStaff({ name: s.staff.name, mustChangePassword: s.mustChangePassword });
      })
      .catch(() => live && setStaff(null)); // not signed in to the console: the page tries the platform's session
    return () => {
      live = false;
    };
  }, []);

  if (staff === 'loading') return { status: 'loading' };
  if (staff && !staff.mustChangePassword) return { status: 'ready', door: 'staff', name: staff.name };
  if (platform.status === 'loading') return { status: 'loading' };
  if (platform.status === 'authenticated' && platform.user)
    return { status: 'ready', door: 'guest', name: `${platform.user.firstName} ${platform.user.lastName}`.trim() };
  return { status: 'anonymous', mustChangePassword: !!staff?.mustChangePassword };
}
