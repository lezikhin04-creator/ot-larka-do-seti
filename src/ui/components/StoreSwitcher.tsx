import { FORMAT_LABELS } from '@/domain/config';
import type { Store } from '@/domain/types';
import { cx } from '@/ui/lib/cx';
import { Badge } from './Badge';

export interface StoreSwitcherProps {
  stores: readonly Store[];
  activeStoreId: string;
  onSelect: (storeId: string) => void;
  /** id магазинов, где мало товаров (для мини-индикатора). */
  lowStoreIds?: ReadonlySet<string>;
}

/** Переключатель магазинов сети: название, формат и мини-индикатор «мало товаров». */
export function StoreSwitcher({
  stores,
  activeStoreId,
  onSelect,
  lowStoreIds,
}: StoreSwitcherProps) {
  if (stores.length <= 1) return null;
  return (
    <div className="store-switch" role="group" aria-label="Выбор магазина">
      {stores.map((store) => {
        const selected = store.id === activeStoreId;
        const low = lowStoreIds?.has(store.id) ?? false;
        return (
          <button
            key={store.id}
            type="button"
            className={cx('store-switch__item', selected && 'store-switch__item--active')}
            aria-pressed={selected}
            data-testid={`store-switch-${store.id}`}
            onClick={() => onSelect(store.id)}
          >
            <span className="store-switch__name">{store.name}</span>
            <span className="store-switch__meta">
              {FORMAT_LABELS[store.format]}
              {low ? (
                <Badge tone="mustard" className="store-switch__badge">
                  мало товаров
                </Badge>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
