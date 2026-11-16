import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { CHARGEBACK_LIMITS, type AdminChargebackDetailDto, type KycStatus, type PaymentMethod } from '@cashew/shared';
import {
  Badge,
  Banner,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  LinkButton,
  PageHeader,
  PageSpinner,
  Select,
  Textarea,
} from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { isApiError } from '../../lib/api';
import { formatDateTime, humanize, money } from '../../lib/format';
import { MethodCell } from '../payments/MethodLogo';
import { ADMIN_KEY, addChargebackNote, decideChargeback, useChargeback } from './api';
import { ChargebackStatusBadge } from './ChargebacksPage';
import { KeyValues, StaffActionDialog } from './components';
import {
  CB_ANSWER_LABEL,
  CB_REASON_LABEL,
  CB_SOURCE_LABEL,
  CB_STATUS_LABEL,
  RATE_HELP,
  eventSentence,
  formatRate,
  rateTone,
} from './chargebackLabels';
import { useAdminTitle } from './hooks';
import { KYC_LABEL } from './labels';
import { useStaff } from './session';

type Dialog = 'decision' | 'note' | null;

/** The customer's history across the platform, in plain words (staff only). */
function customerNotice(c: AdminChargebackDetailDto['signals']['customer']) {
  const others = Math.max(0, c.chargebacks - 1); // this chargeback is one of them
  if (others === 0 && c.merchants < 2) return null;
  const parts: string[] = [];
  if (others > 0) parts.push(`${others} other chargeback${others === 1 ? '' : 's'} on the platform`);
  if (c.merchants >= 2) parts.push(`payments to ${c.merchants} different merchants`);
  return {
    title: others > 0 ? 'This customer has charged back before' : 'This customer pays several merchants',
    body: `${parts.join(' and ')}.`,
    hot: others > 0,
  };
}

export function ChargebackDetailPage() {
  const { id = '' } = useParams();
  useAdminTitle('Chargeback');
  const { can } = useStaff();
  const qc = useQueryClient();
  const q = useChargeback(id);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [outcome, setOutcome] = useState<'won' | 'lost' | ''>('');
  const [decisionNote, setDecisionNote] = useState('');
  const [outcomeError, setOutcomeError] = useState<string>();
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string>();
  const mayManage = can('chargebacks:manage');

  if (q.isPending) return <PageSpinner label="Loading the chargeback…" />;
  if (q.isError) {
    const missing = isApiError(q.error) && q.error.status === 404;
    return missing ? (
      <EmptyState
        icon={null}
        title="Chargeback not found"
        description="There is no chargeback with this id."
        action={
          <LinkButton to="/admin/chargebacks" variant="primary">
            Back to chargebacks
          </LinkButton>
        }
      />
    ) : (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load this chargeback" />
    );
  }
  const { chargeback: c, payment: p, signals, events } = q.data;
  const decided = c.status === 'won' || c.status === 'lost';
  const merchantSignals = signals.merchant;
  const notice = customerNotice(signals.customer);
  const refresh = () => qc.invalidateQueries({ queryKey: [ADMIN_KEY] });
  const kyc =
    merchantSignals.kycStatus in KYC_LABEL ? KYC_LABEL[merchantSignals.kycStatus as KycStatus] : humanize(merchantSignals.kycStatus);
  const closeDialog = () => {
    setDialog(null);
    setOutcome('');
    setDecisionNote('');
    setOutcomeError(undefined);
    setNote('');
    setNoteError(undefined);
  };

  return (
    <>
      <PageHeader
        title={`Chargeback of ${money(c.amount, c.currency)}`}
        subtitle={
          <>
            <span className="mono">{c.id}</span> · {CB_REASON_LABEL[c.reason]} · {c.mode === 'live' ? 'Live' : 'Test'}
          </>
        }
        actions={
          <>
            <ChargebackStatusBadge c={c} />
            <LinkButton to="/admin/chargebacks">All chargebacks</LinkButton>
          </>
        }
      />
      <div className="stack">
        {c.status === 'needs_response' && c.overdue && (
          <Banner tone="bad" title="The deadline passed and the merchant has not answered">
            The merchant had until {formatDateTime(c.respondBy)}. The amount stays debited. You can still record the provider&apos;s
            decision.
          </Banner>
        )}
        {c.status === 'needs_response' && !c.overdue && (
          <Banner tone="info" title="Waiting for the merchant's answer">
            The merchant must answer by {formatDateTime(c.respondBy)}.
          </Banner>
        )}
        {decided && (
          <Banner tone={c.status === 'won' ? 'good' : 'warn'} title={c.status === 'won' ? 'Decided: won' : 'Decided: lost'}>
            {c.status === 'won'
              ? `The amount was returned to the merchant's balance on ${c.resolvedAt ? formatDateTime(c.resolvedAt) : 'the decision date'}.`
              : `The amount stays debited from the merchant's balance (decided ${c.resolvedAt ? formatDateTime(c.resolvedAt) : ''}).`}
          </Banner>
        )}
        {notice && (
          <Banner tone={notice.hot ? 'warn' : 'info'} title={notice.title}>
            {notice.body}
          </Banner>
        )}

        <div className="adm-detail">
          <aside className="adm-detail-aside stack" aria-label="Summary">
            <Card as="section" aria-label="Merchant">
              <CardHeader title="Merchant" level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: 'Name', value: c.merchantName },
                    { label: 'E-mail', value: c.merchantEmail },
                    {
                      label: 'Account',
                      value: can('merchants:read') ? (
                        <Link to={`/admin/merchants/${encodeURIComponent(c.accountId)}`} className="adm-link mono">
                          {c.accountId}
                        </Link>
                      ) : (
                        <span className="mono">{c.accountId}</span>
                      ),
                    },
                    { label: 'Verification', value: kyc },
                  ]}
                />
              </CardBody>
            </Card>
            <Card as="section" aria-label="Merchant signals">
              <CardHeader title="Merchant signals" subtitle="The last 90 days, in this environment" level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: 'Successful payments', value: String(merchantSignals.payments90d) },
                    { label: 'Chargebacks', value: String(merchantSignals.chargebacks90d) },
                    {
                      label: 'Chargeback rate',
                      value: (
                        <span title={RATE_HELP}>
                          <Badge tone={rateTone(merchantSignals.rateBps)}>{formatRate(merchantSignals.rateBps)}</Badge>
                        </span>
                      ),
                    },
                    {
                      label: 'Disputed',
                      value: merchantSignals.disputed90d.length
                        ? merchantSignals.disputed90d.map((d) => money(d.amount, d.currency)).join(' · ')
                        : null,
                    },
                    { label: 'Waiting for an answer', value: String(merchantSignals.openNeedingResponse) },
                    { label: 'Overdue', value: String(merchantSignals.overdue) },
                  ]}
                />
                <p className="muted small" style={{ marginTop: 8 }}>
                  {RATE_HELP}
                </p>
              </CardBody>
            </Card>
            <Card as="section" aria-label="Customer">
              <CardHeader title="Customer" subtitle="The same e-mail across the whole platform" level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: 'E-mail', value: p.customerEmail },
                    { label: 'Payments', value: p.customerEmail ? String(signals.customer.payments) : null },
                    { label: 'Chargebacks', value: p.customerEmail ? String(signals.customer.chargebacks) : null },
                    { label: 'Merchants paid', value: p.customerEmail ? String(signals.customer.merchants) : null },
                  ]}
                />
              </CardBody>
            </Card>
            <Card as="section" aria-label="Payment">
              <CardHeader title="Payment" level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: 'Payment', value: <span className="mono">{p.id}</span> },
                    { label: 'Amount', value: `${money(p.amount, p.currency)} ${p.currency}` },
                    { label: 'Fee', value: money(p.fee, p.currency) },
                    { label: 'Net', value: money(p.net, p.currency) },
                    {
                      label: 'Method',
                      value: <MethodCell method={p.method as PaymentMethod} brand={p.cardBrand as 'visa' | 'mastercard' | null} />,
                    },
                    { label: 'Description', value: p.description },
                    { label: 'Paid', value: formatDateTime(p.createdAt) },
                    { label: 'Status', value: humanize(p.status) },
                  ]}
                />
              </CardBody>
            </Card>
          </aside>

          <div className="adm-detail-main stack">
            <Card as="section" aria-label="The chargeback">
              <CardHeader title="The chargeback" level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: 'Status', value: CB_STATUS_LABEL[c.status] },
                    { label: 'Disputed amount', value: `${money(c.amount, c.currency)} ${c.currency}` },
                    { label: 'Reason', value: CB_REASON_LABEL[c.reason] },
                    { label: 'Source', value: CB_SOURCE_LABEL[c.source] },
                    { label: 'Registered by', value: c.registeredBy },
                    { label: 'Opened', value: formatDateTime(c.openedAt) },
                    { label: 'Respond by', value: formatDateTime(c.respondBy) },
                    { label: 'Decided', value: c.resolvedAt ? formatDateTime(c.resolvedAt) : null },
                  ]}
                />
              </CardBody>
            </Card>

            <Card as="section" aria-label="The merchant's answer">
              <CardHeader title="The merchant's answer" subtitle="Written by the merchant. Shown here as plain text." level={2} />
              <CardBody>
                {c.response ? (
                  <div className="stack stack-2">
                    <div className="row" style={{ gap: 8 }}>
                      <Badge tone={c.response.kind === 'contest' ? 'brand' : 'neutral'}>{CB_ANSWER_LABEL[c.response.kind]}</Badge>
                      <span className="muted small">
                        {c.response.respondedBy} · {formatDateTime(c.response.respondedAt)}
                      </span>
                    </div>
                    {c.response.text ? (
                      <p className="adm-answer" data-testid="merchant-answer">
                        {c.response.text}
                      </p>
                    ) : (
                      <p className="muted">The merchant gave no explanation.</p>
                    )}
                  </div>
                ) : (
                  <p className="muted">No answer yet.{c.overdue ? ' The deadline has passed.' : ''}</p>
                )}
              </CardBody>
            </Card>

            <Card as="section" aria-label="Timeline">
              <CardHeader
                title="Timeline"
                subtitle="Everything that happened, oldest first. Internal notes are for staff only."
                level={2}
              />
              <CardBody>
                <ol className="adm-timeline">
                  {events.map((e) => (
                    <li key={e.id}>
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <span className="muted small nowrap">{formatDateTime(e.at)}</span>
                        {e.visibility === 'staff' && <Badge tone="neutral">Internal</Badge>}
                      </div>
                      <div>{eventSentence(e, c.currency)}</div>
                      {e.note && <p className="adm-answer adm-note">{e.note}</p>}
                    </li>
                  ))}
                </ol>
              </CardBody>
            </Card>

            <Card as="section" aria-label="Actions">
              <CardHeader title="Actions" level={2} />
              <CardBody>
                {mayManage ? (
                  <div className="stack stack-2">
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      {!decided && (
                        <Button variant="primary" onClick={() => setDialog('decision')}>
                          Record the decision
                        </Button>
                      )}
                      <Button onClick={() => setDialog('note')}>Add an internal note</Button>
                    </div>
                    <p className="muted small">
                      {decided
                        ? 'The decision is final. You can still add internal notes.'
                        : 'Record what the provider decided. Won returns the amount to the merchant; Lost keeps it debited. Each action asks for a fresh authenticator code.'}
                    </p>
                  </div>
                ) : (
                  <p className="muted">
                    Your role can look at chargebacks but not change them. Ask a team member with “Manage chargebacks”.
                  </p>
                )}
              </CardBody>
            </Card>
          </div>
        </div>
      </div>

      <StaffActionDialog
        open={dialog === 'decision'}
        onClose={closeDialog}
        title="Record the decision"
        description="Won returns the amount to the merchant's balance. Lost keeps it debited. This cannot be undone."
        confirmLabel="Record decision"
        danger={outcome === 'lost'}
        successTitle="Decision recorded"
        validate={() => {
          if (!outcome) {
            setOutcomeError('Choose the provider’s decision');
            return false;
          }
          return true;
        }}
        run={async () => {
          await decideChargeback(c.id, {
            outcome: outcome as 'won' | 'lost',
            ...(decisionNote.trim() ? { note: decisionNote.trim() } : {}),
          });
          await refresh();
        }}
      >
        <Select
          data-autofocus=""
          label="Provider's decision"
          value={outcome}
          onChange={(e) => {
            setOutcome(e.target.value as 'won' | 'lost' | '');
            setOutcomeError(undefined);
          }}
          options={[
            { value: '', label: 'Choose…' },
            { value: 'won', label: `Won: return ${money(c.amount, c.currency)} to the merchant` },
            { value: 'lost', label: `Lost: keep ${money(c.amount, c.currency)} debited` },
          ]}
          error={outcomeError}
          required
        />
        <Textarea
          label="Internal note (optional)"
          hint="Only staff can read this. The merchant never sees it."
          rows={3}
          maxLength={CHARGEBACK_LIMITS.noteMaxChars}
          value={decisionNote}
          onChange={(e) => setDecisionNote(e.target.value)}
        />
      </StaffActionDialog>

      <StaffActionDialog
        open={dialog === 'note'}
        onClose={closeDialog}
        title="Add an internal note"
        description="Only staff can read this. The merchant never sees it."
        confirmLabel="Add note"
        successTitle="Note added"
        validate={() => {
          if (!note.trim()) {
            setNoteError('Write a note');
            return false;
          }
          return true;
        }}
        run={async () => {
          await addChargebackNote(c.id, note.trim());
          await refresh();
        }}
      >
        <Textarea
          data-autofocus=""
          label="Note"
          rows={4}
          maxLength={CHARGEBACK_LIMITS.noteMaxChars}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            setNoteError(undefined);
          }}
          error={noteError}
          required
        />
      </StaffActionDialog>
    </>
  );
}
