import { passwordFeedback } from './password';
import { t } from '../../i18n';

/** Live strength meter. Announced politely; relies on text as well as colour. */
export function PasswordStrength({
  password,
  email,
  firstName,
  lastName,
}: {
  password: string;
  email?: string;
  firstName?: string;
  lastName?: string;
}) {
  const f = passwordFeedback(password, {
    ...(email ? { email } : {}),
    ...(firstName ? { firstName } : {}),
    ...(lastName ? { lastName } : {}),
  });
  return (
    <div className="strength" data-level={f.level}>
      <div className="strength-bars" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="strength-text" aria-live="polite">
        <span>
          {f.level === 0
            ? t('Use 12 or more characters. A passphrase works well.')
            : f.problem && password.length >= 12
              ? f.problem
              : f.label}
        </span>
        {f.level > 1 && <span>{f.level >= 3 ? t('Good to go') : ''}</span>}
      </div>
    </div>
  );
}
