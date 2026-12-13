import Icon from './Icon';

export interface ToastData {
  msg: string;
  kind: 'ok' | 'error';
}

/**
 * Transient notification pill. Errors are announced assertively and stay
 * until dismissed (the host owns the auto-dismiss timer for successes);
 * styling lives in the host app's `.toast` classes.
 */
export default function Toast({
  toast,
  onDismiss,
}: {
  toast: ToastData | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;
  return (
    <div
      className={`toast ${toast.kind}`}
      role={toast.kind === 'error' ? 'alert' : 'status'}
      aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}
    >
      <span className="toast-msg">{toast.msg}</span>
      <button
        type="button"
        className="toast-close"
        onClick={onDismiss}
        aria-label="Dismiss notification"
      >
        <Icon name="close" />
      </button>
    </div>
  );
}
