import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { UnsubscribeRequestSchema } from '@cashew/shared';
import { AuthCard } from '../../layouts/AuthLayout';
import { Button } from '../../components/ui';
import { api, isApiError } from '../../lib/api';
import { useDocumentTitle, useSubmit } from '../../lib/hooks';

type State = 'ask' | 'done' | 'invalid' | 'error';

/**
 * /unsubscribe?token=… — the page behind the link in every marketing e-mail. Opening it changes NOTHING (mail scanners and previews open links):
 * the person confirms with a button, which posts the signed token. It works without signing in and says the same thing whoever the address is.
 */
export function UnsubscribePage() {
  useDocumentTitle('Unsubscribe');
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<State>(UnsubscribeRequestSchema.safeParse({ token }).success ? 'ask' : 'invalid');
  const [confirm, pending] = useSubmit(async () => {
    try {
      await api('/api/marketing/unsubscribe', { method: 'POST', body: { token }, expect401: true });
      setState('done');
    } catch (e) {
      setState(isApiError(e) && e.status === 400 ? 'invalid' : 'error');
    }
  });

  if (state === 'done')
    return (
      <AuthCard
        icon="success"
        title="You are unsubscribed"
        subtitle="You will not get product updates from Cash.ew any more. Account and security e-mails are not affected."
      >
        <p className="muted small">Changed your mind? Turn updates back on in Settings, under Profile.</p>
      </AuthCard>
    );
  if (state === 'invalid')
    return (
      <AuthCard
        icon="mail"
        title="This link is not valid"
        subtitle="The unsubscribe link is incomplete or was changed. Open it again from the e-mail, or turn updates off in Settings."
        footer={<Link to="/login">Sign in</Link>}
      >
        <span />
      </AuthCard>
    );
  return (
    <AuthCard
      icon="mail"
      title="Unsubscribe from product updates?"
      subtitle="You will stop getting product news and offers from Cash.ew. Account, security and payment e-mails will keep coming."
    >
      <div className="stack stack-3">
        {state === 'error' && <p role="alert">We could not complete this. Please try again.</p>}
        <Button variant="primary" size="lg" block loading={pending} loadingLabel="Working…" onClick={() => void confirm()}>
          Unsubscribe
        </Button>
      </div>
    </AuthCard>
  );
}
