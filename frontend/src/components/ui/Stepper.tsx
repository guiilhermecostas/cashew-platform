import { t } from '../../i18n';
export interface StepperProps {
  steps: Array<{ id: string; label: string }>;
  current: string;
}

/** Progress through a multi-step flow (onboarding). Marks the current step with aria-current="step". */
export function Stepper({ steps, current }: StepperProps) {
  const idx = Math.max(
    0,
    steps.findIndex((s) => s.id === current),
  );
  return (
    <ol className="stepper" aria-label={t('Progress')}>
      {steps.map((s, i) => (
        <li
          key={s.id}
          className="step"
          data-state={i < idx ? 'done' : i === idx ? 'current' : 'todo'}
          aria-current={i === idx ? 'step' : undefined}
        >
          <span>
            <span className="step-n">{i + 1}</span>
            <span className="step-text">{s.label}</span>
            {i < idx && <span className="sr-only"> {t('(completed)')}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
