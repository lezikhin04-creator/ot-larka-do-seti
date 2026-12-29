import type { ReactNode } from 'react';
import { cx } from '@/ui/lib/cx';
import type { Tone } from '@/ui/lib/tone';

export interface StatCardProps {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: Tone | 'plain';
  size?: 'sm' | 'md';
  className?: string;
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'plain',
  size = 'md',
  className,
}: StatCardProps) {
  return (
    <div className={cx('stat-card', `stat-card--${tone}`, `stat-card--${size}`, className)}>
      <span className="stat-card__label">
        {icon ? (
          <span className="stat-card__icon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        {label}
      </span>
      <strong className="stat-card__value">{value}</strong>
      {hint ? <span className="stat-card__hint">{hint}</span> : null}
    </div>
  );
}
