import { forwardRef, type InputHTMLAttributes } from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {}

/**
 * Shared input primitive. Visual styling is app-owned (each SPA styles its
 * inputs globally); this wrapper gives new code one import point and a place
 * for cross-app behaviour (e.g. spellcheck defaults) to land later.
 */
const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, spellCheck, ...rest },
  ref
) {
  return <input ref={ref} className={className} spellCheck={spellCheck ?? false} {...rest} />;
});

export default Input;
