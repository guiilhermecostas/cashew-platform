import { useState } from 'react';
import { TEST_CARDS, TEST_CARD_HELP } from '@cashew/shared';
import { Banner, Checkbox, CopyButton, LinkButton, Table } from '../../../components/ui';
import { digitsOnly } from '../../checkout/TestCardsPanel';
import { Builder } from './Builder';
import { CodeTabs, CopyLink, DataTable, EndpointCard, Mistakes, ParamTable, Snippet } from './blocks';
import { splitTopic, type Block, type DocTopic } from './content';
import { useDocs } from './context';
import { FlowDiagram } from './FlowDiagram';
import { Inline } from './Inline';
import { SignatureCalculator } from './SignatureCalculator';
import { UseWithAi } from './UseWithAi';

function Checklist({ steps }: { steps: Extract<Block, { t: 'checklist' }>['steps'] }) {
  const [done, setDone] = useState<Record<number, boolean>>({});
  const count = Object.values(done).filter(Boolean).length;
  return (
    <div className="docs-checklist">
      <ol>
        {steps.map((s, i) => (
          <li key={s.title} className={done[i] ? 'is-done' : undefined}>
            <Checkbox label={<b>{s.title}</b>} checked={!!done[i]} onChange={(e) => setDone((d) => ({ ...d, [i]: e.target.checked }))} />
            <p>
              <Inline text={s.text} />
            </p>
            {s.link && (
              <LinkButton to={s.link.to} size="sm">
                {s.link.label}
              </LinkButton>
            )}
          </li>
        ))}
      </ol>
      <p className="muted small" role="status">
        {count} of {steps.length} done
      </p>
    </div>
  );
}

function TestCards() {
  return (
    <>
      <Table caption="Cash.ew test cards" className="docs-table">
        <thead>
          <tr>
            <th scope="col">Card number</th>
            <th scope="col">Brand</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody>
          {TEST_CARDS.map((c) => (
            <tr key={c.number}>
              <th scope="row">
                <span className="row">
                  <code className="mono">{c.number}</code>
                  <CopyButton value={digitsOnly(c.number)} label={`Copy test card ${c.number}`} />
                </span>
              </th>
              <td>{c.brand}</td>
              <td>{c.outcome}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <dl className="docs-defs">
        <div>
          <dt>Expiry</dt>
          <dd>{TEST_CARD_HELP.expiry}</dd>
        </div>
        <div>
          <dt>CVC</dt>
          <dd>{TEST_CARD_HELP.cvc}</dd>
        </div>
        <div>
          <dt>ZIP / postal code</dt>
          <dd>{TEST_CARD_HELP.postalCode}</dd>
        </div>
      </dl>
    </>
  );
}

export function BlockView({ b }: { b: Block }) {
  const { base } = useDocs();
  switch (b.t) {
    case 'p':
      return (
        <p>
          <Inline text={b.text} />
        </p>
      );
    case 'h3':
      return (
        <h4 className="docs-h3">
          <Inline text={b.text} />
        </h4>
      );
    case 'ul': {
      const L = b.ordered ? 'ol' : 'ul';
      return (
        <L className="docs-list">
          {b.items.map((x) => (
            <li key={x}>
              <Inline text={x} />
            </li>
          ))}
        </L>
      );
    }
    case 'defs':
      return (
        <dl className="docs-defs">
          {b.items.map(([k, v]) => (
            <div key={k}>
              <dt>
                <Inline text={k} />
              </dt>
              <dd>
                <Inline text={v} />
              </dd>
            </div>
          ))}
        </dl>
      );
    case 'endpoint':
      return <EndpointCard method={b.method} path={b.path} summary={b.summary} limit={b.limit} />;
    case 'params':
      return <ParamTable caption={b.caption} rows={b.rows} collapsible={b.collapsible} open={b.open} />;
    case 'table':
      return <DataTable caption={b.caption} head={b.head} rows={b.rows} collapsible={b.collapsible} open={b.open} />;
    case 'callout':
      return (
        <Banner tone={b.tone} title={b.title} role="none">
          {b.text && <Inline text={b.text} />}
        </Banner>
      );
    case 'mistakes':
      return <Mistakes items={b.items} />;
    case 'response':
      return <Snippet tone="response" caption={b.caption} code={typeof b.code === 'function' ? b.code(base) : b.code} />;
    case 'request':
      return (
        <div className="docs-req-block">
          <p className="docs-req-caption">{b.caption}</p>
          <CodeTabs label={b.caption} sample={b.sample(base)} />
        </div>
      );
    case 'samples':
      return (
        <div className="docs-req-block">
          <p className="docs-req-caption">{b.caption}</p>
          <CodeTabs label={b.caption} sample={b.sample} />
        </div>
      );
    case 'code':
      return <Snippet caption={b.caption} code={b.code} />;
    case 'builder':
      return <Builder id={b.id} />;
    case 'sigcalc':
      return <SignatureCalculator />;
    case 'flow':
      return <FlowDiagram />;
    case 'testcards':
      return <TestCards />;
    case 'checklist':
      return <Checklist steps={b.steps} />;
    case 'cta':
      return (
        <div className="docs-cta">
          <p>
            <Inline text={b.text} />
          </p>
          <LinkButton to={b.link.to} variant="primary" size="sm">
            {b.link.label}
          </LinkButton>
        </div>
      );
    case 'ai':
      return <UseWithAi />;
    case 'sub':
      return null; // sub-sections are rendered by TopicView
  }
}

/** One topic: heading, lead, introduction, then each sub-section under its own heading. */
export function TopicView({ topic }: { topic: DocTopic }) {
  const { intro, subs } = splitTopic(topic.blocks);
  return (
    <section className="docs-section" aria-labelledby="docs-topic-h">
      <div className="docs-h2">
        <h2 id="docs-topic-h" tabIndex={-1}>
          {topic.title}
        </h2>
        <CopyLink topic={topic.id} title={topic.title} />
      </div>
      <p className="docs-lead">
        <Inline text={topic.lead} />
      </p>
      {intro.map((b, i) => (
        <BlockView key={i} b={b} />
      ))}
      {subs.map((sub) => (
        <section key={sub.id} className="docs-sub" id={`docs-sub-${sub.id}`} aria-labelledby={`docs-sub-${sub.id}-h`}>
          <div className="docs-h3-row">
            <h3 id={`docs-sub-${sub.id}-h`} tabIndex={-1}>
              {sub.title}
            </h3>
            <CopyLink topic={topic.id} sub={sub.id} title={sub.title} />
          </div>
          {sub.blocks.map((b, i) => (
            <BlockView key={i} b={b} />
          ))}
        </section>
      ))}
    </section>
  );
}
