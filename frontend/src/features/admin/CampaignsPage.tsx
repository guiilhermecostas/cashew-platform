import { Link, useNavigate } from 'react-router-dom';
import type { CampaignDto, CampaignStatus } from '@cashew/shared';
import { Badge, Button, PageHeader, type Column } from '../../components/ui';
import { formatDateTime, formatNumber } from '../../lib/format';
import { t, tc } from '../../i18n';
import { useCampaigns } from './engagementApi';
import { NothingFound, PagedTable } from './components';
import { useAdminTitle } from './hooks';
import { MarketingTabs } from './MarketingTabs';

export const CAMPAIGN_TONE: Record<CampaignStatus, 'neutral' | 'good' | 'warn' | 'bad' | 'info' | 'brand'> = {
  draft: 'neutral',
  scheduled: 'info',
  sending: 'brand',
  paused: 'warn',
  sent: 'good',
  canceled: 'neutral',
  failed: 'bad',
};

/** The status of a campaign as the console says it (feminine in Portuguese: "a campanha"). */
export const campaignStatusLabel = (s: CampaignStatus): string =>
  ({
    draft: tc('campaign status', 'Draft'),
    scheduled: tc('campaign status', 'Scheduled'),
    sending: tc('campaign status', 'Sending'),
    paused: tc('campaign status', 'Paused'),
    sent: tc('campaign status', 'Sent'),
    canceled: tc('campaign status', 'Canceled'),
    failed: tc('campaign status', 'Failed'),
  })[s];

export const campaignTypeLabel = (type: CampaignDto['type']): string => (type === 'service' ? t('Service') : t('Marketing'));

const columns = (): Array<Column<CampaignDto>> => [
  {
    key: 'name',
    header: t('Campaign'),
    cell: (c) => (
      <Link to={`/admin/marketing/campaigns/${c.id}`}>
        <b>{c.name}</b>
        <span className="muted small"> · {c.subject}</span>
      </Link>
    ),
  },
  {
    key: 'type',
    header: t('Type'),
    cell: (c) => <Badge tone={c.type === 'service' ? 'warn' : 'neutral'}>{campaignTypeLabel(c.type)}</Badge>,
  },
  { key: 'status', header: t('Status'), cell: (c) => <Badge tone={CAMPAIGN_TONE[c.status]}>{campaignStatusLabel(c.status)}</Badge> },
  {
    key: 'progress',
    header: tc('campaign counts', 'Sent'),
    cell: (c) =>
      c.counts.total ? t('{sent} of {total}', { sent: formatNumber(c.counts.sent), total: formatNumber(c.counts.total) }) : '—',
  },
  {
    key: 'when',
    header: t('When'),
    cell: (c) =>
      c.completedAt
        ? formatDateTime(c.completedAt)
        : c.scheduledAt && c.status === 'scheduled'
          ? t('Scheduled {date}', { date: formatDateTime(c.scheduledAt) })
          : c.startedAt
            ? t('Started {date}', { date: formatDateTime(c.startedAt) })
            : t('Drafted {date}', { date: formatDateTime(c.createdAt) }),
  },
];

/** Marketing > Campaigns (ADR-0021): every campaign, newest first. */
export function CampaignsPage() {
  useAdminTitle(t('Campaigns'));
  const navigate = useNavigate();
  const query = useCampaigns();
  return (
    <>
      <PageHeader
        title={t('Marketing')}
        subtitle={t('E-mail campaigns to your users. Marketing e-mail goes only to people who chose to receive it.')}
        actions={
          <Button variant="primary" onClick={() => navigate('/admin/marketing/campaigns/new')}>
            {t('New campaign')}
          </Button>
        }
      />
      <MarketingTabs />
      <PagedTable
        query={query}
        caption={t('Campaigns')}
        noun={t('campaigns')}
        columns={columns()}
        rowKey={(c) => c.id}
        empty={<NothingFound what={t('campaigns')} filtered={false} />}
      />
    </>
  );
}
