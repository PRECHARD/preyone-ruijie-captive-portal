import type { ReactNode } from 'react';

export type IconName = 'close' | 'edit' | 'refresh' | 'plus' | 'lock' | 'check' | 'menu';

/** Shared stroke icons for the invoice workspace (24px grid, 1.8 stroke). */
const PATHS: Record<IconName, ReactNode> = {
  close: <path d="M6 6l12 12M18 6 6 18" />,
  edit: (
    <>
      <path d="M15.5 5.5 18.5 8.5 8 19H5v-3Z" />
      <path d="m13.5 7.5 3 3" />
    </>
  ),
  refresh: (
    <>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5V9H15" />
    </>
  ),
  plus: <path d="M12 5.25v13.5M5.25 12h13.5" />,
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
      <path d="M12 14.5v2" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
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
