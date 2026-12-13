import { useEffect, useRef, type ReactNode } from 'react';

/**
 * Accessible modal shell shared by the POS dialogs.
 *
 * Behaviour: backdrop click closes, Escape closes, Tab is trapped inside the
 * card, focus moves to the first control on open and returns to the element
 * that opened the dialog on close. Set `closeOnEscape={false}` /
 * `dismissible={false}` for steps that must be completed deliberately
 * (e.g. a blind cash-up count).
 */
export default function Modal({
  onClose,
  children,
  cardClassName = '',
  backdropClassName = '',
  ariaLabel,
  labelledBy,
  dismissible = true,
  closeOnEscape = true,
}: {
  onClose: () => void;
  children: ReactNode;
  cardClassName?: string;
  backdropClassName?: string;
  ariaLabel?: string;
  labelledBy?: string;
  dismissible?: boolean;
  closeOnEscape?: boolean;
}) {
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const card = cardRef.current;
    const focusable = () =>
      Array.from(
        card?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
        ) || []
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);

    const initial = focusable()[0] || card;
    initial?.focus?.({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && closeOnEscape) {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !card) return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        card.focus({ preventScroll: true });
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
    // onClose is intentionally read from the latest render via the keydown
    // listener re-binding below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeOnEscape, onClose]);

  return (
    <div
      className={`modal-backdrop${backdropClassName ? ` ${backdropClassName}` : ''}`}
      onClick={dismissible ? onClose : undefined}
    >
      <div
        ref={cardRef}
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
