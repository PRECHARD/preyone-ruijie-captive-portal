/**
 * @preyone/ui — shared primitives for the POS till and invoice workspace.
 *
 * The package is source-consumed (no build step): each SPA imports from
 * `shared/ui/src/...` via its local shim files, so Vite bundles the code
 * once per app. Styles stay app-owned (each app's stylesheet defines the
 * classes the primitives emit); `tokens.css` is the shared token layer and
 * must be loaded before the app stylesheet.
 */
export { default as Icon, type IconName } from './Icon';
export { default as Modal, type ModalProps } from './Modal';
export {
  default as ConfirmDialog,
  type ConfirmDialogProps,
  type ConfirmInput,
  type ConfirmOptions,
} from './ConfirmDialog';
export { default as ThemeToggle } from './ThemeToggle';
export { default as Toast, type ToastData } from './Toast';
export { default as StatusBadge } from './StatusBadge';
export { default as Button, type ButtonProps, type ButtonTone, type ButtonVariant } from './Button';
export { default as Input, type InputProps } from './Input';
export { formatMoney, formatMoneyCode, money } from './money';
export {
  USD_DENOMINATIONS,
  cashChange,
  cashQuickAmounts,
} from './cashAmounts';
export {
  applyThemeMode,
  getThemeMode,
  initThemeMode,
  setThemeMode,
  toggleThemeMode,
  type ThemeMode,
} from './themeMode';
