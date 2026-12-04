import { useState } from 'react';

interface AvatarProps {
  src?: string;
  name: string;
  size?: 'xs' | 'sm' | 'md';
}

const SIZE_MAP = {
  xs: 'h-5 w-5 text-[10px]',
  sm: 'h-7 w-7 text-xs',
  md: 'h-9 w-9 text-sm',
};

export function Avatar({ src, name, size = 'sm' }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const initials = name
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  if (!src || failed) {
    return (
      <span
        aria-label={name}
        className={`${SIZE_MAP[size]} inline-flex shrink-0 items-center justify-center rounded-full bg-[#1D2029] font-semibold text-zinc-100 ring-1 ring-white/15`}
      >
        {initials}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${SIZE_MAP[size]} shrink-0 rounded-full object-cover ring-1 ring-white/15 bg-[#1D2029]`}
    />
  );
}
