import { useState } from 'react';
import type { AcquirerModeStatusDto, AcquirerProvider } from '@cashew/shared';
import { Badge, Banner, Button, Card, CardBody, CardHeader, CopyButton, PageHeader, Skeleton, type Tone } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { msg, t } from '../../i18n';
import { formatDateTime } from '../../lib/format';
import { AcquirerKeysDialog } from './AcquirerKeysDialog';
import { AcquirerRemoveDialog } from './AcquirerRemoveDialog';
import { MbwayAcquirerCard } from './MbwayAcquirerCard';
import { PixAcquirerCard } from './PixAcquirerCard';
import { useAcquirer } from './api';
import { KeyValues } from './components';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';

const STATE: Record<string, { label: string; tone: Tone }> = {
  admin: { label: msg('Configured'), tone: 'good' },
  environment: { label: msg('Environment (legacy)'), tone: 'warn' },
  none: { label: msg('Not configured'), tone: 'neutral' },
  unreadable: { label: msg('Cannot be read'), tone: 'bad' },
};
const stateOf = (m: AcquirerModeStatusDto) => STATE[m.state === 'unreadable' ? 'unreadable' : m.source]!;

type Dialog = { kind: 'keys' | 'remove'; provider: AcquirerProvider; label: string; mode: AcquirerModeStatusDto['mode'] } | null;

/**
 * Acquirer (ADR-0019): the payment provider's keys, per provider and per mode. The platform uses what is saved here; the server's STRIPE_* variables
 * are only a fallback. Only administrators reach this page. It shows where the keys in use come from and their LAST characters, never a key; changing
 * anything needs a fresh authenticator code, typed in the dialog and checked by the server.
 */
export function AcquirerPage() {
  useAdminTitle(t('Acquirer'));
  const { can } = useStaff();
  const manage = can('acquirer:manage');
  const q = useAcquirer();
  const [dialog, setDialog] = useState<Dialog>(null);

  if (q.isError)
    return (
      <ErrorState
        error={q.error}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
        title={t('We could not load the acquirer settings')}
      />
    );
  const open = (kind: 'keys' | 'remove', provider: AcquirerProvider, label: string, m: AcquirerModeStatusDto) =>
    setDialog({ kind, provider, label, mode: m.mode });
  const current = (d: NonNullable<Dialog>) =>
    q.data?.providers.find((p) => p.provider === d.provider)?.modes.find((m) => m.mode === d.mode) ?? null;
  const target = dialog ? current(dialog) : null;

  return (
    <>
      <PageHeader
        title={t('Acquirer')}
        subtitle={t(
          'The payment provider keys the platform charges cards with. They are checked with the provider, stored encrypted and used from here.',
        )}
      />
      {!q.data ? (
        <Skeleton height={360} />
      ) : (
        <div className="stack">
          <Banner tone="info" title={t('Keys are never shown')}>
            {t(
              'Only the last characters are displayed. Adding, replacing or removing keys needs a fresh code from your authenticator app, and every change is recorded and e-mailed to all administrators.',
            )}
          </Banner>
          {q.data.providers.map((p) => (
            <Card key={p.provider}>
              <CardHeader title={p.label} subtitle={t('Card payments in USD and EUR')} />
              <CardBody>
                <div className="stack stack-4">
                  {p.modes.map((m) => {
                    const s = stateOf(m);
                    const name = m.mode === 'live' ? t('Live') : t('Test');
                    return (
                      <section
                        key={m.mode}
                        aria-label={
                          m.mode === 'live'
                            ? t('{provider} Live keys', { provider: p.label })
                            : t('{provider} Test keys', { provider: p.label })
                        }
                        className="adm-acq"
                      >
                        <div className="row adm-acq-head">
                          <h3>{name}</h3>
                          <Badge tone={s.tone}>{t(s.label)}</Badge>
                        </div>
                        {m.state === 'unreadable' && (
                          <Banner tone="bad" title={t('These keys cannot be read')}>
                            {m.mode === 'live'
                              ? t(
                                  'They were stored with another encryption key. Live payments are refused until the keys are entered again.',
                                )
                              : t(
                                  'They were stored with another encryption key. Test payments are refused until the keys are entered again.',
                                )}
                          </Banner>
                        )}
                        {m.source === 'environment' && (
                          <Banner tone="warn" title={t("Using the server's environment variables")}>
                            {t(
                              'These keys come from the STRIPE_* settings of the server. Save them here to manage them from the console; the saved keys then take over.',
                            )}
                          </Banner>
                        )}
                        {m.source === 'none' && m.mode === 'live' && (
                          <Banner tone="warn" title={t('Live payments are off')}>
                            {t('Add the live keys to accept real card payments.')}
                          </Banner>
                        )}
                        {m.source === 'none' && m.mode === 'test' && (
                          <p className="muted small">{t('No keys: test payments use the built-in sandbox and move no money.')}</p>
                        )}
                        {m.source !== 'none' && (
                          <KeyValues
                            items={[
                              { label: t('Secret key'), value: m.secretKeyHint ? <code>{m.secretKeyHint}</code> : null },
                              { label: t('Publishable key'), value: m.publishableKey ? <code>{m.publishableKey}</code> : null },
                              {
                                label: t('Webhook signing secret'),
                                value: m.webhookSecretHint ? <code>{m.webhookSecretHint}</code> : t('Not set'),
                              },
                              { label: t('{provider} account', { provider: p.label }), value: m.providerAccount },
                              { label: t('Verified'), value: m.verifiedAt ? formatDateTime(m.verifiedAt) : null },
                              {
                                label: t('Last changed'),
                                value: m.updatedAt
                                  ? m.updatedBy
                                    ? t('{date} by {name}', { date: formatDateTime(m.updatedAt), name: m.updatedBy })
                                    : formatDateTime(m.updatedAt)
                                  : null,
                              },
                            ]}
                          />
                        )}
                        <div className="adm-acq-hook">
                          <span className="muted small">
                            {t('Webhook endpoint to register in the {provider} dashboard', { provider: p.label })}
                          </span>
                          <span className="row">
                            <code className="adm-url">{m.webhookUrl}</code>
                            <CopyButton
                              value={m.webhookUrl}
                              label={m.mode === 'live' ? t('Copy the live webhook address') : t('Copy the test webhook address')}
                            />
                          </span>
                        </div>
                        {manage && (
                          <div className="row">
                            <Button
                              variant={m.source === 'admin' ? 'secondary' : 'primary'}
                              onClick={() => open('keys', p.provider, p.label, m)}
                            >
                              {m.source === 'admin' ? t('Replace keys') : t('Configure keys')}
                            </Button>
                            {m.source === 'admin' && (
                              <Button variant="danger" onClick={() => open('remove', p.provider, p.label, m)}>
                                {t('Remove keys')}
                              </Button>
                            )}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              </CardBody>
            </Card>
          ))}
          <MbwayAcquirerCard manage={manage} />
          <PixAcquirerCard manage={manage} />
        </div>
      )}
      {dialog && target && (
        <>
          <AcquirerKeysDialog
            provider={dialog.provider}
            label={dialog.label}
            status={target}
            open={dialog.kind === 'keys'}
            onClose={() => setDialog(null)}
          />
          <AcquirerRemoveDialog
            provider={dialog.provider}
            label={dialog.label}
            status={target}
            open={dialog.kind === 'remove'}
            onClose={() => setDialog(null)}
          />
        </>
      )}
    </>
  );
}
