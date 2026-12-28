import {
  DEFAULT_ADAPTATION_CONFIG,
  GAME_STATE_VERSION,
  INITIAL_CASH,
  PRODUCT_CATALOG,
  PRODUCT_IDS,
  START_STORE_NAME,
} from '../config';
import type { GameState, ProductNumberMap, Store } from '../types';

/** Числовая карта по всем товарам с одинаковым значением. */
export function productMap(value: number): ProductNumberMap {
  const result = {} as ProductNumberMap;
  for (const id of PRODUCT_IDS) {
    result[id] = value;
  }
  return result;
}

/** Карта базовых розничных цен. */
export function basePrices(): ProductNumberMap {
  const result = {} as ProductNumberMap;
  for (const id of PRODUCT_IDS) {
    result[id] = PRODUCT_CATALOG[id].basePrice;
  }
  return result;
}

/** Магазин для тестов: по умолчанию ларёк с пустыми полками и базовыми ценами. */
export function createTestStore(overrides: Partial<Store> = {}): Store {
  return {
    id: 'store-1',
    name: START_STORE_NAME,
    format: 'stall',
    openedDay: 1,
    stock: productMap(0),
    prices: basePrices(),
    demandFactor: productMap(1),
    ...overrides,
  };
}

/** Минимальное корректное состояние игры для тестов сохранения и стора. */
export function createTestState(overrides: Partial<GameState> = {}): GameState {
  const store: Store = createTestStore();

  const base: GameState = {
    version: GAME_STATE_VERSION,
    createdAt: '2026-01-01T00:00:00.000Z',
    day: 1,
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
    rngState: 123_456_789,
    nextIds: { operation: 1, rule: 1, automationEvent: 1, store: 2 },
    onboarding: { dismissed: false },
  };

  return { ...base, ...overrides };
}
