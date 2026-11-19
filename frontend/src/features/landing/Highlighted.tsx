import { tokenize } from './snippets';

/** Code as coloured spans of text (never HTML): `tk-<kind>` classes, see LandingSections.css / Showpiece.css. */
export function Highlighted({ code }: { code: string }) {
  return (
    <>
      {tokenize(code).map(([text, kind], i) =>
        kind ? (
          <span key={i} className={`tk-${kind}`}>
            {text}
          </span>
        ) : (
          text
        ),
      )}
    </>
  );
}
