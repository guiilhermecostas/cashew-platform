import { useState, type ReactNode } from 'react';
import { TEST_CARDS, TEST_CARD_HELP } from '@cashew/shared';
import { Checkbox, CopyButton, LinkButton, Table } from '../../../components/ui';
import { digitsOnly } from '../../checkout/TestCardsPanel';
import { Builder } from './Builder';
import { Chooser } from './Chooser';
import { Callout, CodeTabs, CopyLink, DataTable, EndpointLine, Mistakes, PanelPointer, ParamTable, Snippet } from './blocks';
import { isPanelBlock, splitTopic, type Block, type DocTopic } from './content';
import { useDocs } from './context';
import {
  MBWAY_FLOW_DESCRIPTION,
  MBWAY_FLOW_NOTE,
  MBWAY_FLOW_STEPS,
  PIX_FLOW_DESCRIPTION,
  PIX_FLOW_NOTE,
  PIX_FLOW_STEPS,
  PIX_STATES_DESCRIPTION,
  PIX_STATES_NOTE,
  PIX_STATE_BRANCHES,
  PIX_STATE_STEPS,
} from './content/flow';
import { FlowDiagram } from './FlowDiagram';
import { Inline } from './Inline';
import { SignatureCalculator } from './SignatureCalculator';
import { t, tr } from './tr';
import { UseWithAi } from './UseWithAi';

function Checklist({ steps }: { steps: Extract<Block, { t: 'checklist' }>['steps'] }) {
  const { linkTo } = useDocs();
  const [done, setDone] = useState<Record<number, boolean>>({});
  const count = Object.values(done).filter(Boolean).length;
  return (
    <div className="docs-checklist">
      <ol>
        {steps.map((s, i) => (
          <li key={s.title} className={done[i] ? 'is-done' : undefined}>
            <Checkbox
              label={<b>{tr(s.title)}</b>}
              checked={!!done[i]}
              onChange={(e) => setDone((d) => ({ ...d, [i]: e.target.checked }))}
            />
            <p>
              <Inline text={s.text} />
            </p>
            {s.link && (
              <LinkButton to={linkTo(s.link.to)} size="sm">
                {tr(s.link.label)}
              </LinkButton>
            )}
          </li>
        ))}
      </ol>
      <p className="muted small" role="status">
        {t('{count} of {total} done', { count, total: steps.length })}
      </p>
    </div>
  );
}

function TestCards() {
  return (
    <>
      <Table caption={t('Cash.ew test cards')} className="docs-table">
        <thead>
          <tr>
            <th scope="col">{t('Card number')}</th>
            <th scope="col">{t('Brand')}</th>
            <th scope="col">{t('Result')}</th>
          </tr>
        </thead>
        <tbody>
          {TEST_CARDS.map((c) => (
            <tr key={c.number}>
              <th scope="row">
                <span className="row">
                  <code className="mono">{c.number}</code>
                  <CopyButton value={digitsOnly(c.number)} label={t('Copy test card {number}', { number: c.number })} />
                </span>
              </th>
              <td>{c.brand}</td>
              <td>{tr(c.outcome)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <dl className="docs-defs">
        <div>
          <dt>{t('Expiry')}</dt>
          <dd>{tr(TEST_CARD_HELP.expiry)}</dd>
        </div>
        <div>
          <dt>CVC</dt>
          <dd>{tr(TEST_CARD_HELP.cvc)}</dd>
        </div>
        <div>
          <dt>{t('ZIP / postal code')}</dt>
          <dd>{tr(TEST_CARD_HELP.postalCode)}</dd>
        </div>
      </dl>
    </>
  );
}

/** Caption of a block that lives in the code panel (for the pointer that replaces it in the text). */
const captionOf = (b: Block): string => ('caption' in b ? b.caption : '');

export function BlockView({ b }: { b: Block }) {
  const { base, panel, linkTo } = useDocs();
  // Wide screens: examples (requests, scripts, responses) are in the code panel; the text only points at them.
  if (panel && isPanelBlock(b)) {
    const id = panel.idOf(b);
    if (id) {
      const selected = id === panel.selection.request || id === panel.selection.response;
      return (
        <PanelPointer
          caption={captionOf(b)}
          selected={selected}
          onShow={() => panel.select(id.startsWith('res-') ? 'response' : 'request', id)}
        />
      );
    }
  }
  if (!panel && b.t === 'request' && b.panelOnly) return null; // inline, the request builder already shows this call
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
      return (
        <EndpointLine
          method={b.method}
          path={b.path}
          summary={b.summary}
          limit={b.limit}
          headers={b.headers}
          optionalHeaders={b.optionalHeaders}
        />
      );
    case 'params':
      return <ParamTable caption={b.caption} rows={b.rows} collapsible={b.collapsible} open={b.open} />;
    case 'table':
      return <DataTable caption={b.caption} head={b.head} rows={b.rows} collapsible={b.collapsible} open={b.open} />;
    case 'callout':
      return (
        <Callout tone={b.tone} title={<Inline text={b.title} />}>
          {b.text && <Inline text={b.text} />}
        </Callout>
      );
    case 'mistakes':
      return <Mistakes items={b.items} />;
    case 'response':
      return <Snippet tone="response" caption={b.caption} code={typeof b.code === 'function' ? b.code(base) : b.code} />;
    case 'request':
      return (
        <div className="docs-req-block">
          <p className="docs-req-caption">{tr(b.caption)}</p>
          <CodeTabs label={b.caption} sample={b.sample(base)} />
        </div>
      );
    case 'samples':
      return (
        <div className="docs-req-block">
          <p className="docs-req-caption">{tr(b.caption)}</p>
          <CodeTabs label={b.caption} sample={b.sample} />
        </div>
      );
    case 'code':
      return <Snippet caption={b.caption} code={b.code} language={b.language ?? ''} />;
    case 'builder':
      return <Builder id={b.id} />;
    case 'sigcalc':
      return <SignatureCalculator />;
    case 'flow':
      return b.kind === 'mbway' ? (
        <FlowDiagram steps={MBWAY_FLOW_STEPS} title="MB WAY payment flow" description={MBWAY_FLOW_DESCRIPTION} note={MBWAY_FLOW_NOTE} />
      ) : b.kind === 'pix' ? (
        <FlowDiagram steps={PIX_FLOW_STEPS} title="Pix payment flow" description={PIX_FLOW_DESCRIPTION} note={PIX_FLOW_NOTE} />
      ) : (
        <FlowDiagram />
      );
    case 'pixstates':
      return (
        <>
          <FlowDiagram
            steps={PIX_STATE_STEPS}
            title="The states of a Pix payment"
            description={PIX_STATES_DESCRIPTION}
            note={PIX_STATES_NOTE}
          />
          <ul className="docs-list docs-states">
            {PIX_STATE_BRANCHES.map((x) => (
              <li key={x.to}>
                <code className="mono">{x.from}</code> → <code className="mono">{x.to}</code>: {tr(x.action)}
              </li>
            ))}
          </ul>
        </>
      );
    case 'chooser':
      return <Chooser />;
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
          <LinkButton to={linkTo(b.link.to)} variant="primary" size="sm">
            {tr(b.link.label)}
          </LinkButton>
        </div>
      );
    case 'ai':
      return <UseWithAi />;
    case 'sub':
      return null; // sub-sections are rendered by TopicView
  }
}

/**
 * One topic: the group as a small orange eyebrow, the heading, a one-sentence subtitle, the compact "On this page" list (`toc`), the
 * introduction, then each sub-section under its own heading.
 */
export function TopicView({ topic, eyebrow, toc }: { topic: DocTopic; eyebrow: string; toc?: ReactNode }) {
  const { intro, subs } = splitTopic(topic.blocks);
  return (
    <section className="docs-section" aria-labelledby="docs-topic-h">
      <p className="docs-eyebrow">{tr(eyebrow)}</p>
      <div className="docs-h2">
        <h2 id="docs-topic-h" tabIndex={-1}>
          {tr(topic.title)}
        </h2>
        <CopyLink topic={topic.id} title={topic.title} />
      </div>
      <p className="docs-lead">
        <Inline text={topic.lead} />
      </p>
      {toc}
      {intro.map((b, i) => (
        <BlockView key={i} b={b} />
      ))}
      {subs.map((sub) => (
        <section key={sub.id} className="docs-sub" id={`docs-sub-${sub.id}`} aria-labelledby={`docs-sub-${sub.id}-h`}>
          <div className="docs-h3-row">
            <h3 id={`docs-sub-${sub.id}-h`} tabIndex={-1}>
              {tr(sub.title)}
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
