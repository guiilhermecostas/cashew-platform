import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { NOTIFICATION_KINDS, NotificationComposeSchema, type AdminNotificationDto, type NotificationKind } from '@cashew/shared';
import { Badge, Button, Card, CardBody, CardHeader, Input, PageHeader, Select, Textarea, useToast, type Column } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatDateTime, formatNumber } from '../../lib/format';
import { rich, t, tc } from '../../i18n';
import {
  NOTIFICATIONS_ADMIN_KEY,
  countNotificationAudience,
  createNotification,
  deleteNotification,
  sendNotification,
  updateNotification,
  useAdminNotifications,
} from './engagementApi';
import { AudiencePicker, EMPTY_AUDIENCE, audienceToForm, toAudience, type AudienceForm } from './AudiencePicker';
import { NothingFound, PagedTable, StaffActionDialog } from './components';
import { useAdminTitle } from './hooks';
import './engagement.css';

interface Form {
  id: string | null;
  title: string;
  body: string;
  kind: NotificationKind;
  link: string;
  expires: string; // datetime-local
  audience: AudienceForm;
}
const BLANK: Form = { id: null, title: '', body: '', kind: 'info', link: '', expires: '', audience: EMPTY_AUDIENCE };

const toForm = (n: AdminNotificationDto): Form => ({
  id: n.id,
  title: n.title,
  body: n.body,
  kind: n.kind,
  link: n.link ?? '',
  expires: n.expiresAt ? n.expiresAt.slice(0, 16) : '',
  audience: audienceToForm(n.audience),
});

const STATUS_TONE = { draft: 'neutral', sent: 'good', deleted: 'bad' } as const;
const statusLabel = (s: AdminNotificationDto['status']): string =>
  ({ draft: tc('notification status', 'Draft'), sent: tc('notification status', 'Sent'), deleted: tc('notification status', 'Deleted') })[
    s
  ];
const kindLabel = (k: NotificationKind): string =>
  ({ info: t('Info'), success: t('Success'), warning: t('Warning'), important: t('Important') })[k];

/**
 * In-app notifications (ADR-0020): write one, see exactly how it will look in the merchant's bell, choose who gets it with a live count, and send it.
 * Sending needs the step-up and the exact recipient count; what was sent stays in the history (it can be taken down, not edited).
 */
export function NotificationsPage() {
  useAdminTitle(t('Notifications'));
  const qc = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState<Form>(BLANK);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [count, setCount] = useState<number | null | 'error'>(null);
  const [sending, setSending] = useState(false);
  const [removing, setRemoving] = useState<AdminNotificationDto | null>(null);
  const history = useAdminNotifications();

  const audience = useMemo(() => toAudience(form.audience), [form.audience]);
  useEffect(() => {
    if (!audience.ok) {
      setCount(null);
      return;
    }
    setCount(null);
    const timer = setTimeout(() => {
      countNotificationAudience(audience.audience)
        .then((r) => setCount(r.count))
        .catch(() => setCount('error'));
    }, 300);
    return () => clearTimeout(timer);
  }, [audience]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: '' }));
  };

  /** The compose form as the API body, or the problems to show next to the fields. */
  const validate = () => {
    if (!audience.ok) {
      setErrors({ audience: audience.error });
      return null;
    }
    const parsed = NotificationComposeSchema.safeParse({
      title: form.title,
      body: form.body,
      kind: form.kind,
      link: form.link.trim() || null,
      expiresAt: form.expires ? new Date(form.expires).toISOString() : null,
      audience: audience.audience,
    });
    if (!parsed.success) {
      const e: Record<string, string> = {};
      for (const i of parsed.error.issues) e[String(i.path[0] ?? '_')] ??= i.message;
      setErrors(e);
      return null;
    }
    setErrors({});
    return parsed.data;
  };

  const saveDraft = async () => {
    const body = validate();
    if (!body) return null;
    try {
      const saved = form.id ? await updateNotification(form.id, body) : await createNotification(body);
      setForm((f) => ({ ...f, id: saved.id }));
      await qc.invalidateQueries({ queryKey: NOTIFICATIONS_ADMIN_KEY });
      return saved;
    } catch (e) {
      setErrors({ _: isApiError(e) ? e.message : t('We could not save the draft.') });
      return null;
    }
  };

  const shown = typeof count === 'number' ? formatNumber(count) : '…';
  const kinds = NOTIFICATION_KINDS.map((k) => ({ value: k, label: kindLabel(k) }));
  const preview = (
    <div className={`notif-item is-unread`} aria-label={t('Preview in the bell')}>
      <span className={`notif-dot notif-${form.kind}`} aria-hidden="true" />
      <span className="notif-text">
        <span className="notif-title">{form.title || t('Title')}</span>
        <span className="notif-body">{form.body || t('The text of the notification.')}</span>
        <span className="notif-time">{t('just now')}</span>
      </span>
    </div>
  );

  const columns: Array<Column<AdminNotificationDto>> = [
    { key: 'title', header: t('Notification'), cell: (n) => <span className="clip">{n.title}</span> },
    { key: 'status', header: t('Status'), cell: (n) => <Badge tone={STATUS_TONE[n.status]}>{statusLabel(n.status)}</Badge> },
    {
      key: 'recipients',
      header: t('Recipients'),
      cell: (n) =>
        n.status === 'sent'
          ? t('{count} · {percent}% read', {
              count: formatNumber(n.recipients),
              percent: n.recipients ? Math.round((n.read / n.recipients) * 100) : 0,
            })
          : '—',
    },
    {
      key: 'when',
      header: tc('notification date', 'Sent'),
      cell: (n) => (n.sentAt ? formatDateTime(n.sentAt) : t('Drafted {date}', { date: formatDateTime(n.createdAt) })),
    },
    {
      key: 'actions',
      header: '',
      cell: (n) => (
        <span className="row">
          {n.status === 'draft' && (
            <Button size="sm" onClick={() => setForm(toForm(n))}>
              {t('Edit')}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setRemoving(n)}>
            {n.status === 'draft' ? t('Delete') : t('Take down')}
          </Button>
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader title={t('Notifications')} subtitle={t('Messages that appear in the bell of the merchant dashboard. Plain text only.')} />
      <div className="stack">
        <div className="adm-compose">
          <Card>
            <CardHeader
              title={form.id ? t('Edit draft') : t('New notification')}
              subtitle={t('Choose the audience, check the preview, then send.')}
            />
            <CardBody>
              <form
                className="stack stack-3"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                }}
              >
                {errors._ && (
                  <p className="field-error" role="alert">
                    {errors._}
                  </p>
                )}
                <Input
                  label={t('Title')}
                  value={form.title}
                  maxLength={80}
                  onChange={(e) => set('title', e.target.value)}
                  error={errors.title || undefined}
                  required
                />
                <Textarea
                  label={t('Text')}
                  rows={4}
                  maxLength={600}
                  value={form.body}
                  onChange={(e) => set('body', e.target.value)}
                  error={errors.body || undefined}
                  required
                  hint={t('Up to 600 characters. Shown as plain text.')}
                />
                <div className="adm-form-grid">
                  <Select
                    label={t('Kind')}
                    value={form.kind}
                    onChange={(e) => set('kind', e.target.value as NotificationKind)}
                    options={kinds}
                  />
                  <Input
                    label={t('Link (optional)')}
                    value={form.link}
                    placeholder="/balances"
                    onChange={(e) => set('link', e.target.value)}
                    error={errors.link || undefined}
                    hint={t('A page inside the dashboard, for example /balances.')}
                    autoComplete="off"
                  />
                  <Input
                    label={t('Hide after (optional)')}
                    type="datetime-local"
                    value={form.expires}
                    onChange={(e) => set('expires', e.target.value)}
                    error={errors.expiresAt || undefined}
                  />
                </div>
                <AudiencePicker
                  value={form.audience}
                  onChange={(a) => set('audience', a)}
                  count={count}
                  unit="accounts"
                  error={errors.audience}
                />
                <div className="row">
                  <Button
                    onClick={async () => {
                      const s = await saveDraft();
                      if (s) toast({ title: t('Draft saved'), tone: 'good' });
                    }}
                  >
                    {t('Save draft')}
                  </Button>
                  <Button
                    variant="primary"
                    disabled={count === null || count === 'error'}
                    onClick={() => {
                      if (validate()) setSending(true);
                    }}
                  >
                    {t('Send…')}
                  </Button>
                  {form.id && (
                    <Button variant="ghost" onClick={() => setForm(BLANK)}>
                      {t('Start a new one')}
                    </Button>
                  )}
                </div>
              </form>
            </CardBody>
          </Card>
          <div className="adm-preview-col">
            <Card>
              <CardHeader title={t('How it looks')} subtitle={t("In the merchant's bell.")} />
              <CardBody>{preview}</CardBody>
            </Card>
          </div>
        </div>
        <Card>
          <CardHeader title={t('History')} subtitle={t('Drafts and what was sent, newest first.')} />
          <CardBody>
            <PagedTable
              query={history}
              caption={t('Notifications')}
              noun={t('notifications')}
              columns={columns}
              rowKey={(n) => n.id}
              empty={<NothingFound what={t('notifications')} filtered={false} />}
            />
          </CardBody>
        </Card>
      </div>

      <StaffActionDialog
        open={sending}
        onClose={() => setSending(false)}
        title={t('Send this notification?')}
        description={
          count === 1
            ? rich(
                'It will appear in the bell of <b>{count}</b> account and cannot be edited afterwards.',
                { b: (c) => <b>{c}</b> },
                { count: shown },
              )
            : rich(
                'It will appear in the bell of <b>{count}</b> accounts and cannot be edited afterwards.',
                { b: (c) => <b>{c}</b> },
                { count: shown },
              )
        }
        confirmLabel={t('Send to {count}', { count: shown })}
        successTitle={t('Notification sent')}
        run={async () => {
          const saved = await saveDraft();
          if (!saved || typeof count !== 'number') throw new Error('not saved');
          await sendNotification(saved.id, count);
          setForm(BLANK);
          await qc.invalidateQueries({ queryKey: NOTIFICATIONS_ADMIN_KEY });
        }}
      />
      <StaffActionDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={removing?.status === 'draft' ? t('Delete this draft?') : t('Take this notification down?')}
        description={
          removing?.status === 'draft'
            ? t('The draft is removed.')
            : t("It disappears from every merchant's bell at once. The history keeps a record.")
        }
        confirmLabel={removing?.status === 'draft' ? t('Delete') : t('Take down')}
        danger
        successTitle={t('Done')}
        run={async () => {
          await deleteNotification(removing!.id);
          if (form.id === removing!.id) setForm(BLANK);
          await qc.invalidateQueries({ queryKey: NOTIFICATIONS_ADMIN_KEY });
        }}
      />
    </>
  );
}
