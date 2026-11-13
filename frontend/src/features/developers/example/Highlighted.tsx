import { Fragment, useMemo } from 'react';
import { tokenize, type Language } from './highlight';

/** Syntax-coloured code as React text nodes (never HTML). The colours come from `.hl-*` classes in example.css. */
export function Highlighted({ code, language }: { code: string; language: Language }) {
  const tokens = useMemo(() => tokenize(code, language), [code, language]);
  return (
    <>
      {tokens.map((t, i) =>
        t.type === 'plain' ? (
          <Fragment key={i}>{t.text}</Fragment>
        ) : (
          <span key={i} className={`hl-${t.type}`}>
            {t.text}
          </span>
        ),
      )}
    </>
  );
}
