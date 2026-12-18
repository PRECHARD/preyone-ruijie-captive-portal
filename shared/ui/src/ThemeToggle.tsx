import { useEffect, useState } from 'react';
import { getThemeMode, toggleThemeMode, type ThemeMode } from './themeMode';

/**
 * Sun / moon day-night switch. Sun is visible while the workspace is in light
 * mode, moon while it is in dark mode; the two icons crossfade and rotate when
 * toggled. The accessible label describes the mode the button will switch to.
 * Shared by every Preyone SPA.
 */
export default function ThemeToggle({ className }: { className?: string }) {
  const [mode, setMode] = useState<ThemeMode>(() => getThemeMode());

  useEffect(() => {
    const onStorage = () => setMode(getThemeMode());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const next: ThemeMode = mode === 'light' ? 'dark' : 'light';
  return (
    <button
      type="button"
      className={`theme-toggle theme-toggle--${mode}${className ? ` ${className}` : ''}`}
      onClick={() => setMode(toggleThemeMode())}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
    >
      <span className="theme-toggle-icons" aria-hidden>
        <svg
          className="theme-toggle-icon theme-toggle-icon--sun"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4-1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
        <svg
          className="theme-toggle-icon theme-toggle-icon--moon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z" />
        </svg>
      </span>
    </button>
  );
}
