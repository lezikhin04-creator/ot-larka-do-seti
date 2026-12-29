import { useId } from 'react';

export interface SparklineProps {
  values: readonly number[];
  /** Доступное описание графика. */
  label: string;
  width?: number;
  height?: number;
  tone?: 'forest' | 'tomato';
}

/** Маленький SVG-график динамики без осей: для KPI и карточек. */
export function Sparkline({
  values,
  label,
  width = 120,
  height = 36,
  tone = 'forest',
}: SparklineProps) {
  const gradientId = useId();
  const safe = values.length > 0 ? values : [0, 0];
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const span = max - min || 1;
  const pad = 3;
  const points = safe.map((value, index) => {
    const x = safe.length === 1 ? width / 2 : pad + (index / (safe.length - 1)) * (width - pad * 2);
    const y = height - pad - ((value - min) / span) * (height - pad * 2);
    return { x, y };
  });
  const line = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = `${pad},${height - pad} ${line} ${width - pad},${height - pad}`;

  return (
    <svg
      className={`sparkline sparkline--${tone}`}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role="img"
      aria-label={label}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={area} fill={`url(#${gradientId})`} />
      <polyline
        points={line}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {points.length > 0 ? (
        <circle
          cx={points[points.length - 1]?.x}
          cy={points[points.length - 1]?.y}
          r="3"
          fill="currentColor"
        />
      ) : null}
    </svg>
  );
}
