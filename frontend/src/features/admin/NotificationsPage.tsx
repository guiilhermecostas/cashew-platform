import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { NOTIFICATION_KINDS, NotificationComposeSchema, type AdminNotificationDto, type NotificationKind } from '@cashew/shared';
import { Badge, Button, Card, CardBody, CardHeader, Input, PageHeader, Select, Textarea, useToast, type Column } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatDateTime, formatNumber, humanize } from '../../lib/format';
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

/**
 * In-app notifications (ADR-0020): write one, see exactly how it will look in the merchant's bell, choose who gets it with a live count, and send it.
 * Sending needs the step-up and the exact recipient count; what was sent stays in the history (it can be taken down, not edited).
 */
export function NotificationsPage() {
  useAdminTitle('Notifications');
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
    const t = setTimeout(() => {
      countNotificationAudience(audience.audience)
        .then((r) => setCount(r.count))
        .catch(() => setCount('error'));
    }, 300);
    return () => clearTimeout(t);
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
      setErrors({ _: isApiError(e) ? e.message : 'We could not save the draft.' });
      return null;
    }
  };

  const kinds = NOTIFICATION_KINDS.map((k) => ({ value: k, label: humanize(k) }));
  const preview = (
    <div className={`notif-item is-unread`} aria-label="Preview in the bell">
      <span className={`notif-dot notif-${form.kind}`} aria-hidden="true" />
      <span className="notif-text">
        <span className="notif-title">{form.title || 'Title'}</span>
        <span className="notif-body">{form.body || 'The text of the notification.'}</span>
        <span className="notif-time">just now</span>
      </span>
    </div>
  );

  const columns: Array<Column<AdminNotificationDto>> = [
    { key: 'title', header: 'Notification', cell: (n) => <span className="clip">{n.title}</span> },
    { key: 'status', header: 'Status', cell: (n) => <Badge tone={STATUS_TONE[n.status]}>{humanize(n.status)}</Badge> },
    {
      key: 'recipients',
      header: 'Recipients',
      cell: (n) =>
        n.status === 'sent' ? `${formatNumber(n.recipients)} · ${n.recipients ? Math.round((n.read / n.recipients) * 100) : 0}% read` : '—',
    },
    { key: 'when', header: 'Sent', cell: (n) => (n.sentAt ? formatDateTime(n.sentAt) : `Drafted ${formatDateTime(n.createdAt)}`) },
    {
      key: 'actions',
      header: '',
      cell: (n) => (
        <span className="row">
          {n.status === 'draft' && (
            <Button size="sm" onClick={() => setForm(toForm(n))}>
              Edit
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setRemoving(n)}>
            {n.status === 'draft' ? 'Delete' : 'Take down'}
          </Button>
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader title="Notifications" subtitle="Messages that appear in the bell of the merchant dashboard. Plain text only." />
      <div className="stack">
        <div className="adm-compose">
          <Card>
            <CardHeader title={form.id ? 'Edit draft' : 'New notification'} subtitle="Choose the audience, check the preview, then send." />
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
                  label="Title"
                  value={form.title}
                  maxLength={80}
                  onChange={(e) => set('title', e.target.value)}
                  error={errors.title || undefined}
                  required
                />
                <Textarea
                  label="Text"
                  rows={4}
                  maxLength={600}
                  value={form.body}
                  onChange={(e) => set('body', e.target.value)}
                  error={errors.body || undefined}
                  required
                  hint="Up to 600 characters. Shown as plain text."
                />
                <div className="adm-form-grid">
                  <Select
                    label="Kind"
                    value={form.kind}
                    onChange={(e) => set('kind', e.target.value as NotificationKind)}
                    options={kinds}
                  />
                  <Input
                    label="Link (optional)"
                    value={form.link}
                    placeholder="/balances"
                    onChange={(e) => set('link', e.target.value)}
                    error={errors.link || undefined}
                    hint="A page inside the dashboard, for example /balances."
                    autoComplete="off"
                  />
                  <Input
                    label="Hide after (optional)"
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
                  countLabel="accounts"
                  error={errors.audience}
                />
                <div className="row">
                  <Button
                    onClick={async () => {
                      const s = await saveDraft();
                      if (s) toast({ title: 'Draft saved', tone: 'good' });
                    }}
                  >
                    Save draft
                  </Button>
                  <Button
                    variant="primary"
                    disabled={count === null || count === 'error'}
                    onClick={() => {
                      if (validate()) setSending(true);
                    }}
                  >
                    Send…
                  </Button>
                  {form.id && (
                    <Button variant="ghost" onClick={() => setForm(BLANK)}>
                      Start a new one
                    </Button>
                  )}
                </div>
              </form>
            </CardBody>
          </Card>
          <div className="adm-preview-col">
            <Card>
              <CardHeader title="How it looks" subtitle="In the merchant's bell." />
              <CardBody>{preview}</CardBody>
            </Card>
          </div>
        </div>
        <Card>
          <CardHeader title="History" subtitle="Drafts and what was sent, newest first." />
          <CardBody>
            <PagedTable
              query={history}
              caption="Notifications"
              noun="notifications"
              columns={columns}
              rowKey={(n) => n.id}
              empty={<NothingFound what="notifications" filtered={false} />}
            />
          </CardBody>
        </Card>
      </div>

      <StaffActionDialog
        open={sending}
        onClose={() => setSending(false)}
        title="Send this notification?"
        description={
          <>
            It will appear in the bell of <b>{typeof count === 'number' ? formatNumber(count) : '…'}</b> account{count === 1 ? '' : 's'} and
            cannot be edited afterwards.
          </>
        }
        confirmLabel={`Send to ${typeof count === 'number' ? formatNumber(count) : '…'}`}
        successTitle="Notification sent"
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
        title={removing?.status === 'draft' ? 'Delete this draft?' : 'Take this notification down?'}
        description={
          removing?.status === 'draft'
            ? 'The draft is removed.'
            : "It disappears from every merchant's bell at once. The history keeps a record."
        }
        confirmLabel={removing?.status === 'draft' ? 'Delete' : 'Take down'}
        danger
        successTitle="Done"
        run={async () => {
          await deleteNotification(removing!.id);
          if (form.id === removing!.id) setForm(BLANK);
          await qc.invalidateQueries({ queryKey: NOTIFICATIONS_ADMIN_KEY });
        }}
      />
    </>
  );
}
