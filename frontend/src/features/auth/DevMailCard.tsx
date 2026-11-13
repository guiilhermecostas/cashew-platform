import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { DevMailDto } from '@cashew/shared';
import { Card, CopyButton, Segmented } from '../../components/ui';
import { formatDateTime } from '../../lib/format';
import { findCode } from './codeInput';
import './auth.css';

/** Only the same-origin app path is made clickable: absolute links to our own origin become in-app navigation. */
function toLocal(href: string): string | null {
  try {
    const u = new URL(href, window.location.origin);
    return u.origin === window.location.origin || u.hostname === 'localhost' ? u.pathname + u.search : null;
  } catch {
    return null;
  }
}

type View = 'html' | 'text';

/** One e-mail of the dev outbox: sandboxed HTML preview (no scripts, no same-origin, no popups) or the plain text + links. */
export function DevMailCard({ mail }: { mail: DevMailDto }) {
  const [view, setView] = useState<View>(mail.html ? 'html' : 'text');
  const code = findCode(mail.text);
  return (
    <Card padded>
      <div className="row between wrap" style={{ alignItems: 'baseline' }}>
        <h2 style={{ fontSize: 15 }}>{mail.subject}</h2>
        <span className="muted small">{formatDateTime(mail.createdAt)}</span>
      </div>
      <div className="muted small" style={{ marginTop: 2 }}>
        To {mail.to}
      </div>
      {code && (
        <div className="mail-code">
          <span className="small">Verification code</span>
          <b data-testid="mail-code">{code}</b>
          <span className="spacer" />
          <CopyButton value={code} label={`Copy verification code ${code}`} variant="secondary" />
        </div>
      )}
      <div style={{ margin: '12px 0' }}>
        <Segmented
          label={`View of "${mail.subject}"`}
          value={view}
          onChange={setView}
          options={[
            { value: 'html', label: 'HTML', disabled: !mail.html },
            { value: 'text', label: 'Text and links' },
          ]}
        />
      </div>
      {view === 'html' && mail.html ? (
        <iframe
          className="mail-frame"
          title={`E-mail preview: ${mail.subject}`}
          srcDoc={mail.html}
          sandbox=""
          referrerPolicy="no-referrer"
        />
      ) : (
        <>
          <pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: '0 0 12px', color: 'var(--text-2)' }}>
            {mail.text}
          </pre>
          <div className="stack stack-2">
            {mail.links.map((l) => {
              const local = toLocal(l);
              return local ? (
                <Link key={l} to={local} className="mono" style={{ wordBreak: 'break-all' }}>
                  {l}
                </Link>
              ) : (
                <a key={l} href={l} target="_blank" rel="noopener noreferrer" className="mono" style={{ wordBreak: 'break-all' }}>
                  {l}
                </a>
              );
            })}
          </div>
        </>
      )}
    </Card>
  );
}
