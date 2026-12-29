import { cx } from '@/ui/lib/cx';

export interface ProgressBarProps {
  value: number;
  max: number;
  /** Доступная подпись для скринридера. */
  label: string;
  tone?: 'forest' | 'mustard' | 'tomato';
  showValue?: boolean;
  className?: string;
}

export function ProgressBar({
  value,
  max,
  label,
  tone = 'forest',
  showValue = false,
  className,
}: ProgressBarProps) {
  const safeMax = max > 0 ? max : 1;
  const clamped = Math.min(Math.max(value, 0), safeMax);
  const percent = Math.round((clamped / safeMax) * 100);
  return (
    <div className={cx('progress', `progress--${tone}`, className)}>
      <div
        className="progress__track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={clamped}
        aria-valuetext={`${percent}%`}
      >
        <span className="progress__fill" style={{ width: `${percent}%` }} />
      </div>
      {showValue ? <span className="progress__value">{percent}%</span> : null}
    </div>
  );
}
