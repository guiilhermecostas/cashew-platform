import { useState } from 'react';
import type { PaymentDto } from '@cashew/shared';
import { Banner, Button, ConfirmDialog, CopyButton, Drawer, Skeleton, useToast } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { isApiError } from '../../lib/api';
import { formatDateTime, humanize, money } from '../../lib/format';
import { useAccess } from '../../lib/access';
import { usePayment, useRefundPayment } from './api';
import { StatusBadge } from './meta';
import { MethodCell } from './MethodLogo';

export interface PaymentDrawerProps {
  paymentId: string | null;
  /** Row already loaded in the list, shown while the details refresh. */
  preview?: PaymentDto | undefined;
  onClose: () => void;
}

/** A refund is only possible for succeeded payments made in the sandbox. */
export const canRefund = (p: Pick<PaymentDto, 'status' | 'mode'> & { method?: PaymentDto['method'] }) =>
  p.mode === 'test' && p.status === 'succeeded' && p.method !== 'mbway'; // MB WAY payments are not refundable through Cash.ew

export function PaymentDrawer({ paymentId, preview, onClose }: PaymentDrawerProps) {
  const open = !!paymentId;
  // While the confirm dialog is open, ESC / backdrop must only close that dialog, not the drawer behind it.
  const [confirming, setConfirming] = useState(false);
  const close = () => {
    if (!confirming) onClose();
  };
  return (
    <Drawer open={open} onClose={close} title="Payment details">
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
  const mayRefund = useAccess().can('payments:refund'); // seeing a payment is not the same as sending the money back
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
          <Banner tone="warn" title="Payment not found">
            It may belong to a different environment. Check the Test / Live switch.
          </Banner>
        ) : (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load this payment" />
        )}
        <Button onClick={onClose}>Close</Button>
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
        toast({ title: 'Payment refunded', description: `${money(p.amount, p.currency)} returned to the customer.`, tone: 'good' });
      },
      onError: (e) => {
        setConfirming(false);
        setRefundError(isApiError(e) ? e.message : 'The refund failed. Please try again.');
      },
    });
  };

  return (
    <div className="stack-5 stack">
      <div className="stack-2 stack">
        <div className="drawer-amount">{money(p.amount, p.currency)}</div>
        <div className="row wrap">
          <StatusBadge status={p.status} />
          <span className="muted small">{formatDateTime(p.createdAt)}</span>
        </div>
      </div>

      <div aria-live="polite">
        {refundError && (
          <Banner tone="bad" title="Refund not completed">
            {refundError}
          </Banner>
        )}
        {p.method === 'mbway' && p.status === 'succeeded' && (
          <Banner tone="info">
            MB WAY payments cannot be refunded here. The amount above is what you receive, before fees; the VAT is not part of it.
          </Banner>
        )}
        {p.status === 'refunded' && !refundError && (
          <Banner tone="info">This payment was refunded. The processing fee is not returned.</Banner>
        )}
      </div>

      <dl className="dl">
        <Row label="Payment ID">
          <span className="row">
            <code className="mono">{p.id}</code>
            <CopyButton value={p.id} label="Copy ID" />
          </span>
        </Row>
        <Row label="Amount">{money(p.amount, p.currency)}</Row>
        {p.customerTotal !== undefined && (
          <>
            <Row label="VAT paid by the customer">{money(p.vatAmount ?? 0, p.currency)}</Row>
            <Row label="Customer paid">{money(p.customerTotal, p.currency)}</Row>
          </>
        )}
        <Row label="Fee">{money(p.fee, p.currency)}</Row>
        <Row label="Net">{money(p.net, p.currency)}</Row>
        <Row label="Currency">{p.currency}</Row>
        <Row label="Method">
          <MethodCell method={p.method} brand={p.cardBrand} />
        </Row>
        <Row label="Customer">{p.customerEmail ?? <span className="muted">—</span>}</Row>
        <Row label="Description">{p.description ?? <span className="muted">—</span>}</Row>
        <Row label="Environment">{humanize(p.mode)}</Row>
        {p.failureCode && (
          <Row label="Failure code">
            <code className="mono">{p.failureCode}</code>
          </Row>
        )}
        <Row label="Created">{formatDateTime(p.createdAt)}</Row>
      </dl>

      {mayRefund && canRefund(p) && (
        <div className="row">
          <Button variant="danger" onClick={() => setConfirming(true)}>
            Refund payment
          </Button>
          <span className="muted small">Test payments only.</span>
        </div>
      )}

      <ConfirmDialog
        open={confirming}
        onClose={() => !refund.isPending && setConfirming(false)}
        onConfirm={doRefund}
        loading={refund.isPending}
        danger
        confirmLabel={`Refund ${money(p.amount, p.currency)}`}
        title="Refund this payment?"
        description={`The full ${money(p.amount, p.currency)} will be returned to the customer. The ${money(p.fee, p.currency)} processing fee is not refunded. This cannot be undone.`}
      />
    </div>
  );
}
