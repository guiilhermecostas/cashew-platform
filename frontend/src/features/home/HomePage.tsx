import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CURRENCIES, type Currency, type OverviewCurrencyDto, type OverviewDto } from '@cashew/shared';
import { ChartLegend, LineChart, Sparkline } from '../../components/charts';
import { Button, Card, EmptyState, Icon, Menu, MenuItem, Segmented, Skeleton } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatDate, formatNumber, formatRelative, money } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { useAccess } from '../../lib/access';
import { useMode } from '../../lib/mode';
import { useAuthedSession } from '../../lib/session';
import { useBalances } from '../balances/api';
import { CreatePaymentDialog } from '../payments/CreatePaymentDialog';
import { METHOD_LABEL, StatusBadge } from '../payments/meta';
import { MethodLogo, methodName } from '../payments/MethodLogo';
import { useOverview, type Days } from './api';
import { countLabel, defaultCurrency, isOverviewEmpty, methodRows, percentChange, trimZeros } from './metrics';
import { MASK, useHideAmounts } from './privacy';
import './home.css';

const DAY_OPTIONS: Days[] = [7, 30, 90];
const periodLabel = (d: Days) => `Last ${d} days`;
const utcDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const utcLong = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

type Chip = { tone: 'up' | 'down' | 'flat'; text: string };
/** Delta vs the previous period as a chip; "— 0.00%" when there is nothing to compare. */
function deltaChip(delta: number | null, hasVolume: boolean): Chip {
  if (delta === null) return hasVolume ? { tone: 'flat', text: 'New' } : { tone: 'flat', text: '— 0.00%' };
  const r = Math.round(delta * 100) / 100;
  if (r === 0) return { tone: 'flat', text: '— 0.00%' };
  return { tone: r > 0 ? 'up' : 'down', text: `${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}%` };
}

function KpiCard({
  label,
  chip,
  value,
  caption,
  loading,
}: {
  label: string;
  chip?: Chip | string;
  value: ReactNode;
  caption: ReactNode;
  loading?: boolean;
}) {
  const c: Chip | undefined = typeof chip === 'string' ? { tone: 'flat', text: chip } : chip;
  return (
    <article className="card home-stat" aria-label={label} aria-busy={loading || undefined}>
      <div className="home-stat-top">
        <span className="home-stat-label">{label}</span>
        {c && (
          <span className={`chip chip-${c.tone}`}>
            {c.tone === 'up' && <Icon name="trend-up" size={13} />}
            {c.tone === 'down' && <Icon name="trend-down" size={13} />}
            {c.text}
          </span>
        )}
      </div>
      <div className="home-stat-value num">{loading ? <Skeleton width={124} height={26} /> : value}</div>
      <div className="home-stat-cap">{loading ? <Skeleton width={80} height={12} /> : caption}</div>
    </article>
  );
}

function Kpis({
  c,
  currency,
  hidden,
  balance,
  balanceState,
  showApproved,
  showBalance,
}: {
  c: OverviewCurrencyDto | undefined;
  currency: Currency;
  hidden: boolean;
  balance: number | undefined;
  balanceState: 'loading' | 'error' | 'ok';
  showApproved: boolean;
  showBalance: boolean;
}) {
  const m = (minor: number) => (hidden ? MASK : money(minor, currency));
  const loading = !c;
  return (
    <div className="home-stats">
      {showApproved && (
        <KpiCard
          label="Approved"
          loading={loading}
          chip={c ? deltaChip(percentChange(c.gross, c.previousGross), c.gross > 0) : undefined}
          value={c ? m(c.gross) : ''}
          caption={c ? countLabel(c.succeededCount) : ''}
        />
      )}
      {showBalance && (
        <KpiCard
          label="Available balance"
          loading={balanceState === 'loading'}
          chip={currency}
          value={balanceState === 'ok' && balance !== undefined ? m(balance) : '—'}
          caption={balanceState === 'error' ? 'Could not load balance' : 'Current balance'}
        />
      )}
    </div>
  );
}

function TransactionsCard({
  c,
  days,
  hidden,
  empty,
  mode,
  onCreate,
}: {
  c: OverviewCurrencyDto | undefined;
  days: Days;
  hidden: boolean;
  empty: boolean;
  mode: 'test' | 'live';
  /** Undefined when the person's role cannot create payments: the empty state then only explains. */
  onCreate: (() => void) | undefined;
}) {
  let body: ReactNode;
  let legend: ReactNode = null;
  if (!c)
    body = (
      <div className="tx-body">
        <Skeleton height={220} />
      </div>
    );
  else if (empty) {
    body = (
      <div className="tx-empty">
        {mode === 'test' ? (
          <EmptyState
            icon={null}
            title="Welcome to Cash.ew"
            description={
              onCreate
                ? 'You have no payments yet. Create a payment, open its checkout link and pay with a test card to see volume, fees and balances come to life. It is a sandbox, so no real money moves.'
                : 'There are no payments yet. Test payments are a sandbox, so no real money moves.'
            }
            action={
              onCreate && (
                <Button variant="primary" onClick={onCreate}>
                  Create payment
                </Button>
              )
            }
          />
        ) : (
          <EmptyState
            icon={null}
            title="Live payments will appear here"
            description={
              onCreate
                ? 'Create a payment link or use the API. When customers pay you in live mode, your volume and recent payments show up on this page.'
                : 'When customers pay you in live mode, your volume and recent payments show up on this page.'
            }
            action={
              onCreate && (
                <Button variant="primary" onClick={onCreate}>
                  Create payment
                </Button>
              )
            }
          />
        )}
      </div>
    );
  } else {
    const x = c.series.map((s) => Date.parse(`${s.date.slice(0, 10)}T00:00:00Z`));
    const series = [
      { name: 'This period', values: c.series.map((s) => s.gross), area: true },
      { name: 'Previous period', values: c.series.map((s) => s.previousGross), dashed: true },
    ];
    body = (
      <div className="tx-body">
        <LineChart
          x={x}
          series={series}
          height={220}
          ariaLabel={`Approved volume per day in ${c.currency}, last ${days} days.${hidden ? '' : ` Total ${money(c.gross, c.currency)}; previous period ${money(c.previousGross, c.currency)}.`}`}
          formatX={(t) => utcDay.format(t)}
          formatTitle={(t) => utcLong.format(t)}
          formatY={(v) => (hidden ? MASK : trimZeros(money(Math.round(v), c.currency, { compact: true })))}
          formatValue={(v) => (hidden ? MASK : money(Math.round(v), c.currency))}
          minimal
        />
      </div>
    );
    legend = <ChartLegend series={series} />;
  }
  return (
    <Card as="section" aria-labelledby="tx-title" className="tx-card">
      <div className="tx-head">
        <div>
          <h2 id="tx-title">Transactions</h2>
          <p className="card-sub">Data refreshed periodically.</p>
        </div>
        {legend}
      </div>
      {body}
    </Card>
  );
}

function MethodCards({ c, currency, hidden }: { c: OverviewCurrencyDto | undefined; currency: Currency; hidden: boolean }) {
  const rows = methodRows(c);
  return (
    <section className="methods" aria-label="Payment methods">
      {rows.map((m) => (
        <article key={m.key} className="card method" aria-label={`${methodName(m.method, m.brand)} approval rate`}>
          <div className="method-top">
            <MethodLogo method={m.method} brand={m.brand} size="sm" bare />
            <h3>{methodName(m.method, m.brand)}</h3>
            {m.total > 0 && <span className="method-amt num">{hidden ? MASK : money(m.amount, currency)}</span>}
          </div>
          <div className="method-bottom">
            <div>
              <div className="method-rate num">
                {c ? m.total > 0 ? `${Math.round(m.successRate * 100)}%` : '—' : <Skeleton width={48} height={22} />}
              </div>
              <div className="method-cap num">
                {formatNumber(m.approved)}/{formatNumber(m.total)}
              </div>
            </div>
            <div className="method-spark">
              <Sparkline fluid values={m.series.length >= 2 ? m.series : [0, 0]} width={180} height={26} />
            </div>
          </div>
        </article>
      ))}
    </section>
  );
}

function RecentPayments({ data, hidden }: { data: OverviewDto; hidden: boolean }) {
  return (
    <Card as="section" aria-labelledby="recent-title">
      <div className="tx-head">
        <div>
          <h2 id="recent-title">Recent payments</h2>
          <p className="card-sub">Your latest payments in all currencies.</p>
        </div>
        <Link to="/payments" className="btn btn-sm">
          View all
        </Link>
      </div>
      {data.recent.length === 0 ? (
        <p className="muted recent-empty">No payments yet.</p>
      ) : (
        <ul className="recent" aria-label="Recent payments">
          {data.recent.slice(0, 5).map((p) => (
            <li key={p.id}>
              <Link to={`/payments?payment=${encodeURIComponent(p.id)}`}>
                <span className="amt num">{hidden ? MASK : money(p.amount, p.currency)}</span>
                <MethodLogo method={p.method} brand={p.cardBrand} size="sm" />
                <span className="meta">{p.customerEmail ?? p.description ?? METHOD_LABEL[p.method]}</span>
                <StatusBadge status={p.status} />
                <time className="meta when" dateTime={p.createdAt} title={formatDate(p.createdAt)}>
                  {formatRelative(p.createdAt)}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function HomePage() {
  useDocumentTitle('Dashboard');
  const { mode } = useMode();
  const { user } = useAuthedSession();
  // What the person's role includes decides what is requested at all: no refused call, and no payment data fetched for someone who may not see it.
  const { can } = useAccess();
  const seePayments = can('payments:read');
  const seeBalances = can('balances:read');
  const [days, setDays] = useState<Days>(30);
  const [picked, setPicked] = useState<Currency | null>(null);
  const [creating, setCreating] = useState(false);
  const [hidden, toggleHidden] = useHideAmounts();
  const q = useOverview(mode, days, seePayments);
  const balances = useBalances(mode, seeBalances);
  const data = q.data;
  const currency = picked ?? (data ? defaultCurrency(data) : 'USD');
  const current = data?.currencies.find((c) => c.currency === currency);
  const empty = !!data && isOverviewEmpty(data);
  const nothing = !seePayments && !seeBalances;
  const balance = balances.data?.balances.find((b) => b.currency === currency)?.available;
  const balanceState = balances.isError ? 'error' : balances.isPending ? 'loading' : 'ok';
  const failed = seePayments && q.isError && !data;

  return (
    <div className="home">
      <div className="home-head">
        <div className="home-hello">
          <div className="greet-row">
            <h1 className="greet">
              <span>Hello,</span> <b>{user.firstName}</b>
            </h1>
            <button
              type="button"
              className="icon-btn eye-btn"
              aria-pressed={hidden}
              aria-label={hidden ? 'Show amounts' : 'Hide amounts'}
              title={hidden ? 'Show amounts' : 'Hide amounts'}
              onClick={toggleHidden}
            >
              <Icon name={hidden ? 'eye-off' : 'eye'} />
            </button>
          </div>
          <p className="muted">Track the statistics of your payments.</p>
        </div>
        <div className="home-controls">
          <Segmented label="Currency" value={currency} onChange={setPicked} options={CURRENCIES.map((c) => ({ value: c, label: c }))} />
          <Menu
            label={`Time range: ${periodLabel(days)}`}
            triggerClassName="period-btn"
            trigger={
              <>
                <Icon name="calendar" size={16} />
                <span>{periodLabel(days)}</span>
                <Icon name="chevron" size={16} />
              </>
            }
          >
            {DAY_OPTIONS.map((d) => (
              <MenuItem key={d} checked={d === days} onSelect={() => setDays(d)}>
                {periodLabel(d)}
              </MenuItem>
            ))}
          </Menu>
        </div>
      </div>

      {nothing ? (
        <Card as="section">
          <EmptyState
            icon={null}
            title="Welcome"
            description="Your role does not include payment figures or balances. Use the menu to open the pages you have access to."
          />
        </Card>
      ) : failed ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load your overview" />
      ) : (
        <div className="home-body" aria-busy={q.isFetching || undefined}>
          <Kpis
            c={current}
            currency={currency}
            hidden={hidden}
            balance={balance}
            balanceState={balanceState}
            showApproved={seePayments}
            showBalance={seeBalances}
          />
          {seePayments && (
            <div className="home-grid">
              <div className="home-left">
                <TransactionsCard
                  c={current}
                  days={days}
                  hidden={hidden}
                  empty={empty}
                  mode={mode}
                  onCreate={can('payments:create') ? () => setCreating(true) : undefined}
                />
                {data && !empty && <RecentPayments data={data} hidden={hidden} />}
              </div>
              <MethodCards c={current} currency={currency} hidden={hidden} />
            </div>
          )}
        </div>
      )}

      {can('payments:create') && <CreatePaymentDialog open={creating} onClose={() => setCreating(false)} defaultCurrency={currency} />}
    </div>
  );
}
