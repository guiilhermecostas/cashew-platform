import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiKeyDto } from '@cashew/shared';
import { Badge, Banner, Button, ConfirmDialog, DataTable, EmptyState, useToast } from '../../components/ui';
import { SecretDialog } from '../../components/ui/SecretDialog';
import { t, tc } from '../../i18n';
import { isApiError } from '../../lib/api';
import { formatDate, formatRelative } from '../../lib/format';
import { useMode } from '../../lib/mode';
import { useAuthedSession } from '../../lib/session';
import { keysKey, listKeys, revokeKey } from './api';
import { CreateKeyDialog, type CreatedKey } from './CreateKeyDialog';
import './developers.css';

export const maskedKey = (k: Pick<ApiKeyDto, 'prefix' | 'last4'>) => `${k.prefix}••••${k.last4}`;

export function KeysPanel() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { mode } = useMode();
  const q = useQuery({ queryKey: keysKey, queryFn: listKeys });
  const blocked = useAuthedSession().account.blocked; // ADR-0016: no new keys while blocked (revoking stays possible)
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedKey | null>(null);
  const [toRevoke, setToRevoke] = useState<ApiKeyDto | null>(null);

  const revoke = useMutation({
    mutationFn: (id: string) => revokeKey(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: keysKey });
      toast({ title: t('API key revoked'), tone: 'good' });
      setToRevoke(null);
    },
    onError: (e) => {
      toast({ title: t('Could not revoke the key'), description: isApiError(e) ? e.message : undefined, tone: 'bad' });
      setToRevoke(null);
    },
  });

  const active = (q.data ?? []).filter((k) => !k.revokedAt).length;

  return (
    <div className="stack">
      <div className="row between wrap" style={{ gap: 12 }}>
        <p className="muted" style={{ margin: 0, maxWidth: 560 }}>
          {t('Secret keys authenticate requests from your server. Keep them private and never put them in client-side code.')}
        </p>
        <Button variant="primary" onClick={() => setCreating(true)} disabled={blocked}>
          {t('Create key')}
        </Button>
      </div>
      {q.isError && (
        <Banner
          tone="bad"
          title={t('We couldn’t load your keys')}
          actions={
            <Button size="sm" onClick={() => void q.refetch()}>
              {t('Try again')}
            </Button>
          }
        >
          {q.error.message}
        </Banner>
      )}
      {!q.isError && (
        <DataTable<ApiKeyDto>
          caption={t('API keys')}
          rows={q.data}
          loading={q.isPending}
          rowKey={(k) => k.id}
          empty={
            <EmptyState
              icon={null}
              title={t('No API keys yet')}
              description={t('Create a test key to start building. It takes a second.')}
              action={
                <Button variant="primary" onClick={() => setCreating(true)} disabled={blocked}>
                  {t('Create key')}
                </Button>
              }
            />
          }
          columns={[
            { key: 'name', header: t('Name'), cell: (k) => <span className="key-name">{k.name}</span> },
            {
              key: 'mode',
              header: t('Mode'),
              cell: (k) => (
                <span className="row" style={{ gap: 6 }}>
                  <Badge tone={k.mode === 'live' ? 'brand' : 'neutral'}>{k.mode === 'live' ? t('Live') : t('Test')}</Badge>
                  {k.pixOut && <Badge tone="warn">{t('PIX OUT')}</Badge>}
                </span>
              ),
            },
            { key: 'token', header: t('Key'), cell: (k) => <span className="key-token">{maskedKey(k)}</span> },
            { key: 'created', header: tc('api key', 'Created'), cell: (k) => formatDate(k.createdAt) },
            {
              key: 'used',
              header: t('Last used'),
              cell: (k) => (k.lastUsedAt ? formatRelative(k.lastUsedAt) : <span className="muted">{t('Never')}</span>),
            },
            {
              key: 'status',
              header: t('Status'),
              cell: (k) =>
                k.revokedAt ? (
                  <Badge tone="bad" dot>
                    {t('Revoked {date}', { date: formatDate(k.revokedAt) })}
                  </Badge>
                ) : (
                  <Badge tone="good" dot>
                    {tc('api key', 'Active')}
                  </Badge>
                ),
            },
            {
              key: 'actions',
              header: <span className="sr-only">{t('Actions')}</span>,
              align: 'right',
              cell: (k) =>
                k.revokedAt ? null : (
                  <Button size="sm" variant="ghost" onClick={() => setToRevoke(k)} aria-label={t('Revoke {name}', { name: k.name })}>
                    {t('Revoke')}
                  </Button>
                ),
            },
          ]}
        />
      )}
      {q.data && q.data.length > 0 && (
        <p className="muted small" style={{ margin: 0 }}>
          {t('{active} of 10 active keys used.', { active })}
        </p>
      )}

      <CreateKeyDialog
        open={creating}
        mode={mode}
        onClose={() => setCreating(false)}
        onCreated={(k) => {
          setCreating(false);
          setCreated(k);
          void qc.invalidateQueries({ queryKey: keysKey });
        }}
      />
      <SecretDialog
        open={!!created}
        onClose={() => setCreated(null)}
        title={created ? (created.key.mode === 'live' ? t('Your live API key') : t('Your test API key')) : t('Your API key')}
        description={created ? t('“{name}” was created.', { name: created.key.name }) : undefined}
        warning={t('Copy your key now — you won’t see it again')}
        warningDetail={t('For your security we only store a fingerprint of this key. If you lose it, revoke it and create a new one.')}
        value={created?.secret}
        valueLabel={t('Secret key')}
      />
      <ConfirmDialog
        open={!!toRevoke}
        onClose={() => setToRevoke(null)}
        danger
        loading={revoke.isPending}
        confirmLabel={t('Revoke key')}
        onConfirm={() => {
          if (toRevoke) revoke.mutate(toRevoke.id);
        }}
        title={t('Revoke this key?')}
        description={
          toRevoke
            ? t('Anything using “{name}” ({key}) will stop working immediately. This can’t be undone.', {
                name: toRevoke.name,
                key: maskedKey(toRevoke),
              })
            : undefined
        }
      />
    </div>
  );
}
