import { useEffect, useRef, useState } from 'react';
import Button from './Button';

export interface ConfirmInput {
  label: string;
  placeholder?: string;
  required?: boolean;
  initialValue?: string;
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  /** Optional text field, e.g. a void reason or a new PIN. */
  input?: ConfirmInput;
  onConfirm: (value: string) => Promise<void> | void;
}

export interface ConfirmDialogProps {
  variant?: 'pos' | 'invoice';
  options: ConfirmOptions;
  onClose: () => void;
}

const VARIANT = {
  pos: {
    backdrop: 'modal-backdrop confirm-backdrop',
    card: (danger: boolean) => `modal-card confirm-card-pos${danger ? ' danger' : ''}`,
    titleId: 'pos-confirm-title',
    titleClass: 'modal-title confirm-title-pos',
    kickerClass: 'confirm-kicker',
    messageClass: 'confirm-message',
    fieldClass: 'field-label confirm-field',
    inputClass: undefined as string | undefined,
    errorClass: 'err-msg',
    actionsClass: 'confirm-actions',
    cancel: { variant: 'pos' as const, tone: 'secondary' as const },
    confirm: (danger: boolean) => ({
      variant: 'pos' as const,
      tone: danger ? ('danger' as const) : ('primary' as const),
    }),
  },
  invoice: {
    backdrop: 'overlay confirm-overlay',
    card: (danger: boolean) => `confirm-card${danger ? ' danger' : ''}`,
    titleId: 'preyone-confirm-title',
    titleClass: 'confirm-title',
    kickerClass: 'confirm-kicker',
    messageClass: 'confirm-message',
    fieldClass: 'field confirm-field',
    inputClass: 'input',
    errorClass: 'banner error',
    actionsClass: 'confirm-actions',
    cancel: { variant: 'invoice' as const, tone: 'ghost' as const },
    confirm: (danger: boolean) => ({
      variant: 'invoice' as const,
      tone: danger ? ('danger' as const) : ('primary' as const),
    }),
  },
} as const;

/**
 * Branded confirmation/prompt shared by both workspaces, replacing native
 * confirm()/prompt(). The two SPAs keep their own visual dialects via the
 * `variant` prop; behaviour (Escape, busy state, inline errors) is identical.
 */
export default function ConfirmDialog({ variant = 'pos', options, onClose }: ConfirmDialogProps) {
  const [value, setValue] = useState(options.input?.initialValue ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const v = VARIANT[variant];
  const danger = options.tone === 'danger';

  useEffect(() => {
    if (options.input) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(timer);
    }
  }, [options.input]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onClose]);

  const confirm = async () => {
    if (options.input?.required && !value.trim()) {
      setError(`${options.input.label} is required.`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await options.onConfirm(value.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That action could not be completed.');
    } finally {
      setBusy(false);
    }
  };

  const backdropHandlers =
    variant === 'invoice'
      ? {
          onMouseDown: (event: React.MouseEvent) => {
            if (event.target === event.currentTarget && !busy) onClose();
          },
        }
      : {
          onClick: () => {
            if (!busy) onClose();
          },
        };

  return (
    <div className={v.backdrop} {...backdropHandlers}>
      <div
        className={v.card(danger)}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={v.titleId}
      >
        <span className="confirm-orb" aria-hidden />
        <div className={v.kickerClass}>Preyone secure action</div>
        <h2 id={v.titleId} className={v.titleClass}>
          {options.title}
        </h2>
        <p className={v.messageClass}>{options.message}</p>

        {options.input && (
          <label className={v.fieldClass}>
            {variant === 'invoice' ? <span>{options.input.label}</span> : options.input.label}
            <input
              ref={inputRef}
              className={v.inputClass}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder={options.input.placeholder}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void confirm();
                }
              }}
            />
          </label>
        )}

        {error && (
          <div className={v.errorClass} role="alert">
            {error}
          </div>
        )}

        <div className={v.actionsClass}>
          <Button {...v.cancel} onClick={onClose} disabled={busy}>
            {options.cancelLabel || 'Cancel'}
          </Button>
          <Button {...v.confirm(danger)} onClick={() => void confirm()} disabled={busy}>
            {busy ? 'Working…' : options.confirmLabel || 'Confirm'}
          </Button>
        </div>
      </div>
    </div>
  );
}
