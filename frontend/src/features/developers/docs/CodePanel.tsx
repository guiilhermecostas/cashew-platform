import { useId, useRef, type KeyboardEvent } from 'react';
import { CopyButton } from '../../../components/ui';
import { LANGS, LANG_LABEL, type Lang, type PanelEntry, type RequestEntry, type ResponseEntry, type Sample } from './content';
import { plain } from './content/text';
import { useDocs, type PanelSelection } from './context';
import { Highlighted, highlightLang } from './highlight';
import { MethodBadge } from './MethodBadge';
import { t, tr } from './tr';
import { TerminalDots, isShell } from './Terminal';

/** The languages a sample has, in the documented order. */
const available = (s: Sample): Lang[] => LANGS.filter((l) => s[l]);

/** Language switcher of one example: WAI-ARIA tabs (roving tabindex, arrows / Home / End). The choice is shared by every example. */
function LangTabs({
  label,
  langs,
  active,
  onPick,
  panelId,
}: {
  label: string;
  langs: Lang[];
  active: Lang;
  onPick: (l: Lang) => void;
  panelId: string;
}) {
  const refs = useRef<Partial<Record<Lang, HTMLButtonElement | null>>>({});
  const onKey = (e: KeyboardEvent) => {
    const i = langs.indexOf(active);
    let n = -1;
    if (e.key === 'ArrowRight') n = (i + 1) % langs.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + langs.length) % langs.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = langs.length - 1;
    if (n < 0) return;
    e.preventDefault();
    const next = langs[n]!;
    onPick(next);
    refs.current[next]?.focus();
  };
  return (
    <div className="dcp-tabs" role="tablist" aria-label={label} onKeyDown={onKey}>
      {langs.map((l) => (
        <button
          key={l}
          ref={(el) => {
            refs.current[l] = el;
          }}
          id={`${panelId}-tab-${l}`}
          type="button"
          role="tab"
          className="dcp-tab"
          aria-selected={l === active}
          aria-controls={`${panelId}-body`}
          tabIndex={l === active ? 0 : -1}
          onClick={() => onPick(l)}
        >
          {LANG_LABEL[l]}
        </button>
      ))}
    </div>
  );
}

/** One example to choose from. Native <select>: keyboard and screen-reader behaviour for free. */
function Choose({
  label,
  entries,
  value,
  onChange,
}: {
  label: string;
  entries: PanelEntry[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <select className="dcp-select" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {entries.map((e) => (
        <option key={e.id} value={e.id}>
          {plain(tr(e.caption))}
        </option>
      ))}
    </select>
  );
}

/**
 * The code panel: a sticky dark column beside the text with the request to send (language tabs, copy) and, below it, the answer to expect
 * (a selector when the topic documents several). Presentational: DocsPanel owns which entry is selected. Code is rendered as text spans.
 */
export function CodePanel({
  requests,
  responses,
  selection,
  onSelect,
}: {
  requests: RequestEntry[];
  responses: ResponseEntry[];
  selection: PanelSelection;
  onSelect: (kind: 'request' | 'response', id: string) => void;
}) {
  const { lang, setLang } = useDocs();
  const id = useId();
  const req = requests.find((e) => e.id === selection.request) ?? requests[0];
  const res = responses.find((e) => e.id === selection.response) ?? responses[0];

  let reqCode = '';
  let reqLang = 'text';
  let langs: Lang[] = [];
  let active: Lang = 'curl';
  if (req?.kind === 'request') {
    langs = available(req.sample);
    active = langs.includes(lang) ? lang : langs[0]!;
    reqCode = req.sample[active]!;
    reqLang = active;
  } else if (req?.kind === 'script') {
    reqCode = req.code;
    reqLang = req.language;
  }

  return (
    <aside className="docs-codepanel" aria-label={t('Code examples')}>
      {req && (
        <section className="dcp-card term" aria-label={t('Request example')}>
          <div className="dcp-head">
            <TerminalDots />
            {req.kind === 'request' && req.method && <MethodBadge method={req.method} />}
            {requests.length > 1 ? (
              <Choose label={t('Request example')} entries={requests} value={req.id} onChange={(v) => onSelect('request', v)} />
            ) : (
              <span className="dcp-title">{plain(tr(req.caption))}</span>
            )}
          </div>
          <div className="dcp-bar">
            {req.kind === 'request' ? (
              <LangTabs
                label={t('{label}: language', { label: plain(tr(req.caption)) })}
                langs={langs}
                active={active}
                onPick={setLang}
                panelId={`${id}-req`}
              />
            ) : (
              <span className="dcp-lang">{req.language ? req.language : t('Script')}</span>
            )}
            <CopyButton
              value={reqCode}
              label={
                req.kind === 'request'
                  ? t('Copy {language} example', { language: LANG_LABEL[active] })
                  : t('Copy {name}', { name: plain(tr(req.caption)).toLowerCase() })
              }
            />
          </div>
          <pre
            id={`${id}-req-body`}
            className="dcp-code"
            data-prompt={isShell(reqLang) ? 'sh' : undefined}
            role={req.kind === 'request' ? 'tabpanel' : undefined}
            aria-labelledby={req.kind === 'request' ? `${id}-req-tab-${active}` : undefined}
            aria-label={req.kind === 'request' ? undefined : plain(tr(req.caption))}
            tabIndex={0}
          >
            <code>
              <Highlighted code={reqCode} lang={highlightLang(reqLang)} />
            </code>
          </pre>
        </section>
      )}
      {res && (
        <section className="dcp-card dcp-response term" aria-label={t('Response example')}>
          <div className="dcp-bar">
            <TerminalDots />
            <span className="dcp-label">{requests.length > 0 ? t('Response') : t('Example')}</span>
            {responses.length > 1 ? (
              <Choose label={t('Response example')} entries={responses} value={res.id} onChange={(v) => onSelect('response', v)} />
            ) : (
              <span className="dcp-title">{plain(tr(res.caption))}</span>
            )}
            <CopyButton value={res.code} label={t('Copy {name}', { name: plain(tr(res.caption)).toLowerCase() })} />
          </div>
          <pre className="dcp-code" aria-label={plain(tr(res.caption))} tabIndex={0}>
            <code>
              <Highlighted code={res.code} lang="json" />
            </code>
          </pre>
        </section>
      )}
    </aside>
  );
}
