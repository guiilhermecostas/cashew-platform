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
import { t, tn } from '../../i18n';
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
  eventSentence,
  formatRate,
  paymentStatusLabel,
  rateHelp,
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
  const merchants = c.merchants;
  const body =
    others > 0 && merchants >= 2
      ? tn(
          others,
          '{n} other chargeback on the platform and payments to {merchants} different merchants.',
          '{n} other chargebacks on the platform and payments to {merchants} different merchants.',
          { merchants },
        )
      : others > 0
        ? tn(others, '{n} other chargeback on the platform.', '{n} other chargebacks on the platform.')
        : t('payments to {merchants} different merchants.', { merchants });
  return {
    title: others > 0 ? t('This customer has charged back before') : t('This customer pays several merchants'),
    body,
    hot: others > 0,
  };
}

export function ChargebackDetailPage() {
  const { id = '' } = useParams();
  useAdminTitle(t('Chargeback'));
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

  if (q.isPending) return <PageSpinner label={t('Loading the chargeback…')} />;
  if (q.isError) {
    const missing = isApiError(q.error) && q.error.status === 404;
    return missing ? (
      <EmptyState
        icon={null}
        title={t('Chargeback not found')}
        description={t('There is no chargeback with this id.')}
        action={
          <LinkButton to="/admin/chargebacks" variant="primary">
            {t('Back to chargebacks')}
          </LinkButton>
        }
      />
    ) : (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title={t('We could not load this chargeback')} />
    );
  }
  const { chargeback: c, payment: p, signals, events } = q.data;
  const decided = c.status === 'won' || c.status === 'lost';
  const merchantSignals = signals.merchant;
  const notice = customerNotice(signals.customer);
  const help = rateHelp();
  const refresh = () => qc.invalidateQueries({ queryKey: [ADMIN_KEY] });
  const kyc =
    merchantSignals.kycStatus in KYC_LABEL ? t(KYC_LABEL[merchantSignals.kycStatus as KycStatus]) : humanize(merchantSignals.kycStatus);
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
        title={t('Chargeback of {amount}', { amount: money(c.amount, c.currency) })}
        subtitle={
          <>
            <span className="mono">{c.id}</span> · {t(CB_REASON_LABEL[c.reason])} · {c.mode === 'live' ? t('Live') : t('Test')}
          </>
        }
        actions={
          <>
            <ChargebackStatusBadge c={c} />
            <LinkButton to="/admin/chargebacks">{t('All chargebacks')}</LinkButton>
          </>
        }
      />
      <div className="stack">
        {c.status === 'needs_response' && c.overdue && (
          <Banner tone="bad" title={t('The deadline passed and the merchant has not answered')}>
            {t("The merchant had until {when}. The amount stays debited. You can still record the provider's decision.", {
              when: formatDateTime(c.respondBy),
            })}
          </Banner>
        )}
        {c.status === 'needs_response' && !c.overdue && (
          <Banner tone="info" title={t("Waiting for the merchant's answer")}>
            {t('The merchant must answer by {when}.', { when: formatDateTime(c.respondBy) })}
          </Banner>
        )}
        {decided && (
          <Banner tone={c.status === 'won' ? 'good' : 'warn'} title={c.status === 'won' ? t('Decided: won') : t('Decided: lost')}>
            {c.status === 'won'
              ? t("The amount was returned to the merchant's balance on {when}.", {
                  when: c.resolvedAt ? formatDateTime(c.resolvedAt) : t('the decision date'),
                })
              : t("The amount stays debited from the merchant's balance (decided {when}).", {
                  when: c.resolvedAt ? formatDateTime(c.resolvedAt) : '',
                })}
          </Banner>
        )}
        {notice && (
          <Banner tone={notice.hot ? 'warn' : 'info'} title={notice.title}>
            {notice.body}
          </Banner>
        )}

        <div className="adm-detail">
          <aside className="adm-detail-aside stack" aria-label={t('Summary')}>
            <Card as="section" aria-label={t('Merchant')}>
              <CardHeader title={t('Merchant')} level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: t('Name'), value: c.merchantName },
                    { label: t('E-mail'), value: c.merchantEmail },
                    {
                      label: t('Account'),
                      value: can('merchants:read') ? (
                        <Link to={`/admin/merchants/${encodeURIComponent(c.accountId)}`} className="adm-link mono">
                          {c.accountId}
                        </Link>
                      ) : (
                        <span className="mono">{c.accountId}</span>
                      ),
                    },
                    { label: t('Verification'), value: kyc },
                  ]}
                />
              </CardBody>
            </Card>
            <Card as="section" aria-label={t('Merchant signals')}>
              <CardHeader title={t('Merchant signals')} subtitle={t('The last 90 days, in this environment')} level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: t('Successful payments'), value: String(merchantSignals.payments90d) },
                    { label: t('Chargebacks'), value: String(merchantSignals.chargebacks90d) },
                    {
                      label: t('Chargeback rate'),
                      value: (
                        <span title={help}>
                          <Badge tone={rateTone(merchantSignals.rateBps)}>{formatRate(merchantSignals.rateBps)}</Badge>
                        </span>
                      ),
                    },
                    {
                      label: t('Disputed'),
                      value: merchantSignals.disputed90d.length
                        ? merchantSignals.disputed90d.map((d) => money(d.amount, d.currency)).join(' · ')
                        : null,
                    },
                    { label: t('Waiting for an answer'), value: String(merchantSignals.openNeedingResponse) },
                    { label: t('Overdue'), value: String(merchantSignals.overdue) },
                  ]}
                />
                <p className="muted small" style={{ marginTop: 8 }}>
                  {help}
                </p>
              </CardBody>
            </Card>
            <Card as="section" aria-label={t('Customer')}>
              <CardHeader title={t('Customer')} subtitle={t('The same e-mail across the whole platform')} level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: t('E-mail'), value: p.customerEmail },
                    { label: t('Payments'), value: p.customerEmail ? String(signals.customer.payments) : null },
                    { label: t('Chargebacks'), value: p.customerEmail ? String(signals.customer.chargebacks) : null },
                    { label: t('Merchants paid'), value: p.customerEmail ? String(signals.customer.merchants) : null },
                  ]}
                />
              </CardBody>
            </Card>
            <Card as="section" aria-label={t('Payment')}>
              <CardHeader title={t('Payment')} level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: t('Payment'), value: <span className="mono">{p.id}</span> },
                    { label: t('Amount'), value: `${money(p.amount, p.currency)} ${p.currency}` },
                    { label: t('Fee'), value: money(p.fee, p.currency) },
                    { label: t('Net'), value: money(p.net, p.currency) },
                    {
                      label: t('Method'),
                      value: <MethodCell method={p.method as PaymentMethod} brand={p.cardBrand as 'visa' | 'mastercard' | null} />,
                    },
                    { label: t('Description'), value: p.description },
                    { label: t('Paid'), value: formatDateTime(p.createdAt) },
                    { label: t('Status'), value: paymentStatusLabel(p.status) },
                  ]}
                />
              </CardBody>
            </Card>
          </aside>

          <div className="adm-detail-main stack">
            <Card as="section" aria-label={t('The chargeback')}>
              <CardHeader title={t('The chargeback')} level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: t('Status'), value: t(CB_STATUS_LABEL[c.status]) },
                    { label: t('Disputed amount'), value: `${money(c.amount, c.currency)} ${c.currency}` },
                    { label: t('Reason'), value: t(CB_REASON_LABEL[c.reason]) },
                    { label: t('Source'), value: t(CB_SOURCE_LABEL[c.source]) },
                    { label: t('Registered by'), value: c.registeredBy },
                    { label: t('Opened'), value: formatDateTime(c.openedAt) },
                    { label: t('Respond by'), value: formatDateTime(c.respondBy) },
                    { label: t('Decided'), value: c.resolvedAt ? formatDateTime(c.resolvedAt) : null },
                  ]}
                />
              </CardBody>
            </Card>

            <Card as="section" aria-label={t("The merchant's answer")}>
              <CardHeader title={t("The merchant's answer")} subtitle={t('Written by the merchant. Shown here as plain text.')} level={2} />
              <CardBody>
                {c.response ? (
                  <div className="stack stack-2">
                    <div className="row" style={{ gap: 8 }}>
                      <Badge tone={c.response.kind === 'contest' ? 'brand' : 'neutral'}>{t(CB_ANSWER_LABEL[c.response.kind])}</Badge>
                      <span className="muted small">
                        {c.response.respondedBy} · {formatDateTime(c.response.respondedAt)}
                      </span>
                    </div>
                    {c.response.text ? (
                      <p className="adm-answer" data-testid="merchant-answer">
                        {c.response.text}
                      </p>
                    ) : (
                      <p className="muted">{t('The merchant gave no explanation.')}</p>
                    )}
                  </div>
                ) : (
                  <p className="muted">{c.overdue ? t('No answer yet. The deadline has passed.') : t('No answer yet.')}</p>
                )}
              </CardBody>
            </Card>

            <Card as="section" aria-label={t('Timeline')}>
              <CardHeader
                title={t('Timeline')}
                subtitle={t('Everything that happened, oldest first. Internal notes are for staff only.')}
                level={2}
              />
              <CardBody>
                <ol className="adm-timeline">
                  {events.map((e) => (
                    <li key={e.id}>
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <span className="muted small nowrap">{formatDateTime(e.at)}</span>
                        {e.visibility === 'staff' && <Badge tone="neutral">{t('Internal')}</Badge>}
                      </div>
                      <div>{eventSentence(e, c.currency)}</div>
                      {e.note && <p className="adm-answer adm-note">{e.note}</p>}
                    </li>
                  ))}
                </ol>
              </CardBody>
            </Card>

            <Card as="section" aria-label={t('Actions')}>
              <CardHeader title={t('Actions')} level={2} />
              <CardBody>
                {mayManage ? (
                  <div className="stack stack-2">
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      {!decided && (
                        <Button variant="primary" onClick={() => setDialog('decision')}>
                          {t('Record the decision')}
                        </Button>
                      )}
                      <Button onClick={() => setDialog('note')}>{t('Add an internal note')}</Button>
                    </div>
                    <p className="muted small">
                      {decided
                        ? t('The decision is final. You can still add internal notes.')
                        : t(
                            'Record what the provider decided. Won returns the amount to the merchant; Lost keeps it debited. Each action asks for a fresh authenticator code.',
                          )}
                    </p>
                  </div>
                ) : (
                  <p className="muted">
                    {t('Your role can look at chargebacks but not change them. Ask a team member with “Manage chargebacks”.')}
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
        title={t('Record the decision')}
        description={t("Won returns the amount to the merchant's balance. Lost keeps it debited. This cannot be undone.")}
        confirmLabel={t('Record decision')}
        danger={outcome === 'lost'}
        successTitle={t('Decision recorded')}
        validate={() => {
          if (!outcome) {
            setOutcomeError(t('Choose the provider’s decision'));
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
          label={t("Provider's decision")}
          value={outcome}
          onChange={(e) => {
            setOutcome(e.target.value as 'won' | 'lost' | '');
            setOutcomeError(undefined);
          }}
          options={[
            { value: '', label: t('Choose…') },
            { value: 'won', label: t('Won: return {amount} to the merchant', { amount: money(c.amount, c.currency) }) },
            { value: 'lost', label: t('Lost: keep {amount} debited', { amount: money(c.amount, c.currency) }) },
          ]}
          error={outcomeError}
          required
        />
        <Textarea
          label={t('Internal note (optional)')}
          hint={t('Only staff can read this. The merchant never sees it.')}
          rows={3}
          maxLength={CHARGEBACK_LIMITS.noteMaxChars}
          value={decisionNote}
          onChange={(e) => setDecisionNote(e.target.value)}
        />
      </StaffActionDialog>

      <StaffActionDialog
        open={dialog === 'note'}
        onClose={closeDialog}
        title={t('Add an internal note')}
        description={t('Only staff can read this. The merchant never sees it.')}
        confirmLabel={t('Add note')}
        successTitle={t('Note added')}
        validate={() => {
          if (!note.trim()) {
            setNoteError(t('Write a note'));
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
          label={t('Note')}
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
