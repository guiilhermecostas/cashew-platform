import { useEffect, useRef, useState } from 'react';
import type { Mode } from '@cashew/shared';
import { Banner, Button, Dialog, Icon, useToast } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { t, tn } from '../../i18n';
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
        title: t('CSV downloaded'),
        description: capped
          ? t('The newest {n} payments were exported; narrow the filters to export the rest.', { n: formatNumber(rows.length) })
          : tn(rows.length, '{n} payment exported.', '{n} payments exported.'),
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
      title={t('Export payments to CSV')}
      description={
        mode === 'live'
          ? t(
              'Live payments, newest first. Amounts are in major units (12.34) and cells that spreadsheets could run as formulas are neutralised.',
            )
          : t(
              'Test payments, newest first. Amounts are in major units (12.34) and cells that spreadsheets could run as formulas are neutralised.',
            )
      }
      footer={
        <>
          <Button
            onClick={() => {
              abort.current?.abort();
              onClose();
            }}
          >
            {t('Cancel')}
          </Button>
          <Button
            variant="primary"
            onClick={() => void run()}
            loading={busy}
            loadingLabel={t('Preparing your file')}
            leftIcon={<Icon name="download" size={14} />}
          >
            {busy ? t('Preparing… {n}', { n: formatNumber(progress) }) : t('Download CSV')}
          </Button>
        </>
      }
    >
      <div className="stack stack-3">
        <div>
          <div className="field-label">{t('What is exported')}</div>
          {chips.length === 0 ? (
            <p className="muted">{t('All payments, no filters.')}</p>
          ) : (
            <ul className="export-filters" aria-label={t('Filters applied to the export')}>
              {chips.map((c) => (
                <li key={c.clears.join()}>{c.label}</li>
              ))}
            </ul>
          )}
          {total !== undefined && (
            <p className="muted small" data-testid="export-count">
              {tn(totalCapped ? 2 : total, '{count} matching payment.', '{count} matching payments.', {
                count: formatNumber(total) + (totalCapped ? '+' : ''),
              })}
            </p>
          )}
        </div>
        {willCut && (
          <Banner tone="warn" title={t('Only the newest {n} payments are exported', { n: formatNumber(PAYMENTS_EXPORT_MAX) })}>
            {t('Your filters match more. Narrow them, for example with a date range, and export again to get the rest.')}
          </Banner>
        )}
        {error != null && (
          <ErrorState error={error} onRetry={() => void run()} retrying={busy} title={t('We could not prepare the export')} />
        )}
      </div>
    </Dialog>
  );
}
