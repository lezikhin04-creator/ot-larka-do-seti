import {
  DEFAULT_ADAPTATION_CONFIG,
  GAME_STATE_VERSION,
  ID_PREFIXES,
  INITIAL_CASH,
  INITIAL_DAY,
  PRODUCT_CATALOG,
  PRODUCT_IDS,
  START_STORE_NAME,
} from './config';
import { generateId } from './ids';
import { generateSeed, normalizeSeed } from './rng';
import type { GameState, ProductId, ProductNumberMap, Store } from './types';

/**
 * Стартовый мир игры: касса 8 000 ₽, день 1 (понедельник), один «Ларёк у дома»
 * с пустыми полками, базовыми ценами и единичными коэффициентами адаптации.
 */

function createNumberMap(getValue: (productId: ProductId) => number): ProductNumberMap {
  const map = {} as ProductNumberMap;
  for (const productId of PRODUCT_IDS) {
    map[productId] = getValue(productId);
  }
  return map;
}

/** Карта розничных цен по умолчанию: базовая цена каждого товара каталога. */
export function createBasePrices(): ProductNumberMap {
  return createNumberMap((productId) => PRODUCT_CATALOG[productId].basePrice);
}

/**
 * Создаёт состояние новой игры.
 *
 * @param seed стартовое состояние RNG; если не передано — случайный 32-битный seed
 *   (одинаковый seed и одинаковые действия дают одинаковую игру).
 * @param now момент создания (для детерминированных тестов и сохранения).
 */
export function createNewGame(seed: number = generateSeed(), now: Date = new Date()): GameState {
  const store: Store = {
    id: generateId(ID_PREFIXES.store, 1),
    name: START_STORE_NAME,
    format: 'stall',
    openedDay: INITIAL_DAY,
    stock: createNumberMap(() => 0),
    prices: createBasePrices(),
    demandFactor: createNumberMap(() => DEFAULT_ADAPTATION_CONFIG.initial),
  };

  return {
    version: GAME_STATE_VERSION,
    createdAt: now.toISOString(),
    day: INITIAL_DAY,
    cash: INITIAL_CASH,
    initialCash: INITIAL_CASH,
    ownerWithdrawn: 0,
    stores: [store],
    activeStoreId: store.id,
    operations: [],
    rules: [],
    automationEvents: [],
    adaptationEvents: [],
    adaptationResets: [],
    dailyStats: [],
    milestones: { shopDay: null, networkDay: null, thirdStoreDay: null },
    config: { adaptation: { ...DEFAULT_ADAPTATION_CONFIG } },
    rngState: normalizeSeed(seed),
    nextIds: { operation: 1, rule: 1, automationEvent: 1, store: 2 },
    onboarding: { dismissed: false },
  };
}
