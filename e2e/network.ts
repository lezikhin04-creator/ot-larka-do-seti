import { createNewGame } from '../src/domain/newGame';
import { addRule } from '../src/domain/automation';
import { upgradeToShop, openNetwork, openThirdStore } from '../src/domain/expansion';
import { getAvailableProducts } from '../src/domain/products';
import { setPrice } from '../src/domain/prices';
import { purchase } from '../src/domain/purchases';
import { sell } from '../src/domain/sales';
import type { GameState, Result } from '../src/domain/types';

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

// Все операции проходят через движок. Высокая цена одной ручной продажи
// даёт средства сразу открыть сеть и наполнить полки на несколько месяцев.
export function stockedNetwork(): GameState {
  let state = createNewGame(942, new Date('2026-01-01T00:00:00Z'));
  const first = state.activeStoreId;
  const order = {
    storeId: first,
    items: [{ productId: 'water' as const, qty: 400 }],
    source: 'manual' as const,
  };
  state = unwrap(purchase(state, order)).state;
  state = unwrap(setPrice(state, first, 'water', 9999));
  state = unwrap(sell(state, order)).state;
  state = unwrap(setPrice(state, first, 'water', 35));
  state = unwrap(upgradeToShop(state)).state;
  state = unwrap(openNetwork(state)).state;
  state = unwrap(openThirdStore(state)).state;
  for (const store of state.stores) {
    const storeId = store.id;
    const items = getAvailableProducts(store.format).map(({ id }) => ({
      productId: id,
      qty: id === 'water' || id === 'bread' ? 10 : 999,
    }));
    state = unwrap(purchase(state, { storeId, items, source: 'manual' })).state;
    for (const productId of ['bread', 'water'] as const) {
      state = unwrap(addRule(state, { storeId, productId, threshold: 25, targetStock: 180 })).state;
    }
  }
  return { ...state, onboarding: { dismissed: true } };
}
