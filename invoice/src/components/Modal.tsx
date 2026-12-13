import { useEffect, useRef, type ReactNode } from 'react';

/**
 * Accessible drawer/dialog shell for the invoice workspace overlays.
 *
 * The existing `.overlay` + `.sheet` layout is preserved exactly (the sheet
 * slides in from the right and owns its own scroll region); this wrapper only
 * adds dialog semantics: backdrop mouse-down close, Escape to close, a Tab
 * focus trap, initial focus on the first control and focus restoration when
 * the dialog closes. Pass `dismissible={false}` / `closeOnEscape={false}`
 * while the user is mid-edit so a drawer can never silently discard work.
 */
export default function Modal({
  onClose,
  children,
  ariaLabel,
  labelledBy,
  dismissible = true,
  closeOnEscape = true,
}: {
  onClose: () => void;
  children: ReactNode;
  ariaLabel?: string;
  labelledBy?: string;
  dismissible?: boolean;
  closeOnEscape?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const focusable = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
        ) || []
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);

    const initial = focusable()[0] || panel;
    initial?.focus?.({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && closeOnEscape) {
        // Let a focused control that handles Escape itself (for example the
        // inline document-number editor) keep the keystroke when it stops
        // propagation; listeners here run in the capture phase, so only act
        // when the event target is not that editor.
        if ((event.target as HTMLElement | null)?.closest?.('.doc-number-edit')) return;
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !panel) return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      previouslyFocused?.focus?.({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeOnEscape, onClose]);

  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (dismissible && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        style={{ display: 'contents' }}
      >
        {children}
      </div>
    </div>
  );
}
