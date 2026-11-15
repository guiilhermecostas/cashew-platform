import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NotificationPageSchema } from '@cashew/shared';
import { get, post } from '../../lib/api';

export const NOTIFICATIONS_KEY = ['notifications'] as const;

/**
 * The bell: the newest notifications of the signed-in account and how many are unread. Polled once a minute while the tab is visible and again when
 * the window gets focus. Nothing here is ever rendered as HTML (the components show text nodes only).
 */
export const useNotifications = () =>
  useQuery({
    queryKey: NOTIFICATIONS_KEY,
    queryFn: ({ signal }) => get('/api/notifications', { schema: NotificationPageSchema, signal, query: { limit: 20 } }),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });

export function useNotificationActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
  const read = useMutation({ mutationFn: (id: string) => post(`/api/notifications/${encodeURIComponent(id)}/read`), onSuccess: refresh });
  const readAll = useMutation({ mutationFn: () => post('/api/notifications/read-all'), onSuccess: refresh });
  return { read, readAll };
}
