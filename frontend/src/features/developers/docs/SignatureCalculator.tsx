import { useEffect, useState } from 'react';
import { WEBHOOK_LIMITS, WEBHOOK_TEST_VECTORS } from '@cashew/shared';
import { Banner, Button, CopyButton, Input, PasswordInput, Textarea } from '../../../components/ui';
import '../developers.css';

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * `v1 = hex(HMAC-SHA256(secret, "<t>.<body>"))`, computed with the browser's Web Crypto. Nothing leaves the page.
 * (Exported for the tests, which compare it with the documented vectors.)
 */
export async function computeV1(secret: string, timestamp: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(`${timestamp}.${body}`)));
}

/** Paste a secret, a timestamp and a body: shows the expected `v1` (and optionally checks a header you received). Runs entirely in the browser. */
export function SignatureCalculator() {
  const [secret, setSecret] = useState('');
  const [timestamp, setTimestamp] = useState('');
  const [body, setBody] = useState('');
  const [received, setReceived] = useState('');
  const [v1, setV1] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    if (!secret || !timestamp || !body) {
      setV1(null);
      setProblem(null);
      return;
    }
    if (!/^\d{1,12}$/.test(timestamp.trim())) {
      setV1(null);
      setProblem('The timestamp is the number after t= in the header (Unix seconds).');
      return;
    }
    if (!globalThis.crypto?.subtle) {
      setV1(null);
      setProblem('This browser cannot compute HMAC here (Web Crypto needs a secure context).');
      return;
    }
    setProblem(null);
    computeV1(secret, timestamp.trim(), body)
      .then((r) => live && setV1(r))
      .catch(() => live && setProblem('Could not compute the signature.'));
    return () => {
      live = false;
    };
  }, [secret, timestamp, body]);

  const header = v1 ? `t=${timestamp.trim()},v1=${v1}` : '';
  const match =
    v1 && received.trim()
      ? received
          .split(',')
          .map((p) => p.trim())
          .includes(`v1=${v1}`)
      : null;
  const useVector = () => {
    const v = WEBHOOK_TEST_VECTORS[1];
    setSecret(v.secret);
    setTimestamp(String(v.timestamp));
    setBody(v.body);
    setReceived('');
  };

  return (
    <div className="docs-calc stack">
      <Banner tone="warn" title="Do not paste a live signing secret here" role="none">
        The calculator runs entirely in your browser: nothing you type is sent, stored or logged. Still, use a test secret, or the example
        values.
      </Banner>
      <div className="row wrap" style={{ gap: 8 }}>
        <Button size="sm" onClick={useVector}>
          Fill with a test vector
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setSecret('');
            setTimestamp('');
            setBody('');
            setReceived('');
          }}
        >
          Clear
        </Button>
      </div>
      <PasswordInput
        label="Signing secret"
        name="calc-secret"
        autoComplete="new-password"
        value={secret}
        onChange={(e) => setSecret(e.target.value)}
        placeholder="cwhs_…"
        hint="The whole string, including the cwhs_ prefix."
      />
      <Input
        label="Timestamp (t)"
        name="calc-timestamp"
        inputMode="numeric"
        autoComplete="off"
        value={timestamp}
        onChange={(e) => setTimestamp(e.target.value)}
        placeholder="1767225600"
        hint="Unix seconds: the t= value of the signature header."
        error={problem && /timestamp/i.test(problem) ? problem : undefined}
      />
      <Textarea
        label="Raw request body"
        name="calc-body"
        rows={5}
        spellCheck={false}
        autoComplete="off"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder='{"id":"evt_…","object":"event", …}'
        hint="Exactly as received: every space and line break counts."
      />
      <Input
        label="Signature header you received (optional)"
        name="calc-received"
        autoComplete="off"
        value={received}
        onChange={(e) => setReceived(e.target.value)}
        placeholder="t=1767225600,v1=…"
        hint="Paste it to see whether it matches."
      />
      {problem && !/timestamp/i.test(problem) && <Banner tone="bad">{problem}</Banner>}
      <div className="docs-calc-out" aria-live="polite">
        <div className="field-label">Expected v1</div>
        {v1 ? (
          <>
            <div className="row" style={{ gap: 4 }}>
              <code className="mono docs-calc-hex">{v1}</code>
              <CopyButton value={v1} label="Copy expected v1" />
            </div>
            <div className="row" style={{ gap: 4 }}>
              <code className="mono docs-calc-hex">{header}</code>
              <CopyButton value={header} label="Copy signature header" />
            </div>
            {match !== null && (
              <Banner
                tone={match ? 'good' : 'bad'}
                title={match ? 'The header matches this secret and body' : 'The header does not match'}
                role="none"
              >
                {match
                  ? `Within your server, also reject requests whose timestamp is more than ${WEBHOOK_LIMITS.toleranceSeconds} seconds from now.`
                  : 'Check the secret (the right endpoint and mode?), the timestamp, and that the body is the raw bytes.'}
              </Banner>
            )}
          </>
        ) : (
          <p className="muted small" style={{ margin: 0 }}>
            Fill in the secret, timestamp and body.
          </p>
        )}
      </div>
    </div>
  );
}
