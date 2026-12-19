import type { ComponentPropsWithRef } from 'react';

/** Props for a styled native form button. */
export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  /** Visual emphasis for the action. */
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
}

/** Render a styled form action. Buttons default to type button.
 * @param props - Native button props and optional visual emphasis. */
export function Button(props: ButtonProps) {
  const { className, type = 'button', variant = 'secondary', ...nativeProps } = props;
  return (
    <button
      {...nativeProps}
      className={className ? `joinbud-button ${className}` : 'joinbud-button'}
      data-joinbud-variant={variant}
      type={type}
    />
  );
}
