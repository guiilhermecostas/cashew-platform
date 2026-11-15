import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { COUNTRIES, SIDE_LABEL } from '@cashew/shared';
import {
  Badge,
  Banner,
  Button,
  Card,
  CardBody,
  CardHeader,
  DataTable,
  EmptyState,
  LinkButton,
  PageHeader,
  PageSpinner,
} from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { isApiError } from '../../lib/api';
import { formatDate, formatDateTime, humanize } from '../../lib/format';
import { ADMIN_KEY, approveVerification, documentUrl, rejectVerification, useVerification } from './api';
import { KeyValues, KycBadge, PayoutBadge, StaffActionDialog } from './components';
import { DOCUMENT_LABEL, MASKED_FIELDS, fieldLabel, formatBytes } from './labels';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';

/** A value of the application. Numbers that identify a person or a company stay masked until the reviewer asks to see them. */
function DetailValue({ name, value }: { name: string; value: string }) {
  const [shown, setShown] = useState(false);
  if (!MASKED_FIELDS.has(name)) return <>{value}</>;
  return (
    <span className="row">
      <span className="mono">{shown ? value : '•'.repeat(Math.min(Math.max(value.length, 6), 14))}</span>
      <button
        type="button"
        className="link-btn"
        aria-pressed={shown}
        onClick={() => setShown((s) => !s)}
        aria-label={`${shown ? 'Hide' : 'Show'} ${fieldLabel(name).toLowerCase()}`}
      >
        {shown ? 'Hide' : 'Show'}
      </button>
    </span>
  );
}

export function VerificationDetailPage() {
  const { accountId = '' } = useParams();
  useAdminTitle('Verification');
  const { can } = useStaff();
  const qc = useQueryClient();
  const q = useVerification(accountId);
  const [dialog, setDialog] = useState<'approve' | 'reject' | null>(null);
  const mayDecide = can('kyc:review');

  if (q.isPending) return <PageSpinner label="Loading the application…" />;
  if (q.isError) {
    const missing = isApiError(q.error) && q.error.status === 404;
    return missing ? (
      <EmptyState
        icon={null}
        title="Application not found"
        description="This account has no verification on file."
        action={
          <LinkButton to="/admin/verifications" variant="primary">
            Back to verifications
          </LinkButton>
        }
      />
    ) : (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load this application" />
    );
  }
  const v = q.data;
  const pending = v.status === 'pending_review';
  const done = async () => {
    await qc.invalidateQueries({ queryKey: [ADMIN_KEY] });
  };
  const country = v.country ? ((COUNTRIES as Record<string, string>)[v.country] ?? v.country) : null;

  return (
    <>
      <PageHeader
        title={v.owner.name}
        subtitle={
          <>
            Identity verification · <span className="mono">{v.accountId}</span>
          </>
        }
        actions={
          <>
            <KycBadge status={v.status} />
            <LinkButton to={`/admin/merchants/${encodeURIComponent(v.accountId)}`}>Open merchant</LinkButton>
          </>
        }
      />
      <div className="stack">
        {pending && mayDecide && (
          <Banner
            tone="info"
            title="This application is waiting for a decision"
            actions={
              <>
                <Button variant="danger" onClick={() => setDialog('reject')}>
                  Reject
                </Button>
                <Button variant="primary" onClick={() => setDialog('approve')}>
                  Approve
                </Button>
              </>
            }
          >
            Approving unlocks live payments and approves the payout wallets added during verification. Each decision asks for a fresh
            authenticator code.
          </Banner>
        )}
        {v.status === 'rejected' && v.rejectionReason && (
          <Banner tone="bad" title="Rejected">
            The merchant was told: “{v.rejectionReason}”
          </Banner>
        )}

        <div className="adm-detail">
          <aside className="adm-detail-aside stack" aria-label="Summary">
            <Card as="section" aria-label="Owner">
              <CardHeader title="Owner" level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: 'Name', value: v.ownerDetail.name },
                    { label: 'E-mail', value: v.ownerDetail.email },
                    { label: 'Phone', value: v.ownerDetail.phone },
                    { label: 'E-mail verified', value: v.ownerDetail.emailVerified ? 'Yes' : 'No' },
                    { label: 'Two-step sign-in', value: v.ownerDetail.mfaEnabled ? 'On' : 'Off' },
                    { label: 'Signed up', value: formatDate(v.ownerDetail.createdAt) },
                  ]}
                />
              </CardBody>
            </Card>
            <Card as="section" aria-label="Application">
              <CardHeader title="Application" subtitle="Shown to reviewers only. Opening this page is recorded." level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: 'Business type', value: v.businessType ? humanize(v.businessType) : null },
                    { label: 'Country', value: country },
                    { label: 'Submitted', value: v.submittedAt ? formatDateTime(v.submittedAt) : null },
                    { label: 'Reviewed', value: v.reviewedAt ? formatDateTime(v.reviewedAt) : null },
                  ]}
                />
              </CardBody>
            </Card>
          </aside>
          <div className="adm-detail-main stack">
            <Card as="section" aria-label="Details">
              <CardHeader title="Details" subtitle="Exactly what the merchant entered" level={2} />
              <CardBody>
                {v.details && Object.keys(v.details).length > 0 ? (
                  <KeyValues
                    items={Object.entries(v.details).map(([k, value]) => ({
                      label: fieldLabel(k),
                      value: <DetailValue name={k} value={value} />,
                    }))}
                  />
                ) : (
                  <p className="muted">The merchant has not entered any details yet.</p>
                )}
              </CardBody>
            </Card>

            <section aria-label="Documents" className="stack stack-2">
              <h2 className="adm-h2">Documents</h2>
              {v.documentChecklist.length > 0 && (
                <ul className="adm-checklist" aria-label={`Documents required in ${country ?? 'this country'}`}>
                  {v.documentChecklist.map((r) => (
                    <li key={r.slot}>
                      <Badge tone={r.satisfied ? 'good' : 'bad'} dot>
                        {r.satisfied ? 'Complete' : 'Missing'}
                      </Badge>{' '}
                      <b>{r.label}</b>
                      <span className="muted small">
                        {' · '}
                        {r.satisfied
                          ? (r.accepted.find((k) => k.kind === r.chosenKind)?.label ?? 'uploaded before country rules')
                          : r.chosenKind && r.missingSides.length
                            ? `${r.accepted.find((k) => k.kind === r.chosenKind)?.label}: missing ${r.missingSides.map((s) => SIDE_LABEL[s].toLowerCase()).join(', ')}`
                            : `one of: ${r.accepted.map((k) => k.label).join('; ')}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <DataTable
                caption="Uploaded documents"
                columns={[
                  { key: 'type', header: 'Type', cell: (d) => DOCUMENT_LABEL[d.type] ?? humanize(d.type) },
                  {
                    key: 'kind',
                    header: 'Document',
                    cell: (d) => (
                      <>
                        {d.kindLabel ?? <span className="muted">Not specified</span>}
                        {d.side && <span className="muted small"> · {SIDE_LABEL[d.side].toLowerCase()}</span>}
                        {!d.counts && (
                          <>
                            {' '}
                            <Badge tone="warn">Other rules</Badge>
                          </>
                        )}
                      </>
                    ),
                  },
                  { key: 'name', header: 'File', cell: (d) => <span className="trunc adm-file">{d.originalName}</span> },
                  { key: 'size', header: 'Size', cell: (d) => formatBytes(d.sizeBytes) },
                  { key: 'at', header: 'Uploaded', cell: (d) => <span className="nowrap">{formatDateTime(d.uploadedAt)}</span> },
                  {
                    key: 'dl',
                    header: <span className="sr-only">Download</span>,
                    align: 'right',
                    cell: (d) => (
                      <a
                        className="btn btn-sm"
                        href={documentUrl(v.accountId, d.id)}
                        download
                        aria-label={`Download ${d.originalName}`}
                        rel="noopener"
                      >
                        Download
                      </a>
                    ),
                  },
                ]}
                rows={v.documents}
                rowKey={(d) => d.id}
                empty={<EmptyState icon={null} title="No documents uploaded" />}
              />
              <p className="muted small">Each download is recorded in the audit log. Files are decrypted only while they are sent.</p>
            </section>

            <section aria-label="Payout wallets" className="stack stack-2">
              <h2 className="adm-h2">Payout wallets</h2>
              <DataTable
                caption="Payout wallets added during verification"
                columns={[
                  { key: 'name', header: 'Wallet', cell: (a) => a.name },
                  { key: 'label', header: 'Address', cell: (a) => <span className="mono">{a.label}</span> },
                  { key: 'status', header: 'Status', cell: (a) => <PayoutBadge status={a.status} /> },
                ]}
                rows={v.payoutAccounts}
                rowKey={(a) => a.id}
                empty={<EmptyState icon={null} title="No payout wallets" />}
              />
              <p className="muted small">
                Full wallet addresses are never shown here, only the masked address. Payout wallets are managed in{' '}
                <Link to="/admin/payout-accounts">Payout wallets</Link>.
              </p>
            </section>
          </div>
        </div>
      </div>

      <StaffActionDialog
        open={dialog === 'approve'}
        onClose={() => setDialog(null)}
        title="Approve this verification?"
        description={`${v.owner.name} will be able to accept live payments, and the payout wallets added during verification are approved with it.`}
        confirmLabel="Approve verification"
        successTitle="Verification approved"
        run={async () => {
          await approveVerification(v.accountId);
          await done();
        }}
      />
      <StaffActionDialog
        open={dialog === 'reject'}
        onClose={() => setDialog(null)}
        title="Reject this verification?"
        description="The merchant is e-mailed the reason and can correct the application and submit it again."
        confirmLabel="Reject verification"
        danger
        reason={{ label: 'Reason', hint: 'The merchant reads this. Keep it factual and free of internal notes (300 characters at most).' }}
        successTitle="Verification rejected"
        run={async (reason) => {
          await rejectVerification(v.accountId, reason);
          await done();
        }}
      />
    </>
  );
}
