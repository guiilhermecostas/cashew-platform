import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Banner, Button, Card, CardBody, CardHeader, Checkbox, Skeleton, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { t } from '../../i18n';
import { currentSubscription, disablePush, enablePush, pushSupport, type PushApi } from './pushClient';

/**
 * "Notify sales" (ADR-0045): ONE option. On, this phone gets "New transaction! You received $10.00!" for every paid sale, whatever the payment method.
 * In the dashboard that is the account's sales; in the staff console it is every seller's. It is per device: the browser's own permission and
 * subscription decide, and the server only learns the device when the option is turned on.
 */
export function SalesNotificationCard({ api, scope }: { api: PushApi; scope: 'own' | 'all' }) {
  const { toast } = useToast();
  const support = pushSupport();
  const config = useQuery({
    queryKey: ['push', 'config', api.realm],
    queryFn: ({ signal }) => api.config(signal),
    staleTime: 5 * 60_000,
  });
  const [on, setOn] = useState<boolean | null>(null); // null = still looking at this device
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(() => typeof Notification !== 'undefined' && Notification.permission === 'denied');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    void currentSubscription().then((s) => {
      if (alive) setOn(!!s && Notification.permission === 'granted');
    });
    return () => {
      alive = false;
    };
  }, []);

  const toggle = async (next: boolean) => {
    if (!config.data?.enabled || !config.data.publicKey) return;
    setBusy(true);
    setFailed(false);
    try {
      if (next) {
        const r = await enablePush(api, config.data.publicKey);
        if (r === 'on') {
          setOn(true);
          setBlocked(false);
          toast({ title: t('Sale notifications are on'), tone: 'good' });
        } else if (r === 'denied') {
          setBlocked(true);
        } else {
          setFailed(true);
        }
      } else {
        await disablePush(api);
        setOn(false);
        toast({ title: t('Sale notifications are off'), tone: 'good' });
      }
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      const r = await api.test();
      toast(
        r.sent > 0
          ? { title: t('Test notification sent'), tone: 'good' }
          : { title: t('No device answered. Turn the option off and on again.'), tone: 'bad' },
      );
    } catch (e) {
      toast({ title: isApiError(e) ? e.message : t('We could not send the test. Try again.'), tone: 'bad' });
    } finally {
      setBusy(false);
    }
  };

  let body;
  if (config.isPending) body = <Skeleton height={40} />;
  else if (config.isError) body = <Banner tone="bad">{t('We could not load this option. Reload the page to try again.')}</Banner>;
  else if (!config.data.enabled) body = <Banner tone="info">{t('Sale notifications are not set up on the server yet.')}</Banner>;
  else if (support === 'needs_install')
    body = (
      <Banner tone="info">
        {t('On iPhone, notifications work in the installed app: tap Share, then “Add to Home Screen”, and open the app from there.')}
      </Banner>
    );
  else if (support === 'unsupported') body = <Banner tone="info">{t('This browser cannot show notifications.')}</Banner>;
  else
    body = (
      <div className="stack stack-3">
        {blocked && (
          <Banner tone="warn">{t('Notifications are blocked for this site. Allow them in your phone’s settings and try again.')}</Banner>
        )}
        {failed && <Banner tone="bad">{t('We could not turn notifications on. Try again.')}</Banner>}
        <Checkbox
          label={t('Notify sales')}
          hint={t('Only paid sales, in every payment method. It works on this device only.')}
          checked={on === true}
          disabled={busy || on === null}
          onChange={(e) => void toggle(e.target.checked)}
        />
        {on === true && (
          <div>
            <Button size="sm" onClick={() => void test()} disabled={busy}>
              {t('Send a test notification')}
            </Button>
          </div>
        )}
      </div>
    );

  return (
    <Card>
      <CardHeader
        title={t('Sale notifications')}
        subtitle={
          scope === 'all'
            ? t('Get a notification on this phone for every paid sale of every seller.')
            : t('Get a notification on this phone for every paid sale.')
        }
      />
      <CardBody>{body}</CardBody>
    </Card>
  );
}
