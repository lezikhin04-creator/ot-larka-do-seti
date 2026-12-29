import type { ReactNode } from 'react';
import { cx } from '@/ui/lib/cx';
import type { Tone } from '@/ui/lib/tone';

export interface BadgeProps {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}

export function Badge({ tone = 'neutral', children, className }: BadgeProps) {
  return <span className={cx('tag', `tag--${tone}`, className)}>{children}</span>;
}
