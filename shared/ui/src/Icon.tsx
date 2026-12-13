import type { ReactNode } from 'react';

export type IconName =
  // POS till
  | 'register'
  | 'stock'
  | 'shift'
  | 'user'
  | 'switch'
  | 'logout'
  | 'minus'
  | 'trash'
  | 'restore'
  | 'adjust'
  | 'cash'
  | 'card'
  | 'print'
  | 'share'
  | 'search'
  // Invoice workspace
  | 'dashboard'
  | 'aging'
  | 'wallet'
  | 'ledger'
  | 'gear'
  | 'types'
  | 'pos'
  | 'external'
  | 'lock'
  | 'menu'
  // Shared actions
  | 'docs'
  | 'finance'
  | 'settings'
  | 'chevron'
  | 'close'
  | 'plus'
  | 'edit'
  | 'refresh'
  | 'check';

/** One stroke icon language (24px grid, 1.8 stroke) for every Preyone SPA. */
const PATHS: Record<IconName, ReactNode> = {
  register: (
    <>
      <path d="M7 8V4.75h10V8" />
      <rect x="4.75" y="8" width="14.5" height="7.5" rx="1.5" />
      <path d="M7 13h10v6.25H7Z" />
      <path d="M16.5 10.5h.01" />
    </>
  ),
  docs: (
    <>
      <path d="M7.5 3.75h6.25L18 8v11.25a1.5 1.5 0 0 1-1.5 1.5h-9a1.5 1.5 0 0 1-1.5-1.5v-14a1.5 1.5 0 0 1 1.5-1.5Z" />
      <path d="M13.75 3.75V8H18" />
      <path d="M9 12.5h6M9 16h6" />
    </>
  ),
  stock: (
    <>
      <path d="M4 8.25 12 4l8 4.25v7.5L12 20l-8-4.25Z" />
      <path d="M4 8.25 12 12.5l8-4.25M12 12.5V20" />
    </>
  ),
  finance: (
    <>
      <path d="M4 19.5h16" />
      <path d="M7 16V9.5" />
      <path d="M12 16V6.5" />
      <path d="M17 16v-4" />
      <path d="M4.5 6.5h15" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
  shift: (
    <>
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 7.5V12l3 1.75" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c1.2-3.2 3.9-4.75 7-4.75s5.8 1.55 7 4.75" />
    </>
  ),
  switch: (
    <>
      <path d="M7 4.5 3.5 8 7 11.5" />
      <path d="M3.5 8H17" />
      <path d="m17 12.5 3.5 3.5-3.5 3.5" />
      <path d="M20.5 16H7" />
    </>
  ),
  logout: (
    <>
      <path d="M12 3v8" />
      <path d="M18.4 6.6a9 9 0 1 1-12.77.04" />
    </>
  ),
  chevron: <path d="m6.5 9.25 5.5 5.5 5.5-5.5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  plus: <path d="M12 5.25v13.5M5.25 12h13.5" />,
  minus: <path d="M5.25 12h13.5" />,
  edit: (
    <>
      <path d="M15.5 5.5 18.5 8.5 8 19H5v-3Z" />
      <path d="m13.5 7.5 3 3" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 6h15" />
      <path d="M9.5 6V4.75A.75.75 0 0 1 10.25 4h3.5a.75.75 0 0 1 .75.75V6" />
      <path d="M6.5 6l.75 12.25A1.75 1.75 0 0 0 9 20h6a1.75 1.75 0 0 0 1.75-1.75L17.5 6" />
      <path d="M10 10.5v5M14 10.5v5" />
    </>
  ),
  restore: (
    <>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
      <path d="M4.5 4.5V9H9" />
    </>
  ),
  adjust: (
    <>
      <path d="M5 7.5h14M5 16.5h14" />
      <circle cx="9" cy="7.5" r="2" />
      <circle cx="15" cy="16.5" r="2" />
    </>
  ),
  cash: (
    <>
      <rect x="3" y="6.5" width="18" height="11" rx="2" />
      <circle cx="12" cy="12" r="2.75" />
      <path d="M6 9.5h.01M18 14.5h.01" />
    </>
  ),
  card: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2" />
      <path d="M3 10h18" />
      <path d="M6.5 15h4" />
    </>
  ),
  print: (
    <>
      <path d="M7 8V3.75h10V8" />
      <rect x="4.75" y="8" width="14.5" height="7.5" rx="1.5" />
      <path d="M7 13h10v6.25H7Z" />
    </>
  ),
  share: (
    <>
      <path d="M14 4h6v6" />
      <path d="m20 4-9 9" />
      <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.25" />
      <path d="m15.75 15.75 4.25 4.25" />
    </>
  ),
  refresh: (
    <>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5V9H15" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  dashboard: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="3.5" width="7" height="4.2" rx="1.4" />
      <rect x="13.5" y="10.7" width="7" height="9.8" rx="1.6" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
    </>
  ),
  aging: (
    <>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
      <path d="M4.5 4.5V9H9" />
      <path d="M12 8.25v4.5l3 1.75" />
    </>
  ),
  wallet: (
    <>
      <path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5Z" />
      <path d="M4 9.75h16" />
      <path d="M15.75 13.5H17" />
    </>
  ),
  ledger: (
    <>
      <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3h12A1.5 1.5 0 0 1 20 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 5 19.5Z" />
      <path d="M8.5 3v18" />
      <path d="M12 8.5h4M12 12h4" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M19.4 14.2a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V20a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H4a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 5.65 7.8a1.7 1.7 0 0 0-.34-1.87l-.06-.06A2 2 0 1 1 8.08 3.04l.06.06a1.7 1.7 0 0 0 1.87.34H10a1.7 1.7 0 0 0 1.03-1.56V2a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V8a1.7 1.7 0 0 0 1.56 1.03H22a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.56 1.03Z" />
    </>
  ),
  types: (
    <>
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h5.1a2 2 0 0 1 1.42.59l7.39 7.39a2 2 0 0 1 0 2.83l-5.1 5.1a2 2 0 0 1-2.83 0L4.59 12.6A2 2 0 0 1 4 11.18Z" />
      <circle cx="8.25" cy="8.25" r="1.25" />
    </>
  ),
  pos: (
    <>
      <path d="M7 8V4.75h10V8" />
      <rect x="4.75" y="8" width="14.5" height="7.5" rx="1.5" />
      <path d="M7 13h10v6.25H7Z" />
      <path d="M16.5 10.5h.01" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6" />
      <path d="m20 4-9 9" />
      <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
      <path d="M12 14.5v2" />
    </>
  ),
  menu: <path d="M4.5 7h15M4.5 12h15M4.5 17h15" />,
};

export default function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      className={`icon${className ? ` ${className}` : ''}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
