import { Link } from 'react-router-dom';
import type { NotificationItem } from '@cashew/shared';
import { Button, Icon, Popover, Spinner } from '../../components/ui';
import { formatRelative } from '../../lib/format';
import { useNotificationActions, useNotifications } from './api';
import './notifications.css';
import { t, tServer } from '../../i18n';

function Item({ n, onRead }: { n: NotificationItem; onRead: (id: string) => void }) {
  const body = (
    <>
      <span className={`notif-dot notif-${n.kind}`} aria-hidden="true" />
      <span className="notif-text">
        <span className="notif-title">{tServer(n.title)}</span>
        <span className="notif-body">{tServer(n.body)}</span>
        <span className="notif-time">{formatRelative(n.createdAt)}</span>
      </span>
      {!n.read && <span className="sr-only">{t('Unread')}</span>}
    </>
  );
  const cls = `notif-item${n.read ? '' : ' is-unread'}`;
  const click = () => {
    if (!n.read) onRead(n.id);
  };
  // A link goes through the router (never a raw anchor to an address the server supplied); without one the row only marks itself as read.
  return n.link ? (
    <Link className={cls} to={n.link} onClick={click}>
      {body}
    </Link>
  ) : (
    <button type="button" className={cls} onClick={click} disabled={n.read}>
      {body}
    </button>
  );
}

function Panel() {
  const q = useNotifications();
  const { read, readAll } = useNotificationActions();
  const items = q.data?.data ?? [];
  const unread = q.data?.unread ?? 0;
  return (
    <>
      <div className="popover-head notif-head">
        <span>{t('Notifications')}</span>
        {unread > 0 && (
          <Button size="sm" variant="ghost" onClick={() => readAll.mutate()} loading={readAll.isPending} loadingLabel={t('Marking…')}>
            {t('Mark all as read')}
          </Button>
        )}
      </div>
      {q.isPending ? (
        <div className="popover-empty">
          <Spinner label={t('Loading notifications')} />
        </div>
      ) : q.isError && items.length === 0 ? (
        <div className="popover-empty" role="alert">
          <b>{t('We could not load your notifications')}</b>
          <Button size="sm" onClick={() => void q.refetch()}>
            {t('Try again')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="popover-empty">
          <b>{t("You're all caught up")}</b>
          <span>{t('New activity on your account will show up here.')}</span>
        </div>
      ) : (
        <ul className="notif-list" aria-label={t('Notifications')}>
          {items.map((n) => (
            <li key={n.id}>
              <Item n={n} onRead={(id) => read.mutate(id)} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The bell in the header: a badge with the unread count (spoken as "3 unread") and a panel with the latest notifications. */
export function NotificationsBell() {
  const { data } = useNotifications();
  const unread = data?.unread ?? 0;
  return (
    <Popover
      label={unread > 0 ? t('Notifications, {count} unread', { count: unread }) : t('Notifications')}
      panelLabel={t('Notifications')}
      triggerClassName="icon-btn ghost notif-trigger"
      trigger={
        <>
          <Icon name="bell" />
          {unread > 0 && (
            <span className="notif-badge" aria-hidden="true">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </>
      }
    >
      <Panel />
    </Popover>
  );
}
