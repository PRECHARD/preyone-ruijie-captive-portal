import SharedConfirmDialog, { type ConfirmDialogProps } from '../../shared/ui/src/ConfirmDialog';

export type { ConfirmInput, ConfirmOptions } from '../../shared/ui/src/ConfirmDialog';

/** Invoice dialect of the shared confirm dialog. See shared/ui. */
export function ConfirmDialog(props: Omit<ConfirmDialogProps, 'variant'>) {
  return <SharedConfirmDialog variant="invoice" {...props} />;
}

export default ConfirmDialog;
