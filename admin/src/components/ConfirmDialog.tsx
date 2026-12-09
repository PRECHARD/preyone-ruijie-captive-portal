import { useCallback, useRef, useState, type ReactNode } from 'react';
import Modal from './Modal';
import './ConfirmDialog.css';

/**
 * Universal in-app confirm/prompt — replaces every window.confirm/prompt so
 * admin dialogs look identical on Windows/Chrome/macOS and match the rest of
 * the console (glass modal, btn-primary/btn-danger, Enter to accept).
 *
 * Usage:
 *   const { confirm, prompt, node } = useConfirmDialog();
 *   if (!(await confirm({ title: 'Delete …?', body: '…', confirmLabel: 'Delete', danger: true }))) return;
 *   const note = await prompt({ title: 'Reason', label: 'Reason', required: true });
 *   if (note === null) return;
 *   ...render {node} anywhere inside the component's JSX.
 */

export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface PromptOptions {
  title: string;
  body?: ReactNode;
  label?: string;
  placeholder?: string;
  initialValue?: string;
  required?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

type DialogState =
  | { kind: 'confirm'; options: ConfirmOptions }
  | { kind: 'prompt'; options: PromptOptions; value: string };

export function useConfirmDialog() {
  const [state, setState] = useState<DialogState | null>(null);
  const resolverRef = useRef<((value: boolean | string | null) => void) | null>(null);

  const settle = useCallback((value: boolean | string | null) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setState(null);
    resolve?.(value);
  }, []);

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve as (value: boolean | string | null) => void;
      setState({ kind: 'confirm', options });
    });
  }, []);

  const prompt = useCallback((options: PromptOptions) => {
    return new Promise<string | null>((resolve) => {
      resolverRef.current = resolve as (value: boolean | string | null) => void;
      setState({ kind: 'prompt', options, value: options.initialValue ?? '' });
    });
  }, []);

  const node = state ? (
    <Modal
      open
      onClose={() => settle(state.kind === 'confirm' ? false : null)}
      title={state.options.title}
    >
      <div className="cfd">
        {state.options.body && <div className="cfd-body">{state.options.body}</div>}
        {state.kind === 'prompt' && (
          <>
            {state.options.label && (
              <label className="cfd-label" htmlFor="cfd-input">{state.options.label}</label>
            )}
            <input
              id="cfd-input"
              className="cfd-input"
              value={state.value}
              placeholder={state.options.placeholder}
              autoFocus
              onChange={(e) => setState({ ...state, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (!state.options.required || state.value.trim().length > 0) settle(state.value);
                }
              }}
            />
          </>
        )}
        <div className="cfd-actions">
          <button
            type="button"
            className="btn-sm"
            onClick={() => settle(state.kind === 'confirm' ? false : null)}
          >
            {state.options.cancelLabel || 'Cancel'}
          </button>
          <button
            type="button"
            className={`btn-sm ${state.options.danger ? 'btn-danger' : 'btn-primary'}`}
            disabled={state.kind === 'prompt' && !!state.options.required && state.value.trim().length === 0}
            onClick={() => settle(state.kind === 'confirm' ? true : state.value)}
          >
            {state.options.confirmLabel || (state.kind === 'confirm' ? 'Confirm' : 'Submit')}
          </button>
        </div>
      </div>
    </Modal>
  ) : null;

  return { confirm, prompt, node, settle };
}

export default useConfirmDialog;
