import { Fragment } from 'react';
import { parseCampaignMarkup, type Block, type Inline } from '@cashew/shared';
import { t } from '../../i18n';

/**
 * The preview of a campaign body. It is built from the SAME parsed tree the server turns into the e-mail (shared/campaign-markup.ts) and rendered
 * as React elements: nothing is ever injected as HTML, so there is no iframe or sanitiser to get wrong. Links are shown, not followed.
 */
function Inlines({ xs, name }: { xs: Inline[]; name: string }) {
  return (
    <>
      {xs.map((x, i) => {
        if (x.t === 'text')
          return (
            <Fragment key={i}>
              {x.v.split('\n').map((l, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  {l}
                </Fragment>
              ))}
            </Fragment>
          );
        if (x.t === 'bold')
          return (
            <strong key={i}>
              <Inlines xs={x.c} name={name} />
            </strong>
          );
        if (x.t === 'italic')
          return (
            <em key={i}>
              <Inlines xs={x.c} name={name} />
            </em>
          );
        if (x.t === 'var') return <Fragment key={i}>{name}</Fragment>;
        return (
          <span key={i} className="mk-link" title={x.url}>
            {x.label}
          </span>
        );
      })}
    </>
  );
}

function BlockView({ b, name }: { b: Block; name: string }) {
  if (b.t === 'p')
    return (
      <p>
        <Inlines xs={b.c} name={name} />
      </p>
    );
  if (b.t === 'ul')
    return (
      <ul>
        {b.items.map((it, i) => (
          <li key={i}>
            <Inlines xs={it} name={name} />
          </li>
        ))}
      </ul>
    );
  return (
    <p>
      <span className="mk-button" title={b.url}>
        {b.label}
      </span>
    </p>
  );
}

export function MarkupPreview({
  body,
  subject,
  preheader,
  firstName = 'Ana',
}: {
  body: string;
  subject: string;
  preheader?: string;
  firstName?: string;
}) {
  const { blocks } = parseCampaignMarkup(body);
  return (
    <div className="mk-mail" aria-label={t('Preview of the e-mail')}>
      <div className="mk-subject">{subject || t('Subject')}</div>
      {preheader && <div className="mk-pre">{preheader}</div>}
      <div className="mk-card">
        {blocks.length === 0 ? (
          <p className="muted">{t('The message will appear here.')}</p>
        ) : (
          blocks.map((b, i) => <BlockView key={i} b={b} name={firstName} />)
        )}
      </div>
    </div>
  );
}
