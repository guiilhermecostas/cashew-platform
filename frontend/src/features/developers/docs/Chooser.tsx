import { useId, useState } from 'react';
import { buttonClass } from '../../../components/ui';
import { REGIONS, optionsOf, renderAll, type AcceptOption, type Region } from './content';
import { CodeTabs } from './blocks';
import { useDocs } from './context';
import { Inline } from './Inline';
import { t, tr } from './tr';

/**
 * "What do you want to accept?": two questions (where are your customers, how do they pay) and an answer that is the exact request, the facts that matter and a
 * link to the guide. All of it comes from `content/choose.ts`, the same data the search and the AI kit read. Nothing here sends anything.
 */
export function Chooser() {
  const { base, goto, hrefFor } = useDocs();
  const uid = useId();
  const [region, setRegion] = useState<Region['id'] | null>(null);
  const [picked, setPicked] = useState<AcceptOption['id'] | null>(null);
  const options = region ? optionsOf(region) : [];
  // a region with a single way to pay needs no second question
  const chosen = options.find((o) => o.id === picked) ?? (options.length === 1 ? options[0]! : null);

  return (
    <div className="docs-choose">
      <fieldset className="docs-choose-step">
        <legend>{t('1. Where are your customers?')}</legend>
        <div className="docs-choose-grid">
          {REGIONS.map((r) => (
            <label key={r.id} className={`docs-choose-card${region === r.id ? ' is-on' : ''}`}>
              <input
                type="radio"
                name={`${uid}-region`}
                checked={region === r.id}
                onChange={() => {
                  setRegion(r.id);
                  setPicked(null);
                }}
              />
              <span>
                <b>{tr(r.label)}</b>
                <span className="muted small">{tr(r.detail)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {region && (
        <fieldset className="docs-choose-step">
          <legend>{t('2. How do they pay?')}</legend>
          <div className="docs-choose-grid">
            {options.map((o) => (
              <label key={o.id} className={`docs-choose-card${chosen?.id === o.id ? ' is-on' : ''}`}>
                <input type="radio" name={`${uid}-method`} checked={chosen?.id === o.id} onChange={() => setPicked(o.id)} />
                <span>
                  <b>{tr(o.label)}</b>
                  <span className="muted small">{tr(o.summary)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="docs-choose-result" role="region" aria-live="polite" aria-label={t('What to send')}>
        {chosen ? (
          <>
            <h4 className="docs-h3">{tr(chosen.label)}</h4>
            <dl className="docs-defs">
              {chosen.facts.map(([k, v]) => (
                <div key={k}>
                  <dt>{tr(k)}</dt>
                  <dd>
                    <Inline text={v} />
                  </dd>
                </div>
              ))}
            </dl>
            <div className="docs-req-block">
              <p className="docs-req-caption">{tr(chosen.request.caption)}</p>
              <CodeTabs label={chosen.request.caption} sample={renderAll(chosen.request.req, base)} />
            </div>
            <a
              className={buttonClass({ variant: 'primary', size: 'sm' })}
              href={hrefFor(chosen.topic)}
              onClick={(e) => {
                e.preventDefault();
                goto(chosen.topic);
              }}
            >
              {tr(chosen.guide)}
            </a>
          </>
        ) : (
          <p className="muted">{region ? t('Choose how your customers pay.') : t('Choose where your customers are.')}</p>
        )}
      </div>
    </div>
  );
}
