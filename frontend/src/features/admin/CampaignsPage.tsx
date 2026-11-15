import { Link, useNavigate } from 'react-router-dom';
import type { CampaignDto, CampaignStatus } from '@cashew/shared';
import { Badge, Button, PageHeader, type Column } from '../../components/ui';
import { formatDateTime, formatNumber, humanize } from '../../lib/format';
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

const columns: Array<Column<CampaignDto>> = [
  {
    key: 'name',
    header: 'Campaign',
    cell: (c) => (
      <Link to={`/admin/marketing/campaigns/${c.id}`}>
        <b>{c.name}</b>
        <span className="muted small"> · {c.subject}</span>
      </Link>
    ),
  },
  {
    key: 'type',
    header: 'Type',
    cell: (c) => <Badge tone={c.type === 'service' ? 'warn' : 'neutral'}>{c.type === 'service' ? 'Service' : 'Marketing'}</Badge>,
  },
  { key: 'status', header: 'Status', cell: (c) => <Badge tone={CAMPAIGN_TONE[c.status]}>{humanize(c.status)}</Badge> },
  {
    key: 'progress',
    header: 'Sent',
    cell: (c) => (c.counts.total ? `${formatNumber(c.counts.sent)} of ${formatNumber(c.counts.total)}` : '—'),
  },
  {
    key: 'when',
    header: 'When',
    cell: (c) =>
      c.completedAt
        ? formatDateTime(c.completedAt)
        : c.scheduledAt && c.status === 'scheduled'
          ? `Scheduled ${formatDateTime(c.scheduledAt)}`
          : c.startedAt
            ? `Started ${formatDateTime(c.startedAt)}`
            : `Drafted ${formatDateTime(c.createdAt)}`,
  },
];

/** Marketing > Campaigns (ADR-0021): every campaign, newest first. */
export function CampaignsPage() {
  useAdminTitle('Campaigns');
  const navigate = useNavigate();
  const query = useCampaigns();
  return (
    <>
      <PageHeader
        title="Marketing"
        subtitle="E-mail campaigns to your users. Marketing e-mail goes only to people who chose to receive it."
        actions={
          <Button variant="primary" onClick={() => navigate('/admin/marketing/campaigns/new')}>
            New campaign
          </Button>
        }
      />
      <MarketingTabs />
      <PagedTable
        query={query}
        caption="Campaigns"
        noun="campaigns"
        columns={columns}
        rowKey={(c) => c.id}
        empty={<NothingFound what="campaigns" filtered={false} />}
      />
    </>
  );
}
