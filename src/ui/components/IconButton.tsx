import type { ButtonHTMLAttributes } from 'react';
import { cx } from '@/ui/lib/cx';

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'aria-label'
> {
  /** Обязательная доступная подпись кнопки-иконки. */
  label: string;
  size?: 'sm' | 'md';
}

export function IconButton({
  label,
  size = 'md',
  className,
  children,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      aria-label={label}
      title={label}
      className={cx('icon-btn', `icon-btn--${size}`, className)}
    >
      <span aria-hidden="true">{children}</span>
    </button>
  );
}
