import type { ReactNode } from 'react';

export type IconName =
  | 'register'
  | 'docs'
  | 'stock'
  | 'finance'
  | 'settings'
  | 'shift'
  | 'user'
  | 'switch'
  | 'logout'
  | 'chevron'
  | 'close'
  | 'plus'
  | 'minus'
  | 'edit'
  | 'trash'
  | 'restore'
  | 'adjust'
  | 'cash'
  | 'card'
  | 'print'
  | 'share'
  | 'search'
  | 'refresh'
  | 'check';

/** One consistent stroke icon language for the till (24px grid, 1.8 stroke). */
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
