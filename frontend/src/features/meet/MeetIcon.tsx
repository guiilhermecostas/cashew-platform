import type { SVGProps } from 'react';
import { Icon, type IconName } from '../../components/ui';

/**
 * The icons only the meeting page draws (microphone, camera off, screen, hang up, chat, people). They live here, not in the shared set, so that the first
 * page every visitor loads does not carry them; anything else falls back to the shared `Icon`.
 */
const OWN = {
  'video-off': 'M3 3l18 18M15 15v2a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h1M9.5 5H13a2 2 0 012 2v3.5l6-3.5v10',
  mic: 'M12 3a3 3 0 00-3 3v5a3 3 0 006 0V6a3 3 0 00-3-3zM6 11a6 6 0 0012 0M12 17v4M9 21h6',
  'mic-off': 'M3 3l18 18M9 9v2a3 3 0 004.6 2.5M15 10V6a3 3 0 00-5.8-1M6 11a6 6 0 009.2 5M18 11a6 6 0 01-.7 2.8M12 17v4M9 21h6',
  screen: 'M3 5h18v11H3zM8 21h8M12 16v5',
  'hang-up': 'M2.5 14.5c5.5-5 13.5-5 19 0l-2.2 3-3.8-1.6v-2.6a11 11 0 00-7 0v2.6L4.7 17.5z',
  users: 'M16 20v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1M9.5 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM21 20v-1a4 4 0 00-3-3.9M16 4.2a3.5 3.5 0 010 6.6',
  chat: 'M4 5h16v11H11l-5 4v-4H4z',
  maximize: 'M8 3H5a2 2 0 00-2 2v3M16 3h3a2 2 0 012 2v3M8 21H5a2 2 0 01-2-2v-3M16 21h3a2 2 0 002-2v-3',
  minimize: 'M8 3v3a2 2 0 01-2 2H3M21 8h-3a2 2 0 01-2-2V3M3 16h3a2 2 0 012 2v3M16 21v-3a2 2 0 012-2h3',
  paperclip: 'M21 11.5l-8.6 8.6a5 5 0 01-7-7l8.6-8.6a3.5 3.5 0 015 5L10.4 18a2 2 0 01-3-3l7.8-7.8',
  file: 'M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8zM14 3v5h5',
  'user-plus': 'M16 20v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1M9.5 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM19 8v6M16 11h6',
} as const;
export type MeetIconName = keyof typeof OWN | IconName;

export interface MeetIconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: MeetIconName;
  size?: number;
}

/** Decorative by default (aria-hidden). Pass `aria-label` to expose it. */
export function MeetIcon({ name, size = 18, ...rest }: MeetIconProps) {
  if (!(name in OWN)) return <Icon name={name as IconName} size={size} {...rest} />;
  const labelled = rest['aria-label'] !== undefined;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={labelled ? undefined : true}
      role={labelled ? 'img' : undefined}
      focusable="false"
      {...rest}
    >
      <path d={OWN[name as keyof typeof OWN]} />
    </svg>
  );
}
