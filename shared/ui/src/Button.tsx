import { type ButtonHTMLAttributes, type ReactNode } from 'react';

export type ButtonTone = 'primary' | 'ghost' | 'danger' | 'accent' | 'secondary';
export type ButtonVariant = 'pos' | 'invoice';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  tone?: ButtonTone;
  children?: ReactNode;
}

const TONE_CLASSES: Record<ButtonVariant, Record<ButtonTone, string>> = {
  pos: {
    primary: 'primary-btn',
    secondary: 'secondary-btn',
    ghost: 'ghost-btn',
    danger: 'primary-btn danger-btn',
    accent: 'primary-btn',
  },
  invoice: {
    primary: 'btn primary',
    secondary: 'btn',
    ghost: 'btn ghost',
    danger: 'btn danger',
    accent: 'btn accent',
  },
};

/**
 * Shared button primitive. Styling stays app-owned (each SPA's stylesheet
 * defines its button classes); this component only maps tone → the host
 * app's class dialect, so new code writes one API. An explicit `className`
 * always wins over the tone mapping.
 */
export default function Button({
  variant = 'pos',
  tone = 'primary',
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button type={type} className={className ?? TONE_CLASSES[variant][tone]} {...rest} />
  );
}
