/** Client-side mirror of the API password policy (length first, no composition rules). The server stays the authority. */
const COMMON = new Set(
  'password,password1,password123,passw0rd,qwerty,qwerty123,letmein,welcome,welcome123,admin123,iloveyou,abc12345,123456789012,changeme,secret123,cashew,cashew123,hello123456'.split(
    ',',
  ),
);
const SEQUENCES = ['abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm', '0123456789', '9876543210'];

export const MIN_PASSWORD_LENGTH = 12;

export interface PasswordFeedback {
  /** 0 = empty, 1 = weak … 4 = strong */
  level: 0 | 1 | 2 | 3 | 4;
  label: string;
  /** Present when the policy would reject it (shown as an error after the first submit, as a hint while typing). */
  problem: string | null;
}

export function passwordFeedback(pw: string, ctx: { email?: string; firstName?: string; lastName?: string } = {}): PasswordFeedback {
  if (!pw) return { level: 0, label: '', problem: null };
  const lower = pw.toLowerCase();
  if (pw.length < MIN_PASSWORD_LENGTH)
    return {
      level: 1,
      label: `${MIN_PASSWORD_LENGTH - pw.length} more character${MIN_PASSWORD_LENGTH - pw.length === 1 ? '' : 's'} needed`,
      problem: `Use at least ${MIN_PASSWORD_LENGTH} characters`,
    };
  let problem: string | null = null;
  const stripped = lower.replace(/[^a-z0-9]/g, '');
  const local = ctx.email?.split('@')[0]?.toLowerCase();
  if (COMMON.has(lower)) problem = 'This password is too common. Choose something harder to guess.';
  else if (/^(.)\1+$/.test(pw)) problem = 'Avoid repeating a single character.';
  else if (stripped.length >= 8 && SEQUENCES.some((s) => s.includes(stripped))) problem = 'Avoid keyboard or alphabet sequences.';
  else if (local && local.length >= 4 && lower.includes(local)) problem = 'Your password should not contain your email address.';
  else if ([ctx.firstName, ctx.lastName].some((n) => n && n.length >= 4 && lower.includes(n.toLowerCase())))
    problem = 'Your password should not contain your name.';
  else if (new Set(pw).size < 5) problem = 'Use a wider variety of characters.';
  if (problem) return { level: 1, label: 'Too easy to guess', problem };
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (pw.length >= 20 || (pw.length >= 16 && variety >= 3)) return { level: 4, label: 'Strong', problem: null };
  if (pw.length >= 16 || variety >= 3) return { level: 3, label: 'Good', problem: null };
  return { level: 2, label: 'Okay — longer is stronger', problem: null };
}
