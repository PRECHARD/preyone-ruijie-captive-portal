import { useEffect, useRef, type ReactNode } from 'react';

export interface ModalProps {
  /** `card` = centred POS modal-card; `overlay` = invoice slide-over sheet. */
  variant?: 'card' | 'overlay';
  onClose: () => void;
  children: ReactNode;
  /** Extra classes for the card panel (card variant only). */
  cardClassName?: string;
  /** Extra classes for the backdrop. */
  backdropClassName?: string;
  ariaLabel?: string;
  labelledBy?: string;
  /** Backdrop click closes. */
  dismissible?: boolean;
  /** Escape closes. */
  closeOnEscape?: boolean;
}

/**
 * Accessible modal shell shared by the POS and invoice workspaces.
 *
 * Behaviour: backdrop dismissal (click for card, mouse-down for overlay),
 * Escape to close, Tab trapped inside the panel, initial focus on the first
 * control and focus restored to the opener on close. Styles stay app-owned:
 * the POS passes its modal-card classes, the invoice keeps its slide-over
 * sheet layout untouched (panel renders `display: contents`).
 */
export default function Modal({
  variant = 'card',
  onClose,
  children,
  cardClassName = '',
  backdropClassName = '',
  ariaLabel,
  labelledBy,
  dismissible = true,
  closeOnEscape = true,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Keep a stable ref so callers passing an inline onClose don't retrigger
  // the focus/keyboard effect on every render (which would steal focus).
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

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
        // Let a focused control that handles Escape itself (the invoice
        // inline document-number editor) keep the keystroke.
        if ((event.target as HTMLElement | null)?.closest?.('.doc-number-edit')) return;
        event.preventDefault();
        onCloseRef.current();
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
  }, [closeOnEscape]);

  if (variant === 'overlay') {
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

  return (
    <div
      className={`modal-backdrop${backdropClassName ? ` ${backdropClassName}` : ''}`}
      onClick={dismissible ? onClose : undefined}
    >
      <div
        ref={panelRef}
        className={`modal-card${cardClassName ? ` ${cardClassName}` : ''}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        tabIndex={-1}
      >
        {children}
      </div>
    </div>
  );
}
