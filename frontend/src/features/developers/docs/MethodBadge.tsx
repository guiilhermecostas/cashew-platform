import type { HTMLAttributes } from 'react';
import type { HttpMethod } from './content';

/** GET / POST / PUT / DELETE in one consistent, readable style (colour + the word itself: never colour alone). */
export function MethodBadge({ method, className = '', ...rest }: { method: HttpMethod } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span {...rest} className={`docs-method docs-method-${method.toLowerCase()} ${className}`.trim()}>
      {method}
    </span>
  );
}
