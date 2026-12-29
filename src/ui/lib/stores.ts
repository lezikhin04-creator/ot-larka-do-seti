import { getProductRows } from '@/domain/selectors';
import type { GameState } from '@/domain/types';

/**
 * Магазины, где есть доступный товар со статусом «нет» или «заканчивается» —
 * для мини-индикатора «мало товаров» в переключателе магазинов.
 */
export function getLowStockStoreIds(state: GameState): Set<string> {
  const ids = new Set<string>();
  for (const store of state.stores) {
    const needsStock = getProductRows(state, store.id).some(
      (row) => row.available && row.status !== 'ok',
    );
    if (needsStock) {
      ids.add(store.id);
    }
  }
  return ids;
}
