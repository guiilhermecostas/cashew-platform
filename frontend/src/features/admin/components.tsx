import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import type { AdminPendingDto, KycStatus, PayoutAccountStatus, PayoutStatus } from '@cashew/shared';
import { Link } from 'react-router-dom';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Icon,
  Input,
  Skeleton,
  Textarea,
  useToast,
  type Column,
} from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { t } from '../../i18n';
import { isApiError } from '../../lib/api';
import { useDebouncedCallback, useSubmit } from '../../lib/hooks';
import {
  KYC_LABEL,
  KYC_TONE,
  PAYOUT_LABEL,
  PENDING_FACE_LABEL,
  PENDING_FACE_TONE,
  PENDING_MFA_LABEL,
  PAYOUT_TONE,
  WITHDRAWAL_LABEL,
  WITHDRAWAL_TONE,
} from './labels';
import { useStaff } from './session';

export const KycBadge = ({ status }: { status: KycStatus }) => <Badge tone={KYC_TONE[status]}>{t(KYC_LABEL[status])}</Badge>;
/** What a Brazilian account still owes (face verification, authenticator): small text badges, nothing at all when nothing is pending. */
export function PendingBadges({ pending }: { pending: AdminPendingDto }) {
  if (!pending.face && !pending.mfa) return null;
  return (
    <>
      {pending.face && <Badge tone={PENDING_FACE_TONE[pending.face]}>{t(PENDING_FACE_LABEL[pending.face])}</Badge>}
      {pending.mfa && <Badge tone="warn">{t(PENDING_MFA_LABEL)}</Badge>}
    </>
  );
}
export const PayoutBadge = ({ status }: { status: PayoutAccountStatus }) => (
  <Badge tone={PAYOUT_TONE[status]}>{t(PAYOUT_LABEL[status])}</Badge>
);
export const WithdrawalBadge = ({ status }: { status: PayoutStatus }) => (
  <Badge tone={WITHDRAWAL_TONE[status]}>{t(WITHDRAWAL_LABEL[status])}</Badge>
);

/** A person: initials, then the name over the e-mail address. */
export function Person({ name, email }: { name: string; email: string | null }) {
  return (
    <div className="adm-person-cell">
      <Avatar name={name} src={null} />
      <div className="adm-cell">
        <span className="trunc">{name}</span>
        {email && <span className="muted small trunc">{email}</span>}
      </div>
    </div>
  );
}

export interface TileChip {
  tone: 'up' | 'down' | 'flat';
  text: string;
}

/**
 * A KPI tile, the same flat tile as the merchant dashboard's: the panel's own colour, a small label, a big number and a caption.
 * `to` adds an "Open queue" link (the caller leaves it out when the role cannot open the page); `emphasis` marks a queue that needs attention.
 */
export function KpiTile({
  label,
  value,
  caption,
  chip,
  loading,
  to,
  emphasis,
}: {
  label: string;
  value: string;
  caption: string;
  chip?: TileChip | string | undefined;
  loading?: boolean;
  to?: string | undefined;
  emphasis?: boolean;
}) {
  const c: TileChip | undefined = typeof chip === 'string' ? { tone: 'flat', text: chip } : chip;
  return (
    <article className={`card home-stat adm-tile${emphasis ? ' adm-tile-hot' : ''}`} aria-label={label} aria-busy={loading || undefined}>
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
      <div className="home-stat-value num">{loading ? <Skeleton width={72} height={26} /> : value}</div>
      <div className="home-stat-cap adm-tile-cap">
        <span>{loading ? <Skeleton width={110} height={12} /> : caption}</span>
        {to && (
          <Link to={to} className="adm-queue-link">
            {t('Open queue →')}
          </Link>
        )}
      </div>
    </article>
  );
}

/** Label / value pairs (a description list). Empty values show a dash. */
export function KeyValues({ items }: { items: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="adm-kv">
      {items.map((i) => (
        <div key={i.label}>
          <dt>{i.label}</dt>
          <dd>{i.value === null || i.value === undefined || i.value === '' ? '—' : i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

/**
 * The shared body of every cursor-paginated list: skeleton while loading, an error with retry, the empty state, the rows,
 * "Load more" and a polite live count. `rows` are every page loaded so far.
 */
export function PagedTable<T>({
  query,
  caption,
  noun,
  columns,
  rowKey,
  empty,
}: {
  query: UseInfiniteQueryResult<InfiniteData<Page<T>>>;
  caption: string;
  /** Plural noun for the count and the error text ("merchants"). */
  noun: string;
  columns: Array<Column<T>>;
  rowKey: (row: T) => string;
  empty: ReactNode;
}) {
  const rows = query.data?.pages.flatMap((p) => p.data) ?? [];
  if (query.isError && rows.length === 0)
    return (
      <ErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
        title={t('We could not load the {noun}', { noun: t(noun) })}
      />
    );
  const stale = query.isPlaceholderData;
  return (
    <div className="stack" aria-busy={query.isFetching && !query.isFetchingNextPage}>
      <div className={stale ? 'adm-results adm-stale' : 'adm-results'}>
        <DataTable
          caption={caption}
          columns={columns}
          rows={query.isPending ? undefined : rows}
          loading={query.isPending}
          rowKey={rowKey}
          empty={empty}
        />
      </div>
      {query.isError && (
        <ErrorState
          error={query.error}
          onRetry={() => void query.fetchNextPage()}
          title={t('We could not load more {noun}', { noun: t(noun) })}
        />
      )}
      <div className="row between wrap">
        <p className={rows.length > 0 ? 'muted small' : 'sr-only'} role="status" aria-live="polite" aria-atomic="true">
          {query.isPending
            ? ''
            : stale
              ? t('Updating…')
              : rows.length === 0
                ? t('No {noun}', { noun: t(noun) })
                : query.hasNextPage
                  ? t('{count} {noun} shown, more available', { count: rows.length, noun: t(noun) })
                  : t('{count} {noun} shown', { count: rows.length, noun: t(noun) })}
        </p>
        {rows.length > 0 && query.hasNextPage && (
          <Button
            onClick={() => void query.fetchNextPage()}
            loading={query.isFetchingNextPage}
            loadingLabel={t('Loading more {noun}', { noun: t(noun) })}
          >
            {t('Load more')}
          </Button>
        )}
      </div>
    </div>
  );
}

export const NothingFound = ({ what, filtered }: { what: string; filtered: boolean }) => (
  <EmptyState
    icon={null}
    title={filtered ? t('No {what} match your filters', { what: t(what) }) : t('No {what} yet', { what: t(what) })}
    description={filtered ? t('Try a different search or clear a filter.') : undefined}
  />
);

/** A search box that reports its value after a short pause in typing (never into the URL: what staff search for is personal data). */
export function SearchField({ label, placeholder, onChange }: { label: string; placeholder: string; onChange: (value: string) => void }) {
  const [text, setText] = useState('');
  const debounced = useDebouncedCallback((v: string) => onChange(v.trim()), 300);
  return (
    <Input
      label={label}
      hideLabel
      type="search"
      className="adm-search"
      placeholder={placeholder}
      autoComplete="off"
      spellCheck={false}
      maxLength={80}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        debounced.call(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          debounced.flush(text);
        }
      }}
    />
  );
}

export interface StaffActionDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** Asks for the reason the merchant will read (rejections). */
  reason?: {
    label: string;
    hint: string;
    /** What to say when it is empty (default: asks for a reason the merchant will read). */ missing?: string;
  };
  /** Fields of the action itself (a form), shown above the reason / code. They belong to the parent, which keeps their state. */
  children?: ReactNode;
  /** Checked first, before anything is sent: return false (after showing the problem next to the field) to keep the dialog open. */
  validate?: () => boolean;
  /** Runs the decision. A `recent_auth_required` answer reopens the code field and keeps the dialog open. */
  run: (reason: string) => Promise<void>;
  /** Called after success (refresh data, toast copy). */
  successTitle: string;
}

const CODE_PATTERN = /^\d{6}$/;

/**
 * One dialog for every decision: what will happen, an optional reason, and - while the step-up window is closed - a fresh authenticator
 * code. The code is checked first (POST /auth/reauth); only then is the decision sent. Nothing is sent twice (double-submit guard).
 */
export function StaffActionDialog({
  open,
  onClose,
  title,
  description,
  confirmLabel,
  danger,
  reason,
  children,
  validate,
  run,
  successTitle,
}: StaffActionDialogProps) {
  const { hasStepUp, reauth } = useStaff();
  const { toast } = useToast();
  const [text, setText] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [errors, setErrors] = useState<{ reason?: string; code?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNeedCode(!hasStepUp());
    } else {
      setText('');
      setCode('');
      setErrors({});
      setFailure(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- evaluated when the dialog opens only
  }, [open]);

  const [submit, pending] = useSubmit(async () => {
    setFailure(null);
    if (validate && !validate()) return;
    const next: typeof errors = {};
    const why = text.trim();
    if (reason && !why) next.reason = reason.missing ?? t('Give the merchant a reason');
    if (needCode && !CODE_PATTERN.test(code.trim())) next.code = t('Enter the 6-digit code from your authenticator app');
    setErrors(next);
    if (next.reason || next.code) return;
    try {
      if (needCode) {
        try {
          await reauth(code.trim());
        } catch (e) {
          setErrors({ code: isApiError(e) ? e.message : t('We could not check that code. Try again.') });
          setCode('');
          return;
        }
        setNeedCode(false);
      }
      await run(why);
      toast({ title: successTitle, tone: 'good' });
      onClose();
    } catch (e) {
      if (isApiError(e) && e.code === 'recent_auth_required') {
        setNeedCode(true);
        setCode('');
        setErrors({ code: t('Enter a new code from your authenticator app to continue') });
        return;
      }
      setFailure(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });

  return (
    <Dialog
      open={open}
      onClose={pending ? () => undefined : onClose}
      title={title}
      description={description}
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            type="submit"
            form="staff-action-form"
            loading={pending}
            loadingLabel={t('Working…')}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        id="staff-action-form"
        className="stack stack-3"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
      >
        {failure && (
          <Banner tone="bad" title={t('This was not saved')}>
            {failure}
          </Banner>
        )}
        {children}
        {reason && (
          <Textarea
            data-autofocus=""
            label={reason.label}
            hint={reason.hint}
            rows={3}
            maxLength={300}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setErrors((x) => ({ ...x, reason: undefined }));
            }}
            error={errors.reason}
            required
          />
        )}
        {needCode && (
          <Input
            {...(reason || children ? {} : { 'data-autofocus': '' })}
            label={t('Authenticator code')}
            hint={t('A decision needs a fresh code. If you just signed in, wait for the next one: a code cannot be used twice.')}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            className="control-code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
              setErrors((x) => ({ ...x, code: undefined }));
            }}
            error={errors.code}
            required
          />
        )}
      </form>
    </Dialog>
  );
}
