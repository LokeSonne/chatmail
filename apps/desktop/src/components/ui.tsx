import { hashIndex, initials, type Address } from '@chatmail/core';
import { avatarColors, v } from '@chatmail/tokens';
import { useId, type ReactNode } from 'react';

export function Avatar({ person, label, size = 'md' }: { person?: Address; label?: string; size?: 'sm' | 'md' | 'lg' }) {
  const seed = person?.address ?? label ?? '?';
  const color = v.avatar[hashIndex(seed, avatarColors.light.length)];
  return (
    <div aria-hidden="true" className={`avatar avatar--${size}`} style={{ background: color }}>
      {label ?? (person ? initials(person) : '?')}
    </div>
  );
}

const icons = {
  chat: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />,
  feed: (
    <>
      <path d="M4 11a9 9 0 0 1 9 9" />
      <path d="M4 4a16 16 0 0 1 16 16" />
      <circle cx="5" cy="19" r="1.5" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  send: (
    <>
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </>
  ),
  expand: (
    <>
      <path d="M15 3h6v6" />
      <path d="M9 21H3v-6" />
      <path d="m21 3-7 7" />
      <path d="m3 21 7-7" />
    </>
  ),
  collapse: (
    <>
      <path d="M4 14h6v6" />
      <path d="M20 10h-6V4" />
      <path d="m14 10 7-7" />
      <path d="m3 21 7-7" />
    </>
  ),
  chevron: <path d="m6 9 6 6 6-6" />,
  compose: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  close: (
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>
  ),
  paperclip: <path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.6 8.6a2 2 0 0 1-2.8-2.8L15 7.5" />,
  clock: (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2 2" />
      <path d="M5 3 2 6" />
      <path d="m22 6-3-3" />
    </>
  ),
  unread: (
    <>
      <path d="M22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h11" />
      <path d="m2 7 10 6 4.5-2.7" />
      <circle cx="19" cy="5" r="3" />
    </>
  ),
  inbox: (
    <>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  people: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M19 8v6" />
      <path d="M22 11h-6" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M17.9 17.9A10 10 0 0 1 12 20c-7 0-10-8-10-8a18 18 0 0 1 5.1-5.9" />
      <path d="M9.9 4.2A9 9 0 0 1 12 4c7 0 10 8 10 8a18 18 0 0 1-2.2 3.2" />
      <path d="m2 2 20 20" />
    </>
  ),
  sync: (
    <>
      <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
      <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M3 21v-5h5" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof icons;

/** Three wave layers, back to front, each shifted half a wave. Same shapes as public/favicon.svg. */
const waves = [
  'M-64 120V74C-48 74 -48 58 -32 58C-16 58 -16 74 0 74C16 74 16 58 32 58C48 58 48 74 64 74C80 74 80 58 96 58C112 58 112 74 128 74C144 74 144 58 160 58C176 58 176 74 192 74V120Z',
  'M-96 120V90C-80 90 -80 74 -64 74C-48 74 -48 90 -32 90C-16 90 -16 74 0 74C16 74 16 90 32 90C48 90 48 74 64 74C80 74 80 90 96 90C112 90 112 74 128 74C144 74 144 90 160 90V120Z',
  'M-80 120V106C-64 106 -64 90 -48 90C-32 90 -32 106 -16 106C0 106 0 90 16 90C32 90 32 106 48 106C64 106 64 90 80 90C96 90 96 106 112 106C128 106 128 90 144 90V120Z',
];

/** The Coast mark: a low sun over layered waves, seen through a round window. */
export function CoastMark({ size = 40 }: { size?: number }) {
  const clip = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden="true" className="coast-mark">
      <clipPath id={clip}>
        <circle cx="60" cy="60" r="60" />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect width="120" height="120" style={{ fill: v.color.logoSky }} />
        <circle cx="80" cy="44" r="16" style={{ fill: v.color.logoSun }} />
        <path d={waves[0]} style={{ fill: v.color.logoLagoon }} />
        <path d={waves[1]} style={{ fill: v.color.logoSurf }} />
        <path d={waves[2]} style={{ fill: v.color.logoDeep }} />
      </g>
    </svg>
  );
}

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icons[name]}
    </svg>
  );
}

export function formatTime(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const today = new Date(now);
  const sameDay = d.toDateString() === today.toDateString();
  if (sameDay) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const days = (today.getTime() - d.getTime()) / 86_400_000;
  if (days < 6) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function fileExt(name: string): string {
  return (name.split('.').pop() ?? 'FILE').slice(0, 4).toUpperCase();
}
