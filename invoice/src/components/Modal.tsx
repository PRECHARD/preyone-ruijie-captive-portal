import SharedModal, { type ModalProps } from '../../../shared/ui/src/Modal';

/** Invoice dialect of the shared modal: slide-over sheet overlay. See shared/ui. */
export default function Modal(props: Omit<ModalProps, 'variant'>) {
  return <SharedModal variant="overlay" {...props} />;
}
export type { ModalProps };
