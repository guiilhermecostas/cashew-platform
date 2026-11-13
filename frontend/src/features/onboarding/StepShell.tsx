import { useEffect, useRef, type ReactNode } from 'react';
import { Card } from '../../components/ui';
import './onboarding.css';

/** Card with a focusable heading: when the step changes, focus moves here so screen-reader and keyboard users land at the top. */
export function StepShell({
  title,
  description,
  children,
  focusOnMount = false,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
  focusOnMount?: boolean;
}) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnMount) h.current?.focus();
  }, [focusOnMount]);
  return (
    <Card padded className="wizard-card">
      <div className="step-head">
        <h2 ref={h} tabIndex={-1}>
          {title}
        </h2>
        <p>{description}</p>
      </div>
      {children}
    </Card>
  );
}
