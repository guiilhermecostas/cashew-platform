import { useQuery } from '@tanstack/react-query';
import { Banner, Button, Card, CardHeader, EmptyState, Skeleton } from '../../components/ui';
import { formatDateTime, formatRelative } from '../../lib/format';
import { activityKey, listActivity } from './api';
import { describeEvent, describeUserAgent } from './describe';
import './settings.css';
import { t } from '../../i18n';

export function ActivityPanel() {
  const q = useQuery({ queryKey: activityKey, queryFn: listActivity, staleTime: 0 });
  return (
    <div className="settings">
      <Card>
        <CardHeader
          title={t('Recent security activity')}
          subtitle={t('The last 30 events on your account. If something looks wrong, change your password.')}
        />
        {q.isPending && (
          <div className="card-body stack stack-2">
            <Skeleton height={16} width="55%" />
            <Skeleton height={16} width="40%" />
            <Skeleton height={16} width="50%" />
          </div>
        )}
        {q.isError && (
          <div className="card-body">
            <Banner
              tone="bad"
              title={t('We couldn’t load your activity')}
              actions={
                <Button size="sm" onClick={() => void q.refetch()}>
                  {t('Try again')}
                </Button>
              }
            >
              {q.error.message}
            </Banner>
          </div>
        )}
        {q.data && q.data.length === 0 && (
          <EmptyState icon="shield" title={t('No activity yet')} description={t('Sign-ins and security changes will show up here.')} />
        )}
        {q.data && q.data.length > 0 && (
          <div className="card-body">
            <ol className="timeline" aria-label={t('Security activity')}>
              {q.data.map((ev) => {
                const info = describeEvent(ev.type);
                return (
                  <li key={ev.id} className="tl-item" data-tone={info.tone}>
                    <span className="tl-dot" aria-hidden="true" />
                    <span className="tl-label">{info.label}</span>
                    <time className="tl-time" dateTime={ev.createdAt} title={formatDateTime(ev.createdAt)}>
                      {formatRelative(ev.createdAt)}
                    </time>
                    <span className="tl-meta">
                      {[ev.ip, ev.userAgent ? describeUserAgent(ev.userAgent) : null].filter(Boolean).join(' · ') ||
                        t('No device information')}
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </Card>
    </div>
  );
}
