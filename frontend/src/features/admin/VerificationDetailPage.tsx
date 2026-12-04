import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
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
import { countryName } from '../../lib/countries';
import { msg, rich, t } from '../../i18n';
import { sharedText, sideLabel } from '../onboarding/sharedTexts';
import { ADMIN_KEY, approveVerification, approveVerificationWithoutFace, documentUrl, rejectVerification, useVerification } from './api';
import { FaceVerificationCard } from './FaceVerificationCard';
import { KeyValues, KycBadge, PayoutBadge, StaffActionDialog } from './components';
import { DOCUMENT_LABEL, MASKED_FIELDS, fieldLabel, formatBytes } from './labels';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';

/** The labels of the fields of the application, as `fieldLabel` words them (the key of a field is its camelCase name). */
const FIELD_LABEL: Record<string, string> = {
  legalFirstName: msg('Legal first name'),
  legalLastName: msg('Legal last name'),
  dateOfBirth: msg('Date of birth'),
  taxId: msg('Tax id'),
  addressLine1: msg('Address line1'),
  addressLine2: msg('Address line2'),
  city: msg('City'),
  state: msg('State'),
  postalCode: msg('Postal code'),
  legalName: msg('Legal name'),
  registrationNumber: msg('Registration number'),
  website: msg('Website'),
  representativeFirstName: msg('Representative first name'),
  representativeLastName: msg('Representative last name'),
  representativeTitle: msg('Representative title'),
  representativeDateOfBirth: msg('Representative date of birth'),
};
const detailLabel = (key: string): string => (FIELD_LABEL[key] ? t(FIELD_LABEL[key]) : fieldLabel(key));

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
        aria-label={t(shown ? 'Hide {field}' : 'Show {field}', { field: detailLabel(name).toLowerCase() })}
      >
        {shown ? t('Hide') : t('Show')}
      </button>
    </span>
  );
}

/** The name of the kind of document the merchant chose for a slot, in the language of the screen. */
const chosenLabel = (accepted: ReadonlyArray<{ kind: string; label: string }>, kind: string | null | undefined): string => {
  const label = accepted.find((k) => k.kind === kind)?.label;
  return label ? sharedText(label) : '';
};

export function VerificationDetailPage() {
  const { accountId = '' } = useParams();
  useAdminTitle(t('Verification'));
  const { can } = useStaff();
  const qc = useQueryClient();
  const q = useVerification(accountId);
  const [dialog, setDialog] = useState<'approve' | 'approve-no-face' | 'reject' | null>(null);
  const mayDecide = can('kyc:review');

  if (q.isPending) return <PageSpinner label={t('Loading the application…')} />;
  if (q.isError) {
    const missing = isApiError(q.error) && q.error.status === 404;
    return missing ? (
      <EmptyState
        icon={null}
        title={t('Application not found')}
        description={t('This account has no verification on file.')}
        action={
          <LinkButton to="/admin/verifications" variant="primary">
            {t('Back to verifications')}
          </LinkButton>
        }
      />
    ) : (
      <ErrorState
        error={q.error}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
        title={t('We could not load this application')}
      />
    );
  }
  const v = q.data;
  const pending = v.status === 'pending_review';
  const done = async () => {
    await qc.invalidateQueries({ queryKey: [ADMIN_KEY] });
  };
  const country = v.country ? countryName(v.country) : null;
  // The server refuses the approval too (409 face_required); the button says why instead of failing after the authenticator code.
  const faceMissing = v.face.required && v.face.status !== 'recorded';
  const showFace = v.face.required || v.face.status !== 'none' || v.country === 'BR';

  return (
    <>
      <PageHeader
        title={v.owner.name}
        subtitle={
          <>
            {t('Identity verification')} · <span className="mono">{v.accountId}</span>
          </>
        }
        actions={
          <>
            <KycBadge status={v.status} />
            <LinkButton to={`/admin/merchants/${encodeURIComponent(v.accountId)}`}>{t('Open merchant')}</LinkButton>
          </>
        }
      />
      <div className="stack">
        {pending && mayDecide && (
          <Banner
            tone="info"
            title={t('This application is waiting for a decision')}
            actions={
              <>
                <Button variant="danger" onClick={() => setDialog('reject')}>
                  {t('Reject')}
                </Button>
                {faceMissing && <Button onClick={() => setDialog('approve-no-face')}>{t('Approve without face verification')}</Button>}
                <Button
                  variant="primary"
                  disabled={faceMissing}
                  aria-describedby={faceMissing ? 'face-missing' : undefined}
                  onClick={() => setDialog('approve')}
                >
                  {t('Approve')}
                </Button>
              </>
            }
          >
            {t(
              'Approving unlocks live payments and approves the payout wallets added during verification. Each decision asks for a fresh authenticator code.',
            )}
            {faceMissing && (
              <p id="face-missing" className="small">
                {t('The face verification has not been recorded yet.')}{' '}
                {t('You can approve once the person has recorded the video, or reject now.')}
              </p>
            )}
          </Banner>
        )}
        {v.status === 'rejected' && v.rejectionReason && (
          <Banner tone="bad" title={t('Rejected')}>
            {t('The merchant was told: “{reason}”', { reason: v.rejectionReason })}
          </Banner>
        )}

        <div className="adm-detail">
          <aside className="adm-detail-aside stack" aria-label={t('Summary')}>
            <Card as="section" aria-label={t('Owner')}>
              <CardHeader title={t('Owner')} level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: t('Name'), value: v.ownerDetail.name },
                    { label: t('E-mail'), value: v.ownerDetail.email },
                    { label: t('Phone'), value: v.ownerDetail.phone },
                    { label: t('E-mail verified'), value: v.ownerDetail.emailVerified ? t('Yes') : t('No') },
                    { label: t('Two-step sign-in'), value: v.ownerDetail.mfaEnabled ? t('On') : t('Off') },
                    { label: t('Signed up'), value: formatDate(v.ownerDetail.createdAt) },
                  ]}
                />
              </CardBody>
            </Card>
            <Card as="section" aria-label={t('Application')}>
              <CardHeader title={t('Application')} subtitle={t('Shown to reviewers only. Opening this page is recorded.')} level={2} />
              <CardBody>
                <KeyValues
                  items={[
                    { label: t('Business type'), value: v.businessType ? t(humanize(v.businessType)) : null },
                    { label: t('Country'), value: country },
                    { label: t('Submitted'), value: v.submittedAt ? formatDateTime(v.submittedAt) : null },
                    { label: t('Reviewed'), value: v.reviewedAt ? formatDateTime(v.reviewedAt) : null },
                  ]}
                />
              </CardBody>
            </Card>
          </aside>
          <div className="adm-detail-main stack">
            <Card as="section" aria-label={t('Details')}>
              <CardHeader title={t('Details')} subtitle={t('Exactly what the merchant entered')} level={2} />
              <CardBody>
                {v.details && Object.keys(v.details).length > 0 ? (
                  <KeyValues
                    items={Object.entries(v.details).map(([k, value]) => ({
                      label: detailLabel(k),
                      value: <DetailValue name={k} value={value} />,
                    }))}
                  />
                ) : (
                  <p className="muted">{t('The merchant has not entered any details yet.')}</p>
                )}
              </CardBody>
            </Card>

            {showFace && <FaceVerificationCard accountId={v.accountId} face={v.face} mayResend={mayDecide && pending} />}

            <section aria-label={t('Documents')} className="stack stack-2">
              <h2 className="adm-h2">{t('Documents')}</h2>
              {v.documentChecklist.length > 0 && (
                <ul
                  className="adm-checklist"
                  aria-label={country ? t('Documents required in {country}', { country }) : t('Documents required in this country')}
                >
                  {v.documentChecklist.map((r) => (
                    <li key={r.slot}>
                      <Badge tone={r.satisfied ? 'good' : 'bad'} dot>
                        {r.satisfied ? t('Complete') : t('Missing')}
                      </Badge>{' '}
                      <b>{sharedText(r.label)}</b>
                      <span className="muted small">
                        {' · '}
                        {r.satisfied
                          ? chosenLabel(r.accepted, r.chosenKind) || t('uploaded before country rules')
                          : r.chosenKind && r.missingSides.length
                            ? t('{document}: missing {sides}', {
                                document: chosenLabel(r.accepted, r.chosenKind),
                                sides: r.missingSides.map((s) => sideLabel(s).toLowerCase()).join(', '),
                              })
                            : t('one of: {options}', { options: r.accepted.map((k) => sharedText(k.label)).join('; ') })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <DataTable
                caption={t('Uploaded documents')}
                columns={[
                  { key: 'type', header: t('Type'), cell: (d) => t(DOCUMENT_LABEL[d.type] ?? humanize(d.type)) },
                  {
                    key: 'kind',
                    header: t('Document'),
                    cell: (d) => (
                      <>
                        {d.kindLabel ? sharedText(d.kindLabel) : <span className="muted">{t('Not specified')}</span>}
                        {d.side && <span className="muted small"> · {sideLabel(d.side).toLowerCase()}</span>}
                        {!d.counts && (
                          <>
                            {' '}
                            <Badge tone="warn">{t('Other rules')}</Badge>
                          </>
                        )}
                      </>
                    ),
                  },
                  { key: 'name', header: t('File'), cell: (d) => <span className="trunc adm-file">{d.originalName}</span> },
                  { key: 'size', header: t('Size'), cell: (d) => formatBytes(d.sizeBytes) },
                  { key: 'at', header: t('Uploaded'), cell: (d) => <span className="nowrap">{formatDateTime(d.uploadedAt)}</span> },
                  {
                    key: 'dl',
                    header: <span className="sr-only">{t('Download')}</span>,
                    align: 'right',
                    cell: (d) => (
                      <a
                        className="btn btn-sm"
                        href={documentUrl(v.accountId, d.id)}
                        download
                        aria-label={t('Download {name}', { name: d.originalName })}
                        rel="noopener"
                      >
                        {t('Download')}
                      </a>
                    ),
                  },
                ]}
                rows={v.documents}
                rowKey={(d) => d.id}
                empty={<EmptyState icon={null} title={t('No documents uploaded')} />}
              />
              <p className="muted small">
                {t('Each download is recorded in the audit log. Files are decrypted only while they are sent.')}
              </p>
            </section>

            <section aria-label={t('Payout wallets')} className="stack stack-2">
              <h2 className="adm-h2">{t('Payout wallets')}</h2>
              <DataTable
                caption={t('Payout wallets added during verification')}
                columns={[
                  { key: 'name', header: t('Wallet'), cell: (a) => a.name },
                  { key: 'label', header: t('Address'), cell: (a) => <span className="mono">{a.label}</span> },
                  { key: 'status', header: t('Status'), cell: (a) => <PayoutBadge status={a.status} /> },
                ]}
                rows={v.payoutAccounts}
                rowKey={(a) => a.id}
                empty={<EmptyState icon={null} title="No payout wallets" />}
              />
              <p className="muted small">
                {rich(
                  'Full wallet addresses are never shown here, only the masked address. Payout wallets are managed in <link>Payout wallets</link>.',
                  { link: (c) => <Link to="/admin/payout-accounts">{c}</Link> },
                )}
              </p>
            </section>
          </div>
        </div>
      </div>

      <StaffActionDialog
        open={dialog === 'approve'}
        onClose={() => setDialog(null)}
        title={t('Approve this verification?')}
        description={t(
          '{name} will be able to accept live payments, and the payout wallets added during verification are approved with it.',
          { name: v.owner.name },
        )}
        confirmLabel={t('Approve verification')}
        successTitle={t('Verification approved')}
        run={async () => {
          await approveVerification(v.accountId);
          await done();
        }}
      />
      <StaffActionDialog
        open={dialog === 'approve-no-face'}
        onClose={() => setDialog(null)}
        title={t('Approve without the face verification?')}
        description={t(
          '{name} will be able to accept live payments without the face recording, and the payout wallets added during verification are approved with it. Your reason is kept in the audit log.',
          { name: v.owner.name },
        )}
        confirmLabel={t('Approve without face verification')}
        reason={{
          label: t('Reason'),
          hint: t(
            'Why the face verification is not needed. It stays in the audit log and is never shown to the merchant (300 characters at most).',
          ),
        }}
        successTitle={t('Verification approved')}
        run={async (reason) => {
          await approveVerificationWithoutFace(v.accountId, reason);
          await done();
        }}
      />
      <StaffActionDialog
        open={dialog === 'reject'}
        onClose={() => setDialog(null)}
        title={t('Reject this verification?')}
        description={t('The merchant is e-mailed the reason and can correct the application and submit it again.')}
        confirmLabel={t('Reject verification')}
        danger
        reason={{
          label: t('Reason'),
          hint: t('The merchant reads this. Keep it factual and free of internal notes (300 characters at most).'),
        }}
        successTitle={t('Verification rejected')}
        run={async (reason) => {
          await rejectVerification(v.accountId, reason);
          await done();
        }}
      />
    </>
  );
}
