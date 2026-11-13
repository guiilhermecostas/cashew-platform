import { useMemo, useState } from 'react';
import { Badge, Button, Icon, Input, Select } from '../../../components/ui';
import { CodeTabs } from './blocks';
import { BUILDERS, renderAll, type FieldDef, type MetaPair, type Values } from './content';
import { useDocs } from './context';

const MAX_PAIRS = 10;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The key prefix to use follows the header's Test / Live switch. */
export const modeNote = (mode: 'test' | 'live') =>
  mode === 'test' ? 'Test mode: use a key that starts with sk_test_' : 'LIVE mode (real money): use a key that starts with sk_live_';

/**
 * Request builder: a small form that writes the request in cURL, Node.js, Python, PHP and Go as you type.
 * It never sends anything and has NO field for a secret key: the snippets always show the placeholder YOUR_SECRET_KEY.
 */
export function Builder({ id }: { id: string }) {
  const def = BUILDERS[id];
  const { base, mode } = useDocs();
  const [values, setValues] = useState<Values>(() => clone(def?.defaults ?? {}));
  const result = useMemo(() => def?.build(values), [def, values]);
  if (!def || !result) return null;
  const errors = result.ok ? {} : result.errors;
  const set = (key: string, v: string | MetaPair[]) => setValues((s) => ({ ...s, [key]: v }));

  return (
    <section className="docs-builder" aria-label={`Request builder: ${def.title}`}>
      <div className="docs-builder-head">
        <h4>Request builder</h4>
        <Badge tone={mode === 'test' ? 'brand' : 'warn'}>{mode === 'test' ? 'Test mode: sk_test_ key' : 'Live mode: sk_live_ key'}</Badge>
        {def.fields.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setValues(clone(def.defaults))}>
            Reset
          </Button>
        )}
      </div>
      <p className="muted small">{def.intro}</p>
      {def.fields.length > 0 && (
        <div className="docs-builder-form">
          {def.fields.map((f) => (
            <FieldView key={f.key} f={f} value={values[f.key]} error={errors[f.key]} onChange={(v) => set(f.key, v)} />
          ))}
        </div>
      )}
      <p className="docs-builder-safe">
        <Icon name="lock" size={14} />
        <span>
          This form only writes code. Secret keys are never typed here and nothing is sent from this page: the snippets use the placeholder{' '}
          <code className="mono">YOUR_SECRET_KEY</code>. Keep your real key on your server.
        </span>
      </p>
      <div aria-live="polite">
        {result.ok ? (
          <CodeTabs label={def.title} sample={renderAll(result.req, base, modeNote(mode))} />
        ) : (
          <p className="docs-builder-invalid" role="status">
            Fix the highlighted fields to see the code.
          </p>
        )}
      </div>
    </section>
  );
}

function FieldView({
  f,
  value,
  error,
  onChange,
}: {
  f: FieldDef;
  value: string | MetaPair[] | undefined;
  error: string | undefined;
  onChange: (v: string | MetaPair[]) => void;
}) {
  if (f.kind === 'text')
    return (
      <Input
        label={f.label}
        hint={f.hint}
        error={error}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        spellCheck={false}
        {...(f.maxLength ? { maxLength: f.maxLength } : {})}
        className={f.mono ? 'mono' : undefined}
      />
    );
  if (f.kind === 'select')
    return (
      <Select
        label={f.label}
        hint={f.hint}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        options={f.options.map(([v, l]) => ({ value: v, label: l }))}
      />
    );
  const rows = Array.isArray(value) ? value : [];
  const upd = (i: number, p: Partial<MetaPair>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <fieldset className="docs-meta">
      <legend className="field-label">{f.label}</legend>
      {rows.map((r, i) => (
        <div key={i} className="docs-meta-row">
          <Input
            label={`Key ${i + 1}`}
            hideLabel
            value={r.k}
            placeholder="key"
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => upd(i, { k: e.target.value })}
          />
          <Input
            label={`Value ${i + 1}`}
            hideLabel
            value={r.v}
            placeholder="value"
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => upd(i, { v: e.target.value })}
          />
          <Button
            iconOnly
            variant="ghost"
            size="sm"
            aria-label={`Remove metadata pair ${i + 1}`}
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
          >
            <Icon name="close" size={14} />
          </Button>
        </div>
      ))}
      {rows.length < MAX_PAIRS && (
        <Button size="sm" onClick={() => onChange([...rows, { k: '', v: '' }])} leftIcon={<Icon name="plus" size={13} />}>
          Add metadata
        </Button>
      )}
      {f.hint && <div className="field-hint">{f.hint}</div>}
      {error && (
        <div role="alert" className="field-error">
          <Icon name="alert" />
          <span>{error}</span>
        </div>
      )}
    </fieldset>
  );
}
