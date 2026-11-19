import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { CopyButton } from '../../components/ui/Code';
import { t } from '../../i18n';
import { Highlighted } from './Highlighted';
import { CURL_SNIPPET, NODE_SNIPPET } from './snippets';

/** The tabs of the code block. Names of tools, not translated. */
const TABS = [
  { id: 'curl', label: 'cURL', code: CURL_SNIPPET },
  { id: 'node', label: 'Node.js', code: NODE_SNIPPET },
] as const;

/**
 * The request that creates a payment, in cURL and in Node.js, with a Copy button. An ARIA tabs pattern: a tablist whose tabs are reached with the arrow
 * keys (Home and End too) and select as they get focus; only the selected tab is in the tab order, and the code itself is focusable so a keyboard can scroll it.
 */
export function CodeTabs() {
  const uid = useId();
  const [selected, setSelected] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const active = TABS[selected] ?? TABS[0];

  const move = (to: number) => {
    const next = (to + TABS.length) % TABS.length;
    setSelected(next);
    tabRefs.current[next]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = {
      ArrowRight: selected + 1,
      ArrowLeft: selected - 1,
      Home: 0,
      End: TABS.length - 1,
    };
    const to = keys[event.key];
    if (to === undefined) return;
    event.preventDefault();
    move(to);
  };

  return (
    <div className="lp-window lp-tabs">
      <div className="lp-window-bar">
        <div role="tablist" aria-label={t('Language of the example')} className="lp-tablist" onKeyDown={onKeyDown}>
          {TABS.map((tab, i) => (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${uid}-tab-${tab.id}`}
              aria-selected={i === selected}
              aria-controls={`${uid}-panel-${tab.id}`}
              tabIndex={i === selected ? 0 : -1}
              className="lp-tab"
              onClick={() => setSelected(i)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="lp-copy">
          <CopyButton value={active.code} label={t('Copy code')} />
        </span>
      </div>
      {TABS.map((tab, i) => (
        <div key={tab.id} role="tabpanel" id={`${uid}-panel-${tab.id}`} aria-labelledby={`${uid}-tab-${tab.id}`} hidden={i !== selected}>
          <pre tabIndex={0} role="group" aria-label={t('Example code: {language}', { language: tab.label })}>
            <code>
              <Highlighted code={tab.code} />
            </code>
          </pre>
        </div>
      ))}
    </div>
  );
}
