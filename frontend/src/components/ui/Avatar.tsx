import { useState } from 'react';
import defaultAvatar from '../../assets/images/default-avatar.png';

const SIZE_PX = { sm: 24, md: 28, lg: 36 } as const;

export interface AvatarProps {
  /** Person's name: used for the initials fallback and, when `label` is set, as the accessible name. */
  name: string;
  size?: keyof typeof SIZE_PX;
  /** Expose the avatar to assistive tech (role="img" + name). Leave off when the name is already rendered next to it. */
  label?: boolean;
  /**
   * Image URL. Defaults to the bundled default profile picture. Pass `null` to show the initials instead.
   * Only same-origin / bundled images are allowed by the CSP, so user-uploaded pictures must be served from our own origin.
   */
  src?: string | null;
}

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/** Round profile picture (default image) with an initials fallback if the image is missing or fails to load. */
export function Avatar({ name, size = 'md', label, src = defaultAvatar }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const px = SIZE_PX[size];
  return (
    <span
      className={size === 'md' ? 'avatar' : `avatar avatar-${size}`}
      role={label ? 'img' : undefined}
      aria-label={label ? name : undefined}
      aria-hidden={label ? undefined : true}
    >
      {src && !failed ? (
        <img
          className="avatar-img"
          src={src}
          alt=""
          width={px}
          height={px}
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        initialsOf(name)
      )}
    </span>
  );
}
