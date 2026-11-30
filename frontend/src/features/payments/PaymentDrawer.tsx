import { useState } from 'react';
import type { PaymentDto } from '@cashew/shared';
import { Banner, Button, ConfirmDialog, CopyButton, Drawer, Skeleton, useToast } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { isApiError } from '../../lib/api';
import { t } from '../../i18n';
import { formatDateTime, money } from '../../lib/format';
import { useAccess } from '../../lib/access';
import { SimulateChargebackDialog } from '../chargebacks/SimulateChargebackDialog';
import { usePayment, useRefundPayment } from './api';
import { StatusBadge } from './meta';
import { PixStatusBadge } from './pixMeta';
import { MethodCell } from './MethodLogo';

export interface PaymentDrawerProps {
  paymentId: string | null;
  /** Row already loaded in the list, shown while the details refresh. */
  preview?: PaymentDto | undefined;
  onClose: () => void;
}

/**
 * A refund from here is possible for succeeded payments made in the sandbox. MB WAY payments are not refundable through Cash.ew. A Pix payment can be
 * refunded (in full, in either mode) while it is `paid`: once the request is made it is `refund_requested` and waits for the bank.
 */
export const canRefund = (
  p: Pick<PaymentDto, 'status' | 'mode'> & { method?: PaymentDto['method']; pixStatus?: PaymentDto['pixStatus'] },
) =>
  p.method === 'pix'
    ? p.status === 'succeeded' && p.pixStatus === 'paid'
    : p.mode === 'test' && p.status === 'succeeded' && p.method !== 'mbway';

/** The states of a Pix payment the payment status alone does not say. */
const showPixBadge = (p: Pick<PaymentDto, 'method' | 'pixStatus'>) =>
  p.method === 'pix' && (p.pixStatus === 'med' || p.pixStatus === 'refund_requested');

export function PaymentDrawer({ paymentId, preview, onClose }: PaymentDrawerProps) {
  const open = !!paymentId;
  // While the confirm dialog is open, ESC / backdrop must only close that dialog, not the drawer behind it.
  const [confirming, setConfirming] = useState(false);
  const close = () => {
    if (!confirming) onClose();
  };
  return (
    <Drawer open={open} onClose={close} title={t('Payment details')}>
      {paymentId && (
        <DrawerBody
          key={paymentId}
          id={paymentId}
          preview={preview}
          onClose={onClose}
          confirming={confirming}
          setConfirming={setConfirming}
        />
      )}
    </Drawer>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="dl-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

interface BodyProps {
  id: string;
  preview: PaymentDto | undefined;
  onClose: () => void;
  confirming: boolean;
  setConfirming: (v: boolean) => void;
}

function DrawerBody({ id, preview, onClose, confirming, setConfirming }: BodyProps) {
  const { can } = useAccess();
  const mayRefund = can('payments:refund'); // seeing a payment is not the same as sending the money back
  const maySimulate = can('chargebacks:respond'); // a test chargeback, to try answering one
  const [simulating, setSimulating] = useState(false);
  const q = usePayment(id, preview);
  const refund = useRefundPayment();
  const { toast } = useToast();
  const [refundError, setRefundError] = useState<string>();
  const p = q.data;

  if (q.isError && !p) {
    const missing = isApiError(q.error) && q.error.status === 404;
    return (
      <div className="stack">
        {missing ? (
          <Banner tone="warn" title={t('Payment not found')}>
            {t('It may belong to a different environment. Check the Test / Live switch.')}
          </Banner>
        ) : (
          <ErrorState
            error={q.error}
            onRetry={() => void q.refetch()}
            retrying={q.isFetching}
            title={t('We could not load this payment')}
          />
        )}
        <Button onClick={onClose}>{t('Close')}</Button>
      </div>
    );
  }
  if (!p)
    return (
      <div className="stack" aria-busy="true">
        <Skeleton width="50%" height={28} />
        <Skeleton height={16} />
        <Skeleton height={16} />
        <Skeleton height={16} />
      </div>
    );

  const doRefund = () => {
    setRefundError(undefined);
    refund.mutate(p.id, {
      onSuccess: () => {
        setConfirming(false);
        toast(
          p.method === 'pix'
            ? {
                title: t('Refund requested'),
                description: t('The bank is processing the refund of {amount}. The payment shows as refunded once it is confirmed.', {
                  amount: money(p.amount, p.currency),
                }),
                tone: 'good',
              }
            : {
                title: t('Payment refunded'),
                description: t('{amount} returned to the customer.', { amount: money(p.amount, p.currency) }),
                tone: 'good',
              },
        );
      },
      onError: (e) => {
        setConfirming(false);
        setRefundError(isApiError(e) ? e.message : t('The refund failed. Please try again.'));
      },
    });
  };

  return (
    <div className="stack-5 stack">
      <div className="stack-2 stack">
        <div className="drawer-amount">{money(p.amount, p.currency)}</div>
        <div className="row wrap">
          <StatusBadge status={p.status} />
          {showPixBadge(p) && p.pixStatus && <PixStatusBadge status={p.pixStatus} />}
          <span className="muted small">{formatDateTime(p.createdAt)}</span>
        </div>
      </div>

      <div aria-live="polite">
        {refundError && (
          <Banner tone="bad" title={t('Refund not completed')}>
            {refundError}
          </Banner>
        )}
        {p.method === 'mbway' && p.status === 'succeeded' && (
          <Banner tone="info">
            {t('MB WAY payments cannot be refunded here. The amount above is what you receive, before fees; the VAT is not part of it.')}
          </Banner>
        )}
        {p.method === 'pix' && p.pixStatus === 'refund_requested' && (
          <Banner tone="info" title={t('Refund requested')}>
            {t('The whole amount is being returned to the customer through Pix. It stays in your balance until the bank confirms it.')}
          </Banner>
        )}
        {p.method === 'pix' && p.pixStatus === 'med' && (
          <Banner tone="warn" title={t('Returned by the customer’s bank (MED)')}>
            {t(
              'The customer’s bank took this payment back through the MED. A chargeback was opened for it: answer it in Chargebacks. The amount was debited from your balance.',
            )}
          </Banner>
        )}
        {p.status === 'refunded' && !refundError && (
          <Banner tone="info">{t('This payment was refunded. The processing fee is not returned.')}</Banner>
        )}
      </div>

      <dl className="dl">
        <Row label={t('Payment ID')}>
          <span className="row">
            <code className="mono">{p.id}</code>
            <CopyButton value={p.id} label={t('Copy ID')} />
          </span>
        </Row>
        <Row label={t('Amount')}>{money(p.amount, p.currency)}</Row>
        {p.customerTotal !== undefined && (
          <>
            <Row label={t('VAT paid by the customer')}>{money(p.vatAmount ?? 0, p.currency)}</Row>
            <Row label={t('Customer paid')}>{money(p.customerTotal, p.currency)}</Row>
          </>
        )}
        <Row label={t('Fee')}>{money(p.fee, p.currency)}</Row>
        <Row label={t('Net')}>{money(p.net, p.currency)}</Row>
        <Row label={t('Currency')}>{p.currency}</Row>
        <Row label={t('Method')}>
          <MethodCell method={p.method} brand={p.cardBrand} />
        </Row>
        {p.method === 'pix' && p.pixStatus && (
          <Row label={t('Pix status')}>
            <PixStatusBadge status={p.pixStatus} />
          </Row>
        )}
        <Row label={t('Customer')}>{p.customerEmail ?? <span className="muted">—</span>}</Row>
        <Row label={t('Description')}>{p.description ?? <span className="muted">—</span>}</Row>
        <Row label={t('Environment')}>{p.mode === 'live' ? t('Live') : t('Test')}</Row>
        {p.failureCode && (
          <Row label={t('Failure code')}>
            <code className="mono">{p.failureCode}</code>
          </Row>
        )}
        <Row label={t('Created')}>{formatDateTime(p.createdAt)}</Row>
      </dl>

      {mayRefund && canRefund(p) && (
        <div className="row">
          <Button variant="danger" onClick={() => setConfirming(true)}>
            {t('Refund payment')}
          </Button>
          <span className="muted small">
            {p.method === 'pix' ? t('Whole amount only. The bank confirms it a few minutes later.') : t('Test payments only.')}
          </span>
        </div>
      )}

      {maySimulate && p.mode === 'test' && p.status === 'succeeded' && (
        <div className="row">
          <Button onClick={() => setSimulating(true)}>{t('Simulate a chargeback')}</Button>
          <span className="muted small">{t('Test payments only.')}</span>
        </div>
      )}
      {maySimulate && <SimulateChargebackDialog payment={p} open={simulating} onClose={() => setSimulating(false)} />}

      <ConfirmDialog
        open={confirming}
        onClose={() => !refund.isPending && setConfirming(false)}
        onConfirm={doRefund}
        loading={refund.isPending}
        danger
        confirmLabel={
          p.method === 'pix'
            ? t('Request refund of {amount}', { amount: money(p.amount, p.currency) })
            : t('Refund {amount}', { amount: money(p.amount, p.currency) })
        }
        title={t('Refund this payment?')}
        description={
          p.method === 'pix'
            ? t(
                'The full {amount} will be returned to the customer through Pix. The bank processes it and confirms it a few minutes later; until then the payment shows “Refund requested”. A Pix payment can only be refunded in full. The {fee} processing fee is not refunded. This cannot be undone.',
                { amount: money(p.amount, p.currency), fee: money(p.fee, p.currency) },
              )
            : t('The full {amount} will be returned to the customer. The {fee} processing fee is not refunded. This cannot be undone.', {
                amount: money(p.amount, p.currency),
                fee: money(p.fee, p.currency),
              })
        }
      />
    </div>
  );
}
