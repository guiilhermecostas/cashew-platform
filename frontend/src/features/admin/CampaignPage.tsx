import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { CAMPAIGN_TYPES, CampaignComposeSchema, parseCampaignMarkup, type CampaignDto, type CampaignType } from '@cashew/shared';
import {
  Badge,
  Banner,
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Textarea,
  useToast,
} from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { isApiError } from '../../lib/api';
import { formatDateTime, formatNumber, humanize } from '../../lib/format';
import { CAMPAIGN_TONE } from './CampaignsPage';
import { CampaignSendDialog } from './CampaignSendDialog';
import {
  CAMPAIGNS_KEY,
  campaignAction,
  countCampaignAudience,
  createCampaign,
  deleteCampaign,
  sendCampaignTest,
  updateCampaign,
  useCampaign,
  useMarketingSettings,
} from './engagementApi';
import { AudiencePicker, EMPTY_AUDIENCE, audienceToForm, toAudience, type AudienceForm } from './AudiencePicker';
import { StaffActionDialog } from './components';
import { useAdminTitle } from './hooks';
import { MarkupPreview } from './MarkupPreview';
import './engagement.css';

const HELP = [
  'A blank line starts a new paragraph.',
  '**bold** and *italic*.',
  '[a link](https://example.com) — https only.',
  'Lines starting with "- " make a bullet list.',
  '[[button: Open Cash.ew | https://example.com]] — one button, on its own line.',
  "{{first_name}} — the person's first name.",
];

interface Form {
  name: string;
  subject: string;
  preheader: string;
  body: string;
  type: CampaignType;
  audience: AudienceForm;
}
const BLANK: Form = { name: '', subject: '', preheader: '', body: '', type: 'marketing', audience: EMPTY_AUDIENCE };
const toForm = (c: CampaignDto): Form => ({
  name: c.name,
  subject: c.subject,
  preheader: c.preheader,
  body: c.body,
  type: c.type,
  audience: audienceToForm(c.audience),
});

const ACTIONS = {
  pause: {
    title: 'Pause this campaign?',
    text: 'Nothing more is sent until you resume it.',
    label: 'Pause',
    done: 'Campaign paused',
    danger: false,
  },
  resume: {
    title: 'Resume this campaign?',
    text: 'Sending continues where it stopped.',
    label: 'Resume',
    done: 'Campaign resumed',
    danger: false,
  },
  cancel: {
    title: 'Cancel this campaign?',
    text: 'The people who have not been e-mailed yet will not be. This cannot be undone.',
    label: 'Cancel campaign',
    done: 'Campaign canceled',
    danger: true,
  },
} as const;

/** Read-only view of a campaign that is no longer a draft: progress, the message, and pause / resume / cancel. */
function Detail({ c }: { c: CampaignDto }) {
  const qc = useQueryClient();
  const [action, setAction] = useState<keyof typeof ACTIONS | null>(null);
  const { total, sent, failed, skipped, queued } = c.counts;
  const pct = total ? Math.round(((sent + failed + skipped) / total) * 100) : 0;
  const a = action ? ACTIONS[action] : null;
  return (
    <div className="stack">
      <Card>
        <CardHeader
          title={
            <span className="row">
              {c.name} <Badge tone={CAMPAIGN_TONE[c.status]}>{humanize(c.status)}</Badge>{' '}
              <Badge tone={c.type === 'service' ? 'warn' : 'neutral'}>{c.type === 'service' ? 'Service' : 'Marketing'}</Badge>
            </span>
          }
          subtitle={
            c.scheduledAt && c.status === 'scheduled'
              ? `Scheduled for ${formatDateTime(c.scheduledAt)}`
              : c.startedAt
                ? `Started ${formatDateTime(c.startedAt)}`
                : undefined
          }
        />
        <CardBody>
          <div className="stack stack-3">
            <div
              className="adm-progress"
              role="progressbar"
              aria-label="Sending progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
            >
              <span style={{ width: `${pct}%` }} />
            </div>
            <dl className="adm-kv">
              <dt>Recipients</dt>
              <dd>{formatNumber(total)}</dd>
              <dt>Sent</dt>
              <dd>{formatNumber(sent)}</dd>
              <dt>Waiting</dt>
              <dd>{formatNumber(queued)}</dd>
              <dt>Skipped</dt>
              <dd>{formatNumber(skipped)} (opted out or no longer eligible)</dd>
              <dt>Failed</dt>
              <dd>{formatNumber(failed)}</dd>
            </dl>
            <p className="muted small">&quot;Sent&quot; means handed to the mail provider. Opens and clicks are not tracked.</p>
            <div className="row">
              {c.status === 'sending' && <Button onClick={() => setAction('pause')}>Pause</Button>}
              {c.status === 'paused' && (
                <Button variant="primary" onClick={() => setAction('resume')}>
                  Resume
                </Button>
              )}
              {['scheduled', 'sending', 'paused'].includes(c.status) && (
                <Button variant="danger" onClick={() => setAction('cancel')}>
                  Cancel campaign
                </Button>
              )}
            </div>
          </div>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="The message" />
        <CardBody>
          <MarkupPreview body={c.body} subject={c.subject} preheader={c.preheader} />
        </CardBody>
      </Card>
      <StaffActionDialog
        open={!!a}
        onClose={() => setAction(null)}
        title={a?.title ?? ''}
        description={a?.text}
        confirmLabel={a?.label ?? ''}
        danger={!!a?.danger}
        successTitle={a?.done ?? ''}
        run={async () => {
          await campaignAction(c.id, action!);
          await qc.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
        }}
      />
    </div>
  );
}

/** Writing a campaign: the form, a live preview of the e-mail, the audience with its count, a checklist, a test and the final send. */
function Editor({ campaign }: { campaign: CampaignDto | null }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useToast();
  const settings = useMarketingSettings();
  const [form, setForm] = useState<Form>(campaign ? toForm(campaign) : BLANK);
  const [id, setId] = useState<string | null>(campaign?.id ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [count, setCount] = useState<number | null | 'error'>(null);
  const [testing, setTesting] = useState(false);
  const [sending, setSending] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [tested, setTested] = useState(false);

  const audience = useMemo(() => toAudience(form.audience), [form.audience]);
  useEffect(() => {
    if (!audience.ok) return;
    setCount(null);
    const t = setTimeout(() => {
      countCampaignAudience(form.type, audience.audience)
        .then((r) => setCount(r.count))
        .catch(() => setCount('error'));
    }, 300);
    return () => clearTimeout(t);
  }, [audience, form.type]);

  const markup = useMemo(() => parseCampaignMarkup(form.body), [form.body]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: '' }));
    setTested(false);
  };

  const save = async (): Promise<string | null> => {
    if (!audience.ok) {
      setErrors({ audience: audience.error });
      return null;
    }
    const parsed = CampaignComposeSchema.safeParse({ ...form, audience: audience.audience });
    if (!parsed.success) {
      const e: Record<string, string> = {};
      for (const i of parsed.error.issues) e[String(i.path[0] ?? '_')] ??= i.message;
      setErrors(e);
      return null;
    }
    try {
      const saved = id ? await updateCampaign(id, parsed.data) : await createCampaign(parsed.data);
      setId(saved.id);
      setErrors({});
      await qc.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
      if (!id) navigate(`/admin/marketing/campaigns/${saved.id}`, { replace: true });
      return saved.id;
    } catch (e) {
      setErrors({ _: isApiError(e) ? e.message : 'We could not save the campaign.' });
      return null;
    }
  };

  const checklist: Array<[boolean, string]> = [
    [markup.errors.length === 0 && form.body.trim().length > 0, 'The message has no formatting problems'],
    [form.subject.trim().length > 0 && form.subject.length <= 60, 'The subject is short enough to read in full (60 characters or fewer)'],
    [!!settings.data?.footerAddress, 'A postal address is set for the footer (Sending limits)'],
    [
      true,
      form.type === 'marketing'
        ? 'Every e-mail carries a one-click unsubscribe (added automatically)'
        : 'This message goes to every verified user: keep it to account notices',
    ],
    [typeof count === 'number' && count > 0, 'There is at least one recipient'],
    [tested, 'You sent yourself a test'],
  ];
  const ready =
    markup.errors.length === 0 &&
    typeof count === 'number' &&
    count > 0 &&
    !!form.body.trim() &&
    !!form.subject.trim() &&
    !!form.name.trim();

  return (
    <div className="adm-compose">
      <div className="stack">
        <Card>
          <CardHeader title={id ? 'Edit draft' : 'New campaign'} subtitle="Write it, check the preview, send yourself a test, then send." />
          <CardBody>
            <form className="stack stack-3" noValidate onSubmit={(e) => e.preventDefault()}>
              {errors._ && (
                <p className="field-error" role="alert">
                  {errors._}
                </p>
              )}
              <div className="adm-form-grid">
                <Input
                  label="Name (internal)"
                  value={form.name}
                  maxLength={80}
                  onChange={(e) => set('name', e.target.value)}
                  error={errors.name || undefined}
                  required
                />
                <Select
                  label="Type"
                  value={form.type}
                  onChange={(e) => set('type', e.target.value as CampaignType)}
                  options={CAMPAIGN_TYPES.map((t) => ({
                    value: t,
                    label: t === 'marketing' ? 'Marketing (opt-in only)' : 'Service message (all verified users)',
                  }))}
                />
              </div>
              <Input
                label="Subject"
                value={form.subject}
                maxLength={120}
                onChange={(e) => set('subject', e.target.value)}
                error={errors.subject || undefined}
                required
              />
              <Input
                label="Preview text (optional)"
                value={form.preheader}
                maxLength={140}
                onChange={(e) => set('preheader', e.target.value)}
                error={errors.preheader || undefined}
                hint="The grey line some inboxes show after the subject."
              />
              <Textarea
                label="Message"
                rows={10}
                maxLength={8000}
                value={form.body}
                onChange={(e) => set('body', e.target.value)}
                error={errors.body || undefined}
                required
              />
              {markup.errors.length > 0 && form.body.trim() && (
                <Banner tone="warn" title="Fix this before sending">
                  {markup.errors[0]}
                </Banner>
              )}
              <details className="adm-meta">
                <summary>Formatting help</summary>
                <ul className="adm-help">
                  {HELP.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </details>
              <AudiencePicker
                value={form.audience}
                onChange={(a) => set('audience', a)}
                count={count}
                countLabel={form.type === 'service' ? 'verified users' : 'opted-in users'}
                error={errors.audience}
              />
              <div className="row">
                <Button
                  onClick={async () => {
                    if (await save()) toast({ title: 'Draft saved', tone: 'good' });
                  }}
                >
                  Save draft
                </Button>
                <Button
                  onClick={async () => {
                    if (await save()) setTesting(true);
                  }}
                  disabled={markup.errors.length > 0 || !form.body.trim()}
                >
                  Send me a test
                </Button>
                <Button
                  variant="primary"
                  disabled={!ready}
                  onClick={async () => {
                    if (await save()) setSending(true);
                  }}
                >
                  Send campaign…
                </Button>
                {id && (
                  <Button variant="ghost" onClick={() => setRemoving(true)}>
                    Delete draft
                  </Button>
                )}
              </div>
            </form>
          </CardBody>
        </Card>
      </div>
      <div className="adm-preview-col">
        <Card>
          <CardHeader title="Preview" subtitle="What the recipient will read (the footer is added automatically)." />
          <CardBody>
            <MarkupPreview body={form.body} subject={form.subject} preheader={form.preheader} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Before you send" />
          <CardBody>
            <ul className="adm-checklist">
              {checklist.map(([ok, text]) => (
                <li key={text} className={ok ? 'ok' : 'todo'}>
                  <span aria-hidden="true">{ok ? '✓' : '○'}</span>
                  <span>
                    {text}
                    <span className="sr-only">{ok ? ' — done' : ' — not yet'}</span>
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>

      <StaffActionDialog
        open={testing}
        onClose={() => setTesting(false)}
        title="Send yourself a test?"
        description="The test goes to your own address only, marked as a test."
        confirmLabel="Send test"
        successTitle="Test sent: check your inbox"
        run={async () => {
          await sendCampaignTest(id!);
          setTested(true);
        }}
      />
      {id && typeof count === 'number' && (
        <CampaignSendDialog
          open={sending}
          onClose={() => setSending(false)}
          campaignId={id}
          type={form.type}
          count={count}
          onStarted={() => {
            void qc.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
            toast({ title: 'The campaign is on its way', tone: 'good' });
          }}
        />
      )}
      <StaffActionDialog
        open={removing}
        onClose={() => setRemoving(false)}
        title="Delete this draft?"
        description="The draft is removed. Nothing was sent."
        confirmLabel="Delete"
        danger
        successTitle="Draft deleted"
        run={async () => {
          await deleteCampaign(id!);
          await qc.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
          navigate('/admin/marketing/campaigns', { replace: true });
        }}
      />
    </div>
  );
}

/**
 * `/admin/marketing/campaigns/new` and `/admin/marketing/campaigns/:id`. A campaign that was started on `/new` stays in the same editor after its
 * first save (the address changes, the form and any open dialog do not): it only becomes the read-only view once it is no longer a draft.
 */
export function CampaignPage() {
  const { id } = useParams();
  useAdminTitle('Campaign');
  const startedNew = useRef(!id);
  const q = useCampaign(id);
  if (id && q.isError && !startedNew.current)
    return <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load this campaign" />;
  if (id && !q.data && !startedNew.current) return <Skeleton height={320} />;
  const c = id ? (q.data ?? null) : null;
  return (
    <>
      <PageHeader title={c ? c.name : 'New campaign'} subtitle="Marketing › Campaigns" />
      {c && c.status !== 'draft' ? (
        <Detail c={c} />
      ) : (
        <Editor key={startedNew.current ? 'new' : (c?.id ?? 'new')} campaign={startedNew.current ? null : c} />
      )}
    </>
  );
}
