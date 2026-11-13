import { Fragment } from 'react';
import { Link } from 'react-router-dom';

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Renders text with `[label](target)` links: in-app paths use the router, everything else opens safely. No HTML is ever injected. */
export function Inline({ text }: { text: string }) {
  const out: JSX.Element[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(LINK)) {
    const [whole, label = '', target = ''] = m;
    if (m.index > last) out.push(<Fragment key={`t${i}`}>{text.slice(last, m.index)}</Fragment>);
    if (target.startsWith('/')) {
      out.push(
        <Link key={`l${i}`} to={target}>
          {label}
        </Link>,
      );
    } else if (target.startsWith('mailto:')) {
      out.push(
        <a key={`l${i}`} href={target}>
          {label}
        </a>,
      );
    } else {
      out.push(
        <a key={`l${i}`} href={target} target="_blank" rel="noopener noreferrer">
          {label}
        </a>,
      );
    }
    last = m.index + whole.length;
    i++;
  }
  if (last < text.length) out.push(<Fragment key="end">{text.slice(last)}</Fragment>);
  return <>{out}</>;
}
