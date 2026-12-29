import { cx } from '@/ui/lib/cx';

export interface TabOption<T extends string> {
  id: T;
  label: string;
}

export interface TabsProps<T extends string> {
  tabs: readonly TabOption<T>[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  className?: string;
}

/** Группа переключателей-вкладок (aria-pressed) для фильтров и периодов. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  className,
}: TabsProps<T>) {
  return (
    <div className={cx('tabs', `tabs--${size}`, className)} role="group" aria-label={ariaLabel}>
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            className={cx('tabs__btn', active && 'tabs__btn--active')}
            aria-pressed={active}
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
