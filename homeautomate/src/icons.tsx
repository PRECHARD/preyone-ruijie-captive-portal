import type { ReactNode } from 'react';

/** Shared line icons for the marketing surface and its navigation. */

export type IconName =
  | 'bolt'
  | 'shield'
  | 'climate'
  | 'camera'
  | 'energy'
  | 'satellite'
  | 'spark'
  | 'arrow'
  | 'check'
  | 'lock'
  | 'wifi'
  | 'key'
  | 'home'
  | 'mail'
  | 'phone'
  | 'chat'
  | 'pin'
  | 'menu'
  | 'speaker'
  | 'curtain'
  | 'garage'
  | 'frost'
  | 'intercom'
  | 'sensor'
  | 'hub';

const ICON_PATHS: Record<IconName, ReactNode> = {
  bolt: <path d="M13 2 4.5 13.5H11l-1 8.5L19.5 10H13Z" />,
  shield: (
    <>
      <path d="M12 3 5 6v6c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9V6Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  climate: (
    <>
      <path d="M10 13.6V5a2 2 0 1 1 4 0v8.6a4.5 4.5 0 1 1-4 0Z" />
      <path d="M12 8v7" />
    </>
  ),
  camera: (
    <>
      <rect x="3" y="6.5" width="13" height="11" rx="2" />
      <path d="m16 10 5-3v10l-5-3" />
    </>
  ),
  energy: (
    <>
      <path d="M4 19V9M10 19V5M16 19v-7M22 19V3" />
    </>
  ),
  satellite: (
    <>
      <path d="M5 13a8 8 0 0 0 6 6M2 10a12 12 0 0 0 9 9" />
      <path d="m13 5 6 6-2.5 2.5L19 19l-2 2-5.5-2.5L9 16Z" />
    </>
  ),
  spark: (
    <>
      <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  arrow: <path d="M4 12h15m-5.5-5.5L19 12l-5.5 5.5" />,
  check: <path d="m5 12.5 4.5 4.5L19 6.5" />,
  lock: (
    <>
      <rect x="4.5" y="10" width="15" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>
  ),
  wifi: (
    <>
      <path d="M3.5 9a13 13 0 0 1 17 0" />
      <path d="M6.8 12.5a8.4 8.4 0 0 1 10.4 0" />
      <path d="M10 16a4 4 0 0 1 4 0" />
      <circle cx="12" cy="19" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="8" r="4" />
      <path d="m11 11 9 9M17 17l2-2M14 14l2-2" />
    </>
  ),
  home: (
    <>
      <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1Z" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  phone: (
    <path d="M6.5 3.5 9 9l-2 2a14 14 0 0 0 6 6l2-2 5.5 2.5v3a2 2 0 0 1-2.2 2A18.5 18.5 0 0 1 3.5 5.7 2 2 0 0 1 5.5 3.5Z" />
  ),
  chat: (
    <>
      <path d="M21 12a8 8 0 0 1-8 8H6l-3 2 1-4.2A8 8 0 1 1 21 12Z" />
      <path d="M8.5 11h.01M12 11h.01M15.5 11h.01" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11Z" />
      <circle cx="12" cy="10" r="2.6" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  speaker: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 5.6a6.4 6.4 0 0 1 6.4 6.4M12 2.8a9.2 9.2 0 0 1 9.2 9.2" />
      <path d="M12 18.4a6.4 6.4 0 0 1-6.4-6.4M12 21.2A9.2 9.2 0 0 1 2.8 12" />
    </>
  ),
  curtain: (
    <>
      <path d="M3 4h18M5 4v16M9.5 4v16M14.5 4v16M19 4v16M3 20h18" />
      <path d="M5 8h4.5M14.5 8H19M5 14h4.5M14.5 14H19" />
    </>
  ),
  garage: (
    <>
      <path d="M4 21V9l8-5 8 5v12" />
      <path d="M8 21v-8h8v8M8 16.5h8M8 19h8" />
    </>
  ),
  frost: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M12 7v10M7.5 9.5l9 5M16.5 9.5l-9 5" />
    </>
  ),
  intercom: (
    <>
      <rect x="3.5" y="5" width="17" height="12" rx="2" />
      <circle cx="12" cy="11" r="2.6" />
      <path d="M9 21h6" />
    </>
  ),
  sensor: (
    <>
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14" />
    </>
  ),
  hub: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <circle cx="12" cy="12" r="2.4" />
      <path d="M12 4v3M12 17v3M4 12h3M17 12h3" />
    </>
  ),
};

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {ICON_PATHS[name]}
    </svg>
  );
}
