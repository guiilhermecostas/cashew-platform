import { useEffect, useRef, useState } from 'react';
import type { Mode } from '@cashew/shared';
import { Banner, Button, Dialog, Icon, useToast } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatNumber } from '../../lib/format';
import { PAYMENTS_EXPORT_MAX, fetchPaymentsForExport } from './api';
import { downloadCsv, paymentsToCsv } from './csv';
import { filterChips, hasActiveFilters, type PaymentFilters } from './filters';

export interface ExportDialogProps {
  open: boolean;
  onClose: () => void;
  mode: Mode;
  filters: PaymentFilters;
  /** Matches reported by the list (exact up to a cap): only used to warn BEFORE the download that the export will be cut. */
  total?: number | undefined;
  totalCapped?: boolean | undefined;
}

/**
 * CSV export of exactly what the list shows: same mode, same filters, every page (newest first) up to PAYMENTS_EXPORT_MAX rows.
 * The filters are spelled out before the download, and a cut is announced both here and in the answer to the click.
 */
export function ExportDialog({ open, onClose, mode, filters, total, totalCapped }: ExportDialogProps) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setProgress(0);
    return () => abort.current?.abort();
  }, [open]);

  const filtered = hasActiveFilters(filters);
  const chips = filterChips(filters);
  const willCut = totalCapped === true || (total !== undefined && total > PAYMENTS_EXPORT_MAX);

  const run = async () => {
    if (busy) return;
    const ctl = new AbortController();
    abort.current = ctl;
    setBusy(true);
    setError(null);
    setProgress(0);
    try {
      const { rows, capped } = await fetchPaymentsForExport(mode, filters, { signal: ctl.signal, onProgress: setProgress });
      downloadCsv(
        `cashew-payments-${mode}${filtered ? '-filtered' : ''}-${new Date().toISOString().slice(0, 10)}.csv`,
        paymentsToCsv(rows),
      );
      toast({
        title: 'CSV downloaded',
        description: capped
          ? `The newest ${formatNumber(rows.length)} payments were exported; narrow the filters to export the rest.`
          : `${formatNumber(rows.length)} payment${rows.length === 1 ? '' : 's'} exported.`,
        tone: 'good',
      });
      onClose();
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        abort.current?.abort();
        onClose();
      }}
      title="Export payments to CSV"
      description={`${mode === 'live' ? 'Live' : 'Test'} payments, newest first. Amounts are in major units (12.34) and cells that spreadsheets could run as formulas are neutralised.`}
      footer={
        <>
          <Button
            onClick={() => {
              abort.current?.abort();
              onClose();
            }}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void run()}
            loading={busy}
            loadingLabel="Preparing your file"
            leftIcon={<Icon name="download" size={14} />}
          >
            {busy ? `Preparing… ${formatNumber(progress)}` : 'Download CSV'}
          </Button>
        </>
      }
    >
      <div className="stack stack-3">
        <div>
          <div className="field-label">What is exported</div>
          {chips.length === 0 ? (
            <p className="muted">All payments, no filters.</p>
          ) : (
            <ul className="export-filters" aria-label="Filters applied to the export">
              {chips.map((c) => (
                <li key={c.clears.join()}>{c.label}</li>
              ))}
            </ul>
          )}
          {total !== undefined && (
            <p className="muted small" data-testid="export-count">
              {formatNumber(total)}
              {totalCapped ? '+' : ''} matching payment{total === 1 && !totalCapped ? '' : 's'}.
            </p>
          )}
        </div>
        {willCut && (
          <Banner tone="warn" title={`Only the newest ${formatNumber(PAYMENTS_EXPORT_MAX)} payments are exported`}>
            Your filters match more. Narrow them, for example with a date range, and export again to get the rest.
          </Banner>
        )}
        {error != null && <ErrorState error={error} onRetry={() => void run()} retrying={busy} title="We could not prepare the export" />}
      </div>
    </Dialog>
  );
}
