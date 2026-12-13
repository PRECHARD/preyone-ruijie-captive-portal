import SharedModal, { type ModalProps } from '../../../shared/ui/src/Modal';

/** POS dialect of the shared modal: centred modal-card. See shared/ui. */
export default function Modal(props: Omit<ModalProps, 'variant'>) {
  return <SharedModal variant="card" {...props} />;
}
export type { ModalProps };
