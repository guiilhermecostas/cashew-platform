import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Banner, Button, Card, CardBody, CardHeader, CodeBlock, Icon } from '../../../components/ui';
import { downloadBytes } from '../docs/download';
import { FlowDiagram } from '../docs/FlowDiagram';
import { Highlighted } from './Highlighted';
import {
  EXAMPLE_FLOW,
  EXAMPLE_FLOW_DESCRIPTION,
  EXAMPLE_FLOW_NOTE,
  PROJECT_NAME,
  SHOP_URL,
  ZIP_FILENAME,
  projectFiles,
  zipEntries,
} from './project';
import { createZip } from './zip';
import './example.css';

const kb = (text: string) => `${Math.max(1, Math.round(new TextEncoder().encode(text).length / 1024))} KB`;

/** Developers > Example project: a complete, runnable HTML + JavaScript shop (plus a tiny Node.js server that holds the secret key). */
export default function ExamplePanel() {
  const base = useMemo(() => window.location.origin, []);
  const files = useMemo(() => projectFiles(base), [base]);
  const [selected, setSelected] = useState('server.js');
  const file = files.find((f) => f.path === selected) ?? files[0]!;
  const root = files.filter((f) => !f.path.includes('/'));
  const pub = files.filter((f) => f.path.startsWith('public/'));

  const download = () => downloadBytes(ZIP_FILENAME, createZip(zipEntries(base)), 'application/zip');

  return (
    <div className="example stack stack-3">
      <Card padded as="section" aria-labelledby="example-title" className="example-hero">
        <div className="example-hero-text">
          <h2 id="example-title">Example project: a shop that takes payments</h2>
          <p>
            A small, complete project that already uses the Cash.ew payment API: the customer picks a product, pays on the Cash.ew hosted
            checkout and comes back to a page that shows the <b>verified</b> result. Plain HTML and JavaScript in the browser, plus a small
            Node.js server (no dependencies, Node 18 or newer) that holds your secret key.
          </p>
        </div>
        <div className="example-hero-actions">
          <Button variant="primary" leftIcon={<Icon name="download" size={15} />} onClick={download}>
            Download project (.zip)
          </Button>
          <span className="muted small">
            {files.length} files · built in your browser · <code className="mono">{ZIP_FILENAME}</code>
          </span>
        </div>
      </Card>

      <div className="example-notes">
        <Banner tone="info" title="Why there is a server file" role="none">
          Creating a payment needs your <b>secret key</b>, and a secret key must never reach a browser: anyone who opens the page could read
          it. So the page (<code className="mono">public/</code>) only talks to <code className="mono">server.js</code>, and that small
          server talks to Cash.ew with the key. The server also decides the price and reads the payment result, so a customer cannot change
          either.
        </Banner>
        <Banner tone="warn" title="Secret keys go in .env, never in the browser" role="none">
          Put your key only in the <code className="mono">.env</code> file next to <code className="mono">server.js</code> (it is never
          committed or sent anywhere). Do not paste it into HTML, JavaScript that runs in the page, a screenshot or a chat.
        </Banner>
        <Banner tone="info" title="Test or Live? The key decides" role="none">
          The Test / Live switch in the header does not matter here. This project uses whichever mode the key belongs to:{' '}
          <code className="mono">sk_test_…</code> for test (no real money), <code className="mono">sk_live_…</code> for live.
        </Banner>
      </div>

      <Card as="section" aria-labelledby="example-steps">
        <CardHeader title={<span id="example-steps">Run it in 4 steps</span>} subtitle="You need Node.js 18 or newer." />
        <CardBody>
          <ol className="example-steps">
            <li>
              <p>
                <b>Create a test key.</b> Switch the header to <b>Test</b>, then create a key under{' '}
                <Link to="/developers">Developers &gt; API keys</Link>. Copy it when it is shown: you will not see it again.
              </p>
            </li>
            <li>
              <p>
                <b>Unpack the project and add your key.</b> Download the zip above, then:
              </p>
              <CodeBlock
                label="Copy setup commands"
                code={`unzip ${ZIP_FILENAME}\ncd ${PROJECT_NAME}\ncp .env.example .env\n# open .env and paste your test key after CASHEW_SECRET_KEY=`}
              />
              <p className="muted small">
                <code className="mono">CASHEW_BASE_URL</code> is already set to {base}. In production use your Cash.ew API domain.
              </p>
            </li>
            <li>
              <p>
                <b>Start the server.</b>
              </p>
              <CodeBlock label="Copy start command" code="node server.js" />
            </li>
            <li>
              <p>
                <b>Open the shop and pay.</b> Go to{' '}
                <a href={SHOP_URL} target="_blank" rel="noopener noreferrer">
                  {SHOP_URL}
                </a>
                , choose a product and press <b>Pay with Cash.ew</b>. On the checkout use the test card{' '}
                <code className="mono">4242 4242 4242 4242</code> (any future expiry, any CVC and ZIP), or pick an outcome if you see a
                Simulated checkout. See <Link to="/developers?tab=docs&doc=test-mode">Test mode &amp; test cards</Link>.
              </p>
            </li>
          </ol>
        </CardBody>
      </Card>

      <Card as="section" aria-labelledby="example-flow">
        <CardHeader title={<span id="example-flow">How it works</span>} subtitle="Five calls, and the key never leaves the server." />
        <CardBody>
          <FlowDiagram steps={EXAMPLE_FLOW} title="Example project flow" description={EXAMPLE_FLOW_DESCRIPTION} note={EXAMPLE_FLOW_NOTE} />
          <ol className="example-how">
            <li>
              <code className="mono">public/app.js</code> sends only the product and the quantity to{' '}
              <code className="mono">POST /api/checkout</code>.
            </li>
            <li>
              <code className="mono">server.js</code> looks the price up in its own catalogue and creates the payment session with your key
              and an <code className="mono">Idempotency-Key</code> built from the order id. It returns only the{' '}
              <code className="mono">checkoutUrl</code> and the order id.
            </li>
            <li>The browser goes to the checkout. The customer pays on the Cash.ew page; card details never touch this project.</li>
            <li>
              The customer returns to <code className="mono">complete.html</code>, which polls <code className="mono">/api/orders/:id</code>{' '}
              every 2 seconds for up to a minute.
            </li>
            <li>
              <code className="mono">server.js</code> reads <code className="mono">GET /v1/payment-sessions/:id</code> and answers{' '}
              <code className="mono">{'{ status, amount, currency }'}</code>. The page shows paid, declined, expired or still waiting.
            </li>
          </ol>
        </CardBody>
      </Card>

      <Card as="section" aria-labelledby="example-files">
        <CardHeader
          title={<span id="example-files">Project files</span>}
          subtitle="Exactly what the zip contains. Copy any file with its button."
        />
        <CardBody>
          <div className="example-browser">
            <nav className="example-tree" aria-label="Project files">
              <ul>
                {root.map((f) => (
                  <FileItem key={f.path} path={f.path} label={f.path} active={file.path === f.path} onSelect={setSelected} />
                ))}
                <li className="example-folder">
                  <span className="example-folder-name">public/</span>
                  <ul>
                    {pub.map((f) => (
                      <FileItem
                        key={f.path}
                        path={f.path}
                        label={f.path.replace('public/', '')}
                        active={file.path === f.path}
                        onSelect={setSelected}
                      />
                    ))}
                  </ul>
                </li>
              </ul>
            </nav>
            <section className="example-viewer" aria-label={`Source of ${file.path}`}>
              <header className="example-viewer-head">
                <div>
                  <h3 className="mono">{file.path}</h3>
                  <p className="muted small">
                    {file.purpose} · {kb(file.content)}
                  </p>
                </div>
              </header>
              <CodeBlock code={file.content} label={`Copy ${file.path}`} preLabel={`Source code of ${file.path}`}>
                <Highlighted code={file.content} language={file.language} />
              </CodeBlock>
            </section>
          </div>
        </CardBody>
      </Card>

      <p className="muted small">
        Looking for the API reference? Open the <Link to="/developers?tab=docs">Documentation tab</Link>.
      </p>
    </div>
  );
}

function FileItem({ path, label, active, onSelect }: { path: string; label: string; active: boolean; onSelect: (p: string) => void }) {
  return (
    <li>
      <button type="button" className="example-file mono" aria-current={active ? 'true' : undefined} onClick={() => onSelect(path)}>
        {label}
      </button>
    </li>
  );
}
