import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Banner, Button, Card, CardBody, CardHeader, CodeBlock, Icon } from '../../../components/ui';
import { rich, t, tn } from '../../../i18n';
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

/** The marked parts of the sentences below: bold, and API terms / file names as code (never translated). */
const B = (c: string) => <b>{c}</b>;
const C = (c: string) => <code className="mono">{c}</code>;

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
          <h2 id="example-title">{t('Example project: a shop that takes payments')}</h2>
          <p>
            {rich(
              'A small, complete project that already uses the Cash.ew payment API: the customer picks a product, pays on the Cash.ew hosted checkout and comes back to a page that shows the <b>verified</b> result. Plain HTML and JavaScript in the browser, plus a small Node.js server (no dependencies, Node 18 or newer) that holds your secret key.',
              { b: B },
            )}
          </p>
        </div>
        <div className="example-hero-actions">
          <Button variant="primary" leftIcon={<Icon name="download" size={15} />} onClick={download}>
            {t('Download project (.zip)')}
          </Button>
          <span className="muted small">
            {tn(files.length, '{n} file', '{n} files')} · {t('built in your browser')} · <code className="mono">{ZIP_FILENAME}</code>
          </span>
        </div>
      </Card>

      <div className="example-notes">
        <Banner tone="info" title={t('Why there is a server file')} role="none">
          {rich(
            'Creating a payment needs your <b>secret key</b>, and a secret key must never reach a browser: anyone who opens the page could read it. So the page (<code>public/</code>) only talks to <code>server.js</code>, and that small server talks to Cash.ew with the key. The server also decides the price and reads the payment result, so a customer cannot change either.',
            { b: B, code: C },
          )}
        </Banner>
        <Banner tone="warn" title={t('Secret keys go in .env, never in the browser')} role="none">
          {rich(
            'Put your key only in the <code>.env</code> file next to <code>server.js</code> (it is never committed or sent anywhere). Do not paste it into HTML, JavaScript that runs in the page, a screenshot or a chat.',
            { code: C },
          )}
        </Banner>
        <Banner tone="info" title={t('Test or Live? The key decides')} role="none">
          {rich(
            'The Test / Live switch in the header does not matter here. This project uses whichever mode the key belongs to: <code>sk_test_…</code> for test (no real money), <code>sk_live_…</code> for live.',
            { code: C },
          )}
        </Banner>
      </div>

      <Card as="section" aria-labelledby="example-steps">
        <CardHeader title={<span id="example-steps">{t('Run it in 4 steps')}</span>} subtitle={t('You need Node.js 18 or newer.')} />
        <CardBody>
          <ol className="example-steps">
            <li>
              <p>
                {rich(
                  '<b>Create a test key.</b> Switch the header to <b>Test</b>, then create a key under <keys>Developers > API keys</keys>. Copy it when it is shown: you will not see it again.',
                  { b: B, keys: (c) => <Link to="/developers">{c}</Link> },
                )}
              </p>
            </li>
            <li>
              <p>{rich('<b>Unpack the project and add your key.</b> Download the zip above, then:', { b: B })}</p>
              <CodeBlock
                label={t('Copy setup commands')}
                code={`unzip ${ZIP_FILENAME}\ncd ${PROJECT_NAME}\ncp .env.example .env\n# open .env and paste your test key after CASHEW_SECRET_KEY=`}
              />
              <p className="muted small">
                {rich(
                  '<code>CASHEW_BASE_URL</code> is already set to {base}. In production use your Cash.ew API domain.',
                  { code: C },
                  { base },
                )}
              </p>
            </li>
            <li>
              <p>{rich('<b>Start the server.</b>', { b: B })}</p>
              <CodeBlock label={t('Copy start command')} code="node server.js" />
            </li>
            <li>
              <p>
                {rich(
                  '<b>Open the shop and pay.</b> Go to <shop>{url}</shop>, choose a product and press <b>Pay with Cash.ew</b>. On the checkout use the test card <code>4242 4242 4242 4242</code> (any future expiry, any CVC and ZIP), or pick an outcome if you see a Simulated checkout. See <cards>Test mode & test cards</cards>.',
                  {
                    b: B,
                    code: C,
                    shop: (c) => (
                      <a href={SHOP_URL} target="_blank" rel="noopener noreferrer">
                        {c}
                      </a>
                    ),
                    cards: (c) => <Link to="/developers?tab=docs&doc=test-mode">{c}</Link>,
                  },
                  { url: SHOP_URL },
                )}
              </p>
            </li>
          </ol>
        </CardBody>
      </Card>

      <Card as="section" aria-labelledby="example-flow">
        <CardHeader
          title={<span id="example-flow">{t('How it works')}</span>}
          subtitle={t('Five calls, and the key never leaves the server.')}
        />
        <CardBody>
          <FlowDiagram
            steps={EXAMPLE_FLOW.map((s) => ({ actor: t(s.actor), action: t(s.action) }))}
            title={t('Example project flow')}
            description={t(EXAMPLE_FLOW_DESCRIPTION)}
            note={t(EXAMPLE_FLOW_NOTE)}
          />
          <ol className="example-how">
            <li>
              {rich('<code>public/app.js</code> sends only the product and the quantity to <code>POST /api/checkout</code>.', { code: C })}
            </li>
            <li>
              {rich(
                '<code>server.js</code> looks the price up in its own catalogue and creates the payment session with your key and an <code>Idempotency-Key</code> built from the order id. It returns only the <code>checkoutUrl</code> and the order id.',
                { code: C },
              )}
            </li>
            <li>{t('The browser goes to the checkout. The customer pays on the Cash.ew page; card details never touch this project.')}</li>
            <li>
              {rich(
                'The customer returns to <code>complete.html</code>, which polls <code>/api/orders/:id</code> every 2 seconds for up to a minute.',
                { code: C },
              )}
            </li>
            <li>
              {rich(
                '<code>server.js</code> reads <code>GET /v1/payment-sessions/:id</code> and answers <code>{ status, amount, currency }</code>. The page shows paid, declined, expired or still waiting.',
                { code: C },
              )}
            </li>
          </ol>
        </CardBody>
      </Card>

      <Card as="section" aria-labelledby="example-files">
        <CardHeader
          title={<span id="example-files">{t('Project files')}</span>}
          subtitle={t('Exactly what the zip contains. Copy any file with its button.')}
        />
        <CardBody>
          <div className="example-browser">
            <nav className="example-tree" aria-label={t('Project files')}>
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
            <section className="example-viewer" aria-label={t('Source of {path}', { path: file.path })}>
              <header className="example-viewer-head">
                <div>
                  <h3 className="mono">{file.path}</h3>
                  <p className="muted small">
                    {t(file.purpose)} · {kb(file.content)}
                  </p>
                </div>
              </header>
              <CodeBlock
                code={file.content}
                label={t('Copy {path}', { path: file.path })}
                preLabel={t('Source code of {path}', { path: file.path })}
              >
                <Highlighted code={file.content} language={file.language} />
              </CodeBlock>
            </section>
          </div>
        </CardBody>
      </Card>

      <p className="muted small">
        {rich('Looking for the API reference? Open the <docs>Documentation tab</docs>.', {
          docs: (c) => <Link to="/developers?tab=docs">{c}</Link>,
        })}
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
