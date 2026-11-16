import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MarketingPreferenceSchema } from '@cashew/shared';
import { Banner, Card, CardBody, CardHeader, Checkbox, Skeleton, useToast } from '../../components/ui';
import { get, isApiError, api } from '../../lib/api';
import { t } from '../../i18n';

const KEY = ['account', 'marketing'] as const;

/** Product updates by e-mail (ADR-0021): off unless the person turns it on; account and security e-mails are not affected by it. */
export function MarketingPreferenceCard() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => get('/api/account/marketing', { schema: MarketingPreferenceSchema, signal }),
  });
  const save = useMutation({
    mutationFn: (optIn: boolean) => api('/api/account/marketing', { method: 'PUT', body: { optIn }, schema: MarketingPreferenceSchema }),
    onSuccess: (r) => {
      qc.setQueryData(KEY, r);
      toast({ title: r.optIn ? t('You will get product updates') : t('You will not get product updates'), tone: 'good' });
    },
  });
  return (
    <Card>
      <CardHeader
        title={t('E-mail preferences')}
        subtitle={t('Account, security and payment e-mails are always sent. This only controls product news and offers.')}
      />
      <CardBody>
        {q.isPending ? (
          <Skeleton height={40} />
        ) : q.isError ? (
          <Banner tone="bad">{t('We could not load this preference. Reload the page to try again.')}</Banner>
        ) : (
          <div className="stack stack-3">
            {save.isError && (
              <Banner tone="bad">{isApiError(save.error) ? save.error.message : t('We could not save this. Try again.')}</Banner>
            )}
            <Checkbox
              label={t('Send me product updates and offers')}
              hint={t('You can change this at any time. Every update also has an unsubscribe link.')}
              checked={q.data.optIn}
              disabled={save.isPending}
              onChange={(e) => save.mutate(e.target.checked)}
            />
          </div>
        )}
      </CardBody>
    </Card>
  );
}
